# AGENTS.md

Guidance for AI coding agents working in this repository.

## Project state

Coursewise is an open-source academic planning tool (course search, prerequisite checks, degree planning, timetables) in the foundation and research stage. The University of Alberta is the first planned integration. `ROADMAP.md` gives the intended order of work.

## Layout

- `packages/core` (`@coursewise/core`): university-agnostic planning logic. Biome fails if it imports from an integration or the web app.
- `integrations/ualberta` (`@coursewise/ualberta`, Python `coursewise-ualberta`): University of Alberta integration. Python fetch code lives in `src/coursewise_ualberta/`, tests in `tests/`.
- Data format: JSON Schemas at `packages/core/schema/course.schema.json`, `program.schema.json`, `section.schema.json`, and `review.schema.json` are the source of truth (ADR-0002, ADR-0005, ADR-0006, ADR-0007). Types in `packages/core/src/*.generated.ts` are generated: don't edit them; `pnpm test` fails when they are stale.
- `integrations/example-u` (`@coursewise/example-u`): synthetic second university ("Example Polytechnic", 4-digit codes, `*.example.org`), TypeScript only. Its `fixtures.test.ts` runs every core engine over its fixtures. Adding an integration: `docs/integrations/adding-a-university.md` (ADR-0008).
- Synthetic fixtures: `integrations/ualberta/fixtures/courses.json`, `programs.json`, `sections.json`, and `reviews.json`, validated by Ajv (`pnpm test`) and `jsonschema` (`uv run pytest`). Real data goes only in the git-ignored `integrations/ualberta/data/`.
- `apps/web` (`@coursewise/web`): Astro + React site. The page shell (nav bar, title tile, footer) is `src/layouts/Page.astro`. Courses screen: `src/pages/index.astro` (`/?q=…`) with the `src/components/CourseSearch.tsx` island; search is `searchCourses` in core. Course pages: `src/pages/courses/[code].astro` (`/courses/syn-301`) with `CoursePlan.tsx` and `CourseReviews.tsx` (`summarizeCourseReviews` in core; live submissions gated on `docs/reviews/`). Plan: rules engine and plan editing in core (`src/plan.ts`: `checkCourse`, `summarize`, `addCourse`; `src/program.ts`: `evaluateProgram`, `findProgram`; `src/timetable.ts`: `generateTimetables`, `findConflicts`; `src/reviews.ts`: `summarizeCourseReviews`, `filterReviews`), stored only in localStorage via `usePlan` (`apps/web/src/lib/plan.ts`). My plan: `src/pages/plan.astro` (`/plan`) with the `src/components/MyPlan.tsx` island (title tile and `DegreeProgress.tsx` included); the "Move to {term}" fix is `termOrderFix` in core. Timetable: `src/pages/timetable.astro` (`/timetable`) with `src/components/TimetableBuilder.tsx`. Plan files: `planFile` writes the export, `readPlanFile` validates and migrates an import (bump `Plan.version` and add a migration there on format changes; older-version fixtures `packages/core/fixtures/plan-v0.json`, `plan-v1.json`, `plan-v2.json`). Plan v3 holds `programs` (primary first; `addPlanProgram`, `removePlanProgram`, `setPlanProgram`) and timetable `pinnedSections` (`setPinnedSection`, `pinnedSectionsForTerm`). Design tokens (`src/styles/tokens.css`, `tokens.json`) and icons (`src/icons/`) are copied verbatim from the v6 design handoff and excluded from Biome.

Pinned versions: Node 26 (`.nvmrc`), Python 3.14 (`.python-version`), pnpm 12.25.1 (`packageManager` in `package.json`).

## Commands

Setup: `pnpm install` and `uv sync`.

| Task                                         | Command                                                                                        |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Dev server                                   | `pnpm dev`                                                                                     |
| Build site                                   | `pnpm build`                                                                                   |
| Download R2 data bundle (Cloudflare build)   | `pnpm fetch:data` (see CONTRIBUTING.md "Data bundle")                                          |
| Lint and format check (TS, Astro, JSON, CSS) | `pnpm lint` (fix with `pnpm format`)                                                           |
| Typecheck                                    | `pnpm typecheck`                                                                               |
| TS tests                                     | `pnpm test`                                                                                    |
| One TS test file / test name                 | `pnpm test packages/core/boundaries.test.ts` / `pnpm test -t "core can import"`                |
| Regenerate TS types after editing the schema | `pnpm gen:types`                                                                               |
| E2E (Playwright, Chromium, builds the site)  | `pnpm test:e2e` (first time: `pnpm --filter @coursewise/web exec playwright install chromium`) |
| Python lint and format check                 | `uv run ruff check` and `uv run ruff format --check`                                           |
| Python tests                                 | `uv run pytest`                                                                                |
| One Python test                              | `uv run pytest integrations/ualberta/tests/test_package.py::test_package_is_importable`        |

CI (`.github/workflows/ci.yml`) runs all of the checks above on every PR.

## Architecture principles (from CONTRIBUTING.md and ROADMAP.md)

- Shared planning logic stays university-agnostic. Institution-specific rules and data live in community-maintained per-university integrations.
- The academic data model is versioned. Every academic source records its effective calendar year or term and its reuse terms.
- Historical requirements are preserved so a plan can be checked against the rules that applied to that student's calendar year.
- Do not redistribute third-party data without confirmed permission; flag unclear terms for review.
- Public examples and fixtures use synthetic student data only.
- Accessibility (keyboard, screen reader) and inclusive language are requirements from the start.

## Decisions and design

- Read `docs/adr/` before starting work. It records the stack, the JSON Schema data format, the data policy and the v1 scope. Don't reopen these decisions without an issue.
- UI tickets cite the v6 design handoff at `design/coursewise-v6-handoff/README.md`. It's a private local handoff, kept out of the repo (`design/` is git-ignored). If it's missing, rely on the ticket text and ask a maintainer.

## Git conventions

- Branch names: `type/short-description`, lowercase kebab case (e.g. `docs/clarify-data-sources`).
- Commits: Conventional Commits, `type(scope): summary` with optional scope (e.g. `docs(data): explain calendar versions`).
- PRs target `main` and follow `.github/PULL_REQUEST_TEMPLATE.md` (summary, related issue, verification, checklist including source/reuse permissions).
- Substantial changes are discussed in an issue first; keep unrelated edits in separate PRs.

## Agent skills

### Issue tracker

Issues live in GitHub Issues for `jordanantonio/coursewise`, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: a root `GLOSSARY.md` plus `docs/adr/`, both created only when first needed. See `docs/agents/domain.md`.
