import {
  type CourseReview,
  type ModerationStatus,
  REVIEW_MIN_YEAR,
  reviewTermSeasons,
  type Term,
  termOrder,
  toApprovedPublicReview,
  validateCourseReview,
  validateReviewSubmission,
} from "@coursewise/core";
import {
  computeOfferingDedupeHash,
  computeRateLimitKeyHash,
  generateOpaqueToken,
  generateReviewId,
  normalizeCourseCode,
  sha256Hex,
} from "./crypto.ts";
import { normalizeAllowedDomains, parseInstitutionalEmail } from "./email.ts";
import {
  type AbuseCheck,
  type ModerationAuditEntry,
  type RateLimiter,
  type RateLimitPolicy,
  type RejectionReasonCode,
  type ReviewStore,
  type ReviewsServiceConfig,
  rejectionReasonCodes,
  type ServiceResult,
  type StoredReviewRecord,
  type VerificationMailer,
} from "./types.ts";

const DEFAULT_VERIFICATION_TTL_MS = 15 * 60 * 1000;

const DEFAULT_RATE_LIMIT: RateLimitPolicy = {
  verifyPerClientLimit: 5,
  verifyPerEmailLimit: 3,
  submitPerClientLimit: 10,
  windowMs: 15 * 60 * 1000,
};

const validSeasons = new Set<string>(reviewTermSeasons);
const validReasonCodes = new Set<string>(rejectionReasonCodes);

export interface RequestVerificationInput {
  email: unknown;
  courseCode: unknown;
  term: unknown;
  clientKey?: string;
  challengeToken?: string;
}

export interface RequestVerificationOutput {
  expiresInMinutes: number;
  courseCode: string;
  term: Term;
}

export interface SubmitReviewInput {
  token: unknown;
  review: unknown;
  clientKey?: string;
  challengeToken?: string;
}

export interface SubmitReviewOutput {
  id: string;
  moderationStatus: "pending";
}

export interface ModerateReviewInput {
  reviewId: unknown;
  action: unknown;
  moderatorId: unknown;
  reasonCode?: unknown;
  note?: unknown;
}

export interface ReviewsStatusOutput {
  submissionsEnabled: boolean;
  allowedDomains: string[];
}

function validateCourseAndTerm(
  rawCourseCode: unknown,
  rawTerm: unknown,
): { ok: true; courseCode: string; term: Term } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const courseCode = typeof rawCourseCode === "string" ? normalizeCourseCode(rawCourseCode) : "";
  if (!courseCode) {
    errors.push("courseCode must be a non-empty string.");
  }

  let term: Term | null = null;
  if (typeof rawTerm !== "object" || rawTerm === null || Array.isArray(rawTerm)) {
    errors.push("term must be an object with season and year.");
  } else {
    const obj = rawTerm as Record<string, unknown>;
    const extraKeys = Object.keys(obj).filter((k) => k !== "season" && k !== "year");
    if (extraKeys.length > 0) {
      errors.push(`term contains unexpected field(s): ${extraKeys.join(", ")}.`);
    }
    const seasonOk = typeof obj.season === "string" && validSeasons.has(obj.season);
    if (!seasonOk) {
      errors.push(`term.season must be one of: ${reviewTermSeasons.join(", ")}.`);
    }
    const yearOk =
      typeof obj.year === "number" && Number.isInteger(obj.year) && obj.year >= REVIEW_MIN_YEAR;
    if (!yearOk) {
      errors.push(`term.year must be an integer >= ${REVIEW_MIN_YEAR}.`);
    }
    if (seasonOk && yearOk && extraKeys.length === 0) {
      term = { season: obj.season as Term["season"], year: obj.year as number };
    }
  }

  if (errors.length > 0 || !term) {
    return { ok: false, errors };
  }
  return { ok: true, courseCode, term };
}

