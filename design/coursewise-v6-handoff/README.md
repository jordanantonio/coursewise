# Coursewise v6: developer handoff

The design, live (each frame can be played): https://claude.ai/artifact/VVBa21K3gkGyetgmq17X8e
Screens: **v6 Courses**, **v6 Course page**, **v6 My plan** (bottom row of the canvas).

## What's in this folder

| Path | What it is |
|---|---|
| `src/tokens.css` | All colours, type, radii, spacing as CSS custom properties, plus global base styles. Import once. |
| `src/tokens.json` | The same values as JSON (for Tailwind config or JS). |
| `src/types.ts` | Suggested data shapes: course, parsed rule, requirement result, plan file. |
| `icons/` | The three status icons and the UI icons, as SVG. |
| `reference/*.dc.html` | The exact source of each screen. Inline styles are the source of truth for any value not in the tokens. The `{{ }}`, `<sc-for>` and `<sc-if>` bits are the design tool's template syntax; the `renderVals()` script at the bottom of each file shows the demo data and the interaction logic. |

Everything uses made-up demo courses (SYN, EXM). None of it is real UAlberta data.

## Stack mapping (from the brief)

- **Astro, static:** Courses page shell, Course page (`/courses/[code]`). Course pages must be readable with JavaScript off.
- **React islands:** the course list + filters + side panel on Courses, the "checked against your plan" blocks (they read the plan from localStorage), and all of My plan (`/plan`).
- Without JS, the Course page shows the official wording and the parsed rule without plan results; the island then fills in Met / Not met / Check yourself.

## Global layout

- Page background `--cw-bg`; 12px padding round the page and 12px gaps between tiles.
- **Nav bar** (every page): white, 52px tall, radius 12. Left: lowercase `coursewise` wordmark (Jost 500, 20px) linking home. Centre: `Courses`, `My plan` + count badge. Current page = underline (2px, offset 6px). Right: `UAlberta · [2026–27 calendar]` (the calendar pill is a button, reserved for a future year picker).
- **Title tile**: white, radius 12, padding 28px 32px. Holds the page title and the page's main controls.
- **Body**: a flex row that wraps. Main tile `flex: 999 1 560px` + side panel `flex: 1 1 360px; max-width: 440px`. Below ~932px wide, the side panel drops under the main tile.
- **Footer** (every page): one line of small text: independent and not affiliated with the University of Alberta; advisory only; data concerns or takedown link.
- No full-width colour blocks. Blue is for links only.

## Components

| Component | Spec |
|---|---|
| Tile | White, radius 12. Heading Jost 500 20px, 8px below. |
| List row | Inside a tile. 1px top border `--cw-divider`, padding 12px 8px, radius 10, hover `--cw-row-hover`, selected `--cw-surface-muted`. Code column 96px wide (600 18px), title (500 17px) over a 14px secondary line. |
| Status (icon + word) | 15–20px icon from `icons/`, then the word in its text colour, 600 weight. Words: **All met** (whole course) / **Met** (one requirement), **Not met**, **Check yourself**; **None needed** when a course has no prerequisites. Never colour alone. |
| Requirement line | Icon, then bold label, then "**{State}.** {reason}". Reason always says *which* course satisfies it or *what's* missing. |
| Primary button | Pill, 44px (38px in rows), `--cw-ink` fill, white 600 15px text, hover `--cw-ink-hover`. |
| Secondary button | Pill, white, 1px `--cw-border`, hover fill `--cw-bg`. |
| Filter pill | 34px pill, `--cw-surface-muted`; active = `--cw-ink` fill, white text; `aria-pressed`. |
| Add toggle (row) | "+ Add": white, 1px ink border, hover fills ink. "In plan": `--cw-bg` fill. `aria-pressed` + an `aria-label` like "Add SYN 301 to my plan". |
| Search field | 54px pill, `--cw-surface-muted`, search icon, input 17px, black "Search" button inside on the right. Visually hidden `<label>`. |
| Official wording box | `--cw-surface-muted`, radius 10, padding 16px 18px: small "Official wording" label, the quote verbatim, link to the calendar entry. |

