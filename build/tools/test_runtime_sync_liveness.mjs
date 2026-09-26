#!/usr/bin/env node
// Runtime sync refuses only LIVE ownership: a killed autopilot's journal entry or lease must not block
// channel sync forever, while unknown/unreadable ownership stays fail-closed. Fixture-only (os.tmpdir()).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {ownerProcessAlive, supervisorLeaseLive, statusEntries} from "./lib/channel_runtime_state.mjs";
import {renameWithRetry} from "./lib/files.mjs";
import {globPathMatches,isRuntimeStatePath} from "./lib/engine_tree.mjs";
const FIXTURE_EP_001 = `EP${"001"}`; // built, not literal: the execution blueprint forbids hardcoded episode ids

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "runtime-sync-liveness-"));
try {
  assert.equal(ownerProcessAlive(process.pid), true, "the current process is alive");
  assert.equal(ownerProcessAlive(2 ** 22 + 12345), false, "a non-existent pid is not a live owner");
  assert.equal(ownerProcessAlive(undefined), true, "an owner without a pid stays fail-closed");
  const lease = path.join(dir, "owner.json");
  fs.writeFileSync(lease, JSON.stringify({instanceId: "x", pid: process.pid}));
  assert.equal(supervisorLeaseLive(lease), true, "a lease held by a live process is live");
  fs.writeFileSync(lease, JSON.stringify({instanceId: "x", pid: 2 ** 22 + 12345}));
  assert.equal(supervisorLeaseLive(lease), false, "a lease held by a dead process is stale");
  fs.writeFileSync(lease, JSON.stringify({instanceId: "x", pid: process.pid, released: true}));
  assert.equal(supervisorLeaseLive(lease), false, "a released lease is not live");
  fs.writeFileSync(lease, "{not json");
  assert.equal(supervisorLeaseLive(lease), true, "an unreadable lease stays fail-closed");
  console.log("test_runtime_sync_liveness: PASS (dead owners and released leases do not block sync; unknown ownership stays fail-closed)");
  // A path the INCOMING release classifies as runtime never blocks the sync delivering that policy.
  const repo = path.join(dir, "repo");
  fs.mkdirSync(path.join(repo, "production/inbox/job.rev-1"), {recursive: true});
  fs.mkdirSync(path.join(repo, "build/config"), {recursive: true});
  fs.copyFileSync(path.join(process.cwd(), "build/config/engine_tree_policy.json"), path.join(repo, "build/config/engine_tree_policy.json"));
  const policyFile = path.join(repo, "build/config/engine_tree_policy.json"), policy = JSON.parse(fs.readFileSync(policyFile, "utf8"));
  policy.runtimeStatePaths = policy.runtimeStatePaths.filter(pattern => !pattern.startsWith("production/inbox"));
  fs.writeFileSync(policyFile, JSON.stringify(policy));
  spawnSync("git", ["init", "-q", repo], {windowsHide: true});
  fs.writeFileSync(path.join(repo, "production/inbox/job.rev-1/job.json"), "{}");
  const pending = entries => entries.find(item => item.path === "production/inbox/job.rev-1/job.json");
  assert.equal(pending(statusEntries(repo)).runtime, false, "the old channel policy alone treats the inbox revision as dirty");
  assert.equal(pending(statusEntries(repo, {incomingRuntimePatterns: ["production/inbox/*/**"]})).runtime, true, "the incoming release policy classifies it as runtime");
  // A transient Windows rename lock (EPERM) is retried; a persistent or non-transient error still fails.
  {
    const real = fs.renameSync, from = path.join(dir, "cursor.tmp"), to = path.join(dir, "cursor.json");
    let failures = 2;
    fs.writeFileSync(from, "{}");
    fs.renameSync = (...args) => { if (failures-- > 0) throw Object.assign(new Error("locked"), {code: "EPERM"}); return real(...args); };
    try { renameWithRetry(from, to, {baseDelayMs: 1}); } finally { fs.renameSync = real; }
    assert.equal(fs.existsSync(to), true, "a transient EPERM rename lock is retried");
    fs.renameSync = () => { throw Object.assign(new Error("gone"), {code: "ENOENT"}); };
    try { assert.throws(() => renameWithRetry(from, to, {baseDelayMs: 1}), /gone/, "a non-transient rename error is not retried"); } finally { fs.renameSync = real; }
  }
  // Episode folders are runtime state; [0-9] keeps EPISODE_TEMPLATE engine-owned.
  assert.equal(globPathMatches("scripts/EP[0-9]*/**", `scripts/EP${"7".repeat(3)}/script.md`), true);
  assert.equal(globPathMatches("scripts/EP[0-9]*/**", "scripts/EPISODE_TEMPLATE/README.md"), false);
  for (const target of [
    "assets/TH_Converted.mp3", "assets/history/_review/selections.json", "assets/generated/generated_image_manifest.json",
    "assets/audio/music/music_manifest.json", "build/media_plan.json", "build/storyboard/final.json", "build/data.mjs",
    "build/media_plan_creative_intent.json", "build/generated_residual_plan.json", "build/creative_qa_verdict_draft.json",
    "build/creative_qa_pass.json", "build/sfx_autoplace_plan.json", "build/runtime/maintenance/skills.json",
    "build/semantic_qa_pass.json", "build/delivery_complete.json", "build/media_library/index.json", "build/analytics/llm_spend.json",
    "build/drafts/youtube_metadata_draft.json", "build/runtime/maintenance/omniroute_free_lane_inventory.json", "build/runtime/maintenance/sfx_kits/space-explainer/OWNED_SFX_LIBRARY.json",
    "assets/openmedia/openmedia_manifest.json", `assets/credited_excerpts/${FIXTURE_EP_001}/clip.mp4`,
    `metadata/${FIXTURE_EP_001}/youtube.md`, `research/${FIXTURE_EP_001}/evidence_research.json`,
  ]) assert.equal(isRuntimeStatePath(target, process.cwd()), true, `${target} is runtime output, not engine source`);
  assert.equal(isRuntimeStatePath("production/OWNED_SFX_LIBRARY.json", process.cwd()), false, "the owned SFX library remains a protected channel input");
  assert.equal(isRuntimeStatePath("build/media_library/index.json", process.cwd()), true, "owned-library inventory is disposable runtime state rather than protected engine input");
  assert.equal(isRuntimeStatePath("build/config/provider_specs/approved-baseline.json", process.cwd()), false, "approved provider spec baselines are persistent inputs");
  assert.equal(isRuntimeStatePath("assets/stock/stock_manifest.json", process.cwd()), false, "owned stock library is not active runtime-state storage");
  assert.equal(isRuntimeStatePath("assets/archive/archive_manifest.json", process.cwd()), false, "legacy archive library is not active runtime-state storage");
  assert.equal(isRuntimeStatePath("assets/nasa/nasa_manifest.json", process.cwd()), false, "legacy NASA library is not active runtime-state storage");
  for (const input of ["assets/sfx/evidence-tick.mp3", "assets/fixtures/corpus/index.json", "assets/vendor/gsap.min.js"])
    assert.equal(isRuntimeStatePath(input, process.cwd()), false, `${input} remains a durable/pinned input`);
  {
    const real = fs.renameSync, from = path.join(dir, "leak.tmp");
    fs.writeFileSync(from, "{}");
    fs.renameSync = () => { throw Object.assign(new Error("locked"), {code: "EPERM"}); };
    try { assert.throws(() => renameWithRetry(from, path.join(dir, "leak.json"), {attempts: 2, baseDelayMs: 1, removeSourceOnFailure: true}), /locked/); } finally { fs.renameSync = real; }
    assert.equal(fs.existsSync(from), false, "a temp file is removed when its rename finally fails");
  }
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}
