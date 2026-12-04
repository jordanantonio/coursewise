# AGENTS.md

Guidance for AI coding agents working in this repository.

## Project state

Coursewise is an open-source academic planning tool (course search, prerequisite checks, degree planning, timetables) in the foundation and research stage. There is no application code, build, lint, or test tooling yet: the repo holds only documentation (`README.md`, `ROADMAP.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`) and GitHub issue/PR templates under `.github/`. Update this file once a stack and commands exist.

The University of Alberta is the first planned integration. `ROADMAP.md` gives the intended order of work.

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
