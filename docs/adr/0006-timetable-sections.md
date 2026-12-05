# Timetable sections use a separate JSON Schema with minute-based meeting slots

Roadmap step 5 adds timetable building so students can compare schedule options for a term and spot time conflicts before registration. Following [ADR-0002](0002-json-schema-source-of-truth.md), section and meeting times live in a separate JSON Schema in `@coursewise/core`.

## Decision

- **Separate schema as source of truth.** `packages/core/schema/section.schema.json` defines `Section` and `Meeting`. TypeScript types are generated into `packages/core/src/section.generated.ts` via `pnpm gen:types` and checked for staleness in CI.
- **Minute-based meeting slots.** Each meeting records `days` (`Mon`..`Sun`) and integer `startMinutes` / `endMinutes` from midnight (`0..1440`). Using minutes avoids ambiguous AM/PM string parsing and keeps overlap detection deterministic and university-agnostic. Sections with an empty `meetings` array represent asynchronous or TBA times and never produce a time conflict.
- **Component grouping.** A course can offer multiple required components in a term (for example `LEC` and `LAB`). Generating schedule options selects one section per available component for each planned course in that term, ranks conflict-free options deterministically, and flags courses with no loaded sections or unavoidable conflicts explicitly. Pinned sections are saved in the plan (version `3`) as `pinnedSections`, keyed `${termLabel(term)}::${slotKey}`, so they survive reloads and plan export and import.
- **Advisory only and synthetic fixtures.** Schedule options and conflict checks are advisory and link to the official calendar/catalogue; students still verify seat availability and registration rules in their university's registration system. Public fixtures live in `integrations/ualberta/fixtures/sections.json` using synthetic courses (`SYN`, `EXM`) and `*.example.edu` URLs per [ADR-0003](0003-data-policy.md).

## Consequences

- `Course` and `Program` schemas stay clean and unaffected by term-specific section schedules.
- Conflict detection and schedule generation live in pure, testable TypeScript inside `@coursewise/core` (`src/timetable.ts`).
- Real university section schedules stay out of the repo in the git-ignored integration data directory.
