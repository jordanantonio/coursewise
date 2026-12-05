import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  addCourse,
  addPlanProgram,
  type Course,
  checkCourse,
  clearPinnedSections,
  emptyPlan,
  isPlan,
  migratePlan,
  moveCourse,
  moveTargets,
  type Plan,
  pinnedSectionsForTerm,
  planFile,
  planSummary,
  type ResultState,
  readPlanFile,
  removeCourse,
  removePlanProgram,
  setPinnedSection,
  setPlanProgram,
  setPlanPrograms,
  setTermStatus,
  summarize,
  termOf,
  termOrderFix,
} from "./src/index.ts";

const course = (code: string, rule: Course["rule"], wording: string | null = "…") =>
  ({ code, rule, prerequisiteWording: rule === null ? wording : "…" }) as Course;

const plan = (...terms: Plan["terms"]): Plan => ({ version: 3, calendarYear: "2026-27", terms });

const fall26 = { season: "Fall", year: 2026 } as const;
const winter27 = { season: "Winter", year: 2027 } as const;
const major = { id: "example/bsc-synthesis", entryYear: "2026-27" };
const minor = { id: "example/minor-examples", entryYear: "2025-26" };

describe("checkCourse", () => {
  test("a course taken earlier is met", () => {
    const p = plan({ term: { season: "Fall", year: 2025 }, status: "taken", courses: ["SYN 101"] });
    expect(checkCourse(course("SYN 201", { kind: "course", code: "SYN 101" }), p)).toEqual([
      { label: "SYN 101", state: "met", detail: "You took SYN 101 in Fall 2025." },
    ]);
  });

  test("a course planned for an earlier term is met", () => {
    const p = plan({ term: fall26, status: "planned", courses: ["SYN 101"] });
    expect(checkCourse(course("SYN 201", { kind: "course", code: "SYN 101" }), p)).toEqual([
      { label: "SYN 101", state: "met", detail: "SYN 101 is in your plan for Fall 2026." },
    ]);
  });

  test("a course missing from the plan is not met", () => {
    expect(checkCourse(course("SYN 201", { kind: "course", code: "SYN 101" }), plan())).toEqual([
      { label: "SYN 101", state: "notMet", detail: "SYN 101 isn't in your plan." },
    ]);
  });

  describe("term order", () => {
    const syn350 = course("SYN 350", { kind: "course", code: "SYN 301" });

    test("a prerequisite in the same term is not met", () => {
      const p = plan({ term: winter27, status: "planned", courses: ["SYN 301", "SYN 350"] });
      expect(checkCourse(syn350, p)).toEqual([
        {
          label: "SYN 301",
          state: "notMet",
          detail: "SYN 301 is also in Winter 2027. It has to come first.",
        },
      ]);
    });

    test("a prerequisite in a later term is not met", () => {
      const p = plan(
        { term: fall26, status: "planned", courses: ["SYN 350"] },
        { term: winter27, status: "planned", courses: ["SYN 301"] },
      );
      expect(checkCourse(syn350, p)).toEqual([
        {
          label: "SYN 301",
          state: "notMet",
          detail: "SYN 301 is in Winter 2027, after this course. It has to come first.",
        },
      ]);
    });

    test("Winter comes after the Fall of the year before", () => {
      const p = plan(
        { term: fall26, status: "planned", courses: ["SYN 301"] },
        { term: winter27, status: "planned", courses: ["SYN 350"] },
      );
      expect(checkCourse(syn350, p)[0]?.state).toBe("met");
    });

    test("Winter comes before Fall in the same year", () => {
      const p = plan(
        { term: { season: "Winter", year: 2026 }, status: "taken", courses: ["SYN 301"] },
        { term: { season: "Fall", year: 2026 }, status: "planned", courses: ["SYN 350"] },
      );
      expect(checkCourse(syn350, p)[0]?.state).toBe("met");
    });
  });

  describe("minimum grades", () => {
    const syn301 = course("SYN 301", { kind: "course", code: "SYN 201", minGrade: "C-" });

    test("a planned course with a minimum grade needs a manual check", () => {
      const p = plan({ term: fall26, status: "planned", courses: ["SYN 201"] });
      expect(checkCourse(syn301, p)).toEqual([
        {
          label: "SYN 201 with a C- or better",
          state: "manual",
          detail:
            "SYN 201 is in your plan for Fall 2026, but we can't see grades. Check for a C- or better once your marks are out.",
        },
      ]);
    });

    test("a taken course with a minimum grade needs a manual check", () => {
      const p = plan({
        term: { season: "Fall", year: 2025 },
        status: "taken",
        courses: ["SYN 201"],
      });
      expect(checkCourse(syn301, p)).toEqual([
        {
          label: "SYN 201 with a C- or better",
          state: "manual",
          detail:
            "You took SYN 201 in Fall 2025, but we can't see grades. Check you got a C- or better.",
        },
      ]);
    });

    test("a missing course with a minimum grade is still not met", () => {
      expect(checkCourse(syn301, plan())[0]?.state).toBe("notMet");
    });
  });

  test("a manual rule always needs a manual check", () => {
    const syn399 = course("SYN 399", { kind: "manual", text: "Consent of the department" });
    expect(checkCourse(syn399, plan())).toEqual([
      {
        label: "Consent of the department",
        state: "manual",
        detail: "We can't check this automatically. Check it against the official wording.",
      },
    ]);
  });

  describe("one of", () => {
    const exm = course("SYN 301", {
      kind: "oneOf",
      of: [
        { kind: "course", code: "EXM 130" },
        { kind: "course", code: "EXM 135" },
      ],
    });

    test("is met by any one course, naming it", () => {
      const p = plan({
        term: { season: "Winter", year: 2026 },
        status: "taken",
        courses: ["EXM 135"],
      });
      expect(checkCourse(exm, p)).toEqual([
        { label: "EXM 130 or EXM 135", state: "met", detail: "You took EXM 135 in Winter 2026." },
      ]);
    });

    test("is not met when none is in the plan", () => {
      expect(checkCourse(exm, plan())).toEqual([
        {
          label: "EXM 130 or EXM 135",
          state: "notMet",
          detail: "None of these is in your plan: EXM 130, EXM 135.",
        },
      ]);
    });

    test("explains a term-order problem rather than a missing course", () => {
      const p = plan({ term: fall26, status: "planned", courses: ["SYN 301", "EXM 135"] });
      expect(checkCourse(exm, p)[0]?.detail).toBe(
        "EXM 135 is also in Fall 2026. It has to come first.",
      );
    });

    test("prefers a met course over a manual alternative", () => {
      const syn350 = course("SYN 350", {
        kind: "oneOf",
        of: [
          { kind: "manual", text: "Consent of the department" },
          { kind: "course", code: "SYN 301" },
        ],
      });
      const p = plan({ term: fall26, status: "planned", courses: ["SYN 301"] });
      expect(checkCourse(syn350, p)[0]).toMatchObject({
        state: "met",
        detail: "SYN 301 is in your plan for Fall 2026.",
      });
      expect(checkCourse(syn350, plan())[0]?.state).toBe("manual");
    });
  });

  test("a top-level all is one result per requirement", () => {
    const syn301 = course("SYN 301", {
      kind: "all",
      of: [
        { kind: "course", code: "SYN 201", minGrade: "C-" },
        {
          kind: "oneOf",
          of: [
            { kind: "course", code: "EXM 130" },
            { kind: "course", code: "EXM 135" },
          ],
        },
      ],
    });
    const p = plan(
      { term: { season: "Winter", year: 2026 }, status: "taken", courses: ["EXM 130"] },
      { term: fall26, status: "planned", courses: ["SYN 201"] },
      { term: winter27, status: "planned", courses: ["SYN 301"] },
    );
    expect(checkCourse(syn301, p).map((r) => [r.label, r.state])).toEqual([
      ["SYN 201 with a C- or better", "manual"],
      ["EXM 130 or EXM 135", "met"],
    ]);
  });

  describe("a nested all", () => {
    const either = course("SYN 400", {
      kind: "oneOf",
      of: [
        {
          kind: "all",
          of: [
            { kind: "course", code: "SYN 101" },
            { kind: "course", code: "SYN 102" },
          ],
        },
        { kind: "course", code: "EXM 130" },
      ],
    });

    test("is met when every part is", () => {
      const p = plan({ term: fall26, status: "planned", courses: ["SYN 101", "SYN 102"] });
      expect(checkCourse(either, p)[0]).toMatchObject({
        state: "met",
        detail: "SYN 101 is in your plan for Fall 2026. SYN 102 is in your plan for Fall 2026.",
      });
    });

    test("names only the parts that are missing", () => {
      const p = plan({ term: fall26, status: "planned", courses: ["SYN 101"] });
      expect(checkCourse(either, p)[0]).toMatchObject({
        state: "notMet",
        detail: "None of these is in your plan: SYN 102, EXM 130.",
      });
    });
  });

  test("wording we couldn't parse is one manual line", () => {
    expect(
      checkCourse(course("SYN 399", null, "Normally taken in the final year."), plan()),
    ).toEqual([
      {
        label: "Prerequisites in the official wording",
        state: "manual",
        detail: "We couldn't turn this wording into a rule. Read the official wording below.",
      },
    ]);
  });

  test("a course with no prerequisites has no results", () => {
    expect(checkCourse(course("SYN 101", null, null), plan())).toEqual([]);
  });
});

