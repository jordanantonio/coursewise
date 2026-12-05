import type { Program } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/programs.json" with { type: "json" };

// Real program data (git-ignored), if present. COURSEWISE_DATA=synthetic forces the fixtures.
const [local] = Object.values(
  import.meta.glob("../../../../integrations/ualberta/data/programs.json", {
    eager: true,
    import: "default",
  }),
);
export const programs = (
  local && process.env.COURSEWISE_DATA !== "synthetic" ? local : fixtures
) as Program[];
