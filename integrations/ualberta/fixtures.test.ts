import courseSchema from "@coursewise/core/course.schema.json" with { type: "json" };
import { Ajv2020 } from "ajv/dist/2020.js";
import { expect, test } from "vitest";
import courses from "./fixtures/courses.json" with { type: "json" };

const validate = new Ajv2020({ allErrors: true }).compile(courseSchema);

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
