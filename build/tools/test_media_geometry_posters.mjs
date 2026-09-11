#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = process.cwd();
const read = file => fs.readFileSync(path.join(root, file), "utf8");

// The producer and consumer contracts are intentionally checked together here. A poster URL that
// renders from the repository root but not from a chapter directory is a portability regression,
// even when geometry itself produced the correct bytes.
const geometrySource = read("build/tools/measure_media_geometry.mjs");
assert.ok(geometrySource.includes('const POSTER_DIR = path.join(ROOT, "assets", "framing_posters");'),
  "geometry must publish generated posters below the shared assets tree");
assert.doesNotMatch(geometrySource, /path\.join\(ROOT,\s*["']build["']\s*,\s*["']framing_posters["']\)/,
  "geometry must not publish new posters below build/framing_posters");

const genSource = read("build/gen.mjs");
assert.match(genSource, /const POSTER_URL = \/\^assets\\\/framing_posters\\\//,
  "chapter generation must constrain poster URLs to the shared assets tree");
assert.ok(genSource.includes("framingPosterUrl(geometry.posterFile)"),
  "chapter generation must validate a poster path before emitting it");
assert.match(genSource, /const backdropTrack\s*=\s*Number\(track\)\s*\+\s*100/,
  "framing backdrop layers must use a disjoint track range from their foreground media");
assert.match(genSource, /data-track-index=\"\$\{backdropTrack\}\"/,
  "framing backdrop markup must bind the disjoint backdrop track");

const resetSource = read("build/tools/reset_episode.mjs");
assert.ok(resetSource.includes('"media_geometry.json","framing_posters"'),
  "reset must retain legacy build poster cleanup for pre-fix artifacts");
assert.ok(resetSource.includes('rm(path.join(ROOT,"assets","framing_posters"),"episode-generated framing posters")'),
  "reset must remove generated posters from the shared assets tree");

const executionMap = JSON.parse(read("production/EXECUTION_MAP.json"));
assert.ok(executionMap.episodeIsolation.mustResetBetweenEpisodes.includes("framing-posters"),
  "episode isolation contract must classify framing posters as reset state");

const referenceMatcher = /(?:src|href)="((?:\.\.\/)*(?:assets|fonts|vendor)\/[^"?#]+)"|url\('?((?:\.\.\/)*(?:assets|fonts)\/[^')?#]+)'?\)/g;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wassup-poster-path-"));
try {
  const assetsDir = path.join(tmp, "assets");
  const poster = path.join(assetsDir, "framing_posters", "poster.jpg");
  const chapter = path.join(tmp, "videos", "example", "chapters", "ch01");
  fs.mkdirSync(path.dirname(poster), { recursive: true });
  fs.mkdirSync(chapter, { recursive: true });
  fs.writeFileSync(poster, Buffer.from("poster-bytes"));
  fs.symlinkSync(assetsDir, path.join(chapter, "assets"), "junction");

  const html = [
    '<div style="background:url(\'assets/framing_posters/poster.jpg\') center/cover"></div>',
    '<img src="assets/framing_posters/poster.jpg">',
  ].join("\n");
  fs.writeFileSync(path.join(chapter, "index.html"), html);

  // Local chapter rendering follows the junction and sees the same poster bytes.
  const chapterPoster = path.join(chapter, "assets", "framing_posters", "poster.jpg");
  assert.equal(fs.realpathSync(chapterPoster), fs.realpathSync(poster),
    "chapter-local assets junction must resolve the generated poster");
  assert.deepEqual(fs.readFileSync(chapterPoster), fs.readFileSync(poster));

  const refs = new Set();
  for (const match of html.matchAll(referenceMatcher)) refs.add((match[1] || match[2]).replace(/^(?:\.\.\/)+/, ""));
  assert.deepEqual([...refs], ["assets/framing_posters/poster.jpg"],
    "shared staging matcher must discover the assets-relative poster URL");

  // EC2 and Lambda intentionally use the same referenced-assets-only contract. Simulate each
  // copier through the chapter junction; no cloud/provider call is needed for this parity proof.
  for (const [name, source] of [["ec2", read("build/tools/ec2_render.mjs")], ["lambda", read("build/tools/lambda_render.mjs")]]) {
    assert.match(source, /assertSafeChapterAssetReferences/,
      `${name} staging must run the recursive asset-reference preflight`);
    assert.match(source, /stagingRelativePath/,
      `${name} staging must preserve the canonical assets/fonts/vendor layout`);
    const stage = path.join(tmp, `${name}-stage`);
    fs.mkdirSync(stage, { recursive: true });
    for (const rel of refs) {
      const real = fs.realpathSync(path.join(chapter, rel));
      const dest = path.join(stage, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(real, dest);
    }
    assert.deepEqual(fs.readFileSync(path.join(stage, "assets", "framing_posters", "poster.jpg")), fs.readFileSync(poster),
      `${name} staging must copy the referenced poster bytes`);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log("test_media_geometry_posters: PASS (assets-relative poster path, local junction, EC2/Lambda staging parity)");
