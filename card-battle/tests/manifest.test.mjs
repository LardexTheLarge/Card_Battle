import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { registerActions } from "../site-actions.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function readJson(relativePath) {
  return JSON.parse(readFileSync(join(root, relativePath), "utf8"));
}

const manifest = readJson("agent-manifest.json");
const network = readJson("card_battle.network.json");
const links = readJson("links.json");

test("the manifest describes a static, self-contained bundle", () => {
  assert.equal(manifest.deployment.mode, "static");
  assert.equal(manifest.deployment.self_contained_runtime, true);
  assert.equal(manifest.deployment.public_mcp_facade, false);
  assert.equal(manifest.llm_router.mock, false);
  assert.ok(manifest.llm_router.base_url.startsWith("https://"));
  assert.ok(manifest.llm_router.byok_router.startsWith("https://"));
  // base_url and byok_router may be the same router; they only have to differ when the
  // site pays for visitors' calls (publisher_funded), which this site does not.
  assert.ok(!manifest.llm_router.publisher_funded);
});

test("the manifest points at files that exist", () => {
  const paths = [
    manifest.actions.module,
    manifest.actions.bridge,
    manifest.networks[0].hocon,
    "./links.json",
    "./runtime/index.js",
    "./runtime/sandbox-worker.js",
  ];
  for (const path of paths) {
    assert.ok(existsSync(join(root, path)), `${path} exists`);
  }
  assert.ok(existsSync(join(root, ".well-known/nsdeploy.json")));
  assert.ok(existsSync(join(root, ".well-known/nsdeploy-agent.json")));
  assert.ok(existsSync(join(root, "agent-mcp.json")));
});

test("the network, its file and the manifest agree", () => {
  // The network file carries no name of its own: identity comes from the manifest and
  // the file name, which is why the two must be checked together.
  assert.equal(manifest.networks[0].name, "card_battle");
  assert.equal(manifest.networks[0].front_man, "arena_master");
  assert.equal(manifest.networks[0].hocon, "./card_battle.network.json");
  assert.equal(readJson("agent-mcp.json").network, manifest.networks[0].name);
  assert.equal(readJson("agent-mcp.json").front_man, manifest.networks[0].front_man);

  const agents = new Set(network.tools.map((tool) => tool.name));
  assert.deepEqual([...agents].sort(), ["arena_master", "player_a", "player_b"]);
  assert.ok(agents.has(manifest.networks[0].front_man), "the front man is defined");

  // Every delegation target must exist, or an agent could never be reached.
  for (const tool of network.tools) {
    for (const target of tool.tools || []) {
      assert.ok(agents.has(target), `${tool.name} delegates only to defined agents (${target})`);
    }
  }
  const reachable = new Set([manifest.networks[0].front_man]);
  for (const tool of network.tools) {
    if (tool.name === manifest.networks[0].front_man) (tool.tools || []).forEach((t) => reachable.add(t));
  }
  assert.deepEqual([...reachable].sort(), ["arena_master", "player_a", "player_b"], "every agent is reachable from the front man");
});

test("the sample queries are the same in the manifest and the network", () => {
  assert.deepEqual(manifest.networks[0].sample_queries, network.metadata.sample_queries);
  assert.ok(manifest.networks[0].sample_queries.length >= 4);
});

test("every manifest tool is a registered action, and vice versa", () => {
  const defs = [];
  registerActions({ register: (definition) => defs.push(definition) });
  assert.deepEqual(
    manifest.actions.agentTools.slice().sort(),
    defs.map((definition) => definition.name).sort(),
  );
});

test("the read is listed before the moves, so an agent reads first", () => {
  assert.equal(manifest.actions.agentTools[0], "get_arena_state");
});

test("the network never names a website_* tool the manifest does not list", () => {
  const listed = new Set(manifest.actions.agentTools.map((name) => `website_${name}`));
  const mentioned = JSON.stringify(network).match(/website_[a-z_]+/g) || [];
  for (const name of mentioned) {
    assert.ok(listed.has(name), `${name} is listed in actions.agentTools`);
  }
});

test("no agent instructions carry a leftover placeholder or a TODO", () => {
  const text = JSON.stringify(network);
  assert.ok(!text.includes("TODO"), "no TODO markers");
  assert.ok(!/<[a-z_]+>/i.test(text), "no <placeholder> markers");
  assert.ok(!text.includes("demo_mode"), "no demo mode");
});

test("the exports name this network and its front man", () => {
  const exported = manifest.linking.exports[0];
  assert.equal(exported.network, "card_battle");
  assert.equal(exported.front_man, "arena_master");
  assert.ok(exported.aliases.includes("card_battle"));
  assert.ok(links.networks.card_battle, "links.json lists the network");
  assert.equal(links.version, 1);
});

test("no secret or local address is published", () => {
  const text = [
    readFileSync(join(root, "agent-manifest.json"), "utf8"),
    readFileSync(join(root, "card_battle.network.json"), "utf8"),
    readFileSync(join(root, "links.json"), "utf8"),
  ].join("\n");
  assert.ok(!/127\.0\.0\.1|localhost/.test(text), "no loopback address");
  assert.ok(!/sk-[A-Za-z0-9]/.test(text), "no API key");
});
