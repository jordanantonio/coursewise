import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";

// Biome's stdin mode does not report diagnostics, so lint a real file inside core.
const probe = join(import.meta.dirname, "src", "boundary-probe.tmp.ts");
afterEach(() => rmSync(probe, { force: true }));

function lint(source: string) {
  writeFileSync(probe, `${source}\n`);
  return spawnSync("pnpm", ["exec", "biome", "lint", probe], { encoding: "utf8" });
}

test.each([
  'export { x } from "@coursewise/ualberta";',
  'export { x } from "@coursewise/ualberta/src/index.ts";',
  'export { x } from "../../../integrations/ualberta/src/index.ts";',
  'export { x } from "@coursewise/example-u";',
  'export { x } from "@coursewise/example-u/fixtures/courses.json";',
  'export { x } from "../../../integrations/example-u/fixtures/courses.json";',
])("core cannot import from an integration: %s", (source) => {
  const result = lint(source);
  expect(result.status).not.toBe(0);
  expect(result.stdout + result.stderr).toContain("noRestrictedImports");
});

test("core can import its own modules", () => {
  const result = lint('export { x } from "./other.ts";');
  expect(result.status).toBe(0);
});
