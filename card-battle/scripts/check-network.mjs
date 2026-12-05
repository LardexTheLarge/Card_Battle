// Rebuild and check the network from card_battle.hocon with the challenge skill's builder.
//
// Usage:
//   node scripts/check-network.mjs [--skill-dir <folder>]
//
// The builder is not vendored here, so point this script at a clone of
// https://github.com/cognizant-ai-labs/agentic-web, either with --skill-dir, the
// AGENTIC_WEB_SKILL_DIR environment variable, or a clone at ../.vendor/agentic-web.
// The folder is the skill directory: <repo>/skills/agentify-website.
//
// It writes card_battle.network.json and agent-mcp.json only when the check passes;
// the generated files are committed, so a change here should be reviewed and committed
// too.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The site folder: the parent of this script's folder. */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Where a skill clone may be, most specific first. */
function skillCandidates(argv) {
  const fromFlag = argv.indexOf("--skill-dir");
  const candidates = [];
  if (fromFlag !== -1) {
    candidates.push(argv[fromFlag + 1]);
  }
  if (process.env.AGENTIC_WEB_SKILL_DIR) {
    candidates.push(process.env.AGENTIC_WEB_SKILL_DIR);
  }
  candidates.push(path.resolve(ROOT, "../.vendor/agentic-web/skills/agentify-website"));
  return candidates.filter(Boolean);
}

const candidates = skillCandidates(process.argv.slice(2));
const skillDir = candidates.find((folder) => existsSync(path.join(folder, "scripts/build_network.mjs")));

if (!skillDir) {
  console.error("Could not find the challenge skill's build_network.mjs. Looked in:");
  for (const folder of candidates) {
    console.error(`  ${folder}`);
  }
  console.error("");
  console.error("Clone the spec, then point this script at its skill folder:");
  console.error("  git clone https://github.com/cognizant-ai-labs/agentic-web .vendor/agentic-web");
  console.error("  node scripts/check-network.mjs");
  console.error("or pass AGENTIC_WEB_SKILL_DIR=<repo>/skills/agentify-website, or --skill-dir <folder>.");
  process.exit(2);
}

const builder = path.join(skillDir, "scripts/build_network.mjs");
const result = spawnSync(
  process.execPath,
  [builder, "card_battle.hocon", "--manifest", "agent-manifest.json", "--check"],
  { cwd: ROOT, stdio: "inherit" },
);

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
if (result.status !== 0) {
  console.error(`Network check failed with exit code ${result.status}.`);
}
process.exit(result.status ?? 1);