## Screens

### 1. Courses (`/`)
Job: find a course, check it against my plan, add it.
- Title tile, centred: "Find a course" (28px), then the search field (max 980px wide).
- Main tile: "{n} courses match "{query}"" with filter pills on the right (All · Fall · Winter · No prerequisites). Then the result rows: code, title, terms offered, overall status, Add toggle.
- Clicking a row (or its code) selects it; it gets the selected background and the side panel shows: code, title (26px), "3 credits · Offered Fall and Winter", "Prerequisites, checked against your plan" (requirement lines), a primary Add/Remove button, and a secondary "Full course page" link.
- Empty filter result: "Nothing matches that filter. **Show all**" (resets filters).
- Still to design for v6: an empty search, no matches for the query, and an exact code match (earlier versions on the canvas have them).

### 2. Course page (`/courses/[code]`)
Job: what do I need before this course? Must work without JS and from a shared link.
- Title tile: "← Courses" back link, then `SYN 301` + `Applied Synthesis` (34px, on one line, wraps), "3 credits · Offered Fall and Winter · 2026–27 calendar". Right side: "In your plan for **Winter 2027**" + primary "Open my plan" (or primary "Add to my plan" when not in the plan).
- Main tile: "Prerequisites, checked against your plan" (requirement lines), then the official wording box.
- Side panel: "More about this course": link rows for the full description (official catalogue, external), courses this one leads to, and talking to an academic advisor.
- No course description text on the page (brief): link out only.
- Rule we can't parse: show the official wording and a single Check yourself line explaining why.

### 3. My plan (`/plan`)
Job: what do I need to fix?
- Title tile: "My plan", the one-sentence summary ("5 courses planned. 1 isn't met yet and 2 need a manual check.") + "Saved in this browser only." Right: Import (secondary), Export plan (primary).
- Main tile "Needs a look {n}": every course with a Not met or Check yourself result, Not met first. Each row: icon, **code** title · term, "**{State}.** {reason}", and an action:
  - Not met because of term order: primary button with the fix, e.g. "Move to Winter 2028" (next term the course is offered after its prerequisite). The demo shows the result: the issue clears, the summary updates, the term appears.
  - Check yourself: secondary "See the rule" (goes to the course page).
  - None left: "Nothing needs a look right now."
- Side panel "By term": each term (name + Done/Planned), its courses as compact rows (code, title, status icon with `aria-label`), and "+ Add a course" under planned terms.
- Still to design for v6: first visit (empty plan), import of a broken or older file. The canvas's "Edge states" board has earlier versions of these.

## Copy rules
- Never say "eligible", "approved", "fits" or "you can take this". Results describe the written rules only.
- "Check yourself" always says why (grade, consent, "or equivalent", standing) and points to the official source.
- Remind people about advisors once per page (footer / side panel), not on every line.
- Plans live only in the browser: say so next to Export, plainly, without alarm.

## Accessibility
- WCAG 2.2 AA. All text colours above pass on white and on `--cw-surface-muted` (the link blue is #0F66B0, 5.3:1 on the muted grey; the lighter #1272C4 used on the canvas before handoff failed there).
- Real `<button>`, `<a href>`, `<input>` + `<label>`. Selected row: `aria-current="true"`. Toggles: `aria-pressed`.
- Side panel: `aria-live="polite"` so a screen reader hears the new course after selection.
- Status icons are `aria-hidden` when the word is next to them; standalone icons (By term list) carry `role="img"` + `aria-label`.
- Touch targets ≥ 44px for buttons; rows ≥ 44px tall.
- Focus: 2px ink outline, 3px offset (in tokens.css).

## Not in this handoff
- The demo-data banner was removed from v6 at the owner's request. The brief still requires a clear banner whenever made-up courses are shown; add it back before beta.
- No phone-specific v6 screens yet. The layout wraps to one column; earlier phone screens on the canvas show the intended patterns.
- Timetable, degree tracking, reviews and the calendar-year picker are later work: the nav has room for them.
