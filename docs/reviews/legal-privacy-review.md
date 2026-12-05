# Student Reviews Legal and Privacy Review Checklist

> **Status:** Open — required before enabling live student review collection (see [ROADMAP.md](../../ROADMAP.md) step 6 and [ADR-0007](../adr/0007-student-reviews.md)). All items below must be reviewed and signed off by maintainers (with legal counsel where appropriate) before any live verification or submission endpoint is deployed.

## 1. Privacy and data protection (Canada / Alberta)

Assess obligations under applicable privacy law (including Alberta PIPA, PIPEDA where applicable, and boundaries with public-body FOIP / POPA rules if hosted independently of the university):

- [ ] **Verification data minimization:** Confirm that institutional email addresses used for verification (e.g., `@ualberta.ca`) are used solely to send a one-time verification token and compute a keyed one-way hash (`HMAC-SHA256` with a server-side secret) for per-offering deduplication, and that plaintext email addresses are discarded immediately after verification.
- [ ] **No PII in public artifacts:** Verify that published review bundles strictly conform to `packages/core/schema/review.schema.json` (`additionalProperties: false`) and contain no student names, emails, IP addresses, user agents, or timestamps precise enough to correlate with small classes.
- [ ] **Small-class re-identification risk:** Decide on a minimum sample-size threshold (for example, hiding per-instructor or per-term written comments when fewer than _N_ reviews exist for a small seminar) to reduce student re-identification risk.
- [ ] **Data retention and deletion:** Define retention periods for moderation audit logs, abuse-prevention rate-limit keys, and takedown requests, plus a documented process for a verified student to request deletion of their own review.
- [ ] **Privacy notice:** Publish a plain-language privacy notice at the point of submission stating what is collected, how verification works, what is published, where data is hosted, and how to contact maintainers.

## 2. Defamation, instructor rights, and moderation liability

- [ ] **Defamation and fair comment review:** Confirm that pre-moderation criteria in [moderation-policy.md](moderation-policy.md) clearly distinguish protected opinion on teaching/workload from unverified factual allegations, and clarify moderator responsibilities under Canadian defamation law.
- [ ] **Takedown and dispute process:** Establish a public contact channel for instructors and university representatives to flag factual errors (wrong term/instructor) or policy violations within the 48-hour SLA.
- [ ] **Terms of use:** Draft contributor terms for submitting reviews (confirming the student actually took the course in that term, licensing the text for display on Coursewise, and agreeing to the moderation policy).

## 3. University relationship and trademark boundaries

- [ ] **Non-affiliation disclaimer:** Confirm that review submission and display screens clearly state that Coursewise is an independent, student-focused open-source project and is not affiliated with or endorsed by the University of Alberta (or any other listed institution).
- [ ] **Instructor name handling:** Confirm policy for displaying instructor names sourced from official public timetables or student submissions (including handling misspellings, graduate student TAs vs. primary instructors, and name-change requests).

## 4. Operational readiness

- [ ] **Moderator onboarding:** Recruit and train at least two maintainers/moderators on [moderation-policy.md](moderation-policy.md) and conflict-of-interest rules.
- [ ] **Abuse prevention:** Review rate limiting, duplicate-submission prevention, and brigading detection before public launch.
- [ ] **Accessibility review:** Verify keyboard navigation, screen reader announcements, and 200% text scaling on both the review display and the future submission form.

## Sign-off

- [ ] Moderation policy finalized and accepted by maintainers.
- [ ] Legal and privacy review completed and open questions resolved.
- [ ] Maintainer approval recorded on the tracking GitHub issue before enabling live submissions.
