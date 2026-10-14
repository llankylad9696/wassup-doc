import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {purgeP13RunMedia} from "./lib/episode_media_retention.mjs";
import {writeClearAuthorization} from "./lib/episode_clear_gate.mjs";

const episode = assertFixtureEpisode("EP" + 9 + "13", "create P13 purge fixture");

test("confirmed clear purges audition audio and chapter renders while retaining the delivered final and owned roots", () => {
  const root = makeTestTempDir("p13-purge-census-");
  try {
    const audition = `build/runtime/pipeline/${episode}/runs/run-fixture/audio/audition.wav`, chapter = `videos/${episode}/chapters/chapter-one/render.mp4`;
    const final = `videos/${episode}/${episode}_FINAL.mp4`, owned = "assets/owned/keep.wav";
    for (const relative of [audition, chapter, final, owned]) { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, relative); }
    assert.throws(() => purgeP13RunMedia({root, episode, runId: "run-fixture", paths: [audition, chapter]}), /NOT_AUTHORIZED/);
    assert.equal(fs.existsSync(path.join(root, chapter)), true, "unconfirmed chapter is retained");
    writeClearAuthorization({root,episode,statement:`I confirm ${episode} is safe to clear`});
    const result = purgeP13RunMedia({root, episode, runId: "run-fixture", paths: [audition, chapter]});
    assert.deepEqual(result.purgedPaths, [audition, chapter].sort());
    assert.equal(fs.existsSync(path.join(root, audition)), false);
    assert.equal(fs.existsSync(path.join(root, chapter)), false);
    assert.equal(fs.existsSync(path.join(root, final)), true);
    assert.equal(fs.existsSync(path.join(root, owned)), true);
  } finally { removeTempDirSafe(root); }
});

test("P13 refuses a junction or symlink escape", t => {
  const root = makeTestTempDir("p13-purge-junction-");
  try {
    const outside = path.join(root, "outside"); fs.mkdirSync(outside, {recursive: true}); fs.writeFileSync(path.join(outside, "render.mp4"), "outside");
    const chapterParent = path.join(root, "videos", episode, "chapters"); fs.mkdirSync(chapterParent, {recursive: true});
    const link = path.join(chapterParent, "chapter-one");
    try { fs.symlinkSync(outside, link, process.platform === "win32" ? "junction" : "dir"); }
    catch (error) { if (["EPERM", "EACCES", "ENOTSUP"].includes(error.code)) return t.skip(`junction creation unavailable: ${error.code}`); throw error; }
    assert.throws(() => purgeP13RunMedia({root, episode, runId: "run-fixture", paths: [`videos/${episode}/chapters/chapter-one/render.mp4`]}), /symbolic link|unsafe/i);
    assert.equal(fs.readFileSync(path.join(outside, "render.mp4"), "utf8"), "outside");
  } finally { removeTempDirSafe(root); }
});
