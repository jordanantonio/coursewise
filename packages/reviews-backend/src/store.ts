import type { ModerationStatus } from "@coursewise/core";
import { normalizeCourseCode } from "./crypto.ts";
import type { ReviewStore, StoredReviewRecord, VerificationChallenge } from "./types.ts";

/**
 * In-memory ReviewStore for unit tests and local previews.
 * Clones stored records on read/write so callers cannot mutate internal state by reference.
 */
export class InMemoryReviewStore implements ReviewStore {
  private readonly verifications = new Map<string, VerificationChallenge>();
  private readonly dedupeHashes = new Map<string, string>();
  private readonly reviews = new Map<string, StoredReviewRecord>();

  async saveVerification(challenge: VerificationChallenge): Promise<void> {
    this.verifications.set(challenge.tokenHash, structuredClone(challenge));
  }

  async getVerification(tokenHash: string): Promise<VerificationChallenge | null> {
    const found = this.verifications.get(tokenHash);
    return found ? structuredClone(found) : null;
  }

  async markVerificationUsed(tokenHash: string, usedAt: number): Promise<boolean> {
    const found = this.verifications.get(tokenHash);
    if (!found || found.usedAt !== null) return false;
    found.usedAt = usedAt;
    return true;
  }

  async hasDedupeHash(dedupeHash: string): Promise<boolean> {
    return this.dedupeHashes.has(dedupeHash);
  }

  async recordDedupeHash(dedupeHash: string, createdAt: string): Promise<boolean> {
    if (this.dedupeHashes.has(dedupeHash)) return false;
    this.dedupeHashes.set(dedupeHash, createdAt);
    return true;
  }

  async deleteDedupeHash(dedupeHash: string): Promise<void> {
    this.dedupeHashes.delete(dedupeHash);
  }

  async saveReview(record: StoredReviewRecord): Promise<void> {
    this.reviews.set(record.review.id, structuredClone(record));
  }

  async getReview(id: string): Promise<StoredReviewRecord | null> {
    const found = this.reviews.get(id);
    return found ? structuredClone(found) : null;
  }

  async listReviews(filter?: {
    status?: ModerationStatus;
    courseCode?: string;
  }): Promise<StoredReviewRecord[]> {
    const normalizedCourse = filter?.courseCode ? normalizeCourseCode(filter.courseCode) : null;
    const results: StoredReviewRecord[] = [];
    for (const record of this.reviews.values()) {
      if (filter?.status && record.review.moderationStatus !== filter.status) continue;
      if (normalizedCourse && normalizeCourseCode(record.review.courseCode) !== normalizedCourse) {
        continue;
      }
      results.push(structuredClone(record));
    }
    return results;
  }

  async updateReview(
    record: StoredReviewRecord,
    expected?: { status: ModerationStatus; updatedAt: string },
  ): Promise<boolean> {
    const current = this.reviews.get(record.review.id);
    if (!current) {
      throw new Error(`Cannot update missing review: ${record.review.id}`);
    }
    if (
      expected &&
      (current.review.moderationStatus !== expected.status ||
        current.updatedAt !== expected.updatedAt)
    ) {
      return false;
    }
    this.reviews.set(record.review.id, structuredClone(record));
    return true;
  }

  /** Test helper to inspect raw stored keys without exposing internals in production interfaces. */
  snapshotRawStrings(): string {
    return JSON.stringify({
      verifications: [...this.verifications.entries()],
      dedupeHashes: [...this.dedupeHashes.entries()],
      reviews: [...this.reviews.entries()],
    });
  }
}
