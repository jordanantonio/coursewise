import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compileFromFile } from "json-schema-to-typescript";
import { expect, test } from "vitest";

// The committed types must match what `pnpm --filter @coursewise/core gen:types` produces.
test.each([
  ["calendar-rule.schema.json", "calendar-rule.generated.ts"],
  ["course.schema.json", "course.generated.ts"],
  ["program.schema.json", "program.generated.ts"],
  ["section.schema.json", "section.generated.ts"],
  ["review.schema.json", "review.generated.ts"],
])("%s generated types are up to date", async (schema, generated) => {
  const fresh = await compileFromFile(join(import.meta.dirname, "schema", schema), {
    cwd: join(import.meta.dirname, "schema"),
  });
  const committed = readFileSync(join(import.meta.dirname, "src", generated), "utf8");
  expect(committed, "Types are stale: run `pnpm gen:types`").toBe(fresh);
});
