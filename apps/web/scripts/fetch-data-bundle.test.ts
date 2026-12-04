import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { fetchDataBundle } from "./fetch-data-bundle.ts";

const env = {
  R2_ACCOUNT_ID: "acct",
  R2_BUCKET: "bucket",
  R2_READ_TOKEN: "secret-token",
};
const outFile = () => join(mkdtempSync(join(tmpdir(), "bundle-")), "courses.json");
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
  const fetch = () => {
    throw new Error("should not fetch");
  };
  expect(await fetchDataBundle({ env: {}, fetch, outFile: out })).toBe("synthetic");
  expect(existsSync(out)).toBe(false);
});

test("downloads the bundle from R2 with the read token and writes the courses", async () => {
  const out = outFile();
  const requests: [string, RequestInit | undefined][] = [];
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    requests.push([String(url), init]);
    return Response.json([course]);
  };
  expect(await fetchDataBundle({ env, fetch, outFile: out })).toBe("real");
  expect(requests).toEqual([
    [
      "https://api.cloudflare.com/client/v4/accounts/acct/r2/buckets/bucket/objects/ualberta/courses.json",
      { headers: { Authorization: "Bearer secret-token" } },
    ],
  ]);
  expect(JSON.parse(readFileSync(out, "utf8"))).toEqual([course]);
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
  const logged: unknown[] = [];
  const warn = console.warn;
  console.warn = (...args) => logged.push(...args);
  try {
    expect(await fetchDataBundle({ env, fetch, outFile: out })).toBe("synthetic");
  } finally {
    console.warn = warn;
  }
  expect(existsSync(out)).toBe(false);
  expect(logged.join(" ")).not.toContain("secret-token");
});

test("keeps only the public fields, so descriptions are never published", async () => {
  const out = outFile();
  const fetch = async () =>
    Response.json([{ ...course, description: "Copied calendar text", instructor: "A. Person" }]);
  await fetchDataBundle({ env, fetch, outFile: out });
  expect(JSON.parse(readFileSync(out, "utf8"))).toEqual([course]);
});
