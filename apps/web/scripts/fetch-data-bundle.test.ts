import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import programs from "@coursewise/ualberta/fixtures/programs.json" with { type: "json" };
import reviews from "@coursewise/ualberta/fixtures/reviews.json" with { type: "json" };
import sections from "@coursewise/ualberta/fixtures/sections.json" with { type: "json" };
import { expect, test, vi } from "vitest";
import { fetchDataBundle } from "./fetch-data-bundle.ts";

const env = {
  R2_ACCOUNT_ID: "acct",
  R2_BUCKET: "bucket",
  R2_READ_TOKEN: "secret-token",
};
const outFile = () => join(mkdtempSync(join(tmpdir(), "bundle-")), "courses.json");
function seedStaleBundle(out: string) {
  const paths = ["courses.json", "programs.json", "sections.json", "reviews.json"].map((name) =>
    join(dirname(out), name),
  );
  for (const path of paths) writeFileSync(path, "stale");
  return paths;
}

const course = {
  code: "ABC 101",
  title: "A course",
  credits: 3,
  offered: ["Fall"],
  calendarYear: "2026-27",
  prerequisiteWording: null,
  rule: null,
  officialUrls: { catalogue: "https://x.example.edu/a", calendar: "https://x.example.edu/b" },
};

test("without R2 settings it uses synthetic data and makes no request", async () => {
  const out = outFile();
  const paths = seedStaleBundle(out);
  const fetch = () => {
    throw new Error("should not fetch");
  };
  expect(await fetchDataBundle({ env: {}, fetch, outFile: out })).toBe("synthetic");
  for (const path of paths) expect(existsSync(path)).toBe(false);
});

test("downloads the bundle from R2 with the read token and writes the courses", async () => {
  const out = outFile();
  const objects = {
    "courses.json": [course],
    "programs.json": programs,
    "sections.json": sections,
    "reviews.json": ["approved", "pending", "rejected"].map((moderationStatus) => ({
      ...reviews[0],
      moderationStatus,
    })),
  };
  const fetch = vi.fn(async (url: string | URL | Request, _init?: RequestInit) =>
    Response.json(objects[String(url).split("/").pop() as keyof typeof objects]),
  );
  expect(await fetchDataBundle({ env, fetch, outFile: out })).toBe("real");
  for (const [filename, records] of Object.entries(objects)) {
    expect(fetch).toHaveBeenCalledWith(
      `https://api.cloudflare.com/client/v4/accounts/acct/r2/buckets/bucket/objects/ualberta/${filename}`,
      { headers: { Authorization: "Bearer secret-token" } },
    );
    const saved = JSON.parse(readFileSync(join(dirname(out), filename), "utf8"));
    expect(saved).toEqual(filename === "reviews.json" ? [objects["reviews.json"][0]] : records);
  }
});

test.each([
  ["the bundle was deleted", async () => new Response("not found", { status: 404 })],
  ["the token is rejected", async () => new Response("denied", { status: 403 })],
  [
    "the network fails",
    async () => {
      throw new TypeError("fetch failed");
    },
  ],
  ["the bundle is not a course list", async () => Response.json({ oops: true })],
  [
    "a course doesn't match the schema",
    async () => Response.json([course, { ...course, code: "ABC 102", rule: { kind: "maybe" } }]),
  ],
])("falls back to synthetic data when %s, without logging the token", async (_, fetch) => {
  const out = outFile();
  const paths = seedStaleBundle(out);
  const logged: unknown[] = [];
  const warn = console.warn;
  console.warn = (...args) => logged.push(...args);
  try {
    expect(await fetchDataBundle({ env, fetch, outFile: out })).toBe("synthetic");
  } finally {
    console.warn = warn;
  }
  for (const path of paths) expect(existsSync(path)).toBe(false);
  expect(logged.join(" ")).not.toContain("secret-token");
});

test("keeps only the public fields, so descriptions are never published", async () => {
  const out = outFile();
  const fetch = async () =>
    Response.json([{ ...course, description: "Copied calendar text", instructor: "A. Person" }]);
  await fetchDataBundle({ env, fetch, outFile: out });
  expect(JSON.parse(readFileSync(out, "utf8"))).toEqual([course]);
});

test.each([
  ["404", () => new Response(null, { status: 404 })],
  ["invalid second record", (records: unknown[]) => Response.json([...records, {}])],
])("removes stale optional files after %s and keeps courses", async (_, optionalResponse) => {
  const out = outFile();
  const optional = {
    "programs.json": programs,
    "sections.json": sections,
    "reviews.json": reviews,
  };
  for (const filename of Object.keys(optional))
    writeFileSync(join(dirname(out), filename), "stale");
  const fetch = async (url: string | URL | Request) => {
    if (String(url).endsWith("/courses.json")) return Response.json([course]);
    const filename = String(url).split("/").pop() as keyof typeof optional;
    return optionalResponse(optional[filename]);
  };
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    expect(await fetchDataBundle({ env, fetch, outFile: out })).toBe("real");
    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual([course]);
    for (const filename of Object.keys(optional)) {
      expect(existsSync(join(dirname(out), filename))).toBe(false);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(`skipping ${filename}`));
    }
  } finally {
    warn.mockRestore();
  }
});
