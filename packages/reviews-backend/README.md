# `@coursewise/reviews-backend`

Runtime-agnostic backend service for verified, anonymous, pre-moderated student course reviews (Roadmap step 6, [ADR-0007](../../docs/adr/0007-student-reviews.md)).

## Launch gate (disabled by default)

Per ADR-0007, live student review submissions stay **disabled by default** until human maintainers complete and sign off [docs/reviews/moderation-policy.md](../../docs/reviews/moderation-policy.md) and [docs/reviews/legal-privacy-review.md](../../docs/reviews/legal-privacy-review.md).

- Backend flag: `REVIEWS_SUBMISSIONS_ENABLED=true` (fail-closed: any other value or unset returns HTTP `403 SUBMISSIONS_DISABLED`).
- Frontend flag: `PUBLIC_REVIEWS_SUBMISSIONS_ENABLED=true` (optional `PUBLIC_REVIEWS_API_URL`, defaults to `/api/reviews`, and `PUBLIC_REVIEWS_ALLOWED_DOMAIN`, defaults to `ualberta.ca`).

## Privacy and security design

- **No plaintext email storage:** Institutional emails (for example `@ualberta.ca`) are normalized in memory to send a one-time verification code and compute a keyed one-way `HMAC-SHA256` deduplication hash (`email + course + term + server secret`). Plaintext emails are never stored in verification records, review records, moderation queues, or rate-limit keys.
- **Strict schema enforcement:** Submissions and exported reviews are validated against `packages/core/schema/review.schema.json` (`additionalProperties: false`, ratings `1..5`, optional comment `<= 1,000` chars, zero PII fields).
- **Pre-moderation workflow:** Every submitted review enters the queue with `moderationStatus: "pending"`. Moderators transition records `pending -> approved` or `pending -> rejected` (with a required policy reason code), or unpublish via `approved -> rejected` (48-hour takedown).
- **Approved-only public export:** `GET /api/reviews/moderation/export` returns only `approved` records projected to the exact 7 schema properties, ready for uploading to `ualberta/reviews.json` in R2.

## HTTP endpoints

| Method | Path                               | Auth                             | Purpose                                                                    |
| ------ | ---------------------------------- | -------------------------------- | -------------------------------------------------------------------------- |
| `GET`  | `/api/reviews/status`              | Public                           | Reports whether live submissions are enabled and allowed domains           |
| `POST` | `/api/reviews/verify/request`      | Launch-gated + rate-limited      | Sends one-time verification code to an institutional email                 |
| `POST` | `/api/reviews/submit`              | Launch-gated + rate-limited      | Redeems one-time token, deduplicates per offering, queues `pending` review |
| `GET`  | `/api/reviews/moderation/queue`    | `Bearer REVIEWS_MODERATOR_TOKEN` | Lists pending/approved/rejected review records (zero submitter PII)        |
| `POST` | `/api/reviews/moderation/decision` | `Bearer REVIEWS_MODERATOR_TOKEN` | Transitions review status with audit log entry                             |
| `GET`  | `/api/reviews/moderation/export`   | `Bearer REVIEWS_MODERATOR_TOKEN` | Exports strictly `approved` records matching `review.schema.json`          |

## Cloudflare Pages storage

Create a D1 database for each deployment environment. From the repository root, initialize the new database with
`wrangler d1 execute <database-name> --remote --file packages/reviews-backend/migrations/0001_reviews.sql`.
In the Pages project's bindings, bind that database as **REVIEWS_DB** and redeploy. The handler requires this binding even when the launch flag is set.

This replaces the former `REVIEWS_KV` binding. For an existing installation with data, pause writes and migrate review records (including moderation history) and offering deduplication hashes before switching bindings. Allow outstanding verification tokens and rate-limit windows to expire before reopening submissions. A fresh database starts with empty moderation and deduplication state. Expired verification rows and rate-limit buckets are pruned on subsequent inserts into their respective tables.
