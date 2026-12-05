import type { Course } from "@coursewise/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { RequirementLines, uncheckedLines } from "./RequirementLines.tsx";

const stripTags = (html: string) => html.replace(/<[^>]+>/g, "");

describe("RequirementLines clickable prerequisites", () => {
  test("links available course codes while preserving all-of and one-of phrasing", () => {
    const course: Pick<Course, "prerequisiteWording" | "rule"> = {
      prerequisiteWording:
        "SYN 201 with a C-, and one of SYN 101 and SYN 102, EXM 130, or EXM 135.",
      rule: {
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
        ],
      },
    };
    const html = renderToStaticMarkup(
      <RequirementLines
        rule={course.rule}
        availableCodes={new Set(["SYN 201", "SYN 101", "SYN 102", "EXM 130", "EXM 135"])}
        lines={uncheckedLines(course)}
      />,
    );

    expect(html).toContain('href="/courses/syn-201">SYN 201</a>');
    expect(html).toContain('href="/courses/syn-101">SYN 101</a>');
    expect(html).toContain('href="/courses/syn-102">SYN 102</a>');
    expect(html).toContain('href="/courses/exm-130">EXM 130</a>');
    expect(html).toContain('href="/courses/exm-135">EXM 135</a>');
    expect(stripTags(html)).toContain("SYN 201 with a C- or better");
    expect(stripTags(html)).toContain("One of: SYN 101 and SYN 102; EXM 130; EXM 135");
  });

  test("marks courses missing from the loaded catalogue without rendering broken links", () => {
    const course: Pick<Course, "prerequisiteWording" | "rule"> = {
      prerequisiteWording: "One of EXM 130 or OLD 113.",
      rule: {
        kind: "oneOf",
        of: [
          { kind: "course", code: "EXM 130" },
          { kind: "course", code: "OLD 113" },
        ],
      },
    };
    const html = renderToStaticMarkup(
      <RequirementLines
        rule={course.rule}
        availableCodes={new Set(["EXM 130"])}
        lines={uncheckedLines(course)}
      />,
    );

    expect(html).toContain('href="/courses/exm-130">EXM 130</a>');
    expect(html).not.toContain('href="/courses/old-113"');
    expect(stripTags(html)).toContain("EXM 130 or OLD 113 (not in this catalogue)");
  });

  test("does not self-link the current course in an exclusion rule", () => {
    const course: Pick<Course, "prerequisiteWording" | "rule"> = {
      prerequisiteWording: "Credit cannot be obtained for both SYN 340 and SYN 210.",
      rule: { kind: "exclusion", codes: ["SYN 340", "SYN 210"] },
    };
    const html = renderToStaticMarkup(
      <RequirementLines
        rule={course.rule}
        currentCode="SYN 340"
        availableCodes={new Set(["SYN 340", "SYN 210"])}
        lines={uncheckedLines(course)}
      />,
    );

    expect(html).not.toContain('href="/courses/syn-340"');
    expect(html).toContain('href="/courses/syn-210">SYN 210</a>');
    expect(stripTags(html)).toContain("No credit for both SYN 340 and SYN 210");
    expect(stripTags(html)).not.toContain("(not in this catalogue)");
  });

  test("falls back to plain label text for unparsed prerequisites", () => {
    const course: Pick<Course, "prerequisiteWording" | "rule"> = {
      prerequisiteWording: "Normally taken in the final year.",
      rule: null,
    };
    const html = renderToStaticMarkup(
      <RequirementLines
        rule={course.rule}
        availableCodes={new Set(["SYN 101"])}
        lines={uncheckedLines(course)}
      />,
    );

    expect(html).not.toContain("<a ");
    expect(stripTags(html)).toContain("Prerequisites in the official wording");
  });
});
