# Public Release Readiness Checklist

> **Status:** Open — pre-launch audit required for [Roadmap Step 8](../../ROADMAP.md) before making Coursewise broadly available to students. Keep every human verification and sign-off item unchecked (`[ ]`) until a maintainer verifies it against the release candidate.

Use this checklist before removing the demo banner, announcing a public launch, or rolling out a new academic calendar year.

## 1. Accuracy and academic data integrity

- [ ] **Calendar-year provenance:** Confirm the hosted data bundle records its schema version, effective academic calendar year, source URLs, fetch date, and reuse terms per [ADR-0003](../adr/0003-data-policy.md).
- [ ] **Parser coverage audit:** Run `uv run ualberta-coverage` against the locally fetched dataset, review unparsed prerequisite wording, and add or verify any hand-authored overrides in the git-ignored `integrations/ualberta/data/fixes.json` (never commit real calendar wording).
- [ ] **Prerequisite cross-references:** Review the missing-course cross-reference report printed by `uv run ualberta-fetch` and confirm all in-scope undergraduate subjects are fetched and linked.
- [ ] **Official links and public fields only:** Spot-check generated course pages to verify that every course links to its official catalogue and calendar entries, displays official prerequisite wording beside parsed rules, and excludes copied course descriptions.
- [ ] **Advisory-only copy rule:** Confirm no page, component, or status label uses forbidden eligibility wording (`eligible`, `approved`, or `you can take this`) per [ADR-0004](../adr/0004-v1-scope.md), and that uncheckable requirements display `"Check yourself"`.
- [ ] **Demo banner state:** Verify that preview deploys still show the synthetic demo banner (`COURSEWISE_DATA` fallback) and that production removes the demo banner only when all courses in the R2 bundle are real.

## 2. Accessibility (WCAG 2.2 AA)

- [ ] **Automated axe checks:** Confirm `pnpm test:e2e` passes with zero axe-core violations across `/`, `/courses/[code]`, `/plan`, `/timetable`, and `/about`.
- [ ] **Keyboard navigation:** Manually tab through every primary workflow (course search, course selection, adding/removing planned courses, moving terms, timetable generation, and `/about`) verifying logical focus order, visible focus indicators, and zero keyboard traps.
- [ ] **Screen reader verification:** Spot-check landmarks, headings, form labels, live announcements, and non-colour status cues (icon + text) with at least one screen reader (such as VoiceOver or NVDA).
- [ ] **Narrow mobile viewports (320px and 375px):** Verify single-column reflow, zero horizontal overflow, and minimum 24×24px interactive targets across all routes.
- [ ] **200% text scaling:** Verify pages remain readable without clipping or horizontal overflow at 200% text size, including at the 641px layout breakpoint and on phone widths.
- [ ] **JavaScript-off readability:** Disable JavaScript in the browser and confirm core course pages (`/courses/[code]`), official prerequisite wording, official calendar links, and `/about` render full, readable content.

## 3. Privacy and security

- [ ] **Browser-only plan storage:** Confirm student plans, completed terms, and timetable selections remain strictly in browser `localStorage` and local JSON export/import files, with zero plan data transmitted in network requests.
- [ ] **Cookieless analytics only:** Confirm Cloudflare Web Analytics is the sole analytics integration on the hosted site and that no cookies, third-party tracking scripts, or advertising pixels are loaded.
- [ ] **Zero student PII in repo and artifacts:** Audit public fixtures, docs, logs, and build outputs to verify all examples use synthetic courses (`SYN`, `EXM`) and synthetic student plans with zero personal data.
- [ ] **48-hour R2 takedown drill:** Practice the takedown procedure in [CONTRIBUTING.md](../../CONTRIBUTING.md#data-bundle-real-courses-on-the-public-site) (delete R2 bundle, redeploy fallback to synthetic data, delete prior deployments with real data) and verify end-to-end completion well within 48 hours.
- [ ] **Student reviews launch gate:** Verify live student review submissions remain disabled unless both [docs/reviews/moderation-policy.md](../reviews/moderation-policy.md) and [docs/reviews/legal-privacy-review.md](../reviews/legal-privacy-review.md) are signed off per [ADR-0007](../adr/0007-student-reviews.md).
- [ ] **Vulnerability reporting channel:** Review [SECURITY.md](../../SECURITY.md) and enable GitHub private vulnerability reporting before public launch (or publish an active private security contact).

## 4. Operations and documentation

- [ ] **Cloudflare Pages deploy verification:** Confirm production build settings (`pnpm install --frozen-lockfile && pnpm fetch:data && pnpm --filter web build`), environment variables (`PNPM_VERSION`, `SKIP_DEPENDENCY_INSTALL`), and production-only R2 secrets match [CONTRIBUTING.md](../../CONTRIBUTING.md#deployment).
- [ ] **CI green on release commit:** Confirm all CI checks pass (`pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `uv run ruff check`, `uv run ruff format --check`, `uv run pytest`).
- [ ] **README and CONTRIBUTING accuracy:** Update [README.md](../../README.md) development status, supported calendar year, and links to match what is actually live, and confirm setup/deploy instructions in [CONTRIBUTING.md](../../CONTRIBUTING.md) are current.
- [ ] **Issue templates and takedown contact channel:** Verify the footer `"Data concerns or takedown"` link and `/about` links resolve to [data_correction.yml](../../.github/ISSUE_TEMPLATE/data_correction.yml), and confirm maintainers monitor incoming reports for the 48-hour takedown SLA.
- [ ] **University permission tracking:** Record the latest status of outreach to the University of Alberta Registrar's Office and copyright/calendar contacts on the public tracking issue per [ADR-0003](../adr/0003-data-policy.md).

## 5. Human sign-off

- [ ] Accuracy and academic data integrity audit completed by a maintainer.
- [ ] Manual keyboard, screen reader, and responsive accessibility review completed.
- [ ] Privacy, security, and 48-hour R2 takedown drill verified.
- [ ] Documentation, issue templates, and production Cloudflare Pages deployment verified.
- [ ] Final public launch approval recorded by maintainers on the release tracking issue.
