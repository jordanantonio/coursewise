import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { CourseReview } from "@coursewise/core";
import reviewSchema from "@coursewise/core/review.schema.json" with { type: "json" };
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, test } from "vitest";
import { onRequest as pagesFunctionOnRequest } from "../../functions/api/reviews/[[route]].ts";
import {
  type CloudflareD1Database,
  canonicalizeEmail,
  computeOfferingDedupeHash,
  createCloudflareReviewsHandler,
  createReviewsHandler,
  D1RateLimiter,
  D1ReviewStore,
  extractClientIp,
  HttpVerificationMailer,
  InMemoryRateLimiter,
  InMemoryReviewStore,
  MemoryVerificationMailer,
  parseInstitutionalEmail,
  parseReviewsEnabledFlag,
  ReviewsService,
} from "./src/index.ts";

const ajv = new Ajv2020({ allErrors: true });
const validateAgainstJsonSchema = ajv.compile<CourseReview>(reviewSchema);

const TEST_SECRET = "test-only-server-hmac-secret-0123456789";
const TEST_MOD_TOKEN = "test-only-moderator-bearer-token-9876543210";

function createTestHarness(
  options: {
    submissionsEnabled?: boolean;
    startTime?: number;
    rateLimit?: {
      verifyPerClientLimit?: number;
      verifyPerEmailLimit?: number;
      submitPerClientLimit?: number;
      windowMs?: number;
    };
    abuseCheck?: ConstructorParameters<typeof ReviewsService>[0]["abuseCheck"];
    mailer?: ConstructorParameters<typeof ReviewsService>[0]["mailer"];
  } = {},
) {
  let currentTime = options.startTime ?? Date.parse("2026-03-01T12:00:00.000Z");
  const store = new InMemoryReviewStore();
  const rateLimiter = new InMemoryRateLimiter();
  const mailer = options.mailer ?? new MemoryVerificationMailer();

  const service = new ReviewsService({
    ...(options.submissionsEnabled !== undefined
      ? { submissionsEnabled: options.submissionsEnabled }
      : {}),
    allowedDomains: ["ualberta.ca"],
    hmacSecret: TEST_SECRET,
    ...(options.rateLimit ? { rateLimit: options.rateLimit } : {}),
    ...(options.abuseCheck ? { abuseCheck: options.abuseCheck } : {}),
    now: () => currentTime,
    store,
    rateLimiter,
    mailer,
  });

  const handler = createReviewsHandler(service, {
    moderatorApiToken: TEST_MOD_TOKEN,
    allowedOrigins: ["https://coursewise.example.org"],
  });

  return {
    service,
    handler,
    store,
    mailer: mailer instanceof MemoryVerificationMailer ? mailer : null,
    advanceMs(ms: number) {
      currentTime += ms;
    },
  };
}

function createTestDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("./migrations/0001_reviews.sql", import.meta.url), "utf8"));
  function statement(
    sql: string,
    args: (number | string | null)[] = [],
  ): ReturnType<CloudflareD1Database["prepare"]> {
    const query = sqlite.prepare(sql);
    return {
      bind: (...values) => statement(sql, values),
      async run() {
        return { meta: { changes: Number(query.run(...args).changes) } };
      },
      async first<T>() {
        return (query.get(...args) as T | undefined) ?? null;
      },
      async all<T>() {
        return { results: query.all(...args) as T[] };
      },
    };
  }
  return {
    prepare: statement,
    dump: () =>
      JSON.stringify(
        ["verifications", "offering_claims", "reviews", "rate_limits"].map((table) =>
          sqlite.prepare(`SELECT * FROM ${table}`).all(),
        ),
      ),
  };
}

test("independent D1 adapters serialize claims, moderation decisions and rate-limit windows", async () => {
  const db = createTestDatabase();
  const stores = Array.from({ length: 12 }, () => new D1ReviewStore(db));
  const store = new D1ReviewStore(db);
  const term = { season: "Fall", year: 2025 } as const;
  await store.saveVerification({
    tokenHash: "token",
    dedupeHash: "hash",
    courseCode: "SYN 301",
    term,
    createdAt: 1,
    expiresAt: 100,
    usedAt: null,
  });
  expect(
    (await Promise.all(stores.map((s) => s.markVerificationUsed("token", 2)))).filter(Boolean),
  ).toHaveLength(1);
  expect(
    (await Promise.all(stores.map((s) => s.recordDedupeHash("hash", "today")))).filter(Boolean),
  ).toHaveLength(1);
  const review: CourseReview = {
    id: "r",
    courseCode: "SYN 301",
    instructor: "Dr. Rivera",
    term,
    comment: null,
    ratings: { overall: 4, assessment: 4, clarity: 4, workload: 4 },
    moderationStatus: "pending",
  };
  const record = { review, updatedAt: "before", submittedAt: "before", history: [] };
  await store.saveReview(record);
  const expected = { status: "pending", updatedAt: "before" } as const;
  expect(await store.updateReview(record, { ...expected, updatedAt: "stale" })).toBe(false);
  const decisions = await Promise.all(
    stores.map((s, i) =>
      s.updateReview(
        {
          ...record,
          review: { ...review, moderationStatus: i % 2 ? "rejected" : "approved" },
          updatedAt: String(i),
        },
        expected,
      ),
    ),
  );
  expect(decisions.filter(Boolean)).toHaveLength(1);
  expect((await store.getReview("r"))?.updatedAt).toBe(String(decisions.indexOf(true)));
  const limiters = stores.map(() => new D1RateLimiter(db));
  for (const start of [0, 2000]) {
    const results = await Promise.all(limiters.map((l) => l.consume("client", 3, 2000, start)));
    expect(
      results
        .filter((r) => r.allowed)
        .map((r) => r.remaining)
        .sort(),
    ).toEqual([0, 1, 2]);
    expect(results.filter((r) => !r.allowed)).toEqual(
      Array(9).fill({ allowed: false, remaining: 0, resetAt: start + 2000, retryAfterSeconds: 2 }),
    );
  }
});

