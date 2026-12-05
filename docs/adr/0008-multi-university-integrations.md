# Every university integration follows the same contract

Roadmap step 7 opens Coursewise to institutions beyond the University of Alberta. The planning logic in `@coursewise/core` was built against UAlberta examples, so we need a written contract that any integration can meet without changing core, plus a second integration that proves core does not lean on UAlberta conventions.

## Decision

- **One data format for all.** Every integration emits records that validate against the four core JSON Schemas: `course.schema.json`, `program.schema.json`, `section.schema.json` and `review.schema.json` ([ADR-0002](0002-json-schema-source-of-truth.md), [ADR-0005](0005-program-requirements.md), [ADR-0006](0006-timetable-sections.md), [ADR-0007](0007-student-reviews.md)). An integration that needs a concept the schemas can't express opens an issue to change the schema; it never adds private fields.
- **Same layout and data policy.** An integration lives in `integrations/<slug>/` as the workspace package `@coursewise/<slug>`. Real data is generated locally into its git-ignored `data/` folder, and the raw-page cache goes into its git-ignored `cache/` folder ([ADR-0003](0003-data-policy.md)). Fetch scripts crawl politely and record source URL, fetch date, schema version and reuse terms.
- **Synthetic fixtures, validated in CI.** Each integration commits only synthetic `fixtures/` (made-up codes, `*.example.edu` or `*.example.org` URLs, fictional instructors, approved reviews) and a `fixtures.test.ts` that validates them with Ajv. Python fetch code, when there is any, validates its output with `jsonschema`.
- **Core never imports an integration.** Biome's `noRestrictedImports` override on `packages/core/**` rejects any `@coursewise/*` package other than core and any path through `integrations/`. `packages/core/boundaries.test.ts` checks this for each integration.
- **Independent calendar-year versioning.** Each integration keeps its own calendar years (`calendarYear` on every course, program and section) and preserves past years side by side. Integrations don't share or align calendar years; a plan is checked only against records from its own institution and year.
- **A second synthetic reference integration.** `integrations/example-u` ("Example Polytechnic") uses 4-digit course numbers (`CSC 2200`), different subjects and `*.example.org` URLs, and runs every core engine (search, prerequisite checks, program progress, timetables, review summaries) over its fixtures. It surfaced one UAlberta assumption: course levels were parsed only from 3-digit numbers. Core now accepts 3- or 4-digit numbers.

## Consequences

- A new integration is a data package, not a core change. The steps are in [docs/integrations/adding-a-university.md](../integrations/adding-a-university.md).
- Permission to redistribute is tracked per institution. Until one is confirmed, that integration's real data stays local-only, exactly as for UAlberta.
- The web app still loads only UAlberta data. Choosing an institution in the UI is separate work.
