# Contributing to Coursewise

Read the [code of conduct](CODE_OF_CONDUCT.md) and [roadmap](ROADMAP.md) before getting started. Search existing issues and discussions first. Use GitHub Discussions for questions and early ideas, and GitHub Issues for actionable proposals, bug reports, university requests, and data corrections. For vulnerabilities, follow the [security policy](SECURITY.md).

## Ways to contribute

- **Developers** can evaluate architecture options, model academic rules, and review technical proposals.
- **Designers** can sketch student workflows and review keyboard access, screen reader support, and inclusive language.
- **Students** can explain planning challenges, give feedback on designs, and report discrepancies with official sources.
- **Academic data contributors** can identify official sources, document reuse permissions and calendar years, and help maintain university integrations.

## Project principles

Keep shared planning logic university-agnostic and document institution-specific rules in community-maintained integrations. Design accessible, inclusive workflows from the start. Record each academic source, its effective calendar year or term, and its reuse terms. Confirm permission before redistributing third-party data and flag unclear terms for review. Preserve historical requirements so plans can be checked against the rules that apply to each student. Protect student privacy by redacting personal information and using synthetic examples in public contributions. Discuss significant decisions in public issues or discussions and link the outcome from the relevant pull request.

## Development setup

1. Install Node 26 (the version is in `.nvmrc`; with nvm, run `nvm install`).
2. Install pnpm 12.25.1: `npm install -g pnpm@12.25.1`.
3. Install uv by following the [uv installation guide](https://docs.astral.sh/uv/getting-started/installation/). uv installs Python 3.14 (from `.python-version`) for you.
4. Install dependencies: `pnpm install` and `uv sync`.
5. Start the site with `pnpm dev`.

Before opening a pull request, run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `uv run ruff check`, `uv run ruff format --check` and `uv run pytest`. CI runs the same checks. `AGENTS.md` lists every command.

## Working with university data

The repository never contains real university data; see the [data policy](docs/adr/0003-data-policy.md).

- **Real data is git-ignored.** Each integration's fetch script writes real data into that integration's `data/` folder and its raw-page cache into `data/cache/`. Git ignores both folders. Don't commit their contents, paste them into issues, or copy them into fixtures.
- **Fixtures are synthetic.** Tests and examples use hand-written made-up courses such as `SYN 101`. Write prerequisite wording fresh instead of copying it from a calendar, and use synthetic students and plans.
- **Fetch UAlberta data locally.** After `uv sync`, run `uv run ualberta-fetch` from the repo root (add `--subjects ACCTG,MATH` for a quick partial run; a full run takes a few hours at 1 request per second). It writes `integrations/ualberta/data/courses.json` and `manifest.json`, which the local site then uses instead of the synthetic courses. Subject imports preserve other subjects in the same calendar year. The manifest lists covered subjects and flags incomplete crawls. By default, reruns reuse cached HTML. Add `--refresh` to request fresh pages for the selected subjects.
- **Build local schedules.** Run `uv run ualberta-import catalogue-sections` after fetching courses. It reads the public tables on those same cached pages and writes `sections.json` for the catalogue calendar year. If a course in a term has an unsupported component or meeting pattern, the importer reports it and omits that course's entire timetable for the term.
- **Import reviewed calendar requirements.** Put a locally transcribed CSV in `integrations/ualberta/data/` and run `uv run ualberta-import programs integrations/ualberta/data/requirements.csv`. Use one row per group with headers `id,calendarYear,title,officialUrl,wording,allocation,groupId,kind,label,units,courses,text`. Repeat the same program metadata on each row. Use pipe-separated course codes for `all`, `units`, and `cap` groups, a numeric threshold for `units` and `cap`, and a reviewed instruction in `text` for manual requirements. Each supplied program/year replaces that version's complete set of groups. Other program years are preserved. Both import commands write a local provenance manifest alongside the validated records.
- **Check cross-references.** At the end of a fetch, `ualberta-fetch` lists prerequisite course codes missing from the dataset, without extra requests. Codes in subjects not yet loaded come with a ready `--subjects` value to fetch them; codes in loaded subjects are likely retired or not undergraduate courses.
- **Check parser coverage.** After a fetch, run `uv run ualberta-coverage` to print the share of prerequisite wording the parser understands and list the wording it doesn't. It reparses the local data, so it needs no refetch. The output contains real wording: keep it on your machine and describe failures in general terms in issues and pull requests.
- **Fix rules by hand.** For wording the parser can't handle, add a rule to `integrations/ualberta/data/fixes.json`, keyed by course code (for example `{"SYN 101": {"kind": "manual", "text": "..."}}`). The fetch applies it in place of the parser's result and refuses any entry that doesn't match the rule schema. Like the rest of `data/`, the file is git-ignored and never committed.
- **Crawl politely.** Fetch scripts must obey `robots.txt`, make at most 1 request per second, send a user agent naming the project URL, and reuse the local cache so reruns don't refetch. Run them by hand, about once per term, not on a schedule or in CI.

## Deployment

The site deploys as static files to Cloudflare Pages through its Git integration: production from `main`, and a preview deploy for every pull request. A maintainer with Cloudflare access manages these project settings:

| Setting                      | Value                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------ |
| Framework preset             | None                                                                           |
| Root directory               | `/` (repository root)                                                          |
| Build command                | `pnpm install --frozen-lockfile && pnpm fetch:data && pnpm --filter web build` |
| Build output directory       | `apps/web/dist`                                                                |
| Production branch            | `main`, with preview deploys for all other branches                            |
| `PNPM_VERSION`               | `12.25.1` (environment variable)                                               |
| `SKIP_DEPENDENCY_INSTALL`    | `1` (environment variable; the build command installs)                         |
| `R2_ACCOUNT_ID`, `R2_BUCKET` | Cloudflare account ID and data bucket name (Production only)                   |
| `R2_READ_TOKEN`              | Read-only R2 API token, stored as a **secret** (Production only)               |

Node comes from `.nvmrc`. Cloudflare Web Analytics is turned on in the Pages project's Metrics tab. It's cookieless and is our only tracking: don't add other analytics or tracking scripts.

### Data bundle (real courses on the public site)

Real course data reaches the site only through a private Cloudflare R2 bucket, never through the repository ([data policy](docs/adr/0003-data-policy.md)). Before building, `pnpm fetch:data` downloads the object `ualberta/courses.json` with the read-only token. It keeps only the public fields (code, title, credits, terms offered, prerequisite wording, parsed rule, official links) and writes them to the git-ignored `integrations/ualberta/data/courses.json`. If the settings are missing, the bundle is gone or the download fails, the build logs why and carries on with the synthetic courses. Only production builds get the token, so preview deploys always show synthetic data.

After courses download successfully, the build checks for optional `ualberta/programs.json`, `ualberta/sections.json`, and `ualberta/reviews.json` objects. Each file must be an array of records matching its core schema. A missing or invalid file is removed from the build data directory. Only approved reviews are written.

Upload (maintainers, about once per term):

1. Run `uv run ualberta-fetch` (or `uv run ualberta-fetch --subjects CMPUT,MATH,STAT --follow-missing` for a closed subset), then `uv run ualberta-import catalogue-sections` (and optionally `uv run ualberta-import programs <file.csv|file.json>`), and check the result locally with `pnpm dev`.
2. Upload `integrations/ualberta/data/courses.json` (plus optional `sections.json` and `programs.json`) to the bucket under `ualberta/`: in the dashboard (R2 > bucket > Upload, inside a `ualberta` folder), or with `pnpm dlx wrangler r2 object put <bucket>/ualberta/courses.json --file integrations/ualberta/data/courses.json --remote`.
3. Retry the latest production deployment in the Pages project. The build log shows `Data bundle: N courses downloaded.` and the demo banner is gone.

Takedown (within 48 hours of a university objection):

1. Delete `ualberta/courses.json` from the bucket (dashboard, or `pnpm dlx wrangler r2 object delete <bucket>/ualberta/courses.json --remote`).
   Delete any optional program, section, and review objects for the university as well.
2. Retry the latest production deployment. The build log shows `Data bundle: R2 answered 404, building with synthetic data.` and the site shows the demo banner again.
3. In the Pages project's Deployments list, delete every older deployment built with real data, so no deployment URL or rollback still serves it.
4. Record the takedown on the tracking issue. The integration goes back to local-only use until the objection is resolved.

Whenever the site shows synthetic courses (any course linking to `*.example.edu`), every page shows a demo banner. It disappears only when all courses are real.

## Pull request workflow

1. Discuss substantial changes in an issue before starting. Small, self-contained fixes can go straight to a pull request.
2. Fork the repository, clone your fork, and create a branch from the latest upstream `main`.
3. Name branches `type/short-description` in lowercase kebab case, such as `docs/clarify-data-sources` or `fix/prerequisite-display`.
4. Make focused commits using [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/). Use `type(scope): summary` with an optional scope, for example `docs(data): explain calendar versions`.
5. Verify your changes, push the branch to your fork, and open a pull request against upstream `main`. Link the related issue and describe what you checked.
6. Address review feedback on the same branch. Keep unrelated edits in their own pull requests.
