import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Course } from "@coursewise/core";
import courseSchema from "@coursewise/core/course.schema.json" with { type: "json" };
import programSchema from "@coursewise/core/program.schema.json" with { type: "json" };
import reviewSchema from "@coursewise/core/review.schema.json" with { type: "json" };
import sectionSchema from "@coursewise/core/section.schema.json" with { type: "json" };
import { Ajv2020 } from "ajv/dist/2020.js";

const ajv = new Ajv2020({ allErrors: true });
const validateCourse = ajv.compile(courseSchema);

const optionalBundles = [
  ["programs.json", ajv.compile(programSchema)],
  ["sections.json", ajv.compile(sectionSchema)],
  ["reviews.json", ajv.compile(reviewSchema)],
] as const;

type Options = {
  env: Record<string, string | undefined>;
  fetch: typeof globalThis.fetch;
  outFile: string;
};

/** R2 object key of the bundle: the `courses.json` written by `uv run ualberta-fetch`. */
export const BUNDLE_KEY = "ualberta/courses.json";

/** The only fields public pages may show (ADR-0003). Descriptions are linked out, never copied. */
const PUBLIC_FIELDS = [
  "code",
  "title",
  "credits",
  "offered",
  "calendarYear",
  "prerequisiteWording",
  "rule",
  "officialUrls",
] satisfies (keyof Course)[];

export async function fetchDataBundle({
  env,
  fetch,
  outFile,
}: Options): Promise<"real" | "synthetic"> {
  function fallBackToSynthetic(reason: string): "synthetic" {
    rmSync(outFile, { force: true });
    for (const [filename] of optionalBundles) {
      rmSync(join(dirname(outFile), filename), { force: true });
    }
    console.warn(`Data bundle: ${reason}, building with synthetic data.`);
    return "synthetic";
  }

  const { R2_ACCOUNT_ID, R2_BUCKET, R2_READ_TOKEN } = env;
  if (!R2_ACCOUNT_ID || !R2_BUCKET || !R2_READ_TOKEN) {
    return fallBackToSynthetic("R2 settings not set");
  }
  // Cloudflare REST API (what `wrangler r2 object get` uses), so no S3 signing or SDK is needed.
  const baseUrl = `https://api.cloudflare.com/client/v4/accounts/${R2_ACCOUNT_ID}/r2/buckets/${R2_BUCKET}/objects/`;
  async function download(key: string): Promise<unknown> {
    const response = await fetch(baseUrl + key, {
      headers: { Authorization: `Bearer ${R2_READ_TOKEN}` },
    }).catch(() => {
      throw new Error("R2 request failed");
    });
    if (!response.ok) throw new Error(`R2 answered ${response.status}`);
    return response.json().catch(() => {
      throw new Error("invalid JSON");
    });
  }
  // A missing bundle is the takedown path, and any other failure must not break the deploy:
  // fall back to synthetic data, where the demo banner shows. Never log the token or headers.
  let publicCourses: Record<string, unknown>[];
  try {
    const courses = await download(BUNDLE_KEY);
    if (!Array.isArray(courses)) throw new Error("bundle is not a list of courses");
    publicCourses = courses.map((course) =>
      Object.fromEntries(PUBLIC_FIELDS.map((field) => [field, course?.[field]])),
    );
    // The bundle is untrusted input: every course must match the schema the site is built on.
    const bad = publicCourses.findIndex((course) => !validateCourse(course));
    if (bad !== -1) {
      const errors = ajv.errorsText(validateCourse.errors);
      throw new Error(`course ${bad} doesn't match the course schema (${errors})`);
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    return fallBackToSynthetic(reason);
  }
  writeFileSync(outFile, JSON.stringify(publicCourses));
  console.warn(`Data bundle: ${publicCourses.length} courses downloaded.`);
  for (const [filename, validate] of optionalBundles) {
    const destination = join(dirname(outFile), filename);
    let records: unknown[];
    try {
      const data = await download(`ualberta/${filename}`);
      if (!Array.isArray(data)) throw new Error("expected an array");
      const invalid = data.findIndex((item) => !validate(item));
      if (invalid !== -1) throw new Error(`record ${invalid} failed schema validation`);
      records =
        filename === "reviews.json"
          ? data.filter((item) => item.moderationStatus === "approved")
          : data;
    } catch (error) {
      rmSync(destination, { force: true });
      console.warn(
        `Data bundle: skipping ${filename} (${error instanceof Error ? error.message : "unknown error"}).`,
      );
      continue;
    }
    writeFileSync(destination, JSON.stringify(records));
  }
  return "real";
}

// Cloudflare build step (`pnpm fetch:data`): writes where `src/lib/courses.ts` looks for real data.
if (import.meta.main) {
  const dir = new URL("../../../integrations/ualberta/data/", import.meta.url);
  mkdirSync(dir, { recursive: true });
  const outFile = new URL("courses.json", dir).pathname;
  await fetchDataBundle({ env: process.env, fetch: globalThis.fetch, outFile });
}
