# Adding a university integration

An integration turns one institution's public calendar into records that `@coursewise/core` can plan with. Core stays unchanged. The rules behind this guide are in [ADR-0008](../adr/0008-multi-university-integrations.md) and the [data policy](../adr/0003-data-policy.md). `integrations/example-u` is a small working example to copy.

## 1. Open an issue first

Name the institution, link its official course catalogue and academic calendar, and quote its terms of use. A maintainer opens a permission tracking issue (see step 6). Agree on a short slug, for example `ubc`.

## 2. Directory layout

```text
integrations/<slug>/
  package.json        # "@coursewise/<slug>", devDependencies @coursewise/core (workspace:*) and ajv
  fixtures/
    courses.json      # synthetic only
    programs.json
    sections.json
    reviews.json
  fixtures.test.ts    # Ajv validation + synthetic checks + a core smoke test
  src/                # optional fetch code (Python package, as in integrations/ualberta)
  tests/              # optional Python tests
  data/               # real data, git-ignored, never committed
  cache/              # raw pages, git-ignored, never committed
```

Copy `package.json` and `fixtures.test.ts` from `integrations/example-u`, then run `pnpm install` so `pnpm-lock.yaml` picks up the package. If you add Python fetch code, give it a `pyproject.toml` and add it to `members`, `dependencies` and `[tool.uv.sources]` in the root `pyproject.toml`, as `coursewise-ualberta` is. A TypeScript-only integration (like `example-u`) needs no Python files.

## 3. Fetch politely, keep real data local

- Obey `robots.txt`, make at most 1 request per second, and send a user agent naming the project URL (see `integrations/ualberta/src/coursewise_ualberta/fetch.py`).
- Cache raw pages in `cache/` so reruns don't refetch. Run the fetch manually, about once per term.
- Write output only to `data/`. Record schema version, source URL, fetch date and reuse terms with every dataset.
- Keep only public fields. Link course descriptions to official pages; never copy them.
- Never paste real data into issues, pull requests or fixtures.

## 4. Write synthetic fixtures

- Invent course codes, titles, prerequisite wording, programs, section times, instructors and review comments. Don't copy or paraphrase a real calendar entry.
- Use `https://*.example.edu` or `https://*.example.org` URLs only.
- Cover the shapes core supports: `course`, `all`, `oneOf`, `minGrade`, `concurrent`, `exclusion` and `manual` rules; `all`, `units`, `cap` and `manual` program groups; programs in at least two calendar years; LEC and LAB sections, a conflict and an async section (empty `meetings`).
- Reviews are approved, have no reviewer-identifying fields and use fictional instructors.

## 5. Validate against the schemas

The JSON Schemas in `packages/core/schema/` are the only source of truth. `fixtures.test.ts` validates every fixture with Ajv (`Ajv2020`), checks that codes and URLs are synthetic, and runs core over the data (`searchCourses`, `checkCourse`, `evaluateProgram`, `generateTimetables`, `summarizeCourseReviews`). Python fetch code validates its output with `jsonschema`. If the institution needs something the schemas can't express, open an issue to change the schema rather than adding fields.

Add the new package to `packages/core/boundaries.test.ts` so the Biome boundary check covers it. Then run `pnpm lint`, `pnpm typecheck`, `pnpm test` and, for Python, `uv run ruff check` and `uv run pytest`.

## 6. Track permission

- Keep the permission request on its tracking issue: who was asked (registrar, copyright and calendar contacts), what fields, and the answer.
- Until permission is confirmed, real data stays local-only. A maintainer publishes a bundle only after permission is recorded, and removes it within 48 hours of any objection.
- Tick the pull request checklist item on source and reuse permissions, and flag anything unclear for review.
