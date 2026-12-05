import type { Course } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/courses.json" with { type: "json" };
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import {
  buildSearchUrl,
  CourseSearch,
  parseFilter,
  parseSelected,
  readSearchUrl,
  scheduleLiveAnnouncement,
} from "./CourseSearch.tsx";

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
    const html = renderToStaticMarkup(
      <CourseSearch courses={[course, synthetic("SYN 201")]} formId="course-search" />,
    );

    expect(html).toContain('href="/courses/syn-201"');
    expect(html.replaceAll(/<[^>]+>/g, "")).toContain("SYN 201 with a C- or better");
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

describe("CourseSearch navigation URL state", () => {
  test("omits default filter and empty selection from the URL", () => {
    expect(buildSearchUrl("/", { query: "", filter: "All", selected: null })).toBe("/");
    expect(buildSearchUrl("/", { query: "syn 3", filter: "All", selected: null })).toBe(
      "/?q=syn+3",
    );
  });

  test("round-trips query, filter and selected course through URL params", () => {
    const url = buildSearchUrl("/", {
      query: "syn",
      filter: "No prerequisites",
      selected: "SYN 101",
    });
    expect(url).toBe("/?q=syn&filter=no-prerequisites&course=syn-101");
    const search = url.slice(url.indexOf("?"));
    expect(readSearchUrl(search, syntheticCourses)).toEqual({
      query: "syn",
      filter: "No prerequisites",
      selected: "SYN 101",
    });
  });

  test("parses filter slugs and labels case-insensitively and ignores unknown values", () => {
    expect(parseFilter("fall")).toBe("Fall");
    expect(parseFilter("Winter")).toBe("Winter");
    expect(parseFilter("no-prerequisites")).toBe("No prerequisites");
    expect(parseFilter("No prerequisites")).toBe("No prerequisites");
    expect(parseFilter("unknown")).toBe("All");
    expect(parseFilter(null)).toBe("All");
  });

  test("parses selected courses by slug or code and ignores missing codes", () => {
    expect(parseSelected("syn-301", syntheticCourses)).toBe("SYN 301");
    expect(parseSelected("SYN 301", syntheticCourses)).toBe("SYN 301");
    expect(parseSelected("syn-999", syntheticCourses)).toBeNull();
    expect(parseSelected("", syntheticCourses)).toBeNull();
  });
});

describe("CourseSearch live-region announcements", () => {
  test("clears before restoring identical labels in a later task", () => {
    vi.useFakeTimers();
    try {
      const updates: string[] = [];
      const setText = (text: string) => {
        updates.push(text);
      };

      const cancelFirst = scheduleLiveAnnouncement("No courses match “SYN 3O1”", setText);
      expect(updates).toEqual([""]);
      vi.runAllTimers();
      expect(updates).toEqual(["", "No courses match “SYN 3O1”"]);
      cancelFirst();

      const cancelSecond = scheduleLiveAnnouncement("No courses match “SYN 3O1”", setText);
      expect(updates).toEqual(["", "No courses match “SYN 3O1”", ""]);
      vi.runAllTimers();
      expect(updates).toEqual(["", "No courses match “SYN 3O1”", "", "No courses match “SYN 3O1”"]);
      cancelSecond();
    } finally {
      vi.useRealTimers();
    }
  });

  test("cancels a pending restore when superseded or unmounted", () => {
    vi.useFakeTimers();
    try {
      const updates: string[] = [];
      const setText = (text: string) => {
        updates.push(text);
      };

      const cancelFirst = scheduleLiveAnnouncement("No courses match “SYN 3O1”", setText);
      cancelFirst();
      const cancelSecond = scheduleLiveAnnouncement("1 course matches “theory”", setText);
      vi.runAllTimers();

      expect(updates).toEqual(["", "", "1 course matches “theory”"]);
      cancelSecond();

      const cancelOnUnmount = scheduleLiveAnnouncement("8 courses", setText);
      cancelOnUnmount();
      vi.runAllTimers();

      expect(updates).toEqual(["", "", "1 course matches “theory”", ""]);
    } finally {
      vi.useRealTimers();
    }
  });
});
