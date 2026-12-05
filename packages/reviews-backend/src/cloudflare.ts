import type { ModerationStatus } from "@coursewise/core";
import { normalizeCourseCode } from "./crypto.ts";
import { createReviewsHandler } from "./http.ts";
import { HttpVerificationMailer } from "./mailer.ts";
import { InMemoryRateLimiter } from "./rate-limit.ts";
import { ReviewsService } from "./service.ts";
import type {
  RateLimiter,
  RateLimitResult,
  ReviewStore,
  StoredReviewRecord,
  VerificationChallenge,
  VerificationMailer,
} from "./types.ts";

/** Minimal structural subset of Cloudflare Workers KVNamespace (avoids runtime-specific packages). */
export interface CloudflareKvNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  list(options?: {
    prefix?: string;
    cursor?: string;
  }): Promise<{ keys: Array<{ name: string }>; list_complete: boolean; cursor?: string }>;
}

export interface CloudflareReviewsEnv {
  /**
   * Explicit ADR-0007 launch gate. Must be `"true"` to enable live verification and submission.
   * Anything else (including unset) keeps submissions disabled.
   */
  REVIEWS_SUBMISSIONS_ENABLED?: string;
  /** Comma-separated allowed institutional email domains. Defaults to `"ualberta.ca"`. */
  REVIEWS_ALLOWED_DOMAINS?: string;
  /** Secret (>= 16 chars) for HMAC-SHA256 offering deduplication and rate-limit key hashing. */
  REVIEWS_HMAC_SECRET?: string;
  /** Bearer token (>= 16 chars) required for moderation endpoints. */
  REVIEWS_MODERATOR_TOKEN?: string;
  /** Optional comma-separated CORS origin allowlist. */
  REVIEWS_ALLOWED_ORIGINS?: string;
  /** Email relay HTTP endpoint (e.g. Resend / Postmark / MailChannels relay). */
  REVIEWS_MAILER_URL?: string;
  /** Optional Bearer API key for the email relay. */
  REVIEWS_MAILER_API_KEY?: string;
  /** Sender address for verification emails. */
  REVIEWS_MAILER_FROM?: string;
  /** Optional Cloudflare KV namespace binding for persistent storage. */
  REVIEWS_KV?: CloudflareKvNamespace;
}

/** Fail-closed parser for the ADR-0007 feature flag. Only exact `"true"` enables submissions. */
export function parseReviewsEnabledFlag(raw: string | undefined): boolean {
  return raw?.trim() === "true";
}

export class CloudflareKvReviewStore implements ReviewStore {
  private readonly kv: CloudflareKvNamespace;

  constructor(kv: CloudflareKvNamespace) {
    this.kv = kv;
  }

  async saveVerification(challenge: VerificationChallenge): Promise<void> {
    const ttlSeconds = Math.max(60, Math.ceil((challenge.expiresAt - challenge.createdAt) / 1000));
    await this.kv.put(`verify:${challenge.tokenHash}`, JSON.stringify(challenge), {
      expirationTtl: ttlSeconds,
    });
  }

  async getVerification(tokenHash: string): Promise<VerificationChallenge | null> {
    const raw = await this.kv.get(`verify:${tokenHash}`);
    return raw ? (JSON.parse(raw) as VerificationChallenge) : null;
  }

  async markVerificationUsed(tokenHash: string, usedAt: number): Promise<boolean> {
    const current = await this.getVerification(tokenHash);
    if (!current || current.usedAt !== null) return false;
    const updated: VerificationChallenge = { ...current, usedAt };
    const remainingTtl = Math.max(60, Math.ceil((current.expiresAt - usedAt) / 1000));
    await this.kv.put(`verify:${tokenHash}`, JSON.stringify(updated), {
      expirationTtl: remainingTtl,
    });
    return true;
  }

  async hasDedupeHash(dedupeHash: string): Promise<boolean> {
    return (await this.kv.get(`dedupe:${dedupeHash}`)) !== null;
  }

