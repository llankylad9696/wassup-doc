import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

import { loadEntities } from "./lib/entity_manifest.mjs";
import { adaptRetainedS05, writeNarrationAlignmentArtifact } from "./lib/narration_alignment.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const EPISODE = `EP${"9".repeat(2)}0`;

function fixture(thirdBeatStartSec) {
  const scratch = path.join(ROOT, ".tmp");
  fs.mkdirSync(scratch, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratch, "w119-entity-drift-"));
  const beats = [
    { id: "beat-opening", narration: "First marker begins the journey.", approxDurationSec: 40, visualAnchors: ["first marker", "journey map"], queryFamilies: ["route map"] },
    { id: "beat-middle", narration: "Second marker appears beside it.", approxDurationSec: 20, visualAnchors: ["second marker", "harbour edge"], queryFamilies: ["harbour map"] },
    { id: "beat-ending", narration: "Third marker closes this chapter.", approxDurationSec: 40, visualAnchors: ["third marker", "chapter end"], queryFamilies: ["chapter map"] },
  ];
  const beatFile = path.join(root, "scripts", EPISODE, "beats.json");
  fs.mkdirSync(path.dirname(beatFile), { recursive: true });
  fs.writeFileSync(beatFile, JSON.stringify({ beats }, null, 2));

  const word = (text, start, end) => ({ word: text, start, end });
  const words = [
    word("First", 0.1, 0.3), word("marker", 0.4, 0.6), word("begins", 0.7, 0.9), word("the", 1, 1.1), word("journey.", 1.2, 1.5),
    word("Second", 45, 45.2), word("marker", 45.3, 45.5), word("appears", 45.6, 45.8), word("beside", 45.9, 46.1), word("it.", 46.2, 46.4),
    word("Third", thirdBeatStartSec, thirdBeatStartSec + 0.2), word("marker", thirdBeatStartSec + 0.3, thirdBeatStartSec + 0.5), word("closes", thirdBeatStartSec + 0.6, thirdBeatStartSec + 0.8), word("this", thirdBeatStartSec + 0.9, thirdBeatStartSec + 1.1), word("chapter.", thirdBeatStartSec + 1.2, thirdBeatStartSec + 1.5),
    word("Final", 98.4, 98.6), word("words", 98.7, 98.9), word("end.", 99, 100),
  ];
  const transcriptFile = path.join(root, "videos", EPISODE, "build", "transcript", "audio.json");
  fs.mkdirSync(path.dirname(transcriptFile), { recursive: true });
  const audioFile = path.join(root, "fixture-audio.mp3");
  fs.writeFileSync(audioFile, "fixture retained voice bytes");
  const audioHash = crypto.createHash("sha256").update(fs.readFileSync(audioFile)).digest("hex");
  const transcript = {
    audioSha256: audioHash, audioDurationMs: 100000, sampleRateHz: 48000,
    audioFile: path.relative(root, audioFile).replaceAll("\\", "/"),
    words: words.map(({word, start, end}) => ({text: word, start, end, confidence: 0.99})),
  };
  fs.writeFileSync(transcriptFile, JSON.stringify(transcript, null, 2));
  const alignment = adaptRetainedS05({transcript, audio: {sha256: audioHash, durationMs: 100000, sampleRateHz: 48000}, chapters: [], episodeId: EPISODE, engineCommit: "a".repeat(40)});
  writeNarrationAlignmentArtifact({root, episode: EPISODE, artifact: alignment});
  return root;
}

test("entity cue drift is measured from the previous spoken beat, not accumulated estimates", () => {
  const alignedRoot = fixture(82);
  const driftedRoot = fixture(94);
  try {
    const entities = loadEntities({ root: alignedRoot, episode: EPISODE });
    assert.equal(entities[1].startSec, 45);
    assert.equal(entities[2].startSec, 82, "82s is 17s from the previous-spoken-beat estimate but 22s from the cumulative estimate");
    assert.throws(() => loadEntities({ root: driftedRoot, episode: EPISODE }), /previous beat implies ~65\.0s \(drift 29\.0s > 20\.0s tolerance\)/);
  } finally {
    fs.rmSync(alignedRoot, { recursive: true, force: true });
    fs.rmSync(driftedRoot, { recursive: true, force: true });
  }
});
