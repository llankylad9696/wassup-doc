// Spoken-time lookup on the S05 transcript (AssemblyAI-shaped: top-level words[] or segments[].words[]).
// Re-hook and anchor timing must come from where the phrase is actually spoken: beat-start timing overstated
// Video 1's worst re-hook gap as 80.2 s when the recorded gap is 74.0 s (2026-09-26).
// ASR writes digits where scripts spell numbers ("4 diversion tunnels" vs "four diversion tunnels") and varies spelling
// ("storey" vs "story"): number words normalize to digits, and one mismatched token is tolerated in a match (2026-09-27).
const NUMBER_WORDS = {zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16", seventeen: "17", eighteen: "18", nineteen: "19", twenty: "20", thirty: "30", forty: "40", fifty: "50", sixty: "60", seventy: "70", eighty: "80", ninety: "90"};
const norm = value => { const token = String(value || "").toLowerCase().replace(/[^a-z0-9]/g, ""); return NUMBER_WORDS[token] || token; };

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
    const misses = key.reduce((count, token, j) => count + (words[i + j].token === token ? 0 : 1), 0);
    if (misses === 0 || (key.length >= 4 && misses === 1 && words[i].token === key[0])) return words[i].sec;
  }
  return null;
}
