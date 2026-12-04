# Astro + React web app, TypeScript engine, Python fetch scripts, on Cloudflare Pages

The web app is Astro with React islands. Course pages are static HTML that stay readable without JavaScript, and only the interactive parts (the plan check, the Courses side panel) load JavaScript. The rules engine and data types live in a TypeScript `core` package that never depends on a university integration. Each integration fetches and parses its source with Python, which suits scraping and text parsing, and these scripts run on a contributor's machine, not in the browser. The code is split into a pnpm workspace (`core`, the `ualberta` integration, the `web` app) and a uv workspace for the Python code. Node, Python and pnpm versions are pinned in repo files. The site is deployed as static output on Cloudflare Pages (production from `main`, a preview per pull request). It uses cookieless Cloudflare Web Analytics and no other tracking.

## Consequences

- There is no server or database, so plans stay in the browser (see [ADR-0004](0004-v1-scope.md)).
- Two languages read the same data format, so the format is defined once in JSON Schema ([ADR-0002](0002-json-schema-source-of-truth.md)).