describe("ADR-0007 launch gate", () => {
  test("submissions are disabled by default and fail closed without sending email", async () => {
    const { service, mailer } = createTestHarness();
    expect(service.isSubmissionsEnabled()).toBe(false);
    expect(service.getStatus()).toEqual({
      submissionsEnabled: false,
      allowedDomains: ["ualberta.ca"],
    });

    const verify = await service.requestVerification({
      email: "student@ualberta.ca",
      courseCode: "SYN 301",
      term: { season: "Fall", year: 2025 },
    });
    expect(verify.ok).toBe(false);
    if (!verify.ok) {
      expect(verify.error.code).toBe("SUBMISSIONS_DISABLED");
      expect(verify.error.status).toBe(403);
    }
    expect(mailer?.sent).toHaveLength(0);

    const submit = await service.submitReview({
      token: "cwv_anything",
      review: {
        courseCode: "SYN 301",
        instructor: "Dr. Alex Rivera",
        term: { season: "Fall", year: 2025 },
        ratings: { overall: 5, clarity: 5, workload: 3, assessment: 4 },
        comment: null,
      },
    });
    expect(submit.ok).toBe(false);
    if (!submit.ok) {
      expect(submit.error.code).toBe("SUBMISSIONS_DISABLED");
      expect(submit.error.status).toBe(403);
    }
  });

  test("parseReviewsEnabledFlag accepts only exact 'true'", () => {
    expect(parseReviewsEnabledFlag(undefined)).toBe(false);
    expect(parseReviewsEnabledFlag("")).toBe(false);
    expect(parseReviewsEnabledFlag("false")).toBe(false);
    expect(parseReviewsEnabledFlag("1")).toBe(false);
    expect(parseReviewsEnabledFlag("TRUE")).toBe(false);
    expect(parseReviewsEnabledFlag("true")).toBe(true);
    expect(parseReviewsEnabledFlag(" true ")).toBe(true);
  });
});

