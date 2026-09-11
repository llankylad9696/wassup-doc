#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {prepareRuntimePreservingReleaseWorkspace} from "./prepare_runtime_preserving_release_workspace.mjs";

const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const fixtureEpisode = `EP${String(742)}`;
const releaseFixtureEpisode = `EP${String(900)}`;
const preservedInput = "assets/history/selected-source.mp4";
const unselectedHistoryBlob = "assets/history/unselected-large.mp4";
const put = (root, relative, bytes) => {
  const file = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, bytes);
  return file;
};
const git = (cwd, args) => {
  const r = spawnSync("git", args, {cwd, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
};

const base = fs.mkdtempSync(path.join(os.tmpdir(), "release-workspace-test-"));
const engine = path.join(base, "engine");
const legacy = path.join(base, "legacy");
const destination = path.join(base, "destination");
const freshDestination = path.join(base, "fresh-destination");
fs.mkdirSync(engine); fs.mkdirSync(legacy);

try {
  git(engine, ["init"]); git(engine, ["config", "user.email", "fixture@example.invalid"]); git(engine, ["config", "user.name", "fixture"]);
  put(engine, ".gitattributes", "build/config/protected.json text eol=lf\n");
  put(engine, "build/tools/engine.mjs", "export const engine='final';\n");
  put(engine, "build/config/protected.json", "{\n  \"protected\": true\n}\n");
  put(engine, "production/CHANNEL_PROFILE.md", "- Name: Build-1 Qualification\n");
  put(engine, "build/intelligence/channel_profile.json", "{\"channel\":\"qualification\"}\n");
  put(engine, "build/stage_journal.json", `${JSON.stringify({episode:releaseFixtureEpisode,active:{S15:{status:"running"}}})}\n`);
  put(engine, "build/episode_cursor.json", `${JSON.stringify({episode:releaseFixtureEpisode,stage:{id:"S15"}})}\n`);
  put(engine, "assets/history/history_manifest.json", `${JSON.stringify({assets:[{episode:releaseFixtureEpisode}]})}\n`);
  put(engine, "production/jobs/release-writer-lease/.supervisor-lease/owner.json", "{\"instanceId\":\"release-owner\"}\n");
  put(engine, "production/inbox/README.md", "release inbox\n");
  git(engine, ["add", "."]); git(engine, ["commit", "-m", "final engine"]);
  const releaseSha = git(engine, ["rev-parse", "HEAD"]);
  const protectedProfileSha = sha(path.join(engine, "production/CHANNEL_PROFILE.md"));
  // Gate authority binds live protected bytes, while Git considers EOL-only working-tree changes clean.
  // A fresh detached worktree must therefore be made byte-identical to this protected authority, not
  // merely Git-content-equivalent, or prospective S0 proof will immediately record source drift.
  put(engine, "build/config/protected.json", "{\r\n  \"protected\": true\n}\r\n");
  git(engine, ["diff", "--quiet", "HEAD", "--", "build/config/protected.json"]);
  const protectedWorkingSha = sha(path.join(engine, "build/config/protected.json"));
  put(engine, "build/gate_manifest.json", `${JSON.stringify({commit: releaseSha, files: {"build/config/protected.json": protectedWorkingSha, "production/CHANNEL_PROFILE.md": protectedProfileSha}})}\n`);
  put(engine, "build/runtime/protected_validation_evidence.json", `${JSON.stringify({schemaVersion:1,status:"passed",commit:releaseSha,suites:[{mode:"critical",status:"passed",failed:0},{mode:"all",status:"passed",failed:0},{mode:"stress",status:"passed",failed:0,rounds:5}]})}\n`);

  git(legacy, ["init"]); git(legacy, ["config", "user.email", "fixture@example.invalid"]); git(legacy, ["config", "user.name", "fixture"]);
  put(legacy, "build/tools/engine.mjs", "export const engine='old';\n");
  put(legacy, "production/CHANNEL_PROFILE.md", "- Name: Grocery Verdict\n");
  put(legacy, "build/intelligence/channel_profile.json", "{\"channel\":\"grocery\"}\n");
  git(legacy, ["add", "."]); git(legacy, ["commit", "-m", "legacy"]);
  const fakeSecret = "FAKE_ONLY_WORKER10_TOKEN=not-a-real-secret\n";
  put(legacy, ".env", fakeSecret);
  const fakeSecretSha = sha(path.join(legacy, ".env"));
  put(legacy, "build/tools/engine.mjs", "export const engine='dirty-legacy-repair';\n");
  put(legacy, "build/runtime/build_delegation.json", "{\"status\":\"active\"}\n");
  put(legacy, "build/runtime/protected_validation_evidence.json", "{\"status\":\"passed\",\"commit\":\"legacy\"}\n");
  put(legacy, "build/stage_journal.json", `${JSON.stringify({episode:fixtureEpisode,active:{S15:{status:"running"}}})}\n`);
  put(legacy, "build/episode_cursor.json", `${JSON.stringify({episode:fixtureEpisode,next:"S15"})}\n`);
  put(legacy, "build/intake/current_input_binding.json", `${JSON.stringify({episode:fixtureEpisode,jobId:"real"})}\n`);
  put(legacy, "production/inbox/README.md", "legacy inbox\n");
  put(legacy, "production/jobs/real/job.json", `${JSON.stringify({episode: fixtureEpisode})}\n`);
  put(legacy, "production/jobs/real/narration.mp3", Buffer.from([1,2,3,4,5]));
  put(legacy, `production/reservations/${fixtureEpisode}/reservation.json`, `${JSON.stringify({episode: fixtureEpisode, jobId:"real"})}\n`);
  put(legacy, `scripts/${fixtureEpisode}/script.md`, "real script\n");
  put(legacy, "assets/history/_review/selections.json", "{\"status\":\"INCOMPLETE\"}\n");
  put(legacy, preservedInput, Buffer.from([0,255,17,33,128,64,1,2,3]));
  put(legacy, unselectedHistoryBlob, Buffer.alloc(2 * 1024 * 1024, 7));
  put(legacy, `videos/${fixtureEpisode}/build/transcript/audio.json`, "{\"text\":\"real\"}\n");
  const legacyProfileSha = sha(path.join(legacy, "production/CHANNEL_PROFILE.md"));
  const legacyRuntimeSha = sha(path.join(legacy, "production/jobs/real/job.json"));
  const legacyReservationSha = sha(path.join(legacy, `production/reservations/${fixtureEpisode}/reservation.json`));
  const legacyStageSha = sha(path.join(legacy, "build/stage_journal.json"));
  const legacyHistorySha = sha(path.join(legacy, "assets/history/_review/selections.json"));
  const preservedInputSha = sha(path.join(legacy, preservedInput));
  const unselectedHistoryBlobSha = sha(path.join(legacy, unselectedHistoryBlob));
  const legacyEngineSha = sha(path.join(legacy, "build/tools/engine.mjs"));

  const plan = prepareRuntimePreservingReleaseWorkspace({engineRoot: engine, sourceRoot: legacy, destinationRoot: destination, releaseSha, episode: fixtureEpisode});
  assert.equal(plan.mode, "plan-only");
  assert.equal(plan.finalEngineAuthority.ready, true, "plan must prove every gate-bound protected engine byte before release");
  assert.deepEqual(plan.finalEngineAuthority.protectedFiles, [{path:"build/config/protected.json", sha256:protectedWorkingSha},{path:"production/CHANNEL_PROFILE.md",sha256:protectedProfileSha}], "plan binds the exact protected bytes that must survive detached checkout");
  assert.equal(fs.existsSync(destination), false, "plan-only mode must not create destination");
  assert(plan.dirtyLegacyEnginePaths.includes("build/tools/engine.mjs"), "dirty legacy engine source must be reported, not preserved");

  const applied = prepareRuntimePreservingReleaseWorkspace({engineRoot: engine, sourceRoot: legacy, destinationRoot: destination, releaseSha, episode: fixtureEpisode, apply: true});
  assert.equal(applied.sourceUnchanged, true);
  assert.equal(git(destination, ["rev-parse", "HEAD"]), releaseSha);
  assert.equal(fs.readFileSync(path.join(destination, "build/tools/engine.mjs"), "utf8").replaceAll("\r\n", "\n"), "export const engine='final';\n", "dirty legacy engine source must not cross the boundary");
  assert.equal(sha(path.join(destination, "production/CHANNEL_PROFILE.md")), legacyProfileSha, "channel-owned profile must survive exactly");
  assert.equal(sha(path.join(destination, "production/jobs/real/job.json")), legacyRuntimeSha, "runtime job must survive exactly");
  assert.equal(JSON.parse(fs.readFileSync(path.join(destination, "build/gate_manifest.json"))).commit, releaseSha, "final gate manifest must come from final engine authority");
  assert.equal(JSON.parse(fs.readFileSync(path.join(destination, "build/runtime/protected_validation_evidence.json"))).commit, releaseSha, "final validation evidence must override stale legacy runtime proof");
  assert.equal(sha(path.join(destination, "build/config/protected.json")), protectedWorkingSha, "release destination protected bytes must exactly match the gate-bound final engine even when Git checkout EOL normalization would otherwise change them");
  git(destination, ["diff", "--quiet", "HEAD", "--", "build/config/protected.json"]);
  assert.equal(sha(path.join(legacy, "build/tools/engine.mjs")), legacyEngineSha, "legacy workspace must remain untouched");
  assert.equal(fs.readFileSync(path.join(destination, `scripts/${fixtureEpisode}/script.md`), "utf8"), "real script\n");
  assert.equal(fs.existsSync(path.join(destination, "build/runtime/release_workspace_migration.json")), true);
  assert(applied.destinationDirtyPaths.every(p => !p.startsWith("build/tools/")), "destination modifications must stay inside preserved namespaces");

  assert.throws(() => prepareRuntimePreservingReleaseWorkspace({engineRoot: engine, sourceRoot: legacy, destinationRoot: freshDestination, releaseSha, episode: fixtureEpisode, freshProduction: true, preserveInputs:["../escape.mp3"]}), /source-relative file path/);
  assert.throws(() => prepareRuntimePreservingReleaseWorkspace({engineRoot: engine, sourceRoot: legacy, destinationRoot: freshDestination, releaseSha, episode: fixtureEpisode, freshProduction: true, preserveInputs:["assets/history"]}), /regular file/);
  const freshPlan = prepareRuntimePreservingReleaseWorkspace({engineRoot: engine, sourceRoot: legacy, destinationRoot: freshDestination, releaseSha, episode: fixtureEpisode, freshProduction: true, preserveInputs:[preservedInput]});
  assert.equal(freshPlan.mode, "plan-only");
  assert.equal(freshPlan.freshProduction, true);
  assert.deepEqual(freshPlan.livePreserveRoots, [], "fresh production overlays no legacy state into live namespaces before ProfilePack initialization");
  assert(freshPlan.freshProductionResetRoots.includes("build/stage_journal.json"));
  assert(freshPlan.freshProductionResetRoots.includes("assets/history"));
  assert(freshPlan.freshProductionResetRoots.includes("production/jobs"));
  assert.equal(freshPlan.legacySnapshotRoot, "build/release_preserved_legacy_state");
  assert.deepEqual(freshPlan.preserveInputs, [preservedInput], "additional input preservation is explicit and channel-neutral");
  assert.equal(freshPlan.referencedAssetBlobCount, 1, "fresh migration references but does not copy unselected history blobs");
  assert.equal(freshPlan.referencedAssetBlobBytes, 2 * 1024 * 1024);

  const fresh = prepareRuntimePreservingReleaseWorkspace({engineRoot: engine, sourceRoot: legacy, destinationRoot: freshDestination, releaseSha, episode: fixtureEpisode, freshProduction: true, preserveInputs:[preservedInput], apply: true});
  const archive = path.join(freshDestination, ...fresh.legacySnapshot.root.split("/"));
  assert.equal(git(freshDestination, ["rev-parse", "HEAD"]), releaseSha);
  assert.equal(fresh.legacySnapshot.stateDigest, fresh.preservedStateDigest, "archived legacy state must be byte-exact as a complete preserved-state set");
  git(freshDestination, ["diff", "--quiet", "HEAD", "--", "production/CHANNEL_PROFILE.md"]);
  git(freshDestination, ["diff", "--quiet", "HEAD", "--", "build/intelligence/channel_profile.json"]);
  assert.notEqual(sha(path.join(freshDestination, "production/CHANNEL_PROFILE.md")), legacyProfileSha, "fresh release must not overlay legacy channel profile before ProfilePack initialization");
  assert.equal(sha(path.join(freshDestination, "production/CHANNEL_PROFILE.md")), protectedProfileSha, "fresh release restores the exact gate-bound engine profile before ProfilePack initialization");
  assert.equal(fs.existsSync(path.join(freshDestination, "build/intelligence/profile_pack_receipt.json")), false, "legacy ProfilePack receipt must not survive into the fresh release");
  assert.equal(fs.existsSync(path.join(freshDestination, "production/jobs/release-writer-lease")), false, "tracked release writer state must not look like live production work");
  assert.equal(fs.existsSync(path.join(freshDestination, "production/inbox")), false, "tracked release inbox baseline must not survive into a fresh production lifecycle");
  assert.equal(fs.existsSync(path.join(freshDestination, "assets/history/history_manifest.json")), false, "tracked release history baseline must not contaminate fresh production sourcing");
  assert.equal(fs.existsSync(path.join(freshDestination, preservedInput)), false, "explicitly preserved input remains non-active until a fresh job publication consumes it");
  assert.equal(fs.existsSync(path.join(freshDestination, "production/jobs/real/job.json")), false, "legacy active job must not remain live in fresh production mode");
  assert.equal(fs.existsSync(path.join(freshDestination, `production/reservations/${fixtureEpisode}/reservation.json`)), false, "legacy reservation must not remain live in fresh production mode");
  assert.equal(fs.existsSync(path.join(freshDestination, "build/intake/current_input_binding.json")), false, "legacy intake binding must not remain live in fresh production mode");
  assert.equal(fs.existsSync(path.join(freshDestination, "build/stage_journal.json")), false, "legacy stage journal must not remain live in fresh production mode");
  assert.equal(fs.existsSync(path.join(freshDestination, "build/episode_cursor.json")), false, "legacy episode cursor must not remain live in fresh production mode");
  assert.equal(fs.existsSync(path.join(freshDestination, "assets/history/_review/selections.json")), false, "legacy episode media history must not remain live in fresh production mode");
  assert.equal(fs.existsSync(path.join(freshDestination, `scripts/${fixtureEpisode}/script.md`)), false, "legacy episode script must not remain live in fresh production mode");
  assert.equal(sha(path.join(archive, "production/jobs/real/job.json")), legacyRuntimeSha, "legacy active job bytes remain auditable in the historical snapshot");
  assert.equal(sha(path.join(archive, "production/CHANNEL_PROFILE.md")), legacyProfileSha, "legacy channel profile bytes remain auditable in the historical snapshot");
  assert.equal(sha(path.join(archive, `production/reservations/${fixtureEpisode}/reservation.json`)), legacyReservationSha, "legacy reservation bytes remain auditable in the historical snapshot");
  assert.equal(sha(path.join(archive, "build/stage_journal.json")), legacyStageSha, "legacy stage bytes remain auditable in the historical snapshot");
  assert.equal(sha(path.join(archive, "assets/history/_review/selections.json")), legacyHistorySha, "legacy asset-history bytes remain auditable in the historical snapshot");
  assert.equal(sha(path.join(archive, preservedInput)), preservedInputSha, "explicitly selected history input is archived byte-exact");
  assert.equal(fs.existsSync(path.join(archive, unselectedHistoryBlob)), false, "unselected large history blob must not be copied into fresh historical snapshot");
  const blobIndex = JSON.parse(fs.readFileSync(path.join(archive, "_asset_blob_references.json"), "utf8"));
  assert.equal(blobIndex.fileCount, 1);
  assert.equal(blobIndex.entries[0].path, unselectedHistoryBlob);
  assert.equal(blobIndex.entries[0].sha256, unselectedHistoryBlobSha, "non-copying history reference binds omitted bytes exactly");
  assert.equal(fs.existsSync(path.join(archive, `scripts/${fixtureEpisode}/script.md`)), true, "legacy episode outputs remain auditable in the historical snapshot");
  assert.equal(JSON.parse(fs.readFileSync(path.join(freshDestination, "build/runtime/protected_validation_evidence.json"))).commit, releaseSha, "fresh release keeps only final-engine runtime authority live");
  assert.equal(sha(path.join(freshDestination, "build/config/protected.json")), protectedWorkingSha, "fresh release protected bytes must remain byte-identical to the exact gate-bound engine after detached checkout");
  git(freshDestination, ["diff", "--quiet", "HEAD", "--", "build/config/protected.json"]);

  const protectedBytes = fs.readFileSync(path.join(engine, "build/config/protected.json"));
  put(engine, "build/config/protected.json", "{\n  \"protected\": false\n}\n");
  const authorityMismatchDestination = path.join(base, "authority-mismatch-destination");
  const authorityMismatchPlan = prepareRuntimePreservingReleaseWorkspace({engineRoot: engine, sourceRoot: legacy, destinationRoot: authorityMismatchDestination, releaseSha, episode: fixtureEpisode});
  assert.equal(authorityMismatchPlan.finalEngineAuthority.ready, false, "plan refuses a gate-bound engine whose live protected bytes drift from the manifest");
  assert.match(authorityMismatchPlan.finalEngineAuthority.failures.join("; "), /protected file does not match gate manifest/, "protected byte drift has an explicit fail-closed reason");
  assert.equal(fs.existsSync(authorityMismatchDestination), false, "authority mismatch plan remains non-mutating");
  fs.writeFileSync(path.join(engine, "build/config/protected.json"), protectedBytes);

  const envDestination = path.join(base, "fresh-env-destination");
  const envPlan = prepareRuntimePreservingReleaseWorkspace({engineRoot: engine, sourceRoot: legacy, destinationRoot: envDestination, releaseSha, episode: fixtureEpisode, freshProduction: true, preserveInputs:[preservedInput], copyEnv: true});
  assert.equal(envPlan.copyEnv, true, "environment transport remains explicit opt-in");
  assert.deepEqual(envPlan.livePreserveRoots, [".env"], "only explicit copy-env makes the environment file live");
  assert.equal(fs.existsSync(envDestination), false, "copy-env plan remains non-mutating");
  const envApplied = prepareRuntimePreservingReleaseWorkspace({engineRoot: engine, sourceRoot: legacy, destinationRoot: envDestination, releaseSha, episode: fixtureEpisode, freshProduction: true, preserveInputs:[preservedInput], copyEnv: true, apply: true});
  assert.equal(sha(path.join(envDestination, ".env")), fakeSecretSha, "explicit copy-env transports environment bytes exactly");
  assert.equal(sha(path.join(envDestination, "build/release_preserved_legacy_state/.env")), fakeSecretSha, "explicit copy-env retains the same bytes in the auditable legacy snapshot");
  assert.equal(JSON.stringify(envApplied).includes("not-a-real-secret"), false, "migration receipt must never log secret values");
  const secretRows = envApplied.copiedFiles.filter(row => row.path === ".env");
  assert.equal(secretRows.length, 1, "copy-env receipt names the environment file exactly once");
  assert.equal(secretRows[0].secret, true, "copy-env receipt marks the environment row as secret");
  assert.equal(fs.existsSync(path.join(freshDestination, ".env")), false, "default fresh migration never copies .env live");
  assert.equal(fs.existsSync(path.join(archive, ".env")), false, "default fresh migration never archives .env without opt-in");


  const occupied = path.join(base, "occupied"); fs.mkdirSync(occupied);
  assert.throws(() => prepareRuntimePreservingReleaseWorkspace({engineRoot: engine, sourceRoot: legacy, destinationRoot: occupied, releaseSha, episode: fixtureEpisode, apply: true}), /must not already exist/);

  if (process.platform !== "win32") {
    const escapeTarget = path.join(base, "escape.txt"); fs.writeFileSync(escapeTarget, "outside");
    const link = path.join(legacy, "build/runtime/escape-link"); fs.symlinkSync(escapeTarget, link);
    assert.throws(() => prepareRuntimePreservingReleaseWorkspace({engineRoot: engine, sourceRoot: legacy, destinationRoot: path.join(base, "escape-dest"), releaseSha, episode: fixtureEpisode}), /symbolic link|escapes source root/);
  }

  console.log("runtime-preserving release workspace: PASS (default exact overlay + fresh selective history metadata/archive, hash-indexed bulk blobs, explicit input exactness, dirty legacy source excluded)");
} finally {
  // Deliberately leave no production or repository state behind; this fixture lives only in OS temp.
  try { runGitSafe(engine, ["worktree", "remove", "--force", destination]); } catch {}
  try { runGitSafe(engine, ["worktree", "remove", "--force", freshDestination]); } catch {}
  fs.rmSync(base, {recursive: true, force: true});
}

function runGitSafe(cwd, args) {
  return spawnSync("git", args, {cwd, encoding: "utf8", windowsHide: true, shell: false});
}