describe("corequisites and exclusions", () => {
  const coreq = course("SYN 202", { kind: "course", code: "EXM 130", concurrent: true });
  const exclusion = course("SYN 340", { kind: "exclusion", codes: ["SYN 340", "SYN 210"] });

  test("a corequisite can be in the same term or earlier, not later", () => {
    const same = plan({ term: fall26, status: "planned", courses: ["SYN 202", "EXM 130"] });
    expect(checkCourse(coreq, same)[0]).toMatchObject({
      state: "met",
      detail: "EXM 130 is in your plan for the same term, Fall 2026.",
    });
    const later = plan(
      { term: fall26, status: "planned", courses: ["SYN 202"] },
      { term: winter27, status: "planned", courses: ["EXM 130"] },
    );
    expect(checkCourse(coreq, later)[0]?.state).toBe("notMet");
  });

  test.each(["planned", "taken"] as const)(
    "a %s same-term corequisite needs a grade check",
    (status) => {
      const graded = course("SYN 202", {
        kind: "course",
        code: "EXM 130",
        concurrent: true,
        minGrade: "B",
      });
      const same = plan({ term: fall26, status, courses: ["SYN 202", "EXM 130"] });
      expect(checkCourse(graded, same)[0]).toMatchObject({
        state: "manual",
        detail: expect.stringContaining("B or better"),
      });
    },
  );

  test("an added course can share a term with its corequisite", () => {
    const p = plan({ term: fall26, status: "planned", courses: ["EXM 130"] });
    const added = addCourse(p, { ...coreq, offered: ["Fall", "Winter"] } as Course);
    expect(termOf(added, "SYN 202")).toEqual(fall26);
  });

  test("an excluded course in the plan is Not met, and moving can't fix it", () => {
    const p = plan(
      { term: fall26, status: "taken", courses: ["SYN 210"] },
      { term: winter27, status: "planned", courses: ["SYN 340"] },
    );
    expect(checkCourse(exclusion, p)[0]).toMatchObject({
      state: "notMet",
      detail: "You took SYN 210 in Fall 2026. You can't get credit for both.",
    });
    expect(
      termOrderFix(p, { ...exclusion, offered: ["Fall", "Winter"] } as Course),
    ).toBeUndefined();
    const without = plan({ term: winter27, status: "planned", courses: ["SYN 340"] });
    expect(checkCourse(exclusion, without)[0]).toMatchObject({
      state: "met",
      detail: "SYN 210 isn't in your plan.",
    });
  });
});