  async recordDedupeHash(dedupeHash: string, createdAt: string): Promise<boolean> {
    if (await this.hasDedupeHash(dedupeHash)) return false;
    await this.kv.put(`dedupe:${dedupeHash}`, createdAt);
    return true;
  }

  async saveReview(record: StoredReviewRecord): Promise<void> {
    await this.kv.put(`review:${record.review.id}`, JSON.stringify(record));
  }

  async getReview(id: string): Promise<StoredReviewRecord | null> {
    const raw = await this.kv.get(`review:${id}`);
    return raw ? (JSON.parse(raw) as StoredReviewRecord) : null;
  }

  async listReviews(filter?: {
    status?: ModerationStatus;
    courseCode?: string;
  }): Promise<StoredReviewRecord[]> {
    const normalizedCourse = filter?.courseCode ? normalizeCourseCode(filter.courseCode) : null;
    const records: StoredReviewRecord[] = [];
    let cursor: string | undefined;

    do {
      const page = await this.kv.list({
        prefix: "review:",
        ...(cursor ? { cursor } : {}),
      });
      for (const key of page.keys) {
        const raw = await this.kv.get(key.name);
        if (!raw) continue;
        const record = JSON.parse(raw) as StoredReviewRecord;
        if (filter?.status && record.review.moderationStatus !== filter.status) continue;
        if (
          normalizedCourse &&
          normalizeCourseCode(record.review.courseCode) !== normalizedCourse
        ) {
          continue;
        }
        records.push(record);
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);

    return records;
  }

  async updateReview(
    record: StoredReviewRecord,
    expected?: { status: ModerationStatus; updatedAt: string },
  ): Promise<boolean> {
    if (expected) {
      const current = await this.getReview(record.review.id);
      if (
        !current ||
        current.review.moderationStatus !== expected.status ||
        current.updatedAt !== expected.updatedAt
      ) {
        return false;
      }
    }
    await this.kv.put(`review:${record.review.id}`, JSON.stringify(record));
    return true;
  }
}

export class CloudflareKvRateLimiter implements RateLimiter {
  private readonly kv: CloudflareKvNamespace;

  constructor(kv: CloudflareKvNamespace) {
    this.kv = kv;
  }

