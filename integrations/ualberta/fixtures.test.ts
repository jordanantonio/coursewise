import courseSchema from "@coursewise/core/course.schema.json" with { type: "json" };
import programSchema from "@coursewise/core/program.schema.json" with { type: "json" };
import reviewSchema from "@coursewise/core/review.schema.json" with { type: "json" };
import sectionSchema from "@coursewise/core/section.schema.json" with { type: "json" };
import { Ajv2020 } from "ajv/dist/2020.js";
import { expect, test } from "vitest";
import courses from "./fixtures/courses.json" with { type: "json" };
import programs from "./fixtures/programs.json" with { type: "json" };
import reviews from "./fixtures/reviews.json" with { type: "json" };
import sections from "./fixtures/sections.json" with { type: "json" };

const ajv = new Ajv2020({ allErrors: true });
const validate = ajv.compile(courseSchema);
const validateProgram = ajv.compile(programSchema);
const validateReview = ajv.compile(reviewSchema);
const validateSection = ajv.compile(sectionSchema);

test.each(courses.map((course) => [course.code, course]))(
  "%s matches the course schema",
  (_, course) => {
    expect(validate(course), JSON.stringify(validate.errors)).toBe(true);
  },
);

// Real UAlberta data is never committed (ADR-0003): fixtures use made-up subjects and URLs.
test.each(courses.map((course) => [course.code, course]))("%s is synthetic", (_, course) => {
  expect(course.code).toMatch(/^(SYN|EXM) /);
  for (const url of Object.values(course.officialUrls))
    expect(new URL(url).hostname).toMatch(/\.example\.edu$/);
});

test("the schema rejects an unknown rule kind", () => {
  const course = { ...courses[0], rule: { kind: "maybe", code: "SYN 101" } };
  expect(validate(course)).toBe(false);
});

test.each(programs.map((program) => [`${program.id}@${program.calendarYear}`, program]))(
  "%s matches the program schema",
  (_, program) => {
    expect(validateProgram(program), JSON.stringify(validateProgram.errors)).toBe(true);
  },
);

test.each(programs.map((program) => [`${program.id}@${program.calendarYear}`, program]))(
  "%s program fixture is synthetic",
  (_, program) => {
    expect(program.id).toMatch(/^example\//);
    expect(new URL(program.officialUrl).hostname).toMatch(/\.example\.edu$/);
  },
);

test("the program schema rejects an unknown group kind or empty selector", () => {
  const badGroup = { ...programs[0], groups: [{ kind: "gpa", id: "g", label: "GPA" }] };
  expect(validateProgram(badGroup)).toBe(false);
  const emptySelector = {
    ...programs[0],
    groups: [{ kind: "units", id: "u", label: "Any", minUnits: 3, from: {} }],
  };
  expect(validateProgram(emptySelector)).toBe(false);
});

test.each(sections.map((section) => [section.id, section]))(
  "%s matches the section schema",
  (_, section) => {
    expect(validateSection(section), JSON.stringify(validateSection.errors)).toBe(true);
  },
);

test.each(sections.map((section) => [section.id, section]))(
  "%s section fixture is synthetic with valid meeting times",
  (_, section) => {
    expect(section.courseCode).toMatch(/^(SYN|EXM) /);
    expect(new URL(section.officialUrl).hostname).toMatch(/\.example\.edu$/);
    for (const m of section.meetings) {
      expect(m.endMinutes).toBeGreaterThan(m.startMinutes);
    }
  },
);

test("the section schema rejects an unknown component or weekday", () => {
  const badComponent = { ...sections[0], component: "WORKSHOP" };
  expect(validateSection(badComponent)).toBe(false);
  const badDay = {
    ...sections[0],
    meetings: [{ days: ["Funday"], startMinutes: 600, endMinutes: 650 }],
  };
  expect(validateSection(badDay)).toBe(false);
});

test("the section schema rejects impossible calendar dates and accepts valid leap dates", () => {
  for (const badDate of [
    "2026-13-01",
    "2026-00-01",
    "2026-02-29",
    "2026-02-30",
    "2026-04-31",
    "1900-02-29",
    "0000-01-01",
  ]) {
    expect(
      validateSection({
        ...sections[0],
        meetings: [{ days: ["Mon"], startMinutes: 600, endMinutes: 650, startDate: badDate }],
      }),
      `expected startDate ${badDate} to fail`,
    ).toBe(false);
    expect(
      validateSection({
        ...sections[0],
        meetings: [{ days: ["Mon"], startMinutes: 600, endMinutes: 650, endDate: badDate }],
      }),
      `expected endDate ${badDate} to fail`,
    ).toBe(false);
  }
  for (const goodDate of ["2024-02-29", "2000-02-29", "2026-09-01"]) {
    expect(
      validateSection({
        ...sections[0],
        meetings: [
          {
            days: ["Mon"],
            startMinutes: 600,
            endMinutes: 650,
            startDate: goodDate,
            endDate: goodDate,
          },
        ],
      }),
      `expected ${goodDate} to pass`,
    ).toBe(true);
  }
});

test.each(reviews.map((review) => [review.id, review]))(
  "%s matches the review schema",
  (_, review) => {
    expect(validateReview(review), JSON.stringify(validateReview.errors)).toBe(true);
  },
);

test.each(reviews.map((review) => [review.id, review]))(
  "%s review fixture is synthetic and approved",
  (_, review) => {
    expect(review.courseCode).toMatch(/^(SYN|EXM) /);
    expect(review.moderationStatus).toBe("approved");
  },
);

test("the review schema rejects reviewer PII fields and out-of-range ratings", () => {
  const withPii = { ...reviews[0], reviewerName: "Pat Student" };
  expect(validateReview(withPii)).toBe(false);
  const outOfRange = {
    ...reviews[0],
    ratings: { ...reviews[0].ratings, overall: 6 },
  };
  expect(validateReview(outOfRange)).toBe(false);
});