describe("summarize", () => {
  const r = (state: ResultState) => ({ label: "", state, detail: "" });

  test("no prerequisites is none", () => expect(summarize([])).toBe("none"));
  test("all met is met", () => expect(summarize([r("met"), r("met")])).toBe("met"));
  test("manual beats met", () => expect(summarize([r("met"), r("manual")])).toBe("manual"));
  test("not met beats manual", () =>
    expect(summarize([r("manual"), r("notMet"), r("met")])).toBe("notMet"));
});

describe("editing a plan", () => {
  const offered = (code: string, seasons: Course["offered"], rule: Course["rule"] = null) =>
    ({ ...course(code, rule, null), offered: seasons }) as Course;

  test("an added course goes in the first term of the calendar year it's offered", () => {
    expect(addCourse(emptyPlan("2026-27"), offered("SYN 101", ["Fall", "Winter"]))).toEqual(
      plan({ term: fall26, status: "planned", courses: ["SYN 101"] }),
    );
    expect(addCourse(emptyPlan("2026-27"), offered("EXM 135", ["Winter"])).terms).toEqual([
      { term: winter27, status: "planned", courses: ["EXM 135"] },
    ]);
  });

  test("an added course goes after the prerequisites already in the plan", () => {
    const p = plan({ term: fall26, status: "planned", courses: ["SYN 201"] });
    const syn301 = offered("SYN 301", ["Fall", "Winter"], { kind: "course", code: "SYN 201" });
    expect(addCourse(p, syn301).terms).toEqual([
      { term: fall26, status: "planned", courses: ["SYN 201"] },
      { term: winter27, status: "planned", courses: ["SYN 301"] },
    ]);
    const fallOnly = offered("SYN 302", ["Fall"], { kind: "course", code: "SYN 301" });
    expect(termOf(addCourse(addCourse(p, syn301), fallOnly), "SYN 302")).toEqual({
      season: "Fall",
      year: 2027,
    });
  });

  test("for one of several prerequisites, an added course goes after the earliest one", () => {
    const winter28 = { season: "Winter", year: 2028 } as const;
    const p = plan(
      { term: fall26, status: "planned", courses: ["SYN 201"] },
      { term: winter28, status: "planned", courses: ["SYN 202"] },
    );
    const a = { kind: "course", code: "SYN 201" } as const;
    const b = { kind: "course", code: "SYN 202" } as const;
    const either = offered("SYN 301", ["Fall", "Winter"], { kind: "oneOf", of: [a, b] });
    expect(termOf(addCourse(p, either), "SYN 301")).toEqual(winter27);
    // An alternative with a course missing doesn't count: SYN 299 isn't in the plan.
    const missing = { kind: "course", code: "SYN 299" } as const;
    const partial = offered("SYN 302", ["Fall", "Winter"], {
      kind: "oneOf",
      of: [{ kind: "all", of: [a, missing] }, b],
    });
    expect(termOf(addCourse(p, partial), "SYN 302")).toEqual({ season: "Fall", year: 2028 });
  });

  test("an added course never joins a taken term", () => {
    const p = plan({ term: fall26, status: "taken", courses: ["SYN 100"] });
    expect(addCourse(p, offered("SYN 101", ["Fall", "Winter"])).terms).toEqual([
      { term: fall26, status: "taken", courses: ["SYN 100"] },
      { term: winter27, status: "planned", courses: ["SYN 101"] },
    ]);
  });

  test("terms stay in order and courses join an existing term", () => {
    let p = addCourse(emptyPlan("2026-27"), offered("EXM 135", ["Winter"]));
    p = addCourse(p, offered("SYN 101", ["Fall"]));
    p = addCourse(p, offered("EXM 130", ["Fall"]));
    expect(p.terms).toEqual([
      { term: fall26, status: "planned", courses: ["SYN 101", "EXM 130"] },
      { term: winter27, status: "planned", courses: ["EXM 135"] },
    ]);
  });

  test("adding a course already in the plan changes nothing", () => {
    const p = plan({ term: fall26, status: "planned", courses: ["SYN 101"] });
    expect(addCourse(p, offered("SYN 101", ["Fall"]))).toBe(p);
  });

  test("a removed course leaves no empty term behind", () => {
    const p = plan(
      { term: fall26, status: "planned", courses: ["SYN 101", "EXM 130"] },
      { term: winter27, status: "planned", courses: ["EXM 135"] },
    );
    expect(removeCourse(removeCourse(p, "EXM 135"), "SYN 101")).toEqual(
      plan({ term: fall26, status: "planned", courses: ["EXM 130"] }),
    );
    expect(termOf(p, "EXM 135")).toEqual(winter27);
    expect(termOf(removeCourse(p, "EXM 135"), "EXM 135")).toBeUndefined();
  });
});