describe("institutional email verification and privacy", () => {
  test("validates exact institutional domains and blocks spoofing or invalid syntax", () => {
    expect(parseInstitutionalEmail("  Student.One@UAlberta.CA ", ["ualberta.ca"])).toEqual({
      ok: true,
      normalized: "student.one@ualberta.ca",
      canonical: "studentone@ualberta.ca",
      domain: "ualberta.ca",
    });

    expect(parseInstitutionalEmail("ccid+tag@ualberta.ca", ["ualberta.ca"])).toEqual({
      ok: true,
      normalized: "ccid+tag@ualberta.ca",
      canonical: "ccid@ualberta.ca",
      domain: "ualberta.ca",
    });

    expect(parseInstitutionalEmail("+tag@ualberta.ca", ["ualberta.ca"])).toEqual({
      ok: false,
      reason: "invalid_format",
    });

    expect(parseInstitutionalEmail("student@gmail.com", ["ualberta.ca"])).toEqual({
      ok: false,
      reason: "disallowed_domain",
    });
    expect(parseInstitutionalEmail("student@evil.ualberta.ca", ["ualberta.ca"])).toEqual({
      ok: false,
      reason: "disallowed_domain",
    });
    expect(parseInstitutionalEmail("student@ualberta.ca.evil.org", ["ualberta.ca"])).toEqual({
      ok: false,
      reason: "disallowed_domain",
    });
    expect(parseInstitutionalEmail("bad..dots@ualberta.ca", ["ualberta.ca"])).toEqual({
      ok: false,
      reason: "invalid_format",
    });
    expect(parseInstitutionalEmail("a@b@ualberta.ca", ["ualberta.ca"])).toEqual({
      ok: false,
      reason: "invalid_format",
    });
    expect(parseInstitutionalEmail("bad\r\ncc@ualberta.ca", ["ualberta.ca"])).toEqual({
      ok: false,
      reason: "invalid_format",
    });
  });

  test("discards plaintext email immediately and never stores it anywhere", async () => {
    const { service, store, mailer } = createTestHarness({ submissionsEnabled: true });
    const email = "privacy.check.student@ualberta.ca";

    const req = await service.requestVerification({
      email,
      courseCode: "SYN 301",
      term: { season: "Fall", year: 2025 },
      clientKey: "203.0.113.10",
    });
    expect(req.ok).toBe(true);
    expect(mailer?.sent).toHaveLength(1);
    const token = mailer?.sent[0]?.token ?? "";
    expect(token.startsWith("cwv_")).toBe(true);

    // Neither plaintext email nor raw verification token is persisted.
    const snapshotBeforeSubmit = store.snapshotRawStrings();
    expect(snapshotBeforeSubmit).not.toContain("privacy.check.student");
    expect(snapshotBeforeSubmit).not.toContain("@ualberta.ca");
    expect(snapshotBeforeSubmit).not.toContain(token);
    expect(snapshotBeforeSubmit).not.toContain("203.0.113.10");

    const submitted = await service.submitReview({
      token,
      review: {
        courseCode: "SYN 301",
        instructor: "Dr. Alex Rivera",
        term: { season: "Fall", year: 2025 },
        ratings: { overall: 5, clarity: 4, workload: 3, assessment: 5 },
        comment: "Well-organized lectures and fair exams.",
      },
      clientKey: "203.0.113.10",
    });
    expect(submitted.ok).toBe(true);

    const snapshotAfterSubmit = store.snapshotRawStrings();
    expect(snapshotAfterSubmit).not.toContain("privacy.check.student");
    expect(snapshotAfterSubmit).not.toContain("@ualberta.ca");
    expect(snapshotAfterSubmit).not.toContain(token);
  });

  test("enforces one-time token expiry, single-use replay protection, and course/term scope", async () => {
    const { service, mailer, advanceMs } = createTestHarness({ submissionsEnabled: true });

    // Scope mismatch check
    await service.requestVerification({
      email: "scope@ualberta.ca",
      courseCode: "SYN 301",
      term: { season: "Fall", year: 2025 },
    });
    const scopeToken = mailer?.sent[0]?.token ?? "";
    const wrongCourse = await service.submitReview({
      token: scopeToken,
      review: {
        courseCode: "SYN 101",
        instructor: "Dr. Jordan Chen",
        term: { season: "Fall", year: 2025 },
        ratings: { overall: 4, clarity: 4, workload: 3, assessment: 4 },
        comment: null,
      },
    });
    expect(wrongCourse.ok).toBe(false);
    if (!wrongCourse.ok) expect(wrongCourse.error.code).toBe("TOKEN_SCOPE_MISMATCH");

    // Valid submit succeeds once, replay fails with TOKEN_USED
    const firstSubmit = await service.submitReview({
      token: scopeToken,
      review: {
        courseCode: "SYN 301",
        instructor: "Dr. Alex Rivera",
        term: { season: "Fall", year: 2025 },
        ratings: { overall: 4, clarity: 4, workload: 3, assessment: 4 },
        comment: null,
      },
    });
    expect(firstSubmit.ok).toBe(true);

    const replay = await service.submitReview({
      token: scopeToken,
      review: {
        courseCode: "SYN 301",
        instructor: "Dr. Alex Rivera",
        term: { season: "Fall", year: 2025 },
        ratings: { overall: 4, clarity: 4, workload: 3, assessment: 4 },
        comment: null,
      },
    });
    expect(replay.ok).toBe(false);
    if (!replay.ok) expect(replay.error.code).toBe("TOKEN_USED");

    // Expiry check
    await service.requestVerification({
      email: "expiry@ualberta.ca",
      courseCode: "SYN 301",
      term: { season: "Winter", year: 2026 },
    });
    const expiringToken = mailer?.sent[1]?.token ?? "";
    advanceMs(16 * 60 * 1000);
    const expired = await service.submitReview({
      token: expiringToken,
      review: {
        courseCode: "SYN 301",
        instructor: "Dr. Alex Rivera",
        term: { season: "Winter", year: 2026 },
        ratings: { overall: 5, clarity: 5, workload: 3, assessment: 5 },
        comment: null,
      },
    });
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.error.code).toBe("EXPIRED_TOKEN");
  });
});

