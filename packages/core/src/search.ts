import type { Course } from "./course.generated.ts";

const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);
const compact = (text: string) => words(text).join("");

/**
 * Courses whose code, subject, number or title match the query, in their original order,
 * with an exact code match first. An empty query matches every course.
 */
export function searchCourses(courses: readonly Course[], query: string): Course[] {
  const q = compact(query);
  if (q === "") return [...courses];
  const queryWords = words(query);
  const matches = courses.filter((course) => {
    const code = compact(course.code);
    const number = words(course.code).at(-1) ?? "";
    const title = words(course.title);
    return (
      code.startsWith(q) ||
      number.startsWith(q) ||
      queryWords.every((w) => title.some((t) => t.startsWith(w)))
    );
  });
  const exact = matches.findIndex((course) => compact(course.code) === q);
  if (exact > 0) matches.unshift(...matches.splice(exact, 1));
  return matches;
}
