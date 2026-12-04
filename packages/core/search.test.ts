import { expect, test } from "vitest";
import { type Course, searchCourses } from "./src/index.ts";

const c = (code: string, title: string) => ({ code, title }) as Course;
const all = [
  c("SYN 101", "Foundations of Synthesis"),
  c("SYN 301", "Applied Synthesis"),
  c("EXM 130", "Examples in Practice"),
  c("EXM 135", "Examples in Theory"),
];
const codes = (query: string, courses = all) =>
  searchCourses(courses, query).map((course) => course.code);

test("an empty query returns every course", () => {
  expect(codes("  ")).toEqual(["SYN 101", "SYN 301", "EXM 130", "EXM 135"]);
});

test("matches a code prefix, ignoring case and spaces", () => {
  expect(codes("syn 3")).toEqual(["SYN 301"]);
  expect(codes("exm13")).toEqual(["EXM 130", "EXM 135"]);
});

test("a subject returns all of its courses", () => {
  expect(codes("EXM")).toEqual(["EXM 130", "EXM 135"]);
});

test("matches a course number on its own", () => {
  expect(codes("301")).toEqual(["SYN 301"]);
});

test("matches the start of words anywhere in the title", () => {
  expect(codes("theory")).toEqual(["EXM 135"]);
  expect(codes("synthesis appl")).toEqual(["SYN 301"]);
  expect(codes("heory")).toEqual([]);
});

test("an exact code match comes first", () => {
  expect(codes("exm 135", [c("EXM 200", "After EXM 135"), ...all])).toEqual([
    "EXM 135",
    "EXM 200",
  ]);
});

test("no match returns nothing", () => {
  expect(codes("SYN 3O1")).toEqual([]);
});
