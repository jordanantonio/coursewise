import type { Section } from "@coursewise/core";
import fixtures from "@coursewise/ualberta/fixtures/sections.json" with { type: "json" };

// Real section data (git-ignored), if present. COURSEWISE_DATA=synthetic forces the fixtures.
const [local] = Object.values(
  import.meta.glob("../../../../integrations/ualberta/data/sections.json", {
    eager: true,
    import: "default",
  }),
);
const forceSynthetic =
  typeof process !== "undefined" && process.env?.COURSEWISE_DATA === "synthetic";
export const sections = (local && !forceSynthetic ? local : fixtures) as Section[];