export class ReviewsService {
  private readonly submissionsEnabled: boolean;
  private readonly allowedDomains: string[];
  private readonly hmacSecret: string;
  private readonly verificationTtlMs: number;
  private readonly rateLimit: RateLimitPolicy;
  private readonly abuseCheck: AbuseCheck | undefined;
  private readonly now: () => number;
  private readonly store: ReviewStore;
  private readonly rateLimiter: RateLimiter;
  private readonly mailer: VerificationMailer;

  constructor(config: ReviewsServiceConfig) {
    if (!config.hmacSecret || config.hmacSecret.length < 16) {
      throw new Error("ReviewsService requires an hmacSecret of at least 16 characters.");
    }
    this.submissionsEnabled = config.submissionsEnabled === true;
    this.allowedDomains = normalizeAllowedDomains(config.allowedDomains);
    if (this.allowedDomains.length === 0) {
      throw new Error("ReviewsService requires at least one valid allowed institutional domain.");
    }
    this.hmacSecret = config.hmacSecret;
    this.verificationTtlMs = config.verificationTtlMs ?? DEFAULT_VERIFICATION_TTL_MS;
    this.rateLimit = {
      ...DEFAULT_RATE_LIMIT,
      ...config.rateLimit,
    };
    this.abuseCheck = config.abuseCheck;
    this.now = config.now ?? (() => Date.now());
    this.store = config.store;
    this.rateLimiter = config.rateLimiter;
    this.mailer = config.mailer;
  }

  isSubmissionsEnabled(): boolean {
    return this.submissionsEnabled;
  }

  getStatus(): ReviewsStatusOutput {
    return {
      submissionsEnabled: this.submissionsEnabled,
      allowedDomains: [...this.allowedDomains],
    };
  }

  async requestVerification(
    input: RequestVerificationInput,
  ): Promise<ServiceResult<RequestVerificationOutput>> {
    if (!this.submissionsEnabled) {
      return {
        ok: false,
        error: {
          code: "SUBMISSIONS_DISABLED",
          status: 403,
          message:
            "Live student review submissions are currently closed pending legal, privacy, and moderation sign-off.",
        },
      };
    }

    const parsedEmail = parseInstitutionalEmail(input.email, this.allowedDomains);
    if (!parsedEmail.ok) {
      if (parsedEmail.reason === "disallowed_domain") {
        const domainHint = this.allowedDomains.map((d) => `@${d}`).join(", ");
        return {
          ok: false,
          error: {
            code: "DISALLOWED_EMAIL_DOMAIN",
            status: 400,
            message: `Please use a supported institutional email address (${domainHint}).`,
          },
        };
      }
      return {
        ok: false,
        error: {
          code: "INVALID_EMAIL",
          status: 400,
          message: "Please enter a valid institutional email address.",
        },
      };
    }

    const offering = validateCourseAndTerm(input.courseCode, input.term);
    if (!offering.ok) {
      return {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          status: 400,
          message: "Invalid course or term.",
          details: offering.errors,
        },
      };
    }

    const timestamp = this.now();
    const clientKeyHash = await computeRateLimitKeyHash(
      this.hmacSecret,
      "verify:client",
      input.clientKey || "anonymous",
    );
    const clientLimit = await this.rateLimiter.consume(
      clientKeyHash,
      this.rateLimit.verifyPerClientLimit,
      this.rateLimit.windowMs,
      timestamp,
    );
    if (!clientLimit.allowed) {
      return {
        ok: false,
        error: {
          code: "RATE_LIMITED",
          status: 429,
          message: "Too many verification requests. Please wait before trying again.",
          retryAfterSeconds: clientLimit.retryAfterSeconds,
        },
      };
    }

