import type { Program } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/programs.json" with { type: "json" };

// Real program data (git-ignored), if present. COURSEWISE_DATA=synthetic forces the fixtures.
const [local] = Object.values(
  import.meta.glob("../../../../integrations/ualberta/data/programs.json", {
    eager: true,
    import: "default",
  }),
);
const forceSynthetic =
  typeof process !== "undefined" && process.env?.COURSEWISE_DATA === "synthetic";
export const programs = (local && !forceSynthetic ? local : fixtures) as Program[];
