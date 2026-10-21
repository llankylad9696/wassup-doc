#!/usr/bin/env node
// Rules free-lane-models-qualified + lane-order-claimed (user 2026-10-16): plan/tools/lane.sh runs a free model (orca:/omniroute:)
// only for a Luna-class kind it is qualified for, and never starts an order the director has CLAIMED.
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runEngineOnly} from "./lib/director_tooling.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
if (!runEngineOnly(root, "lane free route (plan/tools/lane.sh)", () => {})) process.exit(0);

const temp = makeTestTempDir("lane-free-route-");
const wt = path.join(temp, "wt"); fs.mkdirSync(wt);
const orderFor = (id, kind) => {
  const dir = path.join(temp, "plan", "orders", id); fs.mkdirSync(dir, {recursive: true});
  const file = path.join(dir, `${id}-ORDER.md`);
  fs.writeFileSync(file, `# ${id}\nKind: ${kind}\nSTART FROM: HEAD\nHISTORY: none\nAcceptance: none\n`);
  return file.replaceAll("\\", "/"); // bash patterns need forward slashes
};
const lane = (order, model, env = {}) => spawnSync("bash", [path.join(root, "plan/tools/lane.sh"), order, path.join(temp, "report.md"), path.join(temp, "lane.log"), model, "0"],
  {cwd: temp, encoding: "utf8", shell: false, timeout: 60000, env: {...process.env, LANE_WORKTREE: wt, ...env}});

const config = JSON.parse(fs.readFileSync(path.join(root, "build/config/free_lane_models.json"), "utf8"));
assert(Array.isArray(config.models) && config.models.every(m => /^(orca|omniroute|agy):/.test(m.id)), "free lane models carry a route prefix");
const unqualified = config.models.find(m => m.status !== "qualified")?.id || "orca:not-a-listed-model";

const refused = lane(orderFor("WFREE1", "mechanical"), unqualified);
assert.equal(refused.status, 66, `free-lane-models-qualified: an unqualified free model is refused (${refused.stderr})`);
assert.match(refused.stderr, /not qualified/);
const geminiRefused = lane(orderFor("WGEM1", "implementation"), "agy:gemini-3.8-flash-high");
assert.equal(geminiRefused.status, 66, "free-lane-models-qualified: the Antigravity CLI route runs only once qualified");
assert.match(geminiRefused.stderr, /not qualified/);
const complex = lane(orderFor("WFREE2", "complex"), "orca:any-model");
assert.equal(complex.status, 66, "a free model never takes complex work");
assert.match(complex.stderr, /complex work|facts\|mechanical\|implementation only/);
const noWorktree = lane(orderFor("WFREE3", "mechanical"), "orca:any-model", {LANE_FREE_QUALIFY: "1", LANE_WORKTREE: ""});
assert.notEqual(noWorktree.status, 0, "a qualification replay needs its own scratch worktree");
assert.match(noWorktree.stderr, /qualification replay needs LANE_WORKTREE/);
// Ship #9 (2026-10-19): a refused free-model dispatch must not add .worktrees/<ID> in the real repository first.
assert.ok(!fs.existsSync(path.join(root, ".worktrees", "WFREE3")), "a refused free-model dispatch creates no worktree");

const claimedOrder = orderFor("WCLAIM", "mechanical");
fs.writeFileSync(path.join(path.dirname(claimedOrder), "CLAIMED"), "director test\n");
const claimed = lane(claimedOrder, "gpt-6-luna");
assert.equal(claimed.status, 70, "lane-order-claimed: a CLAIMED order is refused before any route runs");
assert.match(claimed.stderr, /CLAIMED by the director/);
const collectedOrder = orderFor("WCOLL", "mechanical");
fs.writeFileSync(path.join(path.dirname(collectedOrder), "COLLECTED"), "");
const collected = lane(collectedOrder, "gpt-6-luna");
assert.equal(collected.status, 70, "lane-order-claimed: a COLLECTED order is never re-run by a queued lane");
assert.match(collected.stderr, /already COLLECTED/);

removeTempDirSafe(temp);
console.log("test_lane_free_route: PASS");
