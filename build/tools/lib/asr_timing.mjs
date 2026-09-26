// Spoken-time lookup on the S05 transcript (AssemblyAI-shaped: top-level words[] or segments[].words[]).
// Re-hook and anchor timing must come from where the phrase is actually spoken: beat-start timing overstated
// Video 1's worst re-hook gap as 80.2 s when the recorded gap is 74.0 s (2026-09-26).
const norm = value => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");

export function transcriptWords(doc) {
  const raw = Array.isArray(doc?.words) && doc.words.length ? doc.words
    : (Array.isArray(doc?.segments) ? doc.segments.flatMap(segment => Array.isArray(segment?.words) ? segment.words : []) : []);
  const rows = raw.map(word => ({token: norm(word?.text ?? word?.word), start: Number(word?.start ?? word?.start_ms ?? word?.startMs ?? word?.start_time)}))
    .filter(row => row.token && Number.isFinite(row.start));
  if (!rows.length) return [];
  // Millisecond transcripts (AssemblyAI) vs second-based ones: a recording's last word start in seconds is < 20000.
  const durationSec = Number(doc?.audioDurationMs) > 0 ? Number(doc.audioDurationMs) / 1000 : null;
  const last = rows.at(-1).start, ms = durationSec ? last > durationSec * 2 : last > 20000;
  return rows.map(row => ({token: row.token, sec: ms ? row.start / 1000 : row.start}));
}

// Seconds at which `phrase` starts (first match of its first `span` tokens at or after `fromSec`), else null.
export function spokenAtSec(words, phrase, {fromSec = 0, span = 5} = {}) {
  const key = String(phrase || "").split(/\s+/).map(norm).filter(Boolean).slice(0, span);
  if (!key.length || !Array.isArray(words)) return null;
  for (let i = 0; i + key.length <= words.length; i += 1) {
    if (words[i].sec < fromSec) continue;
    if (key.every((token, j) => words[i + j].token === token)) return words[i].sec;
  }
  return null;
}