describe("moving courses and marking terms", () => {
  const fall25 = { season: "Fall", year: 2025 } as const;
  const p = plan(
    { term: fall26, status: "planned", courses: ["SYN 101", "EXM 130"] },
    { term: winter27, status: "planned", courses: ["SYN 201"] },
  );

  test("a moved course joins or creates its new term and leaves no empty term", () => {
    expect(moveCourse(p, "SYN 201", fall25).terms).toEqual([
      { term: fall25, status: "planned", courses: ["SYN 201"] },
      { term: fall26, status: "planned", courses: ["SYN 101", "EXM 130"] },
    ]);
    expect(moveCourse(p, "SYN 101", winter27).terms).toEqual([
      { term: fall26, status: "planned", courses: ["EXM 130"] },
      { term: winter27, status: "planned", courses: ["SYN 201", "SYN 101"] },
    ]);
  });

  test("a course moved into a taken term counts as taken", () => {
    const taken = setTermStatus(moveCourse(p, "SYN 101", fall25), fall25, "taken");
    expect(taken.terms[0]).toEqual({ term: fall25, status: "taken", courses: ["SYN 101"] });
    const syn201 = course("SYN 201", { kind: "course", code: "SYN 101" });
    expect(checkCourse(syn201, taken)[0]?.detail).toBe("You took SYN 101 in Fall 2025.");
    expect(setTermStatus(taken, fall25, "planned").terms[0]?.status).toBe("planned");
  });

  test("moving a course to the term it's already in changes nothing", () => {
    const taken = setTermStatus(moveCourse(p, "SYN 101", fall25), fall25, "taken");
    expect(moveCourse(taken, "SYN 101", fall25)).toBe(taken);
  });

  test("move targets span four years each side of the calendar year, plus plan terms", () => {
    const targets = moveTargets(p);
    expect(targets).toHaveLength(32);
    expect(targets[0]).toEqual({ season: "Fall", year: 2022 });
    expect(targets.at(-1)).toEqual({ season: "Summer", year: 2030 });
    const far = { season: "Winter", year: 2040 } as const;
    expect(moveTargets(moveCourse(p, "SYN 201", far)).at(-1)).toEqual(far);
  });
});

