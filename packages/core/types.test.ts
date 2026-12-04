import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compileFromFile } from "json-schema-to-typescript";
import { expect, test } from "vitest";

// The committed types must match what `pnpm --filter @coursewise/core gen:types` produces.
test("generated types are up to date with the schema", async () => {
  const fresh = await compileFromFile(join(import.meta.dirname, "schema", "course.schema.json"));
  const committed = readFileSync(join(import.meta.dirname, "src", "course.generated.ts"), "utf8");
  expect(committed, "Types are stale: run `pnpm --filter @coursewise/core gen:types`").toBe(fresh);
});
