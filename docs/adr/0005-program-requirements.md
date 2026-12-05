# Program requirements use a separate JSON Schema with calendar-year versioning

Roadmap step 4 adds degree planning and graduation-requirement progress on top of the existing course and prerequisite model. Following the research in [program-requirements-model.md](../research/program-requirements-model.md), program requirements live in a separate JSON Schema rather than widening `PrereqRule`.

## Decision

- **Separate schema as source of truth.** `packages/core/schema/program.schema.json` defines `Program` and its requirement groups (`all`, `units`, `cap`, `manual`). TypeScript types are generated into `packages/core/src/program.generated.ts` by `pnpm gen:types` and checked for staleness in CI, matching [ADR-0002](0002-json-schema-source-of-truth.md).
- **University-agnostic core.** `@coursewise/core` evaluates programs using only course codes, derived subject and numeric level, credits, course credit exclusions, unit requirements, caps, and manual checks. Institution-specific concepts (such as which subjects count as "Arts" or which levels are "junior") stay in each university integration's data.
- **Course allocation and exclusions.** Programs record an `allocation` mode (`"exclusive"` by default, where each course fills at most one requirement group, or `"shared"` when double counting is permitted). Credit exclusions from course rules prevent mutually excluded courses from both adding units.
- **Calendar-year versioning for entry year.** Each program record has one `calendarYear`. Historical calendar years are kept side-by-side and never overwritten. A student's `Plan` stores an optional `program: { id, entryYear }` (bumping `Plan.version` to `2` with migrations from versions `0` and `1`). If the student's `entryYear` program record is missing, every check falls back to "Check yourself" rather than silently checking against another calendar year. Plan version `3` replaces `program` with a `programs` list (the primary first, e.g. a major then a minor, one per id), each checked against its own `entryYear`; version `2` files migrate to `programs: [program]`.
- **Advisory only and synthetic fixtures.** Copy reports what "looks covered by your plan" and always links to the official calendar; GPA, residence, thesis, waivers, and approvals stay "Check yourself". Public fixtures use synthetic programs and courses (`SYN`, `EXM`, `*.example.edu`) per [ADR-0003](0003-data-policy.md).

## Consequences

- `PrereqRule` and prerequisite checking remain unchanged and simple.
- Program progress can report partial credit progress ("6 of 9 units") and per-group course allocations alongside manual checks.
- Older saved plans (v0 and v1 in browser storage or exported JSON files) migrate automatically to v2 without losing any terms or courses.
