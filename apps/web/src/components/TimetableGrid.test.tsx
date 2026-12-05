import { generateTimetables, type Section } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/sections.json" with { type: "json" };
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { TimetableGrid } from "./TimetableGrid.tsx";

test("adds only scheduled weekend days and lists untimed sections", () => {
  const sections = fixtures as Section[];
  if (!sections[0]) throw new Error("Expected a fixture section");
  const section: Section = {
    ...sections[0],
    meetings: [{ days: ["Sun"], startMinutes: 600, endMinutes: 660, location: "Test room" }],
  };
  const tba = { ...section, id: "tba", component: "LAB" as const, meetings: [] };
  const option = generateTimetables([section.courseCode], section.term, [section, tba]).options[0];
  expect.assert(option);
  const html = renderToStaticMarkup(
    <TimetableGrid option={option} courses={[{ code: section.courseCode }]} />,
  );
  for (const label of ["Monday", "Friday", "Sunday", "Test room", "Asynchronous / times TBA"])
    expect(html).toContain(label);
  expect(html).not.toContain("Saturday");
});
