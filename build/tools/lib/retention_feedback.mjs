import crypto from "node:crypto";

const slug = value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const round = value => Number(Number(value).toFixed(3));
const words = value => String(value ?? "").match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu) || [];
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

function getPoints(value, label) {
  const rows = Array.isArray(value) ? value : value?.points;
  if (!Array.isArray(rows) || rows.length < 2) throw new Error(`${label} requires at least two retention points`);
  const points = rows.map(row => ({
    timeSec: Number(row.timeSec ?? row.elapsedSec),
    retentionPct: Number(row.retentionPct ?? row.retention),
  })).sort((a, b) => a.timeSec - b.timeSec);
  if (points.some(row => !Number.isFinite(row.timeSec) || row.timeSec < 0 || !Number.isFinite(row.retentionPct) || row.retentionPct < 0 || row.retentionPct > 200)) {
    throw new Error(`${label} points require timeSec >= 0 and retentionPct between 0 and 200`);
  }
  if (points.some((row, index) => index && row.timeSec <= points[index - 1].timeSec)) throw new Error(`${label} timeSec values must be unique`);
  return points;
}

function interpolate(points, atSec) {
  if (!points?.length) return null;
  if (atSec <= points[0].timeSec) return points[0].retentionPct;
  if (atSec >= points.at(-1).timeSec) return points.at(-1).retentionPct;
  for (let index = 1; index < points.length; index += 1) {
    const right = points[index], left = points[index - 1];
    if (atSec <= right.timeSec) {
      const ratio = (atSec - left.timeSec) / (right.timeSec - left.timeSec);
      return left.retentionPct + (right.retentionPct - left.retentionPct) * ratio;
    }
  }
  return null;
}

