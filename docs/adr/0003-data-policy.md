# Real university data stays out of the repo

We have not confirmed that we may redistribute University of Alberta course data, so the repo never holds it.

- **No real data in the repo.** Contributors generate real data locally with the integration's fetch script, into the integration's git-ignored data folder. CI never touches real data.
- **Synthetic fixtures.** The repo holds only hand-written synthetic courses (for example `SYN 101`). Their prerequisite wording is written fresh, never copied from a calendar. Example students and plans are synthetic too.
- **Polite crawling.** Fetch scripts obey `robots.txt`, make at most 1 request per second, send a user agent naming the project URL, cache raw pages locally (git-ignored) so reruns don't refetch, and run manually about once per term. Every generated dataset records its schema version, source URL, fetch date and reuse terms.
- **Public data comes from a private R2 bundle.** A maintainer uploads the locally generated bundle to a private Cloudflare R2 bucket. The Cloudflare build downloads it with a read-only token stored only as a Cloudflare secret. If the bundle is missing, the build falls back to synthetic data and shows the demo banner.
- **Public fields only.** Public pages show the course code, title, credits, terms offered, prerequisite wording and parsed rules. Course descriptions are linked to the official pages, never copied.
- **48-hour takedown.** If the university objects, we delete the bundle and rebuild within 48 hours. The integration then goes back to local-only use.
- **Permission request.** We ask the University of Alberta (the Registrar's Office and its copyright and calendar contacts) whether we may republish those fields and on what terms, and whether an official feed exists. The outcome is recorded on the tracking issue.

## Considered options

- Committing fetched data to the repo: rejected, because git history can't be fully taken down and the reuse terms are unconfirmed.
- Keeping the public site on synthetic data until permission arrives: rejected, because the R2 bundle can be taken down in one step while the request is pending.
