#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stockSfxKit, normalizeAudio } from "./stock_sfx_kit.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("sfx-kit-test-");
const libraryFile = path.join(root, "build", "runtime", "maintenance", "sfx_kits", "space-explainer", "OWNED_SFX_LIBRARY.json");
const canonicalLibraryFile = path.join(root, "production", "OWNED_SFX_LIBRARY.json");
fs.mkdirSync(path.dirname(canonicalLibraryFile), { recursive: true });
fs.writeFileSync(canonicalLibraryFile, `${JSON.stringify({ schemaVersion: 1, cues: [], review: { reviewedCueNames: [] } }, null, 2)}\n`);
const canonicalBytesBefore = fs.readFileSync(canonicalLibraryFile);
const source = path.join(root, "fixture.wav");
fs.writeFileSync(source, Buffer.from("RIFFfixtureWAVE"));
const candidates = {
  hit: [
    { providerId: "wrong-license", license: "cc-by", creator: "Nope", previewUrl: "fixture://wrong", recordUrl: "https://freesound.org/s/1" },
    { providerId: "hit-cc0", license: "cc0", creator: "Fixture", previewUrl: "fixture://hit", recordUrl: "https://freesound.org/s/2" },
  ],
  whoosh: [{ providerId: "whoosh-cc0", license: "cc0", creator: "Fixture", previewUrl: "fixture://whoosh", recordUrl: "https://freesound.org/s/3" }],
};
const downloaded = [];
const normalized = [];
const loudnormOutput = path.join(root, "loudnorm.wav");
let loudnormArgs = [];
normalizeAudio({ source, destination: loudnormOutput, ffmpegPath: "fixture-ffmpeg", runFfmpeg: (_bin, args) => { loudnormArgs = args; fs.writeFileSync(loudnormOutput, "normalized"); return { status: 0, stderr: "" }; } });
assert(loudnormArgs.join(" ").includes("loudnorm=I=-18:TP=-1.5:LRA=11"), "kit normalization must use FFmpeg loudnorm");
const result = await stockSfxKit({
  root,
  channelId: "space-explainer",
  look: { brand: "Space Explainer", sfxPalette: ["hit", "whoosh"] },
  kinds: "hit,whoosh",
  variants: 2,
  search: async query => ({ candidates: candidates[query.split(" ")[0]] || [] }),
  fetchAsset: async (url, destination) => { downloaded.push(url); fs.copyFileSync(source, destination); },
  normalize: ({ source: input, destination }) => { normalized.push({ input, destination }); fs.copyFileSync(input, destination); },
  probeDuration: () => 0.75,
});
assert.equal(result.added.length, 2, "only the CC0 candidates should be stocked");
assert.deepEqual(downloaded.sort(), ["fixture://hit", "fixture://whoosh"]);
assert.equal(normalized.length, 2);
const library = JSON.parse(fs.readFileSync(libraryFile, "utf8"));
assert(library.cues.every(row => row.status === "pending-review"));
assert(library.cues.every(row => row.license === "cc0"));
assert(library.cues.every(row => row.channelId === "space-explainer"));
assert(library.cues.every(row => row.file && fs.existsSync(path.join(root, row.file))), "pending kit audio remains available for independent audition");
assert(!libraryFile.includes(`${path.sep}production${path.sep}`), "pending kit candidates are kept out of the durable owned library");
await assert.rejects(() => stockSfxKit({ root, libraryFile: canonicalLibraryFile, look: { sfxPalette: ["hit"] }, kinds: "hit", dryRun: false, search: async () => ({ candidates: [] }) }), /protected channel input/);
assert(library.cues.every(row => row.file && fs.existsSync(path.join(root, row.file))), "pending kit audio remains available for audition beside its runtime manifest");
assert.deepEqual(fs.readFileSync(canonicalLibraryFile), canonicalBytesBefore, "stocked candidates never mutate the pinned owned SFX library");
assert.equal((await stockSfxKit({ root, look: { sfxPalette: ["hit"] }, kinds: "hit", dryRun: true })).dryRun, true);
removeTempDirSafe(root);
console.log("test_sfx_kit: PASS");
