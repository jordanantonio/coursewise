import { expect, test } from "vitest";
import type { CalendarRule } from "./src/calendar-rule.generated.ts";
import { evaluateCalendarRule } from "./src/calendar-rule.ts";

test("exclusive alternatives cannot claim the same earned course twice", () => {
  const course = (code: string) => ({ kind: "course" as const, code });
  const facts = { credits: new Map([["SYN 101", 3]]) };
  const rule: CalendarRule = {
    kind: "exclusive",
    children: [
      { kind: "any", children: [course("EXM 101"), course("SYN 101")] },
      course("SYN 101"),
    ],
  };
  expect(evaluateCalendarRule(rule, facts)).toBe("unmet");
  facts.credits.set("EXM 101", 3);
  expect(
    evaluateCalendarRule(
      {
        kind: "exclusive",
        children: [
          { kind: "any", children: [course("SYN 101"), course("EXM 101")] },
          course("SYN 101"),
        ],
      },
      facts,
    ),
  ).toBe("met");
});
