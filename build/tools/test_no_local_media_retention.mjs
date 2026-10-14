#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {purgeEpisodeMedia} from "./lib/episode_media_retention.mjs";
import {writeClearAuthorization} from "./lib/episode_clear_gate.mjs";
import {runStaleStateSweep} from "./lib/stale_state.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// W424 sweeps mutate only a registered engine root: <parent>/engine with sibling <parent>/channels/registry.json.
const fixtureParent = makeTestTempDir("no-local-media-");
const root = path.join(fixtureParent, "engine");
fs.mkdirSync(root, {recursive: true});
fs.mkdirSync(path.join(fixtureParent, "channels"), {recursive: true});
fs.writeFileSync(path.join(fixtureParent, "channels/registry.json"), `${JSON.stringify({schemaVersion: 1, engine: {root, branch: "codex/astra"}, channels: {}}, null, 2)}
`);
const oldCwd = process.cwd();
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const ep = `EP${900}`;
const terminalEp = `EP${901}`;
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, value);
  return file;
};
const bytes = Buffer.from("fixture media bytes");

try {
  const applySourceCode = fs.readFileSync(path.join(repo, "build/tools/fetch_history_media.mjs"), "utf8");
  assert.match(applySourceCode, /path\.join\(EPISODE_MEDIA_ROOT, plan\.episode, "selected"/, "S16 apply writes selected bytes under the episode cleanup root");
  assert.match(applySourceCode, /sourceSha256: job\.entry\?\.sourceMediaSha256/, "S16 metadata registration keeps the provider-source hash recipe");
  const supervisorSource = fs.readFileSync(path.join(repo, "build/tools/lib/autopilot_supervisor.mjs"), "utf8");
  assert.match(supervisorSource, /RETAINED_AWAITING_CLEAR/, "normal S30 close retains episode media pending confirmation");
  fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
  fs.copyFileSync(path.join(repo, "build/config/disk_budget.json"), path.join(root, "build/config/disk_budget.json"));
  write("build/config/provider_registry.json", JSON.stringify({providers: [{id: "fixture-provider", enabled: true, route: "fixture adapter"}]}));
  write("build/config/media_library_roots.json", JSON.stringify({schemaVersion: 2, roots: [{path: "assets/owned", role: "subject-media"}]}));
  process.chdir(root);
  const library = await import(`${new URL("./media_library.mjs", import.meta.url).href}?fixture=${Date.now()}`);

  const appliedSource = write("apply-source.mp4", bytes);
  const registration = library.registerEntry({
    sourceFile: appliedSource, provider: "fixture-provider", providerId: "asset-42",
    sourceSha256: sha(bytes), recordUrl: "https://fixture.invalid/asset-42", license: "owned-review-required", mediaType: "video",
    beatId: "beans_shot01", allocationId: "a1", intendedUse: "beans footage", verifiedContent: "A verified beans clip.", rightsEvidence: {basis: "fixture permission"},
  });
  assert.equal(fs.existsSync(path.join(root, "build/media_library/media")), false, "S16 metadata registration does not retain source binaries");
  assert.equal(registration.localFile, undefined, "large media library entries have no persistent localFile");
  assert.equal(registration.refetchRecipe.adapterId, "fixture-provider");
  assert.equal(registration.refetchRecipe.providerItemId, "asset-42");
  assert.equal(registration.refetchRecipe.recordUrl, "https://fixture.invalid/asset-42");
  assert.equal(Object.hasOwn(registration.refetchRecipe, "sourceUrl"), false, "signed/direct media URLs are not retained in recipes");
  assert.throws(() => library.registerEntry({sourceFile: appliedSource, provider: "fixture", providerId: "bad", mediaType: "video", assetClass: "sfx"}), /refuses persistent binary class/, "video bytes cannot use the audio SFX persistence class");

  const smallSfx = write("short-sfx.wav", Buffer.from("small approved sound"));
  const sfxEntry = library.registerEntry({sourceFile: smallSfx, provider: "owned", providerId: "cue-1", mediaType: "audio", assetClass: "sfx", beatId: "ambience", license: "user-owned"});
  assert(fs.existsSync(path.join(root, sfxEntry.smallAssetPath)), "explicit allow-listed small SFX may persist");
  const oversizedSfx = write("oversized-sfx.wav", Buffer.alloc(5 * 1024 * 1024 + 1, 7));
  assert.throws(() => library.registerEntry({sourceFile: oversizedSfx, provider: "owned", providerId: "cue-large", mediaType: "audio", assetClass: "sfx"}), /per-file cap/, "an allow-listed class still cannot exceed the per-file limit");
  const budgetFile = path.join(root, "build/config/disk_budget.json"), budget = JSON.parse(fs.readFileSync(budgetFile, "utf8"));
  budget.smallAssetPersistence.maxTotalBytes = 25;
  fs.writeFileSync(budgetFile, JSON.stringify(budget));
  const overTotal = write("another-small-sfx.wav", Buffer.alloc(10, 1));
  assert.throws(() => library.registerEntry({sourceFile: overTotal, provider: "owned", providerId: "cue-total", mediaType: "audio", assetClass: "sfx"}), /total small-asset cap/, "the total small-asset limit is enforced across the library");
  write("production/OWNED_SFX_LIBRARY.json", JSON.stringify({cues: [{name: "owned-pop", file: "assets/audio/sfx/owned-pop.wav", assetClass: "sfx"}]}));
  write("assets/audio/sfx/owned-pop.wav", Buffer.from("x"));
  const censusEntries = library.metadataInventory();
  assert(censusEntries.some(row => row.id === registration.id && row.refetchRecipe.recordUrl === "https://fixture.invalid/asset-42"), "S10 metadata inventory exposes the safe recipe without binary paths");
  assert.equal(censusEntries.find(row => row.id === registration.id).rightsEvidence.basis, "fixture permission", "S10 keeps rights evidence beside its re-fetch recipe");
  assert(censusEntries.every(row => row.localFile === undefined), "S10 metadata inventory is not a binary-file index");

  let mockCalls = 0;
  const refetched = await library.refetchLibraryEntry(censusEntries.find(row => row.id === registration.id), {
    root, destination: `build/runtime/episode-media/${ep}/review/refetched.mp4`,
    fetcher: async (recipe, destination) => {
      mockCalls += 1;
      assert.equal(recipe.providerId, "asset-42");
      assert.equal(recipe.recordUrl, "https://fixture.invalid/asset-42");
      fs.writeFileSync(destination, bytes);
    },
  });
  assert.equal(mockCalls, 1, "S10 recipe refetch uses the injected provider adapter");
  assert.equal(refetched.sha256, sha(bytes));

  // Represent an applied episode with every major media writer path, then exercise the same
  // close boundary used after delivery verification.
  write(`videos/${ep}/${ep}_FINAL.mp4`, "delivered final");
  write("build/project_close_evidence.json", JSON.stringify({episode: ep, evidence: []}));
  write(`build/runtime/episode-media/${ep}/selected/beans.mp4`, bytes);
  write(`build/runtime/episode-media/${ep}/review/source.mp4`, bytes);
  write(`build/runtime/episode-media/${ep}/review/strip.jpg`, bytes);
  write(`build/runtime/episode-media/${ep}/generated/bean.png`, bytes);
  write(`build/runtime/audio-stems/${ep}/stem.wav`, bytes);
  write(`build/runtime/media-cache/ambience/${ep}/run/source.wav`, bytes);
  write("build/runtime/media-cache/media-enhancement/old-derivative.png", bytes);
  write(`videos/${ep}/chapters/ch1/render.mp4`, bytes);
  write(`videos/${ep}/chapters/ch1/input-video.mp4`, bytes);
  write(`videos/${ep}/thumbnails/${ep}_thumbnail.jpg`, bytes);
  write(`build/task_cache/generated_images/${ep}_beat1.png`, bytes);
  write("build/media_library/media/legacy-copy.mp4", bytes);
  write("assets/history/old-applied-copy.mp4", bytes);
  write(`assets/audio/narration/${ep}-voice.wav`, bytes);
  write("assets/history/_review/candidates.json", JSON.stringify({episode: ep, batchHash: "a".repeat(64), items: {a1: {candidates: [{localPreview: `assets/history/_review/previews/${ep}-candidate.jpg`, localStrip: `assets/history/_review/strips/${ep}-candidate.jpg`}]}}}));
  write(`assets/history/_review/previews/${ep}-candidate.jpg`, bytes);
  write(`assets/history/_review/strips/${ep}-candidate.jpg`, bytes);
  write("assets/history/history_manifest.json", JSON.stringify({episode: ep, assets: [{name: "beans", file: `build/runtime/episode-media/${ep}/selected/beans.mp4`}, {name: "cue", file: sfxEntry.smallAssetPath}]}));
  write("assets/generated/generated_image_manifest.json", JSON.stringify({episode: ep, assets: [{file: `build/runtime/episode-media/${ep}/generated/bean.png`}]}));
  write("assets/audio/music/music_manifest.json", JSON.stringify({episode: ep, cues: [{file: `assets/audio/music/${ep}-cue.wav`}]}));
  write(`assets/audio/music/${ep}-cue.wav`, bytes);
  write("build/sfx_generation_plan.json", JSON.stringify({episode: ep, cues: [{name: "generated-pop", mode: "generated-sfx"}]}));
  write("assets/audio/sfx/generated-pop.mp3", bytes);
  write("assets/owned/owner-source.mp4", Buffer.alloc(16_000_000, 1));
  write("build/media_plan.json", JSON.stringify({episode: ep, items: [{file: "assets/owned/owner-source.mp4"}]}));

  assert.throws(() => purgeEpisodeMedia({root, episode: ep}), /NOT_AUTHORIZED/, "episode purge refuses without user clear confirmation");
  assert(fs.existsSync(path.join(root, `videos/${ep}/chapters/ch1/render.mp4`)), "unconfirmed chapter survives");
  writeClearAuthorization({root, episode: ep, statement: `I confirm ${ep} is safe to clear`});
  const close = purgeEpisodeMedia({root, episode: ep});
  assert(close.filesRemoved >= 10, "S30 close purges the episode's candidate, selected, generated, audio, slice, render and legacy-library bytes");
  assert(fs.existsSync(path.join(root, `videos/${ep}/${ep}_FINAL.mp4`)), "the delivered final video survives close");
  assert(fs.existsSync(path.join(root, sfxEntry.smallAssetPath)), "allow-listed small SFX survives close");
  assert(fs.existsSync(path.join(root, "assets/audio/sfx/owned-pop.wav")), "allow-listed external SFX survives close");
  assert(fs.existsSync(path.join(root, "assets/owned/owner-source.mp4")), "declared owned roots are not purged");
  assert(fs.existsSync(path.join(root, "build/project_close_evidence.json")), "small JSON evidence survives close");
  for (const relative of [
    `build/runtime/episode-media/${ep}/selected/beans.mp4`, `build/runtime/episode-media/${ep}/generated/bean.png`,
    `videos/${ep}/chapters/ch1/render.mp4`, `videos/${ep}/chapters/ch1/input-video.mp4`,
    `build/task_cache/generated_images/${ep}_beat1.png`,
    `build/runtime/media-cache/ambience/${ep}/run/source.wav`,
    `assets/audio/narration/${ep}-voice.wav`,
    `assets/history/_review/previews/${ep}-candidate.jpg`, `assets/history/_review/strips/${ep}-candidate.jpg`, `assets/audio/music/${ep}-cue.wav`, `assets/audio/sfx/generated-pop.mp3`,
  ]) assert.equal(fs.existsSync(path.join(root, relative)), false, `${relative} is purged at close`);
  for (const relative of ["build/media_library/media/legacy-copy.mp4", "build/runtime/media-cache/media-enhancement/old-derivative.png", "assets/history/old-applied-copy.mp4"])
    assert(fs.existsSync(path.join(root, relative)), `unattributed shared-path media is not erased by another episode clear: ${relative}`);

  // A terminal job that crashed before S30 still gets the same idempotent purge in stale-state sweep.
  const gitInit = spawnSync("git", ["init", "-q"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (gitInit.error?.code === "EPERM") {
    console.log("test_no_local_media_retention: git-based stale sweep skipped (git init EPERM)");
  } else {
  assert.ok(!gitInit.error && gitInit.status === 0, `git init failed: ${gitInit.error?.message || gitInit.stderr || gitInit.status}`);
  // A freshly parked failed-nonretryable job is reopenable: its media must survive the sweep (Video 1 S14, 2026-09-29).
  write("production/jobs/job-terminal/job.json", JSON.stringify({episode: terminalEp, state: {status: "failed-nonretryable", updatedAt: new Date().toISOString()}}));
  write(`assets/history/_review/strips/${terminalEp}-parked.jpg`, bytes);
  runStaleStateSweep({root, deep: false, phase: "fixture-parked"});
  assert(fs.existsSync(path.join(root, `assets/history/_review/strips/${terminalEp}-parked.jpg`)), "a parked (reopenable) failed job keeps its review artifacts");
  write("production/jobs/job-terminal/job.json", JSON.stringify({episode: terminalEp, state: {status: "failed-nonretryable", updatedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString()}}));
  write(`videos/${terminalEp}/chapters/ch1/render.mp4`, bytes);
  write(`videos/${terminalEp}/${terminalEp}_FINAL.mov`, "terminal final");
  const sweep = runStaleStateSweep({root, deep: false, phase: "fixture"});
  assert.equal(fs.existsSync(path.join(root, `videos/${terminalEp}/chapters/ch1/render.mp4`)), true, "stale-state sweep retains unconfirmed terminal media");
  assert(fs.existsSync(path.join(root, `videos/${terminalEp}/${terminalEp}_FINAL.mov`)), "terminal cleanup keeps a final video with any approved container extension");
  assert(sweep.actions.some(row => row.ruleId === "terminal-episode-media" && row.path === `episode-media/${terminalEp}`));
  }
  console.log(JSON.stringify({status: "passed", mediaLibrary: "metadata-only by default", smallAssetCaps: "enforced", s10Refetch: "mock provider", confirmedClearPurged: close.filesRemoved, staleState: "terminal episode retained"}));
} finally {
  process.chdir(oldCwd);
  removeTempDirSafe(fixtureParent);
}
