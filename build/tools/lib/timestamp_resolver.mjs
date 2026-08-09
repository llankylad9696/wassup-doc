// One deterministic owner for transcript cue timing. Producers resolve before serialization;
// snap_timestamps.mjs calls the same function afterward to verify the compatibility projection.
import { findCue, tokenize } from "./transcript_cue.mjs";

export class TimestampResolutionError extends Error {}
const round = (value) => Math.round(value * 100) / 100;

export function resolveItemTimestamps({ items, words }) {
  if (!Array.isArray(items) || !items.length) throw new TimestampResolutionError("render input has no items to transcript-resolve");
  if (!Array.isArray(words) || !words.length) throw new TimestampResolutionError("canonical transcript has no word timings");
  let searchFrom = 0;
  const resolved = [];
  for (const item of items) {
    const variants = item.cue ? [item.cue] : [`number ${item.n}`, `item ${item.n}`];
    let hit = null, cue = null;
    for (const candidate of variants) { hit = findCue(words, tokenize(candidate), searchFrom); if (hit) { cue = candidate; break; } }
    if (!hit) throw new TimestampResolutionError(`ITEMS[${item.n}]: required cue not found after ${words[searchFrom]?.start?.toFixed(2) ?? "end"}s (${variants.map(v => JSON.stringify(v)).join(", ")})`);
    const announce = round(words[hit.idx].start);
    resolved.push({ ...item, announce, cue, matchedWords: words.slice(hit.idx, hit.endIdx + 1).map(word => word.text).join(" ") });
    searchFrom = hit.endIdx + 1;
  }
  for (let index = 0; index < resolved.length; index++) resolved[index].end = index + 1 < resolved.length ? resolved[index + 1].announce : resolved[index].end;
  return resolved;
}

/**
 * Read-only post-serialization verifier.  This deliberately delegates cue resolution to
 * resolveItemTimestamps() so the producer and verifier cannot drift into two algorithms.
 */
export function verifyResolvedItemTimestamps({ items, words }) {
  const expected = resolveItemTimestamps({ items, words });
  for (const item of expected) {
    const actual = items.find(row => row.n === item.n);
    if (!actual || actual.announce !== item.announce || actual.end !== item.end)
      throw new TimestampResolutionError(`ITEMS[${item.n}] differs from deterministic transcript resolution; regenerate render_input and serialize data.mjs`);
  }
  return expected;
}

export function timingReport({ episode, transcript, transcriptHash, items }) {
  return { episode, transcript, transcriptHash, items: items.map(item => ({ n: item.n, cue: item.cue, matchedWords: item.matchedWords, announce: item.announce })) };
}
