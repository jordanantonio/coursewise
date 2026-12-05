import type { CourseReview, ModerationStatus, Term } from "@coursewise/core";

export const rejectionReasonCodes = [
  "personal-attack",
  "pii",
  "defamation",
  "integrity",
  "off-topic",
  "spam",
  "self-identifying",
  "factual-error",
  "other",
] as const;

export type RejectionReasonCode = (typeof rejectionReasonCodes)[number];

export interface ModerationAuditEntry {
  action: "approved" | "rejected";
  moderatorId: string;
  decidedAt: string;
  reasonCode?: RejectionReasonCode;
  note?: string;
}

/**
 * Private server-side moderation record. Never contains submitter email, student ID,
 * IP address, or deduplication hash. Only `review` (projected through `toApprovedPublicReview`)
 * may ever be exported to public bundles.
 */
export interface StoredReviewRecord {
  review: CourseReview;
  submittedAt: string;
  updatedAt: string;
  history: ModerationAuditEntry[];
}

/**
 * Ephemeral verification challenge stored between requesting a code and submitting a review.
 * Stores only hashes — never the plaintext email address or raw verification token.
 */
export interface VerificationChallenge {
  tokenHash: string;
  dedupeHash: string;
  courseCode: string;
  term: Term;
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
}

export interface ReviewStore {
  saveVerification(challenge: VerificationChallenge): Promise<void>;
  getVerification(tokenHash: string): Promise<VerificationChallenge | null>;
  /**
   * Atomically marks a verification challenge as used.
   * Returns `true` if transitioned from unused to used, or `false` if already used/missing.
   */
  markVerificationUsed(tokenHash: string, usedAt: number): Promise<boolean>;
  hasDedupeHash(dedupeHash: string): Promise<boolean>;
  /**
   * Atomically records a per-offering deduplication hash.
   * Returns `true` if newly recorded, or `false` if the hash already existed.
   */
  recordDedupeHash(dedupeHash: string, createdAt: string): Promise<boolean>;
  /**
   * Optional rollback hook to remove a newly recorded deduplication hash if persisting
   * the review fails, preventing permanent student lockout after transient storage errors.
   *
   * Safety contract: `submitReview` invokes this hook whenever `saveReview` rejects, so
   * stores that implement `deleteDedupeHash` must ensure either that a rejected `saveReview`
   * guarantees no review record was committed, or that rollback only removes the hash after
   * confirming the review record is absent. Otherwise, deleting the hash after a committed
   * write could allow a duplicate review for the same offering.
   */
  deleteDedupeHash?(dedupeHash: string): Promise<void>;
  /**
   * Persists a newly submitted review record.
   *
   * Stores that also implement `deleteDedupeHash` must ensure that a rejected `saveReview`
   * leaves no review record committed, or that rollback only runs after confirming the record
   * is absent.
   */
  saveReview(record: StoredReviewRecord): Promise<void>;
  getReview(id: string): Promise<StoredReviewRecord | null>;
  listReviews(filter?: {
    status?: ModerationStatus;
    courseCode?: string;
  }): Promise<StoredReviewRecord[]>;
  /**
   * Conditionally updates a stored review. When `expected` is provided, the update succeeds only
   * if the stored record still matches `expected.status` and `expected.updatedAt`, returning
   * `false` on concurrent modification.
   */
  updateReview(
    record: StoredReviewRecord,
    expected?: { status: ModerationStatus; updatedAt: string },
  ): Promise<boolean>;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  consume(key: string, limit: number, windowMs: number, now?: number): Promise<RateLimitResult>;
}

export interface VerificationEmailParams {
  /** Institutional recipient address, used solely for delivery and discarded immediately after. */
  to: string;
  token: string;
  courseCode: string;
  term: Term;
  expiresInMinutes: number;
}

export interface VerificationMailer {
  sendVerificationToken(params: VerificationEmailParams): Promise<void>;
}

export interface AbuseCheckContext {
  action: "verify_request" | "submit_review";
  clientKeyHash: string;
  courseCode: string;
  term: Term;
  challengeToken?: string;
}

export type AbuseCheckResult = { allowed: true } | { allowed: false; reason: string };

export type AbuseCheck = (context: AbuseCheckContext) => Promise<AbuseCheckResult>;

export interface RateLimitPolicy {
  verifyPerClientLimit: number;
  verifyPerEmailLimit: number;
  submitPerClientLimit: number;
  windowMs: number;
}

export interface ReviewsServiceConfig {
  /**
   * Explicit ADR-0007 launch gate. Must be explicitly set to `true` only after human
   * maintainers sign off on the legal/privacy and moderation checklists. Defaults to `false`.
   */
  submissionsEnabled?: boolean;
  /** Allowed institutional email domains (exact lowercase match, e.g. `["ualberta.ca"]`). */
  allowedDomains: readonly string[];
  /** Server-side HMAC secret used for one-way per-offering deduplication and key hashing. */
  hmacSecret: string;
  /** Verification token lifetime in milliseconds. Defaults to 15 minutes. */
  verificationTtlMs?: number;
  /** Rate limit thresholds. */
  rateLimit?: Partial<RateLimitPolicy>;
  /** Optional hook for Turnstile, brigading detection, or custom abuse checks. */
  abuseCheck?: AbuseCheck;
  /** Clock override for deterministic testing. */
  now?: () => number;
  store: ReviewStore;
  rateLimiter: RateLimiter;
  mailer: VerificationMailer;
}

export type ServiceErrorCode =
  | "SUBMISSIONS_DISABLED"
  | "INVALID_EMAIL"
  | "DISALLOWED_EMAIL_DOMAIN"
  | "VALIDATION_ERROR"
  | "RATE_LIMITED"
  | "ABUSE_BLOCKED"
  | "INVALID_TOKEN"
  | "EXPIRED_TOKEN"
  | "TOKEN_USED"
  | "TOKEN_SCOPE_MISMATCH"
  | "DUPLICATE_REVIEW"
  | "NOT_FOUND"
  | "INVALID_TRANSITION"
  | "MAIL_DELIVERY_FAILED";

export interface ServiceError {
  code: ServiceErrorCode;
  status: number;
  message: string;
  details?: string[];
  retryAfterSeconds?: number;
}

export type ServiceResult<T> = { ok: true; data: T } | { ok: false; error: ServiceError };
