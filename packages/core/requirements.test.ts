import { expect, test } from "vitest";
import { type Course, requirementLines, requirementParts } from "./src/index.ts";

const course = (prerequisiteWording: string | null, rule: Course["rule"]) =>
  ({ prerequisiteWording, rule }) as Course;

test("no wording means no prerequisites", () => {
  expect(requirementLines(course(null, null))).toEqual([]);
});

test("a single course is one line", () => {
  expect(requirementLines(course("SYN 101.", { kind: "course", code: "SYN 101" }))).toEqual([
    { label: "SYN 101", manual: null },
  ]);
});

test("a top-level all splits into one line per requirement", () => {
  const lines = requirementLines(
    course("…", {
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
    }),
  );
  expect(lines).toEqual([
    { label: "SYN 201 with a C- or better", manual: null },
    { label: "EXM 130 or EXM 135", manual: null },
  ]);
});

test("longer choices and nested groups read as plain English", () => {
  const lines = requirementLines(
    course("…", {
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
        { kind: "course", code: "EXM 135" },
      ],
    }),
  );
  expect(lines).toEqual([{ label: "One of: SYN 101 and SYN 102; EXM 130; EXM 135", manual: null }]);
});

test("a manual rule is a check-yourself line", () => {
  expect(
    requirementLines(course("…", { kind: "manual", text: "Consent of the department" })),
  ).toEqual([
    {
      label: "Consent of the department",
      manual: "We can't check this automatically. Check it against the official wording.",
    },
  ]);
});

test("wording we couldn't parse is a single check-yourself line", () => {
  expect(requirementLines(course("Normally taken in the final year.", null))).toEqual([
    {
      label: "Prerequisites in the official wording",
      manual: "We couldn't turn this wording into a rule. Read the official wording below.",
    },
  ]);
});

test("corequisites and exclusions read as plain lines that can be checked", () => {
  const coreq = { kind: "course", code: "EXM 130", concurrent: true } as const;
  const lines = requirementLines(
    course("…", {
      kind: "all",
      of: [
        coreq,
        { kind: "oneOf", of: [coreq, { ...coreq, code: "EXM 135" }] },
        { kind: "exclusion", codes: ["SYN 340", "SYN 210"] },
      ],
    }),
  );
  expect(lines).toEqual([
    { label: "EXM 130, earlier or in the same term", manual: null },
    { label: "EXM 130 or EXM 135, earlier or in the same term", manual: null },
    { label: "No credit for both SYN 340 and SYN 210", manual: null },
  ]);
});

test("requirementParts keeps structured course codes aligned with requirementLines", () => {
  expect(requirementParts(null)).toEqual([]);

  const rule: NonNullable<Course["rule"]> = {
    kind: "all",
    of: [
      { kind: "course", code: "SYN 201", minGrade: "C-" },
      {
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
          { kind: "course", code: "EXM 135" },
        ],
      },
      {
        kind: "oneOf",
        of: [
          { kind: "course", code: "EXM 130", concurrent: true },
          { kind: "course", code: "EXM 135", concurrent: true },
        ],
      },
      { kind: "exclusion", codes: ["SYN 340", "SYN 210"] },
      { kind: "manual", text: "Consent of the department" },
    ],
  };

  const parts = requirementParts(rule);
  expect(parts).toEqual([
    [{ code: "SYN 201" }, " with a C- or better"],
    [
      "One of: ",
      { code: "SYN 101" },
      " and ",
      { code: "SYN 102" },
      "; ",
      { code: "EXM 130" },
      "; ",
      { code: "EXM 135" },
    ],
    [{ code: "EXM 130" }, " or ", { code: "EXM 135" }, ", earlier or in the same term"],
    ["No credit for both ", { code: "SYN 340" }, " and ", { code: "SYN 210" }],
    ["Consent of the department"],
  ]);

  const joined = parts.map((line) =>
    line.map((part) => (typeof part === "string" ? part : part.code)).join(""),
  );
  expect(joined).toEqual(requirementLines(course("…", rule)).map((line) => line.label));
});