describe("HMAC-SHA256 per-offering deduplication", () => {
  test("dedupe hash depends on server secret and normalizes email and course code", async () => {
    const h1 = await computeOfferingDedupeHash(TEST_SECRET, "Alex@UAlberta.CA", "syn   301", {
      season: "Fall",
      year: 2025,
    });
    const h2 = await computeOfferingDedupeHash(TEST_SECRET, "alex@ualberta.ca", "SYN 301", {
      season: "Fall",
      year: 2025,
    });
    const hDifferentSecret = await computeOfferingDedupeHash(
      "another-server-secret-value-9999",
      "alex@ualberta.ca",
      "SYN 301",
      { season: "Fall", year: 2025 },
    );
    const hDifferentTerm = await computeOfferingDedupeHash(
      TEST_SECRET,
      "alex@ualberta.ca",
      "SYN 301",
      { season: "Winter", year: 2026 },
    );

    expect(h1).toBe(h2);
    expect(h1).toHaveLength(64);
    expect(h1).not.toBe(hDifferentSecret);
    expect(h1).not.toBe(hDifferentTerm);
  });

  test("canonicalizes +tag subaddressing and dot-aliases for deduplication and rate limiting while preserving delivery address", async () => {
    expect(canonicalizeEmail("C.C.I.D+coursewise@UAlberta.CA")).toBe("ccid@ualberta.ca");
    expect(canonicalizeEmail("a.b.c+tag@gmail.com")).toBe("abc@gmail.com");
    expect(canonicalizeEmail("a.b.c+tag@example.edu")).toBe("a.b.c@example.edu");

    const offering = { season: "Fall" as const, year: 2025 };
    const hBase = await computeOfferingDedupeHash(
      TEST_SECRET,
      "ccid@ualberta.ca",
      "SYN 301",
      offering,
    );
    const hPlus = await computeOfferingDedupeHash(
      TEST_SECRET,
      "ccid+1@ualberta.ca",
      "SYN 301",
      offering,
    );
    const hDots = await computeOfferingDedupeHash(
      TEST_SECRET,
      "c.c.id@ualberta.ca",
      "SYN 301",
      offering,
    );
    const hBoth = await computeOfferingDedupeHash(
      TEST_SECRET,
      "C.CID+second@UAlberta.CA",
      "SYN 301",
      offering,
    );
    expect(hPlus).toBe(hBase);
    expect(hDots).toBe(hBase);
    expect(hBoth).toBe(hBase);

    const { service, mailer } = createTestHarness({
      submissionsEnabled: true,
      rateLimit: { verifyPerClientLimit: 10, verifyPerEmailLimit: 3, windowMs: 60_000 },
    });

    // Submit with a +tag alias: email delivery must still target the validated address.
    const req1 = await service.requestVerification({
      email: "ccid+1@ualberta.ca",
      courseCode: "SYN 301",
      term: offering,
      clientKey: "client-a",
    });
    expect(req1.ok).toBe(true);
    expect(mailer?.sent[0]?.to).toBe("ccid+1@ualberta.ca");

    const submit1 = await service.submitReview({
      token: mailer?.sent[0]?.token ?? "",
      review: {
        courseCode: "SYN 301",
        instructor: "Dr. Alex Rivera",
        term: offering,
        ratings: { overall: 5, clarity: 5, workload: 3, assessment: 4 },
        comment: "First review.",
      },
    });
    expect(submit1.ok).toBe(true);

    // Retry with another +tag alias -> blocked as DUPLICATE_REVIEW
    const req2 = await service.requestVerification({
      email: "ccid+2@ualberta.ca",
      courseCode: "SYN 301",
      term: offering,
      clientKey: "client-b",
    });
    expect(req2.ok).toBe(true);
    expect(mailer?.sent[1]?.to).toBe("ccid+2@ualberta.ca");
    const dupPlus = await service.submitReview({
      token: mailer?.sent[1]?.token ?? "",
      review: {
        courseCode: "SYN 301",
        instructor: "Dr. Alex Rivera",
        term: offering,
        ratings: { overall: 1, clarity: 1, workload: 5, assessment: 1 },
        comment: "Second attempt with +tag.",
      },
    });
    expect(dupPlus.ok).toBe(false);
    if (!dupPlus.ok) {
      expect(dupPlus.error.code).toBe("DUPLICATE_REVIEW");
      expect(dupPlus.error.status).toBe(409);
    }

    // Retry with a dot-alias -> also blocked as DUPLICATE_REVIEW
    const req3 = await service.requestVerification({
      email: "c.cid@ualberta.ca",
      courseCode: "SYN 301",
      term: offering,
      clientKey: "client-c",
    });
    expect(req3.ok).toBe(true);
    expect(mailer?.sent[2]?.to).toBe("c.cid@ualberta.ca");
    const dupDot = await service.submitReview({
      token: mailer?.sent[2]?.token ?? "",
      review: {
        courseCode: "SYN 301",
        instructor: "Dr. Alex Rivera",
        term: offering,
        ratings: { overall: 1, clarity: 1, workload: 5, assessment: 1 },
        comment: "Third attempt with dot alias.",
      },
    });
    expect(dupDot.ok).toBe(false);
    if (!dupDot.ok) {
      expect(dupDot.error.code).toBe("DUPLICATE_REVIEW");
      expect(dupDot.error.status).toBe(409);
    }

    // 4th verification request via another alias hits the shared per-email rate limit (limit = 3)
    const req4 = await service.requestVerification({
      email: "c.c.i.d+spam@ualberta.ca",
      courseCode: "SYN 301",
      term: offering,
      clientKey: "client-d",
    });
    expect(req4.ok).toBe(false);
    if (!req4.ok) {
      expect(req4.error.code).toBe("RATE_LIMITED");
      expect(req4.error.status).toBe(429);
    }
  });

  test("blocks duplicate reviews for the same email + course + term while allowing other terms or courses", async () => {
    const { service, mailer } = createTestHarness({ submissionsEnabled: true });

    await service.requestVerification({
      email: "dup.student@ualberta.ca",
      courseCode: "SYN 301",
      term: { season: "Fall", year: 2025 },
    });
    const token1 = mailer?.sent[0]?.token ?? "";
    const first = await service.submitReview({
      token: token1,
      review: {
        courseCode: "SYN 301",
        instructor: "Dr. Alex Rivera",
        term: { season: "Fall", year: 2025 },
        ratings: { overall: 5, clarity: 5, workload: 3, assessment: 4 },
        comment: "First review.",
      },
    });
    expect(first.ok).toBe(true);

    // Same student with different case tries again for the same offering -> 409 DUPLICATE_REVIEW
    await service.requestVerification({
      email: "DUP.STUDENT@UALBERTA.CA",
      courseCode: "syn 301",
      term: { season: "Fall", year: 2025 },
    });
    const token2 = mailer?.sent[1]?.token ?? "";
    const duplicate = await service.submitReview({
      token: token2,
      review: {
        courseCode: "SYN 301",
        instructor: "Prof. Samira Patel",
        term: { season: "Fall", year: 2025 },
        ratings: { overall: 2, clarity: 2, workload: 5, assessment: 2 },
        comment: "Duplicate attempt.",
      },
    });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.error.code).toBe("DUPLICATE_REVIEW");
      expect(duplicate.error.status).toBe(409);
    }

    // Same student reviewing a different term succeeds
    await service.requestVerification({
      email: "dup.student@ualberta.ca",
      courseCode: "SYN 301",
      term: { season: "Winter", year: 2026 },
    });
    const token3 = mailer?.sent[2]?.token ?? "";
    const otherTerm = await service.submitReview({
      token: token3,
      review: {
        courseCode: "SYN 301",
        instructor: "Prof. Samira Patel",
        term: { season: "Winter", year: 2026 },
        ratings: { overall: 4, clarity: 4, workload: 4, assessment: 4 },
        comment: null,
      },
    });
    expect(otherTerm.ok).toBe(true);
  });
});

