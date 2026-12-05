# Program requirements in the data model

Research for [#3](https://github.com/jordanantonio/coursewise/issues/3), program requirements part. This is a proposal for roadmap step 4 (degree planning). [ADR-0004](../adr/0004-v1-scope.md) keeps it out of v1, so nothing here changes the schema or code yet.

## University of Alberta examples

Paraphrased from public University of Alberta pages. The calendar itself (`calendar.ualberta.ca`, current catalogue `catoid=69`, with archived calendars back to 2016–17) answers automated clients with a bot challenge, so these examples come from faculty pages and worksheets that restate it.

1. **BSc Honors Computing Science**, 72 units ([2024 Science worksheet](https://cloudfront.ualberta.ca/en/science/media-library/studentservices/documents/2024/degree-planning-worksheets/bsc-honors-worksheets/computing-science-honors-worksheet.pdf)). Required courses (CMPUT 174, 175, 201, 204, 229, 272, 291). "3 units from" lists (one of MATH 117/134/144/154; one of CMPUT 399/401/469/499). Filters by subject and level: 18 units of 300- or 400-level CMPUT, and 12 units of 400-level CMPUT. Honors standing is a GPA rule.
2. **BA Economics major** ([Economics department](https://www.ualberta.ca/en/economics/undergraduate-programs/ba-econ-major.html)). Required core (ECON 101, 102, 109, 281, 282, 299, 384, 385, 399; MATH 154, 156; STAT 161). Elective units by level (6 at 200+, 6 at 300+, 6 at 400-level). 36 senior units for students admitted from Fall 2024, 30 before. Promotion needs a 2.3 GPA, and ECON 109 can be waived by an assessment.
3. **Bachelor of Arts, faculty rules** ([Arts program guides](https://www.ualberta.ca/en/arts/programs/undergraduate-programs/program-guides/index.html)). 120 units, at least 63 of them Arts units, and at least 6 units outside Arts. 3 units of 100-level ENGL or WRS. 6 units in one language other than English, waivable with a high-school course. At most 48 junior units and at most 48 senior units in one major count. At least 60 units must be taken at UAlberta. The page states that the calendar for the student's year of admission applies.

## What a requirement group needs

Across the examples, a program is a tree of named groups. Each group has:

- **What counts:** listed course codes, or a filter (subjects, minimum and maximum course level, such as "CMPUT, 300-level and up"). "Arts units" is a filter on a list of subjects that the integration supplies.
- **How much:** all listed courses, N units (or N courses) from the set, or a unit total.
- **A cap (optional):** at most N units from the set count toward the parent (48 junior units, 48 in one major).
- **Manual parts:** GPA, grades, thesis, waivers, residence and approvals, shown as "Check yourself" with the official wording.

Prerequisite rules have no units, caps or allocation. Program checking needs **allocation**: deciding which planned course fills which group, and whether one course may count twice. For example, does CMPUT 401 count toward both "3 units from 399/401/469/499" and "12 units of 400-level CMPUT"? Credit exclusions also apply: two excluded courses can't both add units. The existing `exclusion` data on courses already records this.

## Option A: extend `PrereqRule`

Add kinds such as `units` (`{ kind: "units", min: 18, from: <selector> }`) and `cap`, and treat a program as one big rule tree with `all` at the root.

- **For:** one tree type, one evaluator, and the existing `all`, `oneOf`, `course` and `manual` nodes carry over. The plain-language rendering in `requirements.ts` mostly carries over too.
- **Against:** `evaluate` in `plan.ts` answers yes or no per node and lets every node see the whole plan, so a course counts everywhere. Adding allocation would change how prerequisites behave. It also widens `PrereqRule` for every course, so the Python parser and Ajv checks must reject program-only kinds in prerequisite positions. Prerequisite and program progress have different outputs (met or not, versus "12 of 18 units").

## Option B: a separate `Program` schema that reuses parts of the rule tree

Add `packages/core/schema/program.schema.json` (with a shared `$defs` file for `ManualRule`, course codes and `calendarYear`). Groups nest, and leaves either list courses or filter them.

```json
{
  "id": "ualberta/bsc-honors-cmput",
  "title": "BSc Honors in Computing Science",
  "calendarYear": "2026-27",
  "officialUrl": "https://calendar.ualberta.ca/…",
  "wording": "Honors Computing Science Requirements (72)",
  "allocation": "exclusive",
  "groups": [
    { "label": "Foundation", "need": { "all": true }, "courses": ["SYN 174", "SYN 175"] },
    {
      "label": "Senior SYN",
      "need": { "units": 18 },
      "filter": { "subjects": ["SYN"], "minLevel": 300 }
    },
    { "label": "Honors standing", "manual": "Maintain the honors GPA." }
  ]
}
```

- **For:** the prerequisite tree and its checker stay unchanged. Allocation (match planned courses to groups, prefer the most constrained group first, fall back to a small search) lives in one new core function with its own tests. Progress can be partial ("12 of 18 units"). Versioning and source fields match `Course`.
- **Against:** a second format and a second evaluator. Some ideas, such as "one of" and manual leaves, exist in both formats. Allocation is harder than tree checking, and a greedy pass can misreport a plan that would fit under a different assignment.

## Calendar-year versioning

- Each program record has one `calendarYear`, like `Course`. The integration keeps one record per year (`ualberta/bsc-honors-cmput@2024-25`, `@2026-27`). It never overwrites old years, because a student admitted in 2024 is checked against the 2024–25 rules.
- The Economics page's "36 units, or 30 if admitted before Fall 2024" is not a rule to encode. It is two calendar years, each with one value.
- `Plan.calendarYear` today means the course data year. Degree checks need a separate field for the year of entry (for example, `program: { id, entryYear }`). That is a `Plan.version` bump with a migration in `readPlanFile`. Course prerequisites stay checked against the year the course is taken. Program groups are checked against `entryYear`.
- If the entry year's program data is missing, show every group as "Check yourself" with a link to that year's archived calendar. Never fall back silently to the current year.

## Core and integration

| Shared in core                                                         | UAlberta integration                                                                                              |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `Program` schema, generated types, Ajv validation                      | Fetching or hand-curating program pages per calendar year, with source URL, fetch date and reuse terms (ADR-0003) |
| Group evaluator, allocation, unit sums, caps, "Check yourself" results | Course level from the code number, and junior (100) and senior (200+) mapped to `minLevel`                        |
| Plain-language progress lines ("12 of 18 units")                       | Subject lists for "Arts units" and "outside Arts", and faculty-level BA and BSc rules as reusable groups          |
| Exclusion handling, using existing course `exclusion` rules            | Which programs allow double counting (`allocation` value)                                                         |

Core never knows what "junior", "Arts" or "honors" means. It only sees subjects, levels, units and caps.

## What stays "Check yourself"

GPA and minimum grades (2.3 promotion, honors standing). Thesis or honors essay. Time limits (honors finished within six years). Residence (60 units at UAlberta), because the plan does not record transfer credit. Waivers (language other than English through high school, the ECON 109 assessment). Admission to a major and enrolment limited to declared majors. Department approval and substitutions. Each of these shows the official wording and a link, following ADR-0004. The copy says a group "looks covered by your plan", never that the student will graduate.

## Recommendation

**Option B.** Program progress needs allocation, units and caps, which would distort the prerequisite checker if added to it. A separate schema keeps `PrereqRule` and its tests unchanged. It reuses `ManualRule`, course codes, `calendarYear` and exclusions through shared `$defs`. Start with exclusive allocation (each course fills one group). Add shared groups only when a real program needs them.

## Open questions

1. Can we fetch `calendar.ualberta.ca` program pages at all? The site answers with a bot challenge, and its `robots.txt` asks for a 120-second crawl delay. Or should program records be hand-curated from the calendar? Either way, program wording falls under the pending permission request (ADR-0003).
2. Double counting: which UAlberta programs let one course fill two groups, and how does the calendar say so? For example, CMPUT 401 toward both the capstone list and the 400-level units.
3. Do majors, minors and faculty rules combine as separate programs on one plan, or as one composed program?
4. Transfer and AP credit: should the plan record units taken elsewhere so residence and unit totals can be checked?
5. Options and streams (such as Software Practice): are they one program record per option, or a choose-one group inside the program?