describe("termOrderFix", () => {
  const syn301 = { ...course("SYN 301", null), offered: ["Fall", "Winter"] } as Course;
  const syn350 = {
    ...course("SYN 350", { kind: "course", code: "SYN 301" }),
    offered: ["Winter"],
  } as Course;
  const fall27 = { season: "Fall", year: 2027 } as const;
  const winter28 = { season: "Winter", year: 2028 } as const;

  test("moves a course to the next term it's offered after its prerequisite", () => {
    const p = plan(
      { term: fall26, status: "planned", courses: ["SYN 201"] },
      { term: winter27, status: "planned", courses: [syn301.code, "SYN 350"] },
    );
    expect(termOrderFix(p, syn350)).toEqual(
      plan(
        { term: fall26, status: "planned", courses: ["SYN 201"] },
        { term: winter27, status: "planned", courses: ["SYN 301"] },
        { term: winter28, status: "planned", courses: ["SYN 350"] },
      ),
    );
  });

  test("a course planned before its prerequisite moves after it", () => {
    const p = plan(
      { term: winter27, status: "planned", courses: ["SYN 350"] },
      { term: fall27, status: "planned", courses: ["SYN 301"] },
    );
    expect(termOf(termOrderFix(p, syn350) as Plan, "SYN 350")).toEqual(winter28);
  });

  test("a Fall-only course moves to the next Fall", () => {
    const syn302 = {
      ...course("SYN 302", { kind: "course", code: "SYN 301" }),
      offered: ["Fall"],
    } as Course;
    const p = plan({ term: fall26, status: "planned", courses: ["SYN 301", "SYN 302"] });
    expect(termOf(termOrderFix(p, syn302) as Plan, "SYN 302")).toEqual(fall27);
  });

  test("a moved course never lands in a taken term", () => {
    const p = plan(
      { term: winter27, status: "planned", courses: ["SYN 301", "SYN 350"] },
      { term: winter28, status: "taken", courses: ["SYN 100"] },
    );
    expect(termOrderFix(p, syn350)).toEqual(
      plan(
        { term: winter27, status: "planned", courses: ["SYN 301"] },
        { term: winter28, status: "taken", courses: ["SYN 100"] },
        { term: { season: "Winter", year: 2029 }, status: "planned", courses: ["SYN 350"] },
      ),
    );
  });

  test("has no fix when moving wouldn't clear Not met", () => {
    // SYN 301 isn't in the plan: no term would help.
    const p = plan({ term: winter27, status: "planned", courses: ["SYN 350"] });
    expect(termOrderFix(p, syn350)).toBeUndefined();
  });

  test("has no fix for a course that is met, or already taken", () => {
    const met = plan(
      { term: fall26, status: "planned", courses: ["SYN 301"] },
      { term: winter27, status: "planned", courses: ["SYN 350"] },
    );
    expect(termOrderFix(met, syn350)).toBeUndefined();
    const taken = plan({ term: winter27, status: "taken", courses: ["SYN 301", "SYN 350"] });
    expect(termOrderFix(taken, syn350)).toBeUndefined();
  });
});

