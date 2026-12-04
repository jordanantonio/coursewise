// One data file per university per calendar year (/data/ualberta/2026-27.json), for islands
// that need every course in the browser (My plan, #20).
import type { APIRoute } from "astro";
import { courses } from "../../../lib/courses.ts";

export function getStaticPaths() {
  return [...new Set(courses.map((c) => c.calendarYear))].map((calendarYear) => ({
    params: { calendarYear },
  }));
}

export const GET: APIRoute = ({ params }) =>
  Response.json(courses.filter((c) => c.calendarYear === params.calendarYear));
