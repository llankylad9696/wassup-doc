import assert from "node:assert/strict";
import test from "node:test";
import { MAX_EDGE_SILENCE_MS, validateTranscript } from "../stages/S05/transcription/transcription_contract.mjs";

const transcript = (segments, durationMs) => ({
  schemaVersion: 1,
  stageId: "S05",
  audioSha256: "a".repeat(64),
  durationMs,
  segments,
});

test("S05 accepts breath/room-tone edge silence within the bound", () => {
  const t = transcript([{ startMs: 420, endMs: 5000, text: "Opening line." }, { startMs: 5000, endMs: 9100, text: "Closing line." }], 10_000);
  assert.deepEqual(validateTranscript(t, { durationMs: 10_000 }), { valid: true, errors: [] });
});

test("S05 still accepts speech-to-the-edge transcripts", () => {
  const t = transcript([{ startMs: 0, endMs: 10_000, text: "Edge to edge." }], 10_000);
  assert.equal(validateTranscript(t, { durationMs: 10_000 }).valid, true);
});

test("S05 rejects leading silence beyond the bound", () => {
  const t = transcript([{ startMs: MAX_EDGE_SILENCE_MS + 1, endMs: 10_000, text: "Late start." }], 10_000);
  const result = validateTranscript(t, { durationMs: 10_000 });
  assert.equal(result.valid, false);
  assert.match(result.errors.join("\n"), /must start within/);
});

test("S05 rejects a transcript that stops well before the audio ends", () => {
  const t = transcript([{ startMs: 0, endMs: 10_000 - MAX_EDGE_SILENCE_MS - 1, text: "Truncated." }], 10_000);
  const result = validateTranscript(t, { durationMs: 10_000 });
  assert.equal(result.valid, false);
  assert.match(result.errors.join("\n"), /must end within/);
});

test("S05 rejects segments running past the bound audio", () => {
  const t = transcript([{ startMs: 0, endMs: 10_050, text: "Overrun." }], 10_000);
  assert.match(validateTranscript(t, { durationMs: 10_000 }).errors.join("\n"), /must not extend past/);
});