describe("planSummary", () => {
  test("names what needs a look", () => {
    expect(planSummary(5, 1, 2)).toBe(
      "5 courses planned. 1 isn't met yet and 2 need a manual check.",
    );
    expect(planSummary(5, 0, 2)).toBe("5 courses planned. 2 need a manual check.");
    expect(planSummary(3, 2, 1)).toBe(
      "3 courses planned. 2 aren't met yet and 1 needs a manual check.",
    );
  });
  test("says nothing more when nothing needs a look", () =>
    expect(planSummary(1, 0, 0)).toBe("1 course planned."));
});

describe("isPlan", () => {
  const term = (t: object) => ({
    ...plan(),
    terms: [{ term: fall26, status: "planned", courses: [], ...t }],
  });

  test("accepts a saved plan with or without a program", () => {
    expect(isPlan(plan({ term: fall26, status: "planned", courses: ["SYN 101"] }))).toBe(true);
    expect(
      isPlan(
        setPlanProgram(plan({ term: fall26, status: "planned", courses: ["SYN 101"] }), {
          id: "example/bsc-synthesis",
          entryYear: "2026-27",
        }),
      ),
    ).toBe(true);
  });

  test("setPlanProgram updates and clears the selected program", () => {
    const p = plan({ term: fall26, status: "planned", courses: ["SYN 101"] });
    const withProgram = setPlanProgram(p, {
      id: "example/bsc-synthesis",
      entryYear: "2025-26",
    });
    expect(withProgram.programs).toEqual([{ id: "example/bsc-synthesis", entryYear: "2025-26" }]);
    expect(setPlanProgram(withProgram, undefined)).toEqual(p);
  });

  test("accepts a saved plan with several programs and pinned sections", () => {
    const p = setPinnedSection(
      addPlanProgram(setPlanProgram(plan(), major), minor),
      fall26,
      "SYN 101:LEC",
      "syn-101-a1",
    );
    expect(isPlan(p)).toBe(true);
  });

  test.each([
    ["nothing", null],
    ["a term without courses", term({ courses: undefined })],
    ["an unknown season", term({ term: { season: "Autumn", year: 2026 } })],
    ["a year that isn't a number", term({ term: { season: "Fall", year: "2026" } })],
    ["an unknown status", term({ status: "dropped" })],
    ["a course that isn't a code", term({ courses: [301] })],
    ["another version", { version: 4, calendarYear: "2026-27", terms: [] }],
    ["a v2 plan", { version: 2, calendarYear: "2026-27", terms: [] }],
    ["a bad calendar year", { version: 3, calendarYear: "next year", terms: [] }],
    ["a bad program id", { ...plan(), programs: [{ id: "", entryYear: "2026-27" }] }],
    [
      "a bad program entry year",
      { ...plan(), programs: [{ id: "example/bsc-synthesis", entryYear: "2026" }] },
    ],
    ["an empty program list", { ...plan(), programs: [] }],
    ["the same program twice", { ...plan(), programs: [major, major] }],
    ["programs that aren't a list", { ...plan(), programs: major }],
    ["empty pins", { ...plan(), pinnedSections: {} }],
    ["a pin that isn't a section id", { ...plan(), pinnedSections: { "Fall 2026::X:LEC": 3 } }],
    ["a pin key without a term", { ...plan(), pinnedSections: { "X:LEC": "x" } }],
  ])("rejects %s", (_, value) => {
    expect(isPlan(value)).toBe(false);
  });
});