    // Hash the canonical email before touching the rate limiter so plaintext emails are never
    // stored and `+tag` / dot-alias variants share the same quota.
    const emailLimitKey = await computeRateLimitKeyHash(
      this.hmacSecret,
      "verify:email",
      parsedEmail.canonical,
    );
    const emailLimit = await this.rateLimiter.consume(
      emailLimitKey,
      this.rateLimit.verifyPerEmailLimit,
      this.rateLimit.windowMs,
      timestamp,
    );
    if (!emailLimit.allowed) {
      return {
        ok: false,
        error: {
          code: "RATE_LIMITED",
          status: 429,
          message:
            "Too many verification codes requested for this email address. Please try again later.",
          retryAfterSeconds: emailLimit.retryAfterSeconds,
        },
      };
    }

    if (this.abuseCheck) {
      const check = await this.abuseCheck({
        action: "verify_request",
        clientKeyHash,
        courseCode: offering.courseCode,
        term: offering.term,
        ...(input.challengeToken ? { challengeToken: input.challengeToken } : {}),
      });
      if (!check.allowed) {
        return {
          ok: false,
          error: {
            code: "ABUSE_BLOCKED",
            status: 403,
            message: check.reason || "Verification request could not be completed.",
          },
        };
      }
    }

    const token = generateOpaqueToken();
    const tokenHash = await sha256Hex(token);
    const dedupeHash = await computeOfferingDedupeHash(
      this.hmacSecret,
      parsedEmail.canonical,
      offering.courseCode,
      offering.term,
    );
    const expiresInMinutes = Math.max(1, Math.round(this.verificationTtlMs / 60_000));

    // Persist challenge before delivery so the code is redeemable as soon as the email arrives.
    // Plaintext email is discarded after the send call; only hashes are persisted.
    await this.store.saveVerification({
      tokenHash,
      dedupeHash,
      courseCode: offering.courseCode,
      term: offering.term,
      createdAt: timestamp,
      expiresAt: timestamp + this.verificationTtlMs,
      usedAt: null,
    });

    try {
      await this.mailer.sendVerificationToken({
        to: parsedEmail.normalized,
        token,
        courseCode: offering.courseCode,
        term: offering.term,
        expiresInMinutes,
      });
    } catch {
      return {
        ok: false,
        error: {
          code: "MAIL_DELIVERY_FAILED",
          status: 502,
          message: "Could not send verification email right now. Please try again shortly.",
        },
      };
    }