describe("rate limiting and abuse prevention", () => {
  test("rate-limits verification requests per email and per client with Retry-After", async () => {
    const { service, advanceMs } = createTestHarness({
      submissionsEnabled: true,
      rateLimit: { verifyPerClientLimit: 5, verifyPerEmailLimit: 2, windowMs: 60_000 },
    });

    const r1 = await service.requestVerification({
      email: "flood@ualberta.ca",
      courseCode: "SYN 301",
      term: { season: "Fall", year: 2025 },
      clientKey: "client-1",
    });
    const r2 = await service.requestVerification({
      email: "flood@ualberta.ca",
      courseCode: "SYN 301",
      term: { season: "Fall", year: 2025 },
      clientKey: "client-2",
    });
    const r3 = await service.requestVerification({
      email: "flood@ualberta.ca",
      courseCode: "SYN 301",
      term: { season: "Fall", year: 2025 },
      clientKey: "client-3",
    });

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r3.ok).toBe(false);
    if (!r3.ok) {
      expect(r3.error.code).toBe("RATE_LIMITED");
      expect(r3.error.status).toBe(429);
      expect(r3.error.retryAfterSeconds).toBeGreaterThan(0);
    }

    // Window resets cleanly after 60s
    advanceMs(60_000);
    const r4 = await service.requestVerification({
      email: "flood@ualberta.ca",
      courseCode: "SYN 301",
      term: { season: "Fall", year: 2025 },
      clientKey: "client-4",
    });
    expect(r4.ok).toBe(true);
  });

  test("invokes pluggable abuseCheck hook", async () => {
    const { service } = createTestHarness({
      submissionsEnabled: true,
      abuseCheck: async () => ({ allowed: false, reason: "Turnstile check failed." }),
    });

    const result = await service.requestVerification({
      email: "student@ualberta.ca",
      courseCode: "SYN 301",
      term: { season: "Fall", year: 2025 },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("ABUSE_BLOCKED");
      expect(result.error.status).toBe(403);
    }
  });
});

describe("moderation workflow and approved-only schema-conforming export", () => {
  test("transitions pending -> approved / rejected, supports takedown, and exports only valid approved records", async () => {
    const { service, mailer } = createTestHarness({ submissionsEnabled: true });

    const submitOne = async (
      email: string,
      instructor: string,
      comment: string | null,
      overall: number,
    ) => {
      await service.requestVerification({
        email,
        courseCode: "SYN 301",
        term: { season: "Fall", year: 2025 },
      });
      const token = mailer?.sent.at(-1)?.token ?? "";
      const res = await service.submitReview({
        token,
        review: {
          courseCode: "SYN 301",
          instructor,
          term: { season: "Fall", year: 2025 },
          ratings: { overall, clarity: 4, workload: 3, assessment: 4 },
          comment,
        },
      });
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("Expected submission to succeed");
      return res.data.id;
    };

    const idApproved = await submitOne(
      "s1@ualberta.ca",
      "Dr. Alex Rivera",
      "Clear lecture notes.",
      5,
    );
    const idRejected = await submitOne("s2@ualberta.ca", "Dr. Alex Rivera", "Off-topic spam", 1);
    const idPending = await submitOne("s3@ualberta.ca", "Prof. Samira Patel", null, 4);

    // Nothing exported while all are pending
    expect(await service.exportApprovedReviews()).toEqual([]);
    expect(
      (await service.listModerationQueue({ status: "pending" })).map((r) => r.review.id),
    ).toEqual([idApproved, idRejected, idPending]);

    // Rejecting without reasonCode fails
    const missingReason = await service.moderateReview({
      reviewId: idRejected,
      action: "rejected",
      moderatorId: "mod-jordan",
    });
    expect(missingReason.ok).toBe(false);

    // Approve first review, reject second review
    const approved = await service.moderateReview({
      reviewId: idApproved,
      action: "approved",
      moderatorId: "mod-jordan",
    });
    expect(approved.ok).toBe(true);

    const rejected = await service.moderateReview({
      reviewId: idRejected,
      action: "rejected",
      moderatorId: "mod-jordan",
      reasonCode: "spam",
      note: "Unrelated promotional text.",
    });
    expect(rejected.ok).toBe(true);

    // Cannot approve an already rejected review
    const invalidTransition = await service.moderateReview({
      reviewId: idRejected,
      action: "approved",
      moderatorId: "mod-jordan",
    });
    expect(invalidTransition.ok).toBe(false);
    if (!invalidTransition.ok) expect(invalidTransition.error.code).toBe("INVALID_TRANSITION");

    // Export includes ONLY the approved review and strictly matches review.schema.json via Ajv
    const exported = await service.exportApprovedReviews();
    expect(exported).toHaveLength(1);
    const published = exported[0];
    expect(published?.id).toBe(idApproved);
    expect(published?.moderationStatus).toBe("approved");
    expect(Object.keys(published ?? {}).toSorted()).toEqual([
      "comment",
      "courseCode",
      "id",
      "instructor",
      "moderationStatus",
      "ratings",
      "term",
    ]);
    expect(validateAgainstJsonSchema(published)).toBe(true);

    // 48-hour takedown: approved -> rejected removes it from export immediately
    const takedown = await service.moderateReview({
      reviewId: idApproved,
      action: "rejected",
      moderatorId: "mod-casey",
      reasonCode: "factual-error",
      note: "Wrong instructor listed.",
    });
    expect(takedown.ok).toBe(true);
    expect(await service.exportApprovedReviews()).toEqual([]);
  });
});

