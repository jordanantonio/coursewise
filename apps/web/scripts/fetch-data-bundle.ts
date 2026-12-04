import { mkdirSync, writeFileSync } from "node:fs";
import type { Course } from "@coursewise/core";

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
  const { R2_ACCOUNT_ID, R2_BUCKET, R2_READ_TOKEN } = env;
  if (!R2_ACCOUNT_ID || !R2_BUCKET || !R2_READ_TOKEN) {
    console.warn("Data bundle: R2 settings not set, building with synthetic data.");
    return "synthetic";
  }
  // Cloudflare REST API (what `wrangler r2 object get` uses), so no S3 signing or SDK is needed.
  const url = `https://api.cloudflare.com/client/v4/accounts/${R2_ACCOUNT_ID}/r2/buckets/${R2_BUCKET}/objects/${BUNDLE_KEY}`;
  // A missing bundle is the takedown path, and any other failure must not break the deploy:
  // fall back to synthetic data, where the demo banner shows. Never log the token or headers.
  let courses: unknown;
  try {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${R2_READ_TOKEN}` } });
    if (!response.ok) throw new Error(`R2 answered ${response.status}`);
    courses = await response.json();
    if (!Array.isArray(courses)) throw new Error("bundle is not a list of courses");
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    console.warn(`Data bundle: ${reason}, building with synthetic data.`);
    return "synthetic";
  }
  const publicCourses = courses.map((course) =>
    Object.fromEntries(PUBLIC_FIELDS.map((field) => [field, course[field]])),
  );
  writeFileSync(outFile, JSON.stringify(publicCourses));
  console.warn(`Data bundle: ${courses.length} courses downloaded.`);
  return "real";
}

// Cloudflare build step (`pnpm fetch:data`): writes where `src/lib/courses.ts` looks for real data.
if (import.meta.main) {
  const dir = new URL("../../../integrations/ualberta/data/", import.meta.url);
  mkdirSync(dir, { recursive: true });
  const outFile = new URL("courses.json", dir).pathname;
  await fetchDataBundle({ env: process.env, fetch: globalThis.fetch, outFile });
}
