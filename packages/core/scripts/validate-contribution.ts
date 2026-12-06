import { readFileSync } from "node:fs";
import { validateCourseList, validateProgramList } from "../src/contribute.ts";

/**
 * Validates a GitHub Issue body containing a fenced ```json block of Program or Course records.
 * Usage: node packages/core/scripts/validate-contribution.ts [path-to-body.md]
 * Prints a Markdown review summary to stdout. Exits 0 if valid, 1 if invalid.
 */
function extractJsonBlock(markdown: string): string | null {
  const match = markdown.match(/```json\s*([\s\S]*?)```/i);
  if (match?.[1]) return match[1].trim();
  const trimmed = markdown.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) return trimmed;
  return null;
}

function detectKind(markdown: string, parsed: unknown): "program" | "course" {
  if (/program\.schema\.json/i.test(markdown)) return "program";
  if (/course\.schema\.json/i.test(markdown)) return "course";
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  if (typeof first === "object" && first !== null && "groups" in first) return "program";
  return "course";
}

function main() {
  const filePath = process.argv[2];
  const body = filePath ? readFileSync(filePath, "utf8") : readFileSync(0, "utf8");
  const rawJson = extractJsonBlock(body);

  if (!rawJson) {
    console.log(
      [
        "### Validation failed",
        "",
        "No ```json code block was found in this issue. Use `/contribute` to generate validated JSON and paste it inside a ```json fence.",
      ].join("\n"),
    );
    process.exit(1);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    console.log(
      [
        "### Validation failed",
        "",
        `JSON syntax error: ${error instanceof Error ? error.message : String(error)}`,
      ].join("\n"),
    );
    process.exit(1);
  }

  const kind = detectKind(body, parsed);
  const result = kind === "program" ? validateProgramList(parsed) : validateCourseList(parsed);

  if (!result.ok) {
    console.log(
      [
        `### Schema validation failed (${kind})`,
        "",
        ...result.errors.map((err) => `- \`${err}\``),
      ].join("\n"),
    );
    process.exit(1);
  }

  const count = result.value.length;
  const summaryLines =
    kind === "program"
      ? (
          result.value as ReturnType<typeof validateProgramList> extends {
            ok: true;
            value: infer V;
          }
            ? V
            : never
        ).map((p) => `- **${p.title}** (\`${p.id}\`, ${p.calendarYear}, ${p.groups.length} groups)`)
      : (
          result.value as ReturnType<typeof validateCourseList> extends { ok: true; value: infer V }
            ? V
            : never
        ).map((c) => `- **${c.code}** — ${c.title} (${c.calendarYear})`);

  const importHint =
    kind === "program"
      ? "`uv run ualberta-import programs <saved-file.json>` then upload `integrations/ualberta/data/programs.json` to the private R2 bucket (do not commit real university data to git, per ADR-0003)."
      : "Review against the official calendar URL, apply to the local bundle (`integrations/ualberta/data/courses.json` or `fixes.json`), and upload to the private R2 bucket (do not commit real university data to git, per ADR-0003).";

  console.log(
    [
      `### Schema validation passed (${count} ${kind} record${count === 1 ? "" : "s"})`,
      "",
      ...summaryLines,
      "",
      `**Maintainer import note:** ${importHint}`,
    ].join("\n"),
  );
}

main();
