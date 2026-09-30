const positive = (value, label) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error(`YouTube source-variety policy requires positive ${label}`);
  return number;
};

export function normalizeYoutubeVarietyPolicy(policy = {}) {
  const sourceVariety = policy.sourceVariety || policy;
  return {
    maxExcerptsPerSourceVideoPerEpisode: positive(sourceVariety.maxExcerptsPerSourceVideoPerEpisode, "maxExcerptsPerSourceVideoPerEpisode"),
    maxCumulativeSecondsPerSourceVideoPerEpisode: positive(sourceVariety.maxCumulativeSecondsPerSourceVideoPerEpisode, "maxCumulativeSecondsPerSourceVideoPerEpisode"),
    maxShareOfYoutubeExcerptRuntimePerSourceVideo: positive(sourceVariety.maxShareOfYoutubeExcerptRuntimePerSourceVideo, "maxShareOfYoutubeExcerptRuntimePerSourceVideo"),
    minimumDistinctSourceVideosWhenFiveOrMoreExcerptsUsed: positive(sourceVariety.minimumDistinctSourceVideosWhenFiveOrMoreExcerptsUsed, "minimumDistinctSourceVideosWhenFiveOrMoreExcerptsUsed"),
  };
}

export function isYoutubeSource(row = {}) {
  return String(row.provider || row.source || row.sourceProvider || "").toLowerCase() === "youtube";
}

export function youtubeSourceIdentity(row = {}) {
  return String(row.sourceVideoId || row.youtubeVideoId || (isYoutubeSource(row) ? row.providerId || row.sourceId || row.candidateId : "") || "").trim();
}

export function youtubeExcerptSeconds(row = {}) {
  const explicit = Number(row.usedSeconds ?? row.excerptDurationSec ?? row.used?.durationSec);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const start = Number(row.actionVisibleFrom ?? row.used?.sourceStartSec ?? row.sourceStartSec);
  const end = Number(row.actionVisibleUntil ?? row.used?.sourceEndSec ?? row.sourceEndSec);
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? end - start : null;
}

export function youtubeSourceVarietyErrors(rows = [], policy = {}) {
  const limits = normalizeYoutubeVarietyPolicy(policy);
  const excerpts = (Array.isArray(rows) ? rows : []).filter(isYoutubeSource);
  if (!excerpts.length) return [];
  const errors = [];
  const bySource = new Map();
  for (const row of excerpts) {
    const sourceId = youtubeSourceIdentity(row), seconds = youtubeExcerptSeconds(row);
    if (!sourceId) { errors.push(`${row.allocationId || row.name || "YouTube excerpt"}: source video identity is missing`); continue; }
    if (!(Number.isFinite(seconds) && seconds > 0)) { errors.push(`${row.allocationId || row.name || sourceId}: selected excerpt duration is missing`); continue; }
    const bucket = bySource.get(sourceId) || {seconds: 0, rows: []};
    bucket.seconds += seconds;
    bucket.rows.push(row);
    bySource.set(sourceId, bucket);
  }
  const totalSeconds = excerpts.reduce((sum, row) => sum + (youtubeExcerptSeconds(row) || 0), 0);
  for (const [sourceId, bucket] of bySource) {
    if (bucket.rows.length > limits.maxExcerptsPerSourceVideoPerEpisode)
      errors.push(`${sourceId}: ${bucket.rows.length} excerpts exceed per-source limit ${limits.maxExcerptsPerSourceVideoPerEpisode}`);
    if (bucket.seconds > limits.maxCumulativeSecondsPerSourceVideoPerEpisode + 0.001)
      errors.push(`${sourceId}: ${bucket.seconds.toFixed(3)}s exceed per-source limit ${limits.maxCumulativeSecondsPerSourceVideoPerEpisode}s`);
    if (totalSeconds > 0 && bucket.seconds / totalSeconds > limits.maxShareOfYoutubeExcerptRuntimePerSourceVideo + 0.0001)
      errors.push(`${sourceId}: ${(bucket.seconds / totalSeconds * 100).toFixed(1)}% exceeds per-source share limit ${(limits.maxShareOfYoutubeExcerptRuntimePerSourceVideo * 100).toFixed(1)}%`);
  }
  if (excerpts.length >= 5 && bySource.size < limits.minimumDistinctSourceVideosWhenFiveOrMoreExcerptsUsed)
    errors.push(`${bySource.size} distinct YouTube source videos for ${excerpts.length} excerpts; at least ${limits.minimumDistinctSourceVideosWhenFiveOrMoreExcerptsUsed} required`);
  return errors;
}

export function youtubeSourceVarietyCandidateError(assignmentRows = [], candidate = {}, policy = {}) {
  if (!isYoutubeSource(candidate)) return null;
  const sourceId = youtubeSourceIdentity(candidate), seconds = youtubeExcerptSeconds(candidate);
  if (!sourceId) return "YouTube candidate has no immutable source video identity";
  if (!(Number.isFinite(seconds) && seconds > 0)) return "YouTube candidate has no measured selected excerpt duration";
  const limits = normalizeYoutubeVarietyPolicy(policy);
  const sameSource = [...assignmentRows, candidate].filter(row => isYoutubeSource(row) && youtubeSourceIdentity(row) === sourceId);
  if (sameSource.length > limits.maxExcerptsPerSourceVideoPerEpisode) return `source ${sourceId} would exceed ${limits.maxExcerptsPerSourceVideoPerEpisode} excerpts`;
  const total = sameSource.reduce((sum, row) => sum + (youtubeExcerptSeconds(row) || 0), 0);
  if (total > limits.maxCumulativeSecondsPerSourceVideoPerEpisode + 0.001) return `source ${sourceId} would exceed ${limits.maxCumulativeSecondsPerSourceVideoPerEpisode}s cumulative excerpts`;
  return null;
}