describe("plan programs", () => {
  test("addPlanProgram appends a second program and updates one already there", () => {
    const both = addPlanProgram(setPlanProgram(plan(), major), minor);
    expect(both.programs).toEqual([major, minor]);
    const moved = addPlanProgram(both, { ...major, entryYear: "2025-26" });
    expect(moved.programs).toEqual([{ ...major, entryYear: "2025-26" }, minor]);
    expect(addPlanProgram(plan(), minor).programs).toEqual([minor]);
  });

  test("removePlanProgram removes by id and drops the field when none are left", () => {
    const both = setPlanPrograms(plan(), [major, minor]);
    expect(removePlanProgram(both, major.id).programs).toEqual([minor]);
    expect(removePlanProgram(removePlanProgram(both, major.id), minor.id)).toEqual(plan());
    expect(removePlanProgram(both, "nothing")).toEqual(both);
  });

  test("setPlanPrograms keeps the first of each id and omits an empty list", () => {
    const p = setPlanPrograms(plan(), [major, minor, { ...major, entryYear: "2025-26" }]);
    expect(p.programs).toEqual([major, minor]);
    expect(setPlanPrograms(p, [])).toEqual(plan());
  });

  test("setPlanProgram replaces only the primary and moves a chosen additional program first", () => {
    const both = setPlanPrograms(plan(), [major, minor]);
    const other = { id: "example/bsc-other", entryYear: "2026-27" };
    expect(setPlanProgram(both, other).programs).toEqual([other, minor]);
    expect(setPlanProgram(both, minor).programs).toEqual([minor]);
    expect(setPlanProgram(both, undefined).programs).toEqual([minor]);
  });
});

describe("pinned sections", () => {
  test("removal clears every pin for the course and preserves similar course codes", () => {
    let p = plan({ term: fall26, status: "planned", courses: ["SYN 101", "SYN 1010"] });
    p = setPinnedSection(p, fall26, "SYN 101:LEC", "a");
    p = setPinnedSection(p, winter27, "SYN 101:LAB", "b");
    p = setPinnedSection(p, fall26, "SYN 1010:LEC", "c");
    expect(removeCourse(p, "SYN 101").pinnedSections).toEqual({ "Fall 2026::SYN 1010:LEC": "c" });
  });

  test("moving clears the last pin, while moving to the same term keeps it", () => {
    const p = setPinnedSection(
      plan({ term: fall26, status: "planned", courses: ["SYN 101"] }),
      fall26,
      "SYN 101:LEC",
      "a",
    );
    expect(moveCourse(p, "SYN 101", fall26)).toBe(p);
    expect(moveCourse(p, "SYN 101", winter27)).toEqual(
      plan({ term: winter27, status: "planned", courses: ["SYN 101"] }),
    );
  });

  test("pins persist per term, keyed by term and slot, and unpin cleanly", () => {
    let p = setPinnedSection(plan(), fall26, "SYN 101:LEC", "a1");
    p = setPinnedSection(p, fall26, "SYN 101:LAB", "b1");
    p = setPinnedSection(p, winter27, "SYN 101:LEC", "a2");
    expect(p.pinnedSections).toEqual({
      "Fall 2026::SYN 101:LEC": "a1",
      "Fall 2026::SYN 101:LAB": "b1",
      "Winter 2027::SYN 101:LEC": "a2",
    });
    expect(pinnedSectionsForTerm(p, fall26)).toEqual({ "SYN 101:LEC": "a1", "SYN 101:LAB": "b1" });
    expect(pinnedSectionsForTerm(p, { season: "Summer", year: 2027 })).toEqual({});
    expect(pinnedSectionsForTerm(setPinnedSection(p, fall26, "SYN 101:LEC", "a3"), fall26)).toEqual(
      { "SYN 101:LEC": "a3", "SYN 101:LAB": "b1" },
    );
    expect(pinnedSectionsForTerm(setPinnedSection(p, fall26, "SYN 101:LAB"), fall26)).toEqual({
      "SYN 101:LEC": "a1",
    });
  });

  test("clearPinnedSections clears one term or all, omitting the field when empty", () => {
    const p = setPinnedSection(
      setPinnedSection(plan(), fall26, "A:LEC", "a"),
      winter27,
      "A:LEC",
      "b",
    );
    expect(clearPinnedSections(p, fall26).pinnedSections).toEqual({ "Winter 2027::A:LEC": "b" });
    expect(clearPinnedSections(p)).toEqual(plan());
    expect(
      setPinnedSection(setPinnedSection(plan(), fall26, "A:LEC", "a"), fall26, "A:LEC"),
    ).toEqual(plan());
  });
});

