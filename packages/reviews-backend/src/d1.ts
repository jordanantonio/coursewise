import type { ModerationStatus } from "@coursewise/core";
import { normalizeCourseCode } from "./crypto.ts";
import type {
  RateLimiter,
  ReviewStore,
  StoredReviewRecord,
  VerificationChallenge,
} from "./types.ts";

interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}

export interface CloudflareD1Database {
  prepare(sql: string): Statement;
}

export class D1ReviewStore implements ReviewStore {
  constructor(private readonly db: CloudflareD1Database) {}

  async saveVerification(challenge: VerificationChallenge) {
    await this.db
      .prepare("INSERT INTO verifications(token_hash, challenge) VALUES (?, ?)")
      .bind(challenge.tokenHash, JSON.stringify(challenge))
      .run();
  }

  async getVerification(hash: string): Promise<VerificationChallenge | null> {
    const row = await this.db
      .prepare("SELECT challenge FROM verifications WHERE token_hash = ?")
      .bind(hash)
      .first<{ challenge: string }>();
    return row && JSON.parse(row.challenge);
  }

  async markVerificationUsed(hash: string, usedAt: number) {
    const result = await this.db
      .prepare(`UPDATE verifications SET challenge = json_set(challenge, '$.usedAt', ?)
      WHERE token_hash = ? AND expires_at > ? AND json_extract(challenge, '$.usedAt') IS NULL`)
      .bind(usedAt, hash, usedAt)
      .run();
    return result.meta.changes === 1;
  }

  async hasDedupeHash(hash: string) {
    return (
      (await this.db.prepare("SELECT 1 FROM offering_claims WHERE hash = ?").bind(hash).first()) !==
      null
    );
  }

  async recordDedupeHash(hash: string, createdAt: string) {
    const result = await this.db
      .prepare("INSERT INTO offering_claims VALUES (?, ?) ON CONFLICT(hash) DO NOTHING")
      .bind(hash, createdAt)
      .run();
    return result.meta.changes === 1;
  }

  async saveReview(record: StoredReviewRecord) {
    await this.db
      .prepare("INSERT OR REPLACE INTO reviews(id, record, course) VALUES (?, ?, ?)")
      .bind(record.review.id, JSON.stringify(record), normalizeCourseCode(record.review.courseCode))
      .run();
  }

  async getReview(id: string): Promise<StoredReviewRecord | null> {
    const row = await this.db
      .prepare("SELECT record FROM reviews WHERE id = ?")
      .bind(id)
      .first<{ record: string }>();
    return row && JSON.parse(row.record);
  }

  async listReviews(filter?: {
    status?: ModerationStatus;
    courseCode?: string;
  }): Promise<StoredReviewRecord[]> {
    const rows = await this.db
      .prepare(`SELECT record FROM reviews WHERE
      (?1 IS NULL OR json_extract(record, '$.review.moderationStatus') = ?1)
      AND (?2 IS NULL OR course = ?2)`)
      .bind(
        filter?.status ?? null,
        filter?.courseCode ? normalizeCourseCode(filter.courseCode) : null,
      )
      .all<{ record: string }>();
    return rows.results.map((row) => JSON.parse(row.record));
  }

  async updateReview(
    record: StoredReviewRecord,
    expected?: { status: ModerationStatus; updatedAt: string },
  ) {
    if (!expected) {
      await this.saveReview(record);
      return true;
    }
    const result = await this.db
      .prepare(`UPDATE reviews SET record = ?, course = ? WHERE id = ?
      AND json_extract(record, '$.review.moderationStatus') = ? AND json_extract(record, '$.updatedAt') = ?`)
      .bind(
        JSON.stringify(record),
        normalizeCourseCode(record.review.courseCode),
        record.review.id,
        expected.status,
        expected.updatedAt,
      )
      .run();
    return result.meta.changes === 1;
  }
}

export class D1RateLimiter implements RateLimiter {
  constructor(private readonly db: CloudflareD1Database) {}

  async consume(key: string, limit: number, windowMs: number, now = Date.now()) {
    const bucket = await this.db
      .prepare(`INSERT INTO rate_limits(key, count, started_at, reset_at) VALUES (?, 1, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        count = CASE WHEN reset_at <= excluded.started_at THEN 1 ELSE count + 1 END,
        started_at = CASE WHEN reset_at <= excluded.started_at THEN excluded.started_at ELSE started_at END,
        reset_at = CASE WHEN reset_at <= excluded.started_at THEN excluded.reset_at ELSE reset_at END
      RETURNING count, reset_at`)
      .bind(key, now, now + windowMs)
      .first<{ count: number; reset_at: number }>();
    if (!bucket) throw new Error("Missing rate limit result");
    const allowed = bucket.count <= limit;
    return {
      allowed,
      remaining: Math.max(0, limit - bucket.count),
      resetAt: bucket.reset_at,
      retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((bucket.reset_at - now) / 1000)),
    };
  }
}