function flattenWords(transcript) {
  const rows = [];
  const seen = new Set();
  const add = row => {
    const startSec = Number(row?.startSec ?? row?.start ?? row?.offset);
    const endSec = Number(row?.endSec ?? row?.end ?? (Number.isFinite(startSec) ? startSec + Number(row?.duration || 0) : NaN));
    if (!Number.isFinite(startSec) || startSec < 0 || !Number.isFinite(endSec) || endSec < startSec) return;
    const normalized = { startSec, endSec, text: String(row?.text ?? row?.word ?? "") };
    const key = `${normalized.startSec}\0${normalized.endSec}\0${normalized.text}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(normalized);
  };
  if (Array.isArray(transcript?.words)) transcript.words.forEach(add);
  for (const segment of transcript?.segments || []) for (const row of segment?.words || []) add(row);
  return rows.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
}

function beatRows(storyboard) {
  const source = storyboard?.beats || storyboard?.sections || storyboard?.items;
  if (!Array.isArray(source) || !source.length) throw new Error("storyboard requires beats[], sections[], or items[]");
  let priorEnd = 0;
  return source.map((beat, index) => {
    const startSec = Number(beat.startSec ?? beat.start ?? beat.approxStartSec ?? priorEnd);
    const endValue = Number(beat.endSec ?? beat.end);
    const durationSec = Number(beat.durationSec ?? beat.duration ?? (Number.isFinite(endValue) ? endValue - startSec : 0));
    if (!Number.isFinite(startSec) || startSec < 0 || !Number.isFinite(durationSec) || durationSec <= 0) throw new Error(`storyboard beat ${beat.id || index + 1} requires a positive start/end or duration in seconds`);
    priorEnd = Math.max(priorEnd, startSec + durationSec);
    return { ...beat, id: String(beat.id || beat.beatId || `beat-${index + 1}`), startSec, endSec: startSec + durationSec, durationSec };
  }).sort((a, b) => a.startSec - b.startSec);
}

function beatAt(beats, atSec) {
  return beats.find(beat => atSec >= beat.startSec && atSec < beat.endSec) || beats.at(-1);
}

function beatFeatures(beat, transcriptWords) {
  const timed = transcriptWords.filter(row => row.startSec >= beat.startSec && row.startSec < beat.endSec);
  const narration = String(beat.narration ?? beat.voiceover ?? beat.text ?? timed.map(row => row.text).join(" "));
  const sentenceCount = Math.max(1, (narration.match(/[.!?](?:\s|$)/g) || []).length);
  const sentenceLength = timed.length ? timed.length / sentenceCount : words(narration).length / sentenceCount;
  const visualRate = Number.isFinite(Number(beat.visualChangeRate)) ? Number(beat.visualChangeRate)
    : Number.isFinite(Number(beat.visualChangesPerMinute)) ? Number(beat.visualChangesPerMinute)
      : Array.isArray(beat.shots) ? beat.shots.length * 60 / beat.durationSec
        : Number.isFinite(Number(beat.visualChangeCount)) ? Number(beat.visualChangeCount) * 60 / beat.durationSec : null;
  const kind = slug(beat.kind || beat.beatKind || beat.role);
  const treatment = slug(beat.treatmentId || beat.treatment);
  const music = slug(beat.musicSection?.role || beat.musicSection?.id || beat.musicRole || beat.sectionRole || beat.musicSection);
  const openLoopCount = Array.isArray(beat.openLoops) ? beat.openLoops.length : (beat.hasOpenLoop || /\?|\b(?:find out|we will reveal|i will show)\b/i.test(narration) ? 1 : 0);
  const paceWpm = timed.length ? timed.length * 60 / beat.durationSec : null;
  const features = [];
  if (kind) features.push(`kind:${kind}`);
  if (treatment) features.push(`treatment:${treatment}`);
  if (beat.sotId || kind === "sot" || beat.kind === "sot") features.push("sot:true");
  if (Number.isFinite(paceWpm)) features.push(`pace:${paceWpm >= 175 ? "fast" : paceWpm <= 110 ? "slow" : "steady"}`);
  if (Number.isFinite(sentenceLength)) features.push(`sentence:${sentenceLength <= 12 ? "short" : sentenceLength >= 23 ? "long" : "medium"}`);
  if (Number.isFinite(visualRate)) features.push(`visual-change:${visualRate >= 8 ? "high" : visualRate <= 3 ? "low" : "medium"}`);
  if (music) features.push(`music:${music}`);
  features.push(`open-loops:${openLoopCount ? "present" : "none"}`);
  return { features, kind: kind || "unknown", treatment: treatment || null, sot: features.includes("sot:true"), paceWpm: Number.isFinite(paceWpm) ? round(paceWpm) : null, averageSentenceWords: round(sentenceLength), visualChangesPerMinute: Number.isFinite(visualRate) ? round(visualRate) : null, musicSection: music || null, openLoopCount };
}

function makeEvents(exportData, points, baseline, beats, transcriptWords, policy) {
  const events = [];
  const add = (type, atSec, effectPp, detail = {}) => {
    const beat = beatAt(beats, atSec);
    if (!beat) return;
    const features = beatFeatures(beat, transcriptWords);
    events.push({ type, atSec: round(atSec), beatId: beat.id, effectPp: Number.isFinite(effectPp) ? round(effectPp) : null, ...detail, beatFeatures: features });
  };

  const baselinePoints = baseline ? getPoints(baseline, "channelBaseline") : null;
  const baselineSlope = (start, end) => baselinePoints
    ? (interpolate(baselinePoints, end) - interpolate(baselinePoints, start)) / ((end - start) / 60)
    : Number(policy.feedback.baselineSlopePpPerMinute);
  const baselineAt = atSec => baselinePoints ? interpolate(baselinePoints, atSec) : null;
  const durationSec = Number(exportData.durationSec ?? points.at(-1).timeSec);

  for (let index = 1; index < points.length; index += 1) {
    const left = points[index - 1], right = points[index];
    const observedSlope = (right.retentionPct - left.retentionPct) / ((right.timeSec - left.timeSec) / 60);
    const expectedSlope = baselineSlope(left.timeSec, right.timeSec);
    const deltaSlope = observedSlope - expectedSlope;
    const effectPp = baselinePoints
      ? (right.retentionPct - baselineAt(right.timeSec)) - (left.retentionPct - baselineAt(left.timeSec))
      : right.retentionPct - left.retentionPct;
    const midpoint = (left.timeSec + right.timeSec) / 2;
    if (deltaSlope <= -Number(policy.feedback.dropSlopeThresholdPpPerMinute)) add("drop-off", midpoint, effectPp, { slopeDeltaPpPerMinute: round(deltaSlope), startSec: left.timeSec, endSec: right.timeSec });
    if (deltaSlope >= Number(policy.feedback.spikeSlopeThresholdPpPerMinute)) add("rewatch-spike", midpoint, effectPp, { slopeDeltaPpPerMinute: round(deltaSlope), startSec: left.timeSec, endSec: right.timeSec });
  }

  const hookAt = Math.min(Number(policy.feedback.hookHoldSec), durationSec);
  const hookRetention = interpolate(points, hookAt), hookBaseline = baselineAt(hookAt);
  const hookTarget = Number(policy.feedback.hookHoldBaselineRetentionPct ?? 70);
  add("hook-hold", hookAt, hookRetention - (hookBaseline === null ? hookTarget : hookBaseline), { retentionPct: round(hookRetention), baselinePct: hookBaseline === null ? hookTarget : round(hookBaseline), baselineSource: hookBaseline === null ? "policy-hook-target" : "channelBaseline" });

  const chapters = [
    ...(exportData.chapters || []),
    ...(beats.filter(beat => beat.chapterStart || beat.sectionStart).map(beat => ({ title: beat.chapter || beat.title || beat.id, startSec: beat.startSec }))),
  ];
  const seen = new Set();
  for (const chapter of chapters) {
    const atSec = Number(chapter.startSec ?? chapter.start ?? chapter.approxStartSec);
    if (!Number.isFinite(atSec) || atSec <= 0 || atSec >= durationSec || seen.has(atSec)) continue;
    seen.add(atSec);
    const before = Math.max(0, atSec - Number(policy.feedback.chapterWindowBeforeSec));
    const after = Math.min(durationSec, atSec + Number(policy.feedback.chapterWindowAfterSec));
    const observedDelta = interpolate(points, after) - interpolate(points, before);
    const baselineDelta = baselinePoints ? interpolate(baselinePoints, after) - interpolate(baselinePoints, before) : 0;
    const effectPp = observedDelta - baselineDelta;
    if (Math.abs(effectPp) >= Number(policy.feedback.minimumEventEffectPp)) add("chapter-transition", atSec, effectPp, { title: String(chapter.title || chapter.name || "Chapter"), windowStartSec: before, windowEndSec: after });
  }
  return { events, baselineSource: baselinePoints ? "channelBaseline" : "policy-neutral-slope", durationSec };
}

function videoFeatureEffects(events) {
  const groups = new Map();
  for (const event of events) {
    if (!Number.isFinite(event.effectPp)) continue;
    for (const feature of event.beatFeatures.features) {
      if (!groups.has(feature)) groups.set(feature, []);
      groups.get(feature).push(event.effectPp);
    }
  }
  return Object.fromEntries([...groups.entries()].map(([feature, values]) => [feature, { meanEffectPp: round(values.reduce((sum, value) => sum + value, 0) / values.length), beatCount: values.length }]));
}

function combineProfile(channel, videos, feedbackPolicy, existingProfile = null) {
  const features = new Map();
  for (const [videoId, video] of Object.entries(videos)) for (const [feature, observation] of Object.entries(video.featureEffects || {})) {
    if (!features.has(feature)) features.set(feature, []);
    features.get(feature).push({ videoId, effect: Number(observation.meanEffectPp), beatCount: Number(observation.beatCount || 0) });
  }
  const minimum = Number(feedbackPolicy.minimumVideos);
  const effects = Object.fromEntries([...features.entries()].map(([feature, rows]) => {
    const mean = rows.reduce((sum, row) => sum + row.effect, 0) / rows.length;
    const variance = rows.reduce((sum, row) => sum + ((row.effect - mean) ** 2), 0) / rows.length;
    const sameSign = rows.filter(row => Math.sign(row.effect) === Math.sign(mean)).length / rows.length;
    const confidence = round(Math.min(1, rows.length / minimum) * sameSign * Math.min(1, Math.abs(mean) / 4));
    return [feature, { meanEffectPp: round(mean), sampleVideos: rows.length, sampleBeats: rows.reduce((sum, row) => sum + row.beatCount, 0), standardDeviationPp: round(Math.sqrt(variance)), confidence, eligible: rows.length >= minimum && Math.abs(mean) >= Number(feedbackPolicy.minimumAdvisoryEffectPp) && confidence >= Number(feedbackPolicy.minimumConfidence) }];
  }));
  const retentionAdvisories = Object.entries(effects).filter(([, row]) => row.eligible).map(([feature, row]) => {
    const magnitude = Math.abs(row.meanEffectPp).toFixed(1), sign = row.meanEffectPp < 0 ? "drop" : "rewatch lift";
    const suggestion = row.meanEffectPp < 0
      ? "consider a quicker payoff, clearer narration, or a more specific visual turn"
      : "consider preserving this beat pattern and testing a nearby variation";
    return { feature, effectPp: row.meanEffectPp, sampleVideos: row.sampleVideos, confidence: row.confidence, rankScore: round(Math.abs(row.meanEffectPp) * row.confidence), message: `This channel’s viewers show a ${sign} around ${feature} (${row.meanEffectPp > 0 ? "+" : "−"}${magnitude} pp across ${row.sampleVideos} videos); ${suggestion}.` };
  }).sort((a, b) => b.rankScore - a.rankScore || a.feature.localeCompare(b.feature));
  const commentAdvisories = Array.isArray(existingProfile?.commentAdvisories)
    ? existingProfile.commentAdvisories
    : (Array.isArray(existingProfile?.advisories) ? existingProfile.advisories.filter(row => row?.source === "youtube-comments") : []);
  return {
    schemaVersion: 1, channel, updatedAt: new Date().toISOString(), minimumVideos: minimum,
    videoCount: Object.keys(videos).length, featureEffects: effects,
    retentionAdvisories, commentAdvisories,
    commentLearning: existingProfile?.commentLearning || null,
    advisories: [...retentionAdvisories, ...commentAdvisories], videos,
  };
}

/** Preserve W35 retention learnings while appending idempotent public-comment advisories. */
export function appendCommentLearningProfile({ channel, existingProfile = null, learning, updatedAt = new Date().toISOString() } = {}) {
  const channelName = slug(channel || existingProfile?.channel);
  if (!channelName) throw new Error("comment learning requires a safe channel");
  if (!learning || typeof learning !== "object" || !Array.isArray(learning.advisories)) throw new Error("comment learning requires advisories[]");
  if (existingProfile?.schemaVersion && existingProfile.schemaVersion !== 1) throw new Error("learned profile schema must be version 1");
  if (existingProfile?.channel && slug(existingProfile.channel) !== channelName) throw new Error("learned profile belongs to a different channel");

  const retentionAdvisories = Array.isArray(existingProfile?.retentionAdvisories)
    ? existingProfile.retentionAdvisories
    : (Array.isArray(existingProfile?.advisories) ? existingProfile.advisories.filter(row => row?.source !== "youtube-comments") : []);
  const byId = new Map();
  for (const row of existingProfile?.commentAdvisories || []) if (row?.id) byId.set(String(row.id), row);
  for (const row of learning.advisories) {
    const id = String(row?.id || `youtube-comments:${row?.category || "feedback"}:${row?.pattern || row?.category || "general"}`);
    const prior = byId.get(id);
    byId.set(id, { ...prior, ...row, id, source: "youtube-comments", firstSeenAt: prior?.firstSeenAt || updatedAt, updatedAt });
  }
  const commentAdvisories = [...byId.values()].sort((a, b) => Number(b.rankScore || 0) - Number(a.rankScore || 0) || String(a.id).localeCompare(String(b.id)));
  const oldLearning = existingProfile?.commentLearning || {};
  const videoIds = [...new Set([...(oldLearning.videoIds || []), ...(learning.videoIds || [])])].sort();
  const runs = Array.isArray(oldLearning.runs) ? [...oldLearning.runs] : [];
  const run = {
    updatedAt,
    provider: learning.provider || "public-youtube-comments",
    commentCount: Number(learning.commentCount || 0),
    videoCount: Number(learning.videoCount || 0),
    videoIds: [...new Set(learning.videoIds || [])].sort(),
    corpusSha256: String(learning.corpusSha256 || ""),
  };
  if (!run.corpusSha256 || !runs.some(existing => existing.corpusSha256 === run.corpusSha256)) runs.push(run);
  const commentLearning = {
    schemaVersion: 1,
    source: "public-youtube-comments",
    provider: run.provider,
    updatedAt,
    commentCount: run.commentCount,
    videoCount: videoIds.length,
    videoIds,
    categoryCounts: learning.categoryCounts || null,
    corpusSha256: run.corpusSha256 || null,
    runs: runs.slice(-100),
  };
  return {
    ...existingProfile,
    schemaVersion: 1,
    channel: channelName,
    updatedAt,
    retentionAdvisories,
    commentAdvisories,
    commentLearning,
    advisories: [...retentionAdvisories, ...commentAdvisories],
  };
}

/** Map one published video's retention export onto beat features and update a channel profile. */
export function learnRetention({ retentionExport, transcript, storyboard, channel, existingProfile = null, policy } = {}) {
  if (!retentionExport || typeof retentionExport !== "object" || Array.isArray(retentionExport)) throw new Error("retentionExport must be a JSON object");
  const channelName = slug(channel || retentionExport.channel);
  const videoId = String(retentionExport.videoId || retentionExport.video_id || "").trim();
  if (!channelName || !videoId || !/^[A-Za-z0-9._-]+$/.test(videoId) || ["__proto__", "prototype", "constructor"].includes(videoId.toLowerCase())) throw new Error("retention export requires a safe channel and videoId");
  if (retentionExport.schemaVersion !== 1) throw new Error("retention export must use schemaVersion=1");
  if (retentionExport.channel && slug(retentionExport.channel) !== channelName) throw new Error("retention export channel does not match the selected channel");
  if (!policy?.feedback || policy.advisoryOnly !== true) throw new Error("retention feedback policy must define feedback thresholds and remain advisoryOnly=true");
  const points = getPoints(retentionExport.points, "retention export");
  const durationSec = Number(retentionExport.durationSec ?? points.at(-1).timeSec);
  if (!Number.isFinite(durationSec) || durationSec <= 0 || points.at(-1).timeSec > durationSec) throw new Error("retention export durationSec must cover the supplied points");
  if (existingProfile?.channel && slug(existingProfile.channel) !== channelName) throw new Error("learned profile belongs to a different channel");
  const beats = beatRows(storyboard);
  const transcriptWords = flattenWords(transcript);
  if (!transcriptWords.length) throw new Error("word-timed transcript requires words[] or segments[].words[]");
  const mapped = makeEvents(retentionExport, points, retentionExport.channelBaseline || retentionExport.baseline || null, beats, transcriptWords, policy);
  const featureEffects = videoFeatureEffects(mapped.events);
  const videos = Object.fromEntries(Object.entries(existingProfile?.videos || {}));
  videos[videoId] = {
    analyzedAt: new Date().toISOString(),
    durationSec: mapped.durationSec,
    exportSha256: digest(retentionExport),
    transcriptSha256: digest(transcript),
    storyboardSha256: digest(storyboard),
    baselineSource: mapped.baselineSource,
    eventCount: mapped.events.length,
    featureEffects,
  };
  const profile = combineProfile(channelName, videos, policy.feedback, existingProfile);
  return {
    analysis: { schemaVersion: 1, channel: channelName, videoId, durationSec: mapped.durationSec, baselineSource: mapped.baselineSource, events: mapped.events, featureEffects, advisories: profile.advisories },
    profile,
  };
}

export const analyzeRetentionFeedback = learnRetention;