  async consume(
    key: string,
    limit: number,
    windowMs: number,
    now: number = Date.now(),
  ): Promise<RateLimitResult> {
    const kvKey = `ratelimit:${key}`;
    const raw = await this.kv.get(kvKey);
    const ttlSeconds = Math.max(60, Math.ceil(windowMs / 1000));

    if (raw) {
      const bucket = JSON.parse(raw) as { count: number; resetAt: number };
      if (now < bucket.resetAt) {
        if (bucket.count >= limit) {
          return {
            allowed: false,
            remaining: 0,
            resetAt: bucket.resetAt,
            retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
          };
        }
        const nextCount = bucket.count + 1;
        await this.kv.put(kvKey, JSON.stringify({ count: nextCount, resetAt: bucket.resetAt }), {
          expirationTtl: Math.max(60, Math.ceil((bucket.resetAt - now) / 1000)),
        });
        return {
          allowed: true,
          remaining: Math.max(0, limit - nextCount),
          resetAt: bucket.resetAt,
          retryAfterSeconds: 0,
        };
      }
    }

    const resetAt = now + windowMs;
    await this.kv.put(kvKey, JSON.stringify({ count: 1, resetAt }), { expirationTtl: ttlSeconds });
    return {
      allowed: true,
      remaining: Math.max(0, limit - 1),
      resetAt,
      retryAfterSeconds: 0,
    };
  }
}

class UnconfiguredMailer implements VerificationMailer {
  async sendVerificationToken(): Promise<void> {
    throw new Error("Verification mailer is not configured.");
  }
}

/**
 * Builds a Cloudflare Pages Function / Worker request handler from environment bindings.
 * Fails closed when `REVIEWS_SUBMISSIONS_ENABLED !== "true"` or required secrets are missing.
 */
export function createCloudflareReviewsHandler(
  env: CloudflareReviewsEnv,
  overrides: {
    store?: ReviewStore;
    rateLimiter?: RateLimiter;
    mailer?: VerificationMailer;
    basePath?: string;
  } = {},
): (request: Request) => Promise<Response> {
  const submissionsEnabled = parseReviewsEnabledFlag(env.REVIEWS_SUBMISSIONS_ENABLED);
  const allowedDomains = (env.REVIEWS_ALLOWED_DOMAINS ?? "ualberta.ca")
    .split(",")
    .map((d) => d.trim())
    .filter(Boolean);

  // If submissions are disabled and no KV/secret is configured yet, still serve GET /status
  // and fail-closed 403 on write endpoints without crashing the Pages Function.
  const allowedOrigins = env.REVIEWS_ALLOWED_ORIGINS
    ? env.REVIEWS_ALLOWED_ORIGINS.split(",")
        .map((origin) => origin.trim())
        .filter(Boolean)
    : undefined;

  const store =
    overrides.store ?? (env.REVIEWS_KV ? new CloudflareKvReviewStore(env.REVIEWS_KV) : null);
  const hmacSecret = env.REVIEWS_HMAC_SECRET?.trim();

  if (!store || !hmacSecret || hmacSecret.length < 16) {
    return async (request: Request): Promise<Response> => {
      const url = new URL(request.url);
      const basePath = (overrides.basePath ?? "/api/reviews").replace(/\/+$/, "");
      const route = url.pathname.startsWith(basePath)
        ? url.pathname.slice(basePath.length).replace(/\/+$/, "") || "/"
        : "";
      const headers: Record<string, string> = {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      };
      const origin = request.headers.get("origin");
      if (origin && allowedOrigins?.includes(origin)) {
        headers["Access-Control-Allow-Origin"] = origin;
        headers.Vary = "Origin";
      }
      if (request.method === "OPTIONS") {
        headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
        headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization";
        return new Response(null, { status: 204, headers });
      }
      if (route === "/status" && request.method === "GET") {
        return new Response(JSON.stringify({ submissionsEnabled: false, allowedDomains }), {
          status: 200,
          headers,
        });
      }
      return new Response(
        JSON.stringify({
          error: {
            code: "SUBMISSIONS_DISABLED",
            status: 403,
            message:
              "Live student review submissions are currently closed pending legal, privacy, and moderation sign-off.",
          },
        }),
        { status: 403, headers },
      );
    };
  }

  const rateLimiter =
    overrides.rateLimiter ??
    (env.REVIEWS_KV ? new CloudflareKvRateLimiter(env.REVIEWS_KV) : new InMemoryRateLimiter());

  const mailerUrl = env.REVIEWS_MAILER_URL?.trim();
  const mailerFrom = env.REVIEWS_MAILER_FROM?.trim();
  const hasMailer = Boolean(overrides.mailer || (mailerUrl && mailerFrom));
  const mailer =
    overrides.mailer ??
    (mailerUrl && mailerFrom
      ? new HttpVerificationMailer({
          endpointUrl: mailerUrl,
          fromAddress: mailerFrom,
          ...(env.REVIEWS_MAILER_API_KEY ? { apiKey: env.REVIEWS_MAILER_API_KEY } : {}),
        })
      : new UnconfiguredMailer());

  const service = new ReviewsService({
    submissionsEnabled: submissionsEnabled && hasMailer,
    allowedDomains,
    hmacSecret,
    store,
    rateLimiter,
    mailer,
  });

  return createReviewsHandler(service, {
    ...(overrides.basePath ? { basePath: overrides.basePath } : {}),
    ...(env.REVIEWS_MODERATOR_TOKEN ? { moderatorApiToken: env.REVIEWS_MODERATOR_TOKEN } : {}),
    ...(allowedOrigins ? { allowedOrigins } : {}),
  });
}
