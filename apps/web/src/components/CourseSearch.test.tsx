import type { Course } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/courses.json" with { type: "json" };
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { CourseSearch } from "./CourseSearch.tsx";

const syntheticCourses = fixtures as Course[];
const synthetic = (code: string): Course => {
  const found = syntheticCourses.find((c) => c.code === code);
  if (!found) throw new Error(`Missing synthetic fixture: ${code}`);
  return found;
};

describe("CourseSearch selected-course panel official wording", () => {
  test("shows the official wording and calendar link for unparsed prerequisites", () => {
    const course = synthetic("SYN 399");
    const html = renderToStaticMarkup(<CourseSearch courses={[course]} formId="course-search" />);

    expect(html).toContain("Read the official wording below.");
    expect(html).toContain("Official wording");
    expect(html).toContain(`“${course.prerequisiteWording}”`);
    expect(html).toContain(
      `<a href="${course.officialUrls.calendar}">See it in the 2026–27 calendar</a>`,
    );
  });

  test("shows the official wording alongside parsed prerequisite rules", () => {
    const course = synthetic("SYN 301");
    const html = renderToStaticMarkup(<CourseSearch courses={[course]} formId="course-search" />);

    expect(html).toContain("SYN 201 with a C- or better");
    expect(html).toContain("Official wording");
    expect(html).toContain(`“${course.prerequisiteWording}”`);
    expect(html).toContain(
      `<a href="${course.officialUrls.calendar}">See it in the 2026–27 calendar</a>`,
    );
  });

  test("omits the official wording box when a course has no prerequisites", () => {
    const course = synthetic("SYN 101");
    const html = renderToStaticMarkup(<CourseSearch courses={[course]} formId="course-search" />);

    expect(html).toContain("None needed");
    expect(html).not.toContain("Official wording");
  });
});

describe("CourseSearch no-results guidance", () => {
  test("omits synthetic-specific examples from no-results hints", () => {
    const html = renderToStaticMarkup(<CourseSearch courses={[]} formId="course-search" />);

    expect(html).toContain("Check the code, or try part of the title.");
    expect(html).not.toMatch(/synthesis|SYN/i);
  });
});
