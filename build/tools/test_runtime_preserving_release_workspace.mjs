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
fs.mkdirSync(engine); fs.mkdirSync(legacy);

try {
  git(engine, ["init"]); git(engine, ["config", "user.email", "fixture@example.invalid"]); git(engine, ["config", "user.name", "fixture"]);
  put(engine, "build/tools/engine.mjs", "export const engine='final';\n");
  put(engine, "production/CHANNEL_PROFILE.md", "- Name: Build-1 Qualification\n");
  put(engine, "build/intelligence/channel_profile.json", "{\"channel\":\"qualification\"}\n");
  git(engine, ["add", "."]); git(engine, ["commit", "-m", "final engine"]);
  const releaseSha = git(engine, ["rev-parse", "HEAD"]);
  put(engine, "build/gate_manifest.json", `${JSON.stringify({commit: releaseSha, files: {}})}\n`);
  put(engine, "build/runtime/protected_validation_evidence.json", `${JSON.stringify({schemaVersion:1,status:"passed",commit:releaseSha,suites:[{mode:"critical",status:"passed",failed:0},{mode:"all",status:"passed",failed:0},{mode:"stress",status:"passed",failed:0,rounds:5}]})}\n`);

  git(legacy, ["init"]); git(legacy, ["config", "user.email", "fixture@example.invalid"]); git(legacy, ["config", "user.name", "fixture"]);
  put(legacy, "build/tools/engine.mjs", "export const engine='old';\n");
  put(legacy, "production/CHANNEL_PROFILE.md", "- Name: Grocery Verdict\n");
  put(legacy, "build/intelligence/channel_profile.json", "{\"channel\":\"grocery\"}\n");
  git(legacy, ["add", "."]); git(legacy, ["commit", "-m", "legacy"]);
  put(legacy, "build/tools/engine.mjs", "export const engine='dirty-legacy-repair';\n");
  put(legacy, "build/runtime/build_delegation.json", "{\"status\":\"active\"}\n");
  put(legacy, "build/runtime/protected_validation_evidence.json", "{\"status\":\"passed\",\"commit\":\"legacy\"}\n");
  put(legacy, "production/jobs/real/job.json", `${JSON.stringify({episode: fixtureEpisode})}\n`);
  put(legacy, "production/jobs/real/narration.mp3", Buffer.from([1,2,3,4,5]));
  put(legacy, `scripts/${fixtureEpisode}/script.md`, "real script\n");
  put(legacy, "assets/history/_review/selections.json", "{\"status\":\"INCOMPLETE\"}\n");
  put(legacy, `videos/${fixtureEpisode}/build/transcript/audio.json`, "{\"text\":\"real\"}\n");
  const legacyProfileSha = sha(path.join(legacy, "production/CHANNEL_PROFILE.md"));
  const legacyRuntimeSha = sha(path.join(legacy, "production/jobs/real/job.json"));
  const legacyEngineSha = sha(path.join(legacy, "build/tools/engine.mjs"));

  const plan = prepareRuntimePreservingReleaseWorkspace({engineRoot: engine, sourceRoot: legacy, destinationRoot: destination, releaseSha, episode: fixtureEpisode});
  assert.equal(plan.mode, "plan-only");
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
  assert.equal(sha(path.join(legacy, "build/tools/engine.mjs")), legacyEngineSha, "legacy workspace must remain untouched");
  assert.equal(fs.readFileSync(path.join(destination, `scripts/${fixtureEpisode}/script.md`), "utf8"), "real script\n");
  assert.equal(fs.existsSync(path.join(destination, "build/runtime/release_workspace_migration.json")), true);
  assert(applied.destinationDirtyPaths.every(p => !p.startsWith("build/tools/")), "destination modifications must stay inside preserved namespaces");

  const occupied = path.join(base, "occupied"); fs.mkdirSync(occupied);
  assert.throws(() => prepareRuntimePreservingReleaseWorkspace({engineRoot: engine, sourceRoot: legacy, destinationRoot: occupied, releaseSha, episode: fixtureEpisode, apply: true}), /must not already exist/);

  if (process.platform !== "win32") {
    const escapeTarget = path.join(base, "escape.txt"); fs.writeFileSync(escapeTarget, "outside");
    const link = path.join(legacy, "build/runtime/escape-link"); fs.symlinkSync(escapeTarget, link);
    assert.throws(() => prepareRuntimePreservingReleaseWorkspace({engineRoot: engine, sourceRoot: legacy, destinationRoot: path.join(base, "escape-dest"), releaseSha, episode: fixtureEpisode}), /symbolic link|escapes source root/);
  }

  console.log("runtime-preserving release workspace: PASS (side-by-side exact engine, channel/runtime hashes preserved, dirty legacy source excluded)");
} finally {
  // Deliberately leave no production or repository state behind; this fixture lives only in OS temp.
  try { runGitSafe(engine, ["worktree", "remove", "--force", destination]); } catch {}
  fs.rmSync(base, {recursive: true, force: true});
}

function runGitSafe(cwd, args) {
  return spawnSync("git", args, {cwd, encoding: "utf8", windowsHide: true, shell: false});
}
