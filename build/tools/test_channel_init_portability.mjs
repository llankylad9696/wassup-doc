#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {clearCopiedState, writeChannelOwnedFiles} from "./channel_init.mjs";
import {loadEditorialContract} from "./lib/editorial_scenes.mjs";
import {loadRenderContract} from "./lib/render_input.mjs";
import {loadFreeFirstPolicy} from "./lib/free_first_router.mjs";
import {loadReviewGatewayPolicy} from "./lib/openai_review_gateway.mjs";
import {validateGeneratedImageProfile} from "./lib/generated_image_route_policy.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tempRoot = makeTestTempDir("channel-init-portability-");
const readJson = (root, relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
const digest = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const preserved = [
  "build/config/domain_strategies.json",
  "build/config/free_first_routing.json",
  "build/config/generated_image_profile.json",
  "build/config/legacy_data_contract.json",
  "build/config/review_gateway_policy.json",
  "build/tools/lib/free_first_router.mjs",
  "build/tools/lib/work_orders.mjs",
  "production/FORMAT_DNA.template.json",
];
const fixtureFiles = [...preserved,
  "build/config/documentary_sourcing_policy.json", "build/config/disk_budget.json", "build/gen.mjs",
  "build/tools/reset_episode.mjs", "build/tools/author_media_plan_generic_impl.mjs", "build/tools/research_evidence_generic.mjs",
];
assert.equal(new Set(fixtureFiles).size, fixtureFiles.length, "fixture file list is unique");
const copyFixtureFiles = () => { for (const relative of fixtureFiles) {
  const source=path.join(ROOT,relative), destination=path.join(tempRoot,relative), sourceStat=fs.lstatSync(source);
  assert(sourceStat.isFile()&&!sourceStat.isSymbolicLink(),`fixture source must be a regular non-symlink file: ${relative}`);
  const resolved=path.resolve(destination); assert(resolved.startsWith(`${path.resolve(tempRoot)}${path.sep}`),`fixture destination escapes root: ${relative}`);
  fs.mkdirSync(path.dirname(destination),{recursive:true}); fs.copyFileSync(source,destination);
} };

try {
  console.log("channel-init portability: copying bounded fixture");
  copyFixtureFiles();
  const before = new Map(preserved.map(relative => [relative, digest(path.join(tempRoot, relative))]));
  for(const relative of ["build/runtime/fixture-stale.json","build/media_plan.json","production/jobs/fixture-stale.json","production/reservations/fixture-stale.json","production/completed/fixture-stale.json","production/inbox/fixture-stale.json"]){const target=path.join(tempRoot,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,JSON.stringify({fixture:true}));}
  clearCopiedState(tempRoot);
  for(const relative of ["build/runtime/fixture-stale.json","build/media_plan.json","production/jobs/fixture-stale.json","production/reservations/fixture-stale.json","production/completed/fixture-stale.json","production/inbox/fixture-stale.json"])assert.equal(fs.existsSync(path.join(tempRoot,relative)),false,`stale fixture state cleared: ${relative}`);
  const domainId = "engineering-megaprojects";
  const domain = readJson(tempRoot, "build/config/domain_strategies.json").strategies[domainId];
  assert.ok(domain, `registered channel strategy ${domainId} must survive bootstrap`);
  console.log("channel-init portability: bootstrapping channel files");
  writeChannelOwnedFiles(tempRoot, {
    slug: "portable-test",
    name: "Portable Test Channel",
    domainId,
    strategy: domain,
    formatOverlayId: null,
    engineRoot: tempRoot,
  });

  for (const [relative, hash] of before) {
    assert.equal(digest(path.join(tempRoot, relative)), hash, `channel init must preserve engine-owned ${relative}`);
  }
  const formatDna = readJson(tempRoot, "production/FORMAT_DNA.json");
  assert.equal(formatDna.channel, "portable-test");
  assert.equal(formatDna.domainStrategy, domainId);
  assert.deepEqual(formatDna.graphics?.itemTakeover?.durationSec, [2, 5]);
  assert.equal(formatDna.channelEditorialTargets, undefined, "bootstrap format must not inherit prior channel-specific editorial targets");
  const editorial = loadEditorialContract(tempRoot, "build/config/legacy_data_contract.json");
  assert.deepEqual(editorial.authorableItems.get("hold")?.constraintRange, [2, 5]);
  assert.ok(loadRenderContract(tempRoot, "build/config/legacy_data_contract.json").groups.items.hold);

  const freeFirst = loadFreeFirstPolicy(tempRoot);
  assert.ok([1, 2].includes(freeFirst.schemaVersion) && freeFirst.tiers.length > 0);
  const review = loadReviewGatewayPolicy(tempRoot);
  assert.deepEqual(Object.keys(review.gateways).sort(), ["agentrouter", "bluesminds", "omniroute", "orcarouter"]);
  const imageProfile = readJson(tempRoot, "build/config/generated_image_profile.json");
  assert.deepEqual(validateGeneratedImageProfile(imageProfile).routeOrder, ["agent-space-api", "codex-in-house"]);
  assert.equal(readJson(tempRoot, "production/OWNED_SFX_LIBRARY.json").status, "empty-bootstrap-kit");
  assert.equal(readJson(tempRoot, "build/episode_cursor.json").episode, null, "fresh channel stays idle");

  const env = {...process.env, CI: "1", PRODUCTION_AGENT: "codex", NODE_NO_WARNINGS: "1", NO_NETWORK: "1"};
  env.MEDIA_TRANSMISSION_AUTHORITY = "";
  env.PROVIDER_TRANSMISSION_AUTHORITY = "";
  for (const key of Object.keys(env)) if (/(?:API[_-]?KEY|ACCESS[_-]?TOKEN|AUTHORIZATION|PASSWORD|SECRET|COOKIE)/i.test(key)) delete env[key];
  console.log("channel-init portability: running SFX child");
  const sfxTest = spawnSync(process.execPath, [path.join(ROOT, "build/tools/test_sfx_library.mjs")], {
      cwd: ROOT,
      encoding: "utf8",
      env: {...env, WASSUP_TEST_PROJECT_ROOT: tempRoot},
      timeout: 120_000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
      shell: false,
    });
  assert.equal(sfxTest.status, 0, `SFX library contract on initialized channel: ${sfxTest.error?.message || sfxTest.stderr || sfxTest.stdout}`);
  console.log("channel-init portability: running domain child");
  const domainTest = spawnSync(process.execPath, [path.join(ROOT, "build/tools/test_domain_portability.mjs")], {
    cwd: tempRoot,
    encoding: "utf8",
    env,
    timeout: 120_000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
    shell: false,
  });
  assert.equal(domainTest.status, 0, `domain portability contract on initialized channel: ${domainTest.error?.message || domainTest.stderr || domainTest.stdout}`);
  console.log("test_channel_init_portability: PASS (engine contracts preserved; neutral format, domain profile, and empty SFX bootstrap satisfy channel contracts)");
} finally {
  removeTempDirSafe(tempRoot);
}
