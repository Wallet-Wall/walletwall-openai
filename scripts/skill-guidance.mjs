import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// The vault-readiness skill's Boundaries block is the pinned engine's shared guidance in its remote variant (upstream
// packages/mcp/src/guidance.ts, extracted by `npm run pin`). This writes the block between the skill's two markers, or
// with --check exits 1 when the skill's block differs. It never adds the markers.
const guidance = pathToFileURL(resolve(".upstream/source/packages/mcp/src/guidance.ts")).href;
const { BOUNDARIES_END, BOUNDARIES_START, boundariesBlock } = await import(guidance);
const path = "plugin/skills/vault-readiness/SKILL.md";
const text = await readFile(path, "utf8");
const start = text.indexOf(BOUNDARIES_START);
const end = text.indexOf(BOUNDARIES_END);
if (start < 0 || end < start || text.includes(BOUNDARIES_START, start + 1) || text.includes(BOUNDARIES_END, end + 1)) {
  throw Error("The skill needs exactly one Boundaries block between its markers.");
}
const next = text.slice(0, start) + boundariesBlock("remote") + text.slice(end + BOUNDARIES_END.length);
if (process.argv.includes("--check")) {
  if (next !== text) {
    console.error("The skill's Boundaries block differs from the pinned engine. Run: npm run skill:guidance");
    process.exit(1);
  }
  console.log("The skill's Boundaries block matches the pinned engine.");
} else {
  await writeFile(path, next);
  console.log("Wrote the pinned engine's remote Boundaries block into the skill.");
}