describe("HTTP handler and Cloudflare adapter", () => {
  test("serves full HTTP lifecycle with strict validation, security headers, and bearer auth", async () => {
    const { handler, mailer } = createTestHarness({ submissionsEnabled: true });

    const statusRes = await handler(new Request("https://coursewise.test/api/reviews/status"));
    expect(statusRes.status).toBe(200);
    expect(statusRes.headers.get("cache-control")).toBe("no-store");
    expect(statusRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await statusRes.json()).toEqual({
      submissionsEnabled: true,
      allowedDomains: ["ualberta.ca"],
    });

    // Rejects non-JSON content type
    const badCt = await handler(
      new Request("https://coursewise.test/api/reviews/verify/request", {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: "{}",
      }),
    );
    expect(badCt.status).toBe(415);

    // Verification request
    const verifyRes = await handler(
      new Request("https://coursewise.test/api/reviews/verify/request", {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.7" },
        body: JSON.stringify({
          email: "http.student@ualberta.ca",
          courseCode: "SYN 301",
          term: { season: "Winter", year: 2026 },
        }),
      }),
    );
    expect(verifyRes.status).toBe(202);
    const token = mailer?.sent[0]?.token ?? "";

    // Rejects submission containing PII fields
    const piiRes = await handler(
      new Request("https://coursewise.test/api/reviews/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          courseCode: "SYN 301",
          instructor: "Dr. Alex Rivera",
          term: { season: "Winter", year: 2026 },
          ratings: { overall: 5, clarity: 5, workload: 3, assessment: 5 },
          comment: "Great course.",
          email: "http.student@ualberta.ca",
        }),
      }),
    );
    expect(piiRes.status).toBe(400);

    // Valid submission
    const submitRes = await handler(
      new Request("https://coursewise.test/api/reviews/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          courseCode: "SYN 301",
          instructor: "Dr. Alex Rivera",
          term: { season: "Winter", year: 2026 },
          ratings: { overall: 5, clarity: 5, workload: 3, assessment: 5 },
          comment: "Great course.",
        }),
      }),
    );
    expect(submitRes.status).toBe(201);
    const created = (await submitRes.json()) as { id: string; moderationStatus: string };
    expect(created.moderationStatus).toBe("pending");

    // Moderation endpoints reject unauthenticated / wrong token requests
    const unauth = await handler(
      new Request("https://coursewise.test/api/reviews/moderation/queue"),
    );
    expect(unauth.status).toBe(401);
    const wrongAuth = await handler(
      new Request("https://coursewise.test/api/reviews/moderation/queue", {
        headers: { Authorization: "Bearer wrong-token" },
      }),
    );
    expect(wrongAuth.status).toBe(403);

    // Moderator lists queue, approves review, and exports
    const queueRes = await handler(
      new Request("https://coursewise.test/api/reviews/moderation/queue", {
        headers: { Authorization: `Bearer ${TEST_MOD_TOKEN}` },
      }),
    );
    expect(queueRes.status).toBe(200);
    const queueJson = (await queueRes.json()) as { items: Array<{ review: CourseReview }> };
    expect(queueJson.items).toHaveLength(1);

    const decisionRes = await handler(
      new Request("https://coursewise.test/api/reviews/moderation/decision", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_MOD_TOKEN}`,
        },
        body: JSON.stringify({
          reviewId: created.id,
          action: "approved",
          moderatorId: "mod-alex",
        }),
      }),
    );
    expect(decisionRes.status).toBe(200);

    const exportRes = await handler(
      new Request("https://coursewise.test/api/reviews/moderation/export", {
        headers: { Authorization: `Bearer ${TEST_MOD_TOKEN}` },
      }),
    );
    expect(exportRes.status).toBe(200);
    const exported = (await exportRes.json()) as CourseReview[];
    expect(exported).toHaveLength(1);
    expect(validateAgainstJsonSchema(exported[0])).toBe(true);
  });

  test("Cloudflare Pages Function fails closed with empty env and works with D1 bindings", async () => {
    // Empty env -> fail closed
    const closedStatus = await pagesFunctionOnRequest({
      request: new Request("https://coursewise.test/api/reviews/status"),
      env: {},
    });
    expect(closedStatus.status).toBe(200);
    expect(await closedStatus.json()).toEqual({
      submissionsEnabled: false,
      allowedDomains: ["ualberta.ca"],
    });

    const closedPost = await pagesFunctionOnRequest({
      request: new Request("https://coursewise.test/api/reviews/verify/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "student@ualberta.ca",
          courseCode: "SYN 301",
          term: { season: "Fall", year: 2025 },
        }),
      }),
      env: {},
    });
    expect(closedPost.status).toBe(403);

    // Configured Cloudflare D1 store + mailer adapter
    const db = createTestDatabase();
    const sentPayloads: Array<{ to: string; text: string }> = [];
    const httpMailer = new HttpVerificationMailer({
      endpointUrl: "https://mailer.example.test/send",
      apiKey: "relay-key",
      fromAddress: "noreply@coursewise.example.org",
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { to: string; text: string };
        sentPayloads.push(body);
        return new Response("{}", { status: 200 });
      },
    });

    const cfHandler = createCloudflareReviewsHandler(
      {
        REVIEWS_SUBMISSIONS_ENABLED: "true",
        REVIEWS_ALLOWED_DOMAINS: "ualberta.ca",
        REVIEWS_HMAC_SECRET: TEST_SECRET,
        REVIEWS_MODERATOR_TOKEN: TEST_MOD_TOKEN,
        REVIEWS_DB: db,
      },
      {
        mailer: httpMailer,
      },
    );

    const verifyRes = await cfHandler(
      new Request("https://coursewise.test/api/reviews/verify/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "d1.student@ualberta.ca",
          courseCode: "SYN 301",
          term: { season: "Fall", year: 2025 },
        }),
      }),
    );
    expect(verifyRes.status).toBe(202);
    expect(sentPayloads).toHaveLength(1);
    expect(db.dump()).not.toContain("d1.student@ualberta.ca");

    const tokenMatch = /cwv_[A-Za-z0-9_-]+/.exec(sentPayloads[0]?.text ?? "");
    expect(tokenMatch).not.toBeNull();

    const submitRes = await cfHandler(
      new Request("https://coursewise.test/api/reviews/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: tokenMatch?.[0],
          courseCode: "SYN 301",
          instructor: "Dr. Alex Rivera",
          term: { season: "Fall", year: 2025 },
          ratings: { overall: 4, clarity: 4, workload: 3, assessment: 4 },
          comment: "D1-backed review works cleanly.",
        }),
      }),
    );
    expect(submitRes.status).toBe(201);
    expect(db.dump()).not.toContain("d1.student@ualberta.ca");
  });
});

describe("client IP extraction and X-Forwarded-For hardening (#56)", () => {
  test("ignores spoofable X-Forwarded-For by default and prefers meta.clientIp or cf-connecting-ip", () => {
    const reqWithXff = new Request("https://coursewise.test/api/reviews/verify/request", {
      headers: { "x-forwarded-for": "1.2.3.4, 198.51.100.7" },
    });
    expect(extractClientIp(reqWithXff)).toBe("unknown");

    const reqWithCf = new Request("https://coursewise.test/api/reviews/verify/request", {
      headers: {
        "cf-connecting-ip": " 198.51.100.8 ",
        "x-forwarded-for": "1.2.3.4",
      },
    });
    expect(extractClientIp(reqWithCf)).toBe("198.51.100.8");
    expect(extractClientIp(reqWithCf, { clientIp: "203.0.113.5" })).toBe("203.0.113.5");
  });

  test("uses rightmost untrusted hop when trustedProxy is explicitly configured", () => {
    const req = new Request("https://coursewise.test/api/reviews/verify/request", {
      headers: { "x-forwarded-for": "1.2.3.4, 198.51.100.7, 10.0.0.5" },
    });

    // Single trusted proxy (default hops = 1) selects rightmost entry.
    expect(extractClientIp(req, undefined, {})).toBe("10.0.0.5");
    expect(extractClientIp(req, undefined, { hops: 1 })).toBe("10.0.0.5");
    // Two trusted proxies selects second from right.
    expect(extractClientIp(req, undefined, { hops: 2 })).toBe("198.51.100.7");
    // Explicit trusted proxy IP list walks right-to-left skipping trusted proxies.
    expect(extractClientIp(req, undefined, { trustedIps: ["10.0.0.5"] })).toBe("198.51.100.7");
    expect(extractClientIp(req, undefined, { trustedIps: ["10.0.0.5", "198.51.100.7"] })).toBe(
      "1.2.3.4",
    );
    // An empty trustedIps list preserves trustedIps semantics (rightmost untrusted address) over hops.
    expect(extractClientIp(req, undefined, { trustedIps: [], hops: 2 })).toBe("10.0.0.5");
    // If all hops are trusted proxies, fall back to "unknown".
    expect(
      extractClientIp(req, undefined, { trustedIps: ["1.2.3.4", "198.51.100.7", "10.0.0.5"] }),
    ).toBe("unknown");
  });

  test("spoofing X-Forwarded-For does not bypass HTTP client rate limits", async () => {
    const { service } = createTestHarness({
      submissionsEnabled: true,
      rateLimit: { verifyPerClientLimit: 2, verifyPerEmailLimit: 10, windowMs: 60_000 },
    });
    const defaultHandler = createReviewsHandler(service);

    const makeRequest = (email: string, xff: string) =>
      defaultHandler(
        new Request("https://coursewise.test/api/reviews/verify/request", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": xff,
          },
          body: JSON.stringify({
            email,
            courseCode: "SYN 301",
            term: { season: "Fall", year: 2025 },
          }),
        }),
      );

    // Without trustedProxy, rotating X-Forwarded-For maps all requests to "unknown" and hits 429.
    expect((await makeRequest("s1@ualberta.ca", "198.51.100.1")).status).toBe(202);
    expect((await makeRequest("s2@ualberta.ca", "198.51.100.2")).status).toBe(202);
    expect((await makeRequest("s3@ualberta.ca", "198.51.100.3")).status).toBe(429);

    // With trustedProxy (hops: 1), rotating the spoofed leftmost entry still rate-limits the
    // real client IP appended by the trusted proxy.
    const proxiedHarness = createTestHarness({
      submissionsEnabled: true,
      rateLimit: { verifyPerClientLimit: 2, verifyPerEmailLimit: 10, windowMs: 60_000 },
    });
    const proxiedHandler = createReviewsHandler(proxiedHarness.service, {
      trustedProxy: { hops: 1 },
    });

    const makeProxiedRequest = (email: string, spoofedLeft: string) =>
      proxiedHandler(
        new Request("https://coursewise.test/api/reviews/verify/request", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": `${spoofedLeft}, 203.0.113.42`,
          },
          body: JSON.stringify({
            email,
            courseCode: "SYN 301",
            term: { season: "Fall", year: 2025 },
          }),
        }),
      );

    expect((await makeProxiedRequest("p1@ualberta.ca", "10.1.1.1")).status).toBe(202);
    expect((await makeProxiedRequest("p2@ualberta.ca", "10.1.1.2")).status).toBe(202);
    expect((await makeProxiedRequest("p3@ualberta.ca", "10.1.1.3")).status).toBe(429);
  });
});

describe("submitReview failure recovery (#57)", () => {
  test("rolls back dedupe hash if saveReview throws so student is not permanently locked out", async () => {
    const baseStore = new InMemoryReviewStore();
    let shouldFailSave = true;
    const flakyStore: typeof baseStore = Object.assign(
      Object.create(InMemoryReviewStore.prototype),
      {
        saveVerification: baseStore.saveVerification.bind(baseStore),
        getVerification: baseStore.getVerification.bind(baseStore),
        markVerificationUsed: baseStore.markVerificationUsed.bind(baseStore),
        hasDedupeHash: baseStore.hasDedupeHash.bind(baseStore),
        recordDedupeHash: baseStore.recordDedupeHash.bind(baseStore),
        deleteDedupeHash: baseStore.deleteDedupeHash.bind(baseStore),
        getReview: baseStore.getReview.bind(baseStore),
        listReviews: baseStore.listReviews.bind(baseStore),
        updateReview: baseStore.updateReview.bind(baseStore),
        async saveReview(record: Parameters<InMemoryReviewStore["saveReview"]>[0]) {
          if (shouldFailSave) {
            throw new Error("Transient storage outage");
          }
          return baseStore.saveReview(record);
        },
      },
    );

    const mailer = new MemoryVerificationMailer();
    const service = new ReviewsService({
      submissionsEnabled: true,
      allowedDomains: ["ualberta.ca"],
      hmacSecret: TEST_SECRET,
      store: flakyStore,
      rateLimiter: new InMemoryRateLimiter(),
      mailer,
    });

    const offering = { season: "Fall" as const, year: 2025 };
    const req1 = await service.requestVerification({
      email: "retry.student@ualberta.ca",
      courseCode: "SYN 301",
      term: offering,
    });
    expect(req1.ok).toBe(true);
    const token1 = mailer.sent[0]?.token ?? "";

    await expect(
      service.submitReview({
        token: token1,
        review: {
          courseCode: "SYN 301",
          instructor: "Dr. Alex Rivera",
          term: offering,
          ratings: { overall: 5, clarity: 4, workload: 3, assessment: 5 },
          comment: "First try hits transient storage error.",
        },
      }),
    ).rejects.toThrow("Transient storage outage");

    // Dedupe hash must have been rolled back.
    const expectedDedupe = await computeOfferingDedupeHash(
      TEST_SECRET,
      "retry.student@ualberta.ca",
      "SYN 301",
      offering,
    );
    expect(await baseStore.hasDedupeHash(expectedDedupe)).toBe(false);

    // Once storage recovers, student can request a new code and submit cleanly.
    shouldFailSave = false;
    const req2 = await service.requestVerification({
      email: "retry.student@ualberta.ca",
      courseCode: "SYN 301",
      term: offering,
    });
    expect(req2.ok).toBe(true);
    const token2 = mailer.sent[1]?.token ?? "";

    const retry = await service.submitReview({
      token: token2,
      review: {
        courseCode: "SYN 301",
        instructor: "Dr. Alex Rivera",
        term: offering,
        ratings: { overall: 5, clarity: 4, workload: 3, assessment: 5 },
        comment: "Retry succeeds after transient outage.",
      },
    });
    expect(retry.ok).toBe(true);
    expect(await baseStore.hasDedupeHash(expectedDedupe)).toBe(true);
  });
});