describe("plan files", () => {
  const saved = plan(
    { term: { season: "Fall", year: 2025 }, status: "taken", courses: ["EXM 130"] },
    { term: fall26, status: "planned", courses: ["SYN 101", "SYN 201"] },
  );

  test("an exported plan reads back exactly, including programs and pinned sections", () => {
    const full = setPinnedSection(
      setPlanPrograms(saved, [major, minor]),
      fall26,
      "SYN 101:LEC",
      "syn-101-a1",
    );
    expect(readPlanFile(planFile(full), "2026-27")).toEqual({ plan: full });
  });

  test("an exported plan reads back exactly, including a selected program", () => {
    expect(readPlanFile(planFile(saved), "2026-27")).toEqual({ plan: saved });
    const withProgram = setPlanProgram(saved, {
      id: "example/bsc-synthesis",
      entryYear: "2025-26",
    });
    expect(readPlanFile(planFile(withProgram), "2026-27")).toEqual({ plan: withProgram });
  });

  test("a v0 file from before plans had a version migrates to version 3", () => {
    // Synthetic fixture: the same plan as `saved`, written before the `version` field existed.
    const v0 = readFileSync(new URL("fixtures/plan-v0.json", import.meta.url), "utf8");
    expect(readPlanFile(v0, "2026-27")).toEqual({ plan: saved });
  });

  test("a v1 file from before program selection migrates to version 3", () => {
    const v1 = readFileSync(new URL("fixtures/plan-v1.json", import.meta.url), "utf8");
    expect(readPlanFile(v1, "2026-27")).toEqual({ plan: saved });
    expect(migratePlan(JSON.parse(v1))).toEqual(saved);
  });

  test("a v2 file with one program migrates to version 3 with that program in the list", () => {
    const v2 = readFileSync(new URL("fixtures/plan-v2.json", import.meta.url), "utf8");
    const expected = setPlanProgram(saved, { id: "example/bsc-synthesis", entryYear: "2025-26" });
    expect(expected.programs).toEqual([{ id: "example/bsc-synthesis", entryYear: "2025-26" }]);
    expect(readPlanFile(v2, "2026-27")).toEqual({ plan: expected });
    expect(migratePlan(JSON.parse(v2))).toEqual(expected);
    const { program: _, ...noProgram } = JSON.parse(v2);
    expect(migratePlan(noProgram)).toEqual(saved);
  });

  test("a v2 plan with a bad program is rejected rather than migrated", () => {
    expect(migratePlan({ ...JSON.parse(planFile(saved)), version: 2, program: { id: "" } })).toBe(
      null,
    );
  });

  const unchanged = "Nothing was imported, and your plan hasn't changed.";
  const notAPlan = `This file isn't a Coursewise plan, or it's damaged. ${unchanged}`;
  const twice = { term: fall26, status: "planned", courses: ["SYN 101"] };

  test.each([
    ["text that isn't JSON", "{ not json", notAPlan],
    ["JSON that isn't a plan", '{"name": "my notes"}', notAPlan],
    ["JSON null", "null", notAPlan],
    ["a list", "[]", notAPlan],
    [
      "an unknown status",
      planFile({ ...saved, terms: [{ ...twice, status: "dropped" }] } as Plan),
      notAPlan,
    ],
    ["the same term twice", planFile(plan(twice, twice)), notAPlan],
    ["the same course twice", planFile(plan(twice, { ...twice, term: winter27 })), notAPlan],
    ["an empty term", planFile(plan({ ...twice, courses: [] })), notAPlan],
    [
      "a newer version",
      planFile({ ...saved, version: 4 } as unknown as Plan),
      `This plan was saved by a newer version of Coursewise. ${unchanged}`,
    ],
    [
      "another calendar year",
      planFile({ ...saved, calendarYear: "2025-26" }),
      `This plan is for the 2025-26 calendar, and Coursewise only has 2026-27 for now. ${unchanged}`,
    ],
  ])("rejects %s with a plain error", (_, text, error) => {
    expect(readPlanFile(text, "2026-27")).toEqual({ error });
  });
});