    return {
      ok: true,
      data: {
        expiresInMinutes,
        courseCode: offering.courseCode,
        term: offering.term,
      },
    };
  }

  async submitReview(input: SubmitReviewInput): Promise<ServiceResult<SubmitReviewOutput>> {
    if (!this.submissionsEnabled) {
      return {
        ok: false,
        error: {
          code: "SUBMISSIONS_DISABLED",
          status: 403,
          message:
            "Live student review submissions are currently closed pending legal, privacy, and moderation sign-off.",
        },
      };
    }

    const timestamp = this.now();
    const clientKeyHash = await computeRateLimitKeyHash(
      this.hmacSecret,
      "submit:client",
      input.clientKey || "anonymous",
    );
    const clientLimit = await this.rateLimiter.consume(
      clientKeyHash,
      this.rateLimit.submitPerClientLimit,
      this.rateLimit.windowMs,
      timestamp,
    );
    if (!clientLimit.allowed) {
      return {
        ok: false,
        error: {
          code: "RATE_LIMITED",
          status: 429,
          message: "Too many review submission attempts. Please wait before trying again.",
          retryAfterSeconds: clientLimit.retryAfterSeconds,
        },
      };
    }

    const rawToken = typeof input.token === "string" ? input.token.trim() : "";
    if (!rawToken) {
      return {
        ok: false,
        error: {
          code: "INVALID_TOKEN",
          status: 401,
          message: "A valid one-time verification code is required.",
        },
      };
    }

    const validated = validateReviewSubmission(input.review);
    if (!validated.ok) {
      return {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          status: 400,
          message: "Review data did not pass validation.",
          details: validated.errors,
        },
      };
    }

    const normalizedCourseCode = normalizeCourseCode(validated.value.courseCode);

    if (this.abuseCheck) {
      const check = await this.abuseCheck({
        action: "submit_review",
        clientKeyHash,
        courseCode: normalizedCourseCode,
        term: validated.value.term,
        ...(input.challengeToken ? { challengeToken: input.challengeToken } : {}),
      });
      if (!check.allowed) {
        return {
          ok: false,
          error: {
            code: "ABUSE_BLOCKED",
            status: 403,
            message: check.reason || "Review submission could not be accepted.",
          },
        };
      }
    }

    const tokenHash = await sha256Hex(rawToken);
    const challenge = await this.store.getVerification(tokenHash);
    if (!challenge) {
      return {
        ok: false,
        error: {
          code: "INVALID_TOKEN",
          status: 401,
          message: "Verification code is invalid.",
        },
      };
    }
    if (challenge.usedAt !== null) {
      return {
        ok: false,
        error: {
          code: "TOKEN_USED",
          status: 401,
          message: "This verification code has already been used.",
        },
      };
    }
    if (timestamp >= challenge.expiresAt) {
      return {
        ok: false,
        error: {
          code: "EXPIRED_TOKEN",
          status: 401,
          message: "This verification code has expired. Please request a new code.",
        },
      };
    }

    if (
      challenge.courseCode !== normalizedCourseCode ||
      challenge.term.season !== validated.value.term.season ||
      challenge.term.year !== validated.value.term.year
    ) {
      return {
        ok: false,
        error: {
          code: "TOKEN_SCOPE_MISMATCH",
          status: 400,
          message: "Verification code does not match the submitted course and term.",
        },
      };
    }

    // Construct and validate the review BEFORE mutating store state (token consumption / dedupe)
    // so validation failures never burn the token or permanently lock out the student.
    const review: CourseReview = {
      id: generateReviewId(),
      courseCode: normalizedCourseCode,
      instructor: validated.value.instructor,
      term: validated.value.term,
      ratings: validated.value.ratings,
      comment: validated.value.comment,
      moderationStatus: "pending",
    };

    const schemaCheck = validateCourseReview(review);
    if (!schemaCheck.ok) {
      return {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          status: 400,
          message: "Constructed review failed schema validation.",
          details: schemaCheck.errors,
        },
      };
    }

    // Consume token atomically to prevent concurrent replay.
    const consumed = await this.store.markVerificationUsed(tokenHash, timestamp);
    if (!consumed) {
      return {
        ok: false,
        error: {
          code: "TOKEN_USED",
          status: 401,
          message: "This verification code has already been used.",
        },
      };
    }

    const isoNow = new Date(timestamp).toISOString();
    const recordedDedupe = await this.store.recordDedupeHash(challenge.dedupeHash, isoNow);
    if (!recordedDedupe) {
      return {
        ok: false,
        error: {
          code: "DUPLICATE_REVIEW",
          status: 409,
          message: "A review for this course and term has already been submitted for your account.",
        },
      };
    }

    const record: StoredReviewRecord = {
      review: schemaCheck.value,
      submittedAt: isoNow,
      updatedAt: isoNow,
      history: [],
    };
    try {
      await this.store.saveReview(record);
    } catch (err) {
      // Roll back the newly recorded dedupe hash so transient storage failures do not
      // permanently lock the student out of retrying with a new verification code.
      if (this.store.deleteDedupeHash) {
        try {
          await this.store.deleteDedupeHash(challenge.dedupeHash);
        } catch {
          // Best-effort rollback; surface the original saveReview error.
        }
      }
      throw err;
    }

    return {
      ok: true,
      data: {
        id: review.id,
        moderationStatus: "pending",
      },
    };
  }

  async listModerationQueue(filter?: {
    status?: ModerationStatus;
    courseCode?: string;
  }): Promise<StoredReviewRecord[]> {
    const records = await this.store.listReviews(filter);
    return records.toSorted((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  }

  async moderateReview(input: ModerateReviewInput): Promise<ServiceResult<StoredReviewRecord>> {
    const errors: string[] = [];
    const reviewId = typeof input.reviewId === "string" ? input.reviewId.trim() : "";
    if (!reviewId) errors.push("reviewId must be a non-empty string.");

    const action = input.action === "approved" || input.action === "rejected" ? input.action : null;
    if (!action) errors.push('action must be "approved" or "rejected".');

    const moderatorId = typeof input.moderatorId === "string" ? input.moderatorId.trim() : "";
    if (!moderatorId) errors.push("moderatorId must be a non-empty string.");

    let reasonCode: RejectionReasonCode | undefined;
    if (action === "rejected") {
      if (typeof input.reasonCode === "string" && validReasonCodes.has(input.reasonCode)) {
        reasonCode = input.reasonCode as RejectionReasonCode;
      } else {
        errors.push(`reasonCode is required for rejections (${rejectionReasonCodes.join(", ")}).`);
      }
    } else if (input.reasonCode !== undefined && input.reasonCode !== null) {
      errors.push("reasonCode is only permitted when rejecting a review.");
    }

    let note: string | undefined;
    if (input.note !== undefined && input.note !== null) {
      if (typeof input.note !== "string" || input.note.trim().length > 500) {
        errors.push("note must be a string of at most 500 characters.");
      } else if (input.note.trim().length > 0) {
        note = input.note.trim();
      }
    }

    if (errors.length > 0 || !action) {
      return {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          status: 400,
          message: "Invalid moderation decision.",
          details: errors,
        },
      };
    }

    const existing = await this.store.getReview(reviewId);
    if (!existing) {
      return {
        ok: false,
        error: {
          code: "NOT_FOUND",
          status: 404,
          message: `Review "${reviewId}" was not found.`,
        },
      };
    }

    const currentStatus = existing.review.moderationStatus;
    const validTransition =
      (currentStatus === "pending" && (action === "approved" || action === "rejected")) ||
      // Allow 48-hour takedown of an already published review.
      (currentStatus === "approved" && action === "rejected");

    if (!validTransition) {
      return {
        ok: false,
        error: {
          code: "INVALID_TRANSITION",
          status: 409,
          message: `Cannot transition review from "${currentStatus}" to "${action}".`,
        },
      };
    }

    const decidedAt = new Date(this.now()).toISOString();
    const auditEntry: ModerationAuditEntry = {
      action,
      moderatorId,
      decidedAt,
      ...(reasonCode ? { reasonCode } : {}),
      ...(note ? { note } : {}),
    };

    const updated: StoredReviewRecord = {
      review: {
        ...existing.review,
        moderationStatus: action,
      },
      submittedAt: existing.submittedAt,
      updatedAt: decidedAt,
      history: [...existing.history, auditEntry],
    };

    const applied = await this.store.updateReview(updated, {
      status: currentStatus,
      updatedAt: existing.updatedAt,
    });
    if (!applied) {
      return {
        ok: false,
        error: {
          code: "INVALID_TRANSITION",
          status: 409,
          message: `Review "${reviewId}" was modified concurrently; please reload and retry.`,
        },
      };
    }
    return { ok: true, data: updated };
  }

  /**
   * Exports strictly `approved` reviews projected to the exact `review.schema.json` shape
   * (`additionalProperties: false`, zero PII, zero moderation metadata).
   */
  async exportApprovedReviews(): Promise<CourseReview[]> {
    const approvedRecords = await this.store.listReviews({ status: "approved" });
    const exported: CourseReview[] = [];
    for (const record of approvedRecords) {
      const clean = toApprovedPublicReview(record.review);
      if (clean) exported.push(clean);
    }
    return exported.toSorted(
      (a, b) =>
        a.courseCode.localeCompare(b.courseCode) ||
        termOrder(b.term) - termOrder(a.term) ||
        a.id.localeCompare(b.id),
    );
  }
}
