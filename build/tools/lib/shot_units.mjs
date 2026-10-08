export const BASE_RULE_PREFIX = "base:";
export function shotRuleId(beatId, index) {
  if (typeof beatId !== "string" || !beatId || !Number.isSafeInteger(index) || index < 1) throw new TypeError("shot rule id needs a beatId and a 1-based index");
  return `${BASE_RULE_PREFIX}${beatId}:shot-${String(index).padStart(2, "0")}`;
}
export function parseShotRuleId(ruleId) {
  const match = /^base:(.+):shot-(\d{2,})$/.exec(typeof ruleId === "string" ? ruleId : "");
  if (!match || Number(match[2]) < 1) return null;
  return {beatId: match[1], index: Number(match[2])};
}
export function opportunityUnitKey(op) {
  return `${op?.beatId}\u0000${(op?.sourceSpan?.wordIds || op?.wordIds || [])[0] ?? ""}`;
}
export function allocationRowKey(row) { return `${row?.beatId}\u0000${row?.wordStartMs}`; }
export function beatRowCounts(rows) {
  const counts = new Map();
  for (const row of rows || []) counts.set(row?.beatId, (counts.get(row?.beatId) || 0) + 1);
  return counts;
}
export function allocationUnitId(row, counts) {
  return (counts?.get(row?.beatId) || 0) > 1 ? `${row.beatId}@${row.wordStartMs}` : row?.beatId;
}
export function allocationRowForSpan(rows, beatId, startMs, endMs) {
  const candidates = (rows || []).filter(row => row?.beatId === beatId);
  if (candidates.length <= 1) return candidates[0] ?? null;
  return candidates.find(row => Number.isFinite(startMs) && Number.isFinite(endMs) && row.wordStartMs <= startMs && endMs <= row.wordEndMs) ?? null;
}
