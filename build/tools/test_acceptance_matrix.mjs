import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {validateChapterManifest} from "./p11_render_chapters.mjs";
import {chapterFingerprint, sha256File} from "./lib/render_fingerprint.mjs";
import {loadDeliveryProfile} from "./lib/delivery_profiles.mjs";
import {finalizeEpisode} from "./p13_finalize.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const fixtureSeries = FIXTURE_RANGE_LABEL.match(/^EP(\d)/)?.[1];
const episode = assertFixtureEpisode(`EP${fixtureSeries}05`, "exercise acceptance gates");
const root = makeTestTempDir("acceptance-matrix-");
try {
  const missing = validateChapterManifest({root, episode, manifest: {episode, chapters: [{id: "chapter-a", dur: 1}]}});
  assert.equal(missing.ok, false, "missing chapter render/provenance must block closure");
  assert.ok(missing.errors.some(error => /missing/.test(error)));
  const chapterDir = path.join(root, "videos", episode, "chapters", "chapter-a");
  fs.mkdirSync(chapterDir, {recursive: true});
  fs.mkdirSync(path.join(root, "assets"), {recursive: true});
  fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
  fs.writeFileSync(path.join(root, "build", "config", "delivery_profiles.json"), fs.readFileSync("build/config/delivery_profiles.json"));
  fs.writeFileSync(path.join(root, "assets", "TH_Converted.mp3"), "fixture narration");
  fs.writeFileSync(path.join(chapterDir, "input-audio.mp3"), "fixture chapter audio");
  fs.writeFileSync(path.join(chapterDir, "index.html"), "<main>locked chapter</main>");
  fs.writeFileSync(path.join(chapterDir, "render.mp4"), "fixture render bytes");
  const provenancePath = path.join(chapterDir, "render_provenance.json");
  const renderFile = path.join(chapterDir, "render.mp4"), profile = loadDeliveryProfile(root);
  fs.writeFileSync(provenancePath, JSON.stringify({schemaVersion: 2, gpu: true, renderIdentity: {identitySha256: "7".repeat(64), components: {gpu: true}}, episode, chapter: "chapter-a", outputSha256: sha256File(renderFile), bytes: fs.statSync(renderFile).size, inputFingerprint: chapterFingerprint(root, chapterDir), durationSeconds: 1, fps: 30, quality: "delivery", deliveryProfile: {id: profile.id, sha256: profile.sha256}}));
  const manifest = {episode, chapters: [{id: "chapter-a", dur: 1}]};
  assert.equal(validateChapterManifest({root, episode, manifest}).ok, true, "current hash-bound chapter QA evidence closes");
  fs.writeFileSync(path.join(chapterDir, "index.html"), "<main>changed chapter</main>");
  assert.equal(validateChapterManifest({root, episode, manifest}).ok, false, "changed chapter input invalidates render provenance");
  assert.throws(() => finalizeEpisode({root, verification: {episode}}), /ENOENT|stale|persisted|missing|required/i);
  assert.throws(() => finalizeEpisode({root, verification: {episode}, retention: {retainFinalVideo: false}}), /final video retention is mandatory/i);
  assert.equal(fs.existsSync(path.join(root, "build/delivery_complete.json")), false, "failed finalization must not publish completion");
  assert.equal(fs.existsSync(path.join(root, "build/retention/receipts", `${episode}.json`)), false, "failed finalization must not publish retention receipt");
  const routing = JSON.parse(fs.readFileSync("build/config/llm_routing.json", "utf8"));
  assert.match(fs.readFileSync("build/tools/render_chapter.mjs", "utf8"), /"--gpu"/, "existing chapter render path keeps the required GPU flag");
  assert.equal(routing.opusOutageAction, "PAUSE_CHECKPOINT");
  assert.equal(routing.tasks["p08-gap-resolution"].onUnavailable, "PAUSE_CHECKPOINT");
  assert.equal(routing.boundedWorkerRoute.mayAccept, false);
} finally {
  removeTempDirSafe(root);
}
console.log("test_acceptance_matrix: PASS");
