import { type Course, type CourseReview, filterReviews } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/reviews.json" with { type: "json" };
import { courses, hasSyntheticCourses } from "./courses.ts";

// Real moderated reviews (git-ignored), if present. Synthetic review fixtures are loaded only
// when showing synthetic courses so demo reviews never mix with real university courses.
const [local] = Object.values(
  import.meta.glob<CourseReview[]>("../../../../integrations/ualberta/data/reviews.json", {
    eager: true,
    import: "default",
  }),
);

const forceSynthetic =
  typeof process !== "undefined" && process.env?.COURSEWISE_DATA === "synthetic";

export function selectReviews(
  catalogue: Course[],
  localData: CourseReview[] | undefined,
  syntheticOnly: boolean,
) {
  const isSyntheticReviews = syntheticOnly || hasSyntheticCourses(catalogue);
  return {
    reviews: isSyntheticReviews ? (fixtures as CourseReview[]) : (localData ?? []),
    isSyntheticReviews,
  };
}

export const { reviews, isSyntheticReviews } = selectReviews(courses, local, forceSynthetic);

/** Approved reviews for one course, safe to embed in static course pages. */
export const reviewsForCourse = (courseCode: string) => filterReviews(reviews, courseCode);
