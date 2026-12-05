# Importing undergraduate Calendar requirements

Coursewise stages a private degree-requirements database. Its input is a year-specific undergraduate index, the program and regulation pages reachable from it, and the existing course identifiers for that year. The website continues to use its existing Program JSON Schema and importer. The staging database has no publication integration.

## Source and coverage

The Registrar identifies the annual Calendar as the authority and links current and archived editions. Earlier archives include PDFs. Modern Campus links identify editions with `catoid`, navigation pages with `navoid`, and program pages with `poid`. The project’s prior inspection identified edition 69 for 2026–27. Program identifiers can change between editions. The University is undertaking a Calendar platform replacement. [Registrar](https://www.ualberta.ca/en/registrar/calendar/index.html) · [Source inventory](../research/ualberta-data-sources.md) · [Modernization project](https://www.ualberta.ca/en/provost/projects-initiatives/curriculum-management-system/index.html)

The public API portal lists a contact for data sharing. We found no documented public Calendar requirements endpoint, licensed bulk export, or grant for automated processing. On December 5, 2026 the Calendar robots file specified a general 120-second delay and prohibited portfolio, AJAX and advanced-search endpoints. The production program inventory and the real-world review queue remain unknown. **Zero official programs were imported.** [API portal](https://api.ualberta.ca/) · [Calendar robots](https://calendar.ualberta.ca/robots.txt) · [Copyright Office](https://www.ualberta.ca/en/copyright/index.html)

The five authored examples exercise Computing Science, Psychology, Engineering, Business and Nursing structures. They contain fictional regulations and course references. Four pass automated extraction and one has an unresolved clinical-placement regulation. See the [coverage and review report](calendar-fixture-coverage.json).

## Run locally

From the repository root, run `uv sync`. This example uses the test snapshot and a separate local database. Commands print JSON. Exit 1 means the report includes review items or failures. Exit 2 means invocation or source setup failed.

```sh
snapshot=integrations/ualberta/fixtures/calendar/snapshot.json
courses=integrations/ualberta/fixtures/courses.json
database=integrations/ualberta/data/calendar/demo.sqlite
cal() { uv run ualberta-calendar "$@"; }
run_fixture() { action=$1; shift; cal "$action" --snapshot "$snapshot" --courses "$courses" --db "$database" "$@"; }

cal years --snapshot "$snapshot"
cal discover --year 2026-27 --snapshot "$snapshot"
run_fixture preview --program 1
run_fixture scrape --faculty 'Faculty of Engineering'
run_fixture scrape --year 2026-27
run_fixture validate
run_fixture retry
cal inspect --year 2026-27 --program 1 --db "$database"
```

Review the source blocks, governing headings, linked policy pages and course identifiers in the inspected document. An explicit import approves the exact current revision in SQLite. Use the digest printed by inspect. An outstanding review item or stale digest prevents approval.

```sh
cal import --year 2026-27 --program 1 --digest "$reviewed_digest" --db "$database"
cal diff --previous 2026-27 --year 2027-28 --db "$database"
```

## Preparing an edition

Use the fixture manifest as the inventory format. Store real manifests, pages, reports and databases under the git-ignored integration data directory. Record the rights covering local processing in `reuseTerms` and set `access` to `permission-cleared` only when that describes the material. Add an edition under its entry year. Supply the edition’s undergraduate index URL, or a `landingPage` with a clearly identified undergraduate programs link. Map source URLs to local HTML paths in `pages`. The adapter discovers programs from index links and reports unrecognized index paths, duplicate conflicts, missing pages, and unknown scopes. An authoritative export from a different platform needs its own adapter.

For written permission that **also covers automated retrieval**, retain its reference in `automatedAccessPermission`. Only then may an operator use `--live` for pages missing from the snapshot. Run one collection at a time. The transport restricts collection to the Calendar host, selected edition and program/content paths. It uses the existing disk cache, observes robots delays, retries transient transport failures with backoff, and stops on a challenge, redirect, access denial or rate-limit response. `--refresh` re-fetches downloaded pages. A provided local page takes precedence. A new private manifest and source verification are necessary when a calendar changes platform. The committed demo cannot authorize live traffic.

## Interpretation and updates

1. Record the new edition independently. Confirm entry-year label, undergraduate index scope, faculties and linked shared regulations against a permitted source. Provide the matching year’s course catalogue with `--courses`. Discovery issues require reconciliation against the index before claiming coverage.
2. Run discover, preview and scrape. Compare per-program statuses with the discovered inventory. Each program commits independently. Rerunning reuses downloaded pages and deduplicates identical extracted revisions. Retry revisits missing or failed entries. Validate re-extracts and checks the current input without modifying the database.
3. Resolve reported cases against their source. Each block retains its URL, heading path, normalized text, ordinal, and rule. Revisions retain UTC extraction time and reuse terms. Tables, qualified alternatives, ambiguous headings and unresolved identifiers can require a deterministic adapter improvement and a synthetic regression fixture. A manual item never counts as a completed academic requirement.
4. Inspect and approve reviewed digests. Compare approved inventories between years with diff. Exact unique title/faculty matches can survive URL or ID changes. Use `--aliases path.json` with a reviewed mapping of old IDs to new IDs for renames. Added and removed entries describe the approved inventories being compared, so compare only after reconciling coverage. New revisions retain earlier documents and approvals.
5. Keep redistribution review separate. No ingestion command writes the web bundle or sends records to production.

The university-independent rule schema lives in `packages/core/schema/calendar-rule.schema.json`. Its evaluator accepts earned credits by identifier, optional GPA/residence/condition facts, and a map of source URLs to rule trees. Start at the program URL in `requirementsBySource`. Evaluate references in the same edition. An unknown personal fact, unresolved reference, or unsupported exclusive allocation returns review. Recommended sequences and headings do not contribute required credits. The adapter reuses Coursewise course selectors for subject, level, cap and exclusion rules. A different university can populate the same rule schema and implement its own discovery and vocabulary. No course rows are copied into SQLite.

The migration in `integrations/ualberta/src/coursewise_ualberta/calendar/001.sql` creates the private candidate, inventory and approval tables. Candidate identity includes entry year, program ID and document digest. Use separate databases for different universities and for synthetic development.
