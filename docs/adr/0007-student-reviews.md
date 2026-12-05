# Student reviews are ratings-first, anonymous, pre-moderated, and gated on legal sign-off

Roadmap step 6 adds verified student course reviews tied to a course, instructor, and term. Per [ROADMAP.md](../../ROADMAP.md), live student review collection launches only after a moderation policy and a legal and privacy review are in place.

## Decision

- **Separate JSON Schema as source of truth.** `packages/core/schema/review.schema.json` defines `CourseReview` and `ReviewRatings`. TypeScript types are generated into `packages/core/src/review.generated.ts` via `pnpm gen:types` and checked for staleness in CI, matching [ADR-0002](0002-json-schema-source-of-truth.md).
- **Structurally anonymous public records.** `review.schema.json` uses `additionalProperties: false` and permits no reviewer-identifying fields (no name, email, student ID, IP address, or account handle). Reviewer verification (for example, confirming an institutional email domain such as `@ualberta.ca`) and one-review-per-offering deduplication happen strictly inside a future private verification service using a one-way keyed hash; plaintext emails are never stored in review datasets.
- **Ratings-first, tied to course, instructor, and term.** Every review records `courseCode`, `instructor`, `term` (`season` and `year`), and integer ratings (`1..5`) for `overall`, `clarity`, `workload`, and `assessment`. A written `comment` is optional (`string | null`) and capped at 1,000 characters.
- **Pre-moderation gate enforced in schema and core.** Each record carries a `moderationStatus` (`"pending"`, `"approved"`, or `"rejected"`). `@coursewise/core` (`summarizeCourseReviews`, `filterReviews`) strictly ignores non-approved entries as defense-in-depth, and public data bundles only ever publish approved records. Comments never appear before a moderator approves them.
- **Launch gate and synthetic fixtures.** Live review submission remains closed until human maintainers complete and sign off [docs/reviews/moderation-policy.md](../reviews/moderation-policy.md) and [docs/reviews/legal-privacy-review.md](../reviews/legal-privacy-review.md). Public fixtures in `integrations/ualberta/fixtures/reviews.json` use synthetic courses (`SYN`, `EXM`) and fictional instructors per [ADR-0003](0003-data-policy.md), and are never loaded when real university courses are active.

## Consequences

- Course discovery, prerequisites, programs, and timetable schemas remain unaffected.
- Aggregation, instructor/term filtering, and moderation filtering live in pure, university-agnostic TypeScript inside `@coursewise/core` (`src/reviews.ts`).
- When legal and privacy sign-off is complete, a verification and moderation backend can emit records conforming to `review.schema.json` without changing the core evaluator or course-page presentation.
