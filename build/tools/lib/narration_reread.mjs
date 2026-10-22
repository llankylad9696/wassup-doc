import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {readCurrentInputBinding} from "./episode_intake.mjs";
import {loadLockedAi33NarrationProfile} from "./narration_profile.mjs";
import {loadVoMasterPolicy, measureVoMasterAudio} from "./vo_master.mjs";
import {spokenScriptParagraphs} from "./script_spoken_content.mjs";
import {adaptRetainedS05} from "./narration_alignment.mjs";
import {probeDurationMs, probeAudioSampleRateHz} from "./media_duration.mjs";
import {publishJobRevision} from "./job_revision.mjs";

const require = createRequire(import.meta.url);
export const NARRATION_REREAD_LIMITS = Object.freeze({maxAttempts: 2, trimThresholdDb: -50, maxAutomaticRevisions: 2, maxLoudnessGainDb: 12, loudnessToleranceLu: 1});
export const REREAD_REVISION_REASON_PREFIX = "W451 automatic AI33 re-read";
export const NARRATION_REREAD_AUTHORITY_FILE = "build/config/narration_reread_authority.json";
export const NARRATION_REREAD_REASONS = Object.freeze(["narration-not-engine-tts", "narration-provenance-mismatch", "narration-profile-unavailable", "narration-voice-mismatch", "beat-paragraph-mapping-unavailable", "no-measurable-paragraph-pause", "transcript-language-unavailable", "tts-failed", "reread-voice-mismatch", "splice-failed", "transcription-failed", "verification-failed", "attempts-exhausted", "revision-publish-failed", "supplied-narration-reread-unauthorized", "automatic-revision-limit", "loudness-match-failed"]);
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const sec = ms => (Number(ms) / 1000).toFixed(3);
const rereadError = (reason, message) => Object.assign(new Error(message), {rereadReason: reason});
const SPAWN = {shell: false, windowsHide: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024};

export function loadNarrationRereadAuthority(root) {
  const value = JSON.parse(fs.readFileSync(path.join(root, NARRATION_REREAD_AUTHORITY_FILE), "utf8"));
  const keys = ["schemaVersion","kind","id","authorizedBy","authorizedAt","source","userStatement","userStatementSha256","scope","provider","voiceSource","allowSuppliedNarration","maxAttemptsPerRun","maxAutomaticRevisionsPerJob"];
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== [...keys].sort().join(",")
    || value.schemaVersion !== 1 || value.kind !== "NarrationRereadAuthorityV1" || value.authorizedBy !== "user" || value.provider !== "ai33"
    || typeof value.userStatement !== "string" || !value.userStatement.trim() || sha256(Buffer.from(value.userStatement, "utf8")) !== value.userStatementSha256
    || typeof value.allowSuppliedNarration !== "boolean" || value.maxAttemptsPerRun !== NARRATION_REREAD_LIMITS.maxAttempts || value.maxAutomaticRevisionsPerJob !== NARRATION_REREAD_LIMITS.maxAutomaticRevisions)
    throw new Error("narration re-read authority record is malformed or does not match its verbatim statement");
  return value;
}

export function resolveRereadEligibility({root, episode, readBinding = readCurrentInputBinding, loadProfile = r => loadLockedAi33NarrationProfile(r), loadAuthority = loadNarrationRereadAuthority, probeDuration = probeDurationMs} = {}) {
  try {
    const intake = JSON.parse(fs.readFileSync(path.join(root, "build", "intake", `${episode}.json`), "utf8"));
    const original = intake.inputs?.audio?.originalPath;
    let readableSource = false;
    try { readableSource = path.isAbsolute(String(original || "")) && fs.statSync(original).isFile(); } catch {}
    if (!readableSource) return {eligible: false, reason: "narration-not-engine-tts", message: "the retained narration has no readable source file"};
    const sourceSha = sha256(fs.readFileSync(original)), binding = readBinding(root);
    if (!binding || binding.episode !== episode || binding.audio?.sha256 !== sourceSha || intake.inputs.audio.sha256 !== sourceSha) return {eligible: false, reason: "narration-provenance-mismatch", message: "the retained narration bytes differ from the intake binding"};
    const manifestFile = `${original}.manifest.json`;
    if (!fs.existsSync(manifestFile)) {
      let authority;
      try { authority = loadAuthority(root); } catch (error) { return {eligible: false, reason: "supplied-narration-reread-unauthorized", message: String(error?.message || error)}; }
      if (authority.allowSuppliedNarration !== true) return {eligible: false, reason: "supplied-narration-reread-unauthorized", message: "the recorded authority does not allow re-reading supplied narration"};
      let profile;
      try { profile = loadProfile(root); } catch (error) { return {eligible: false, reason: "narration-profile-unavailable", message: String(error?.message || error)}; }
      return {eligible: true, basis: "supplied-locked-voice", voiceId: profile.voiceId, sourceSha256: sourceSha, currentAudio: path.join(root, binding.audio.path), manifestFile: null, authority: {id: authority.id, source: authority.source, userStatementSha256: authority.userStatementSha256}};
    }
    const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8")), duration = probeDuration(original);
    if (manifest.schemaVersion !== 3 || manifest.provider !== "ai33-elevenlabs-v3" || manifest.dialogue !== false || typeof manifest.voiceId !== "string" || !manifest.voiceId.trim() || path.basename(String(manifest.file || "")) !== path.basename(original) || !Number.isFinite(Number(manifest.duration)) || Math.abs(Number(manifest.duration) * 1000 - duration) > 50) return {eligible: false, reason: "narration-provenance-mismatch", message: "the AI33 manifest does not describe the retained narration bytes"};
    let profile;
    try { profile = loadProfile(root); } catch (error) { return {eligible: false, reason: "narration-profile-unavailable", message: String(error?.message || error)}; }
    if (profile.voiceId !== manifest.voiceId) return {eligible: false, reason: "narration-voice-mismatch", message: "the locked narration profile voice differs from the voice that read the retained narration"};
    return {eligible: true, basis: "engine-tts", authority: null, voiceId: profile.voiceId, sourceSha256: sourceSha, currentAudio: path.join(root, binding.audio.path), manifestFile};
  } catch (error) {
    return {eligible: false, reason: "narration-provenance-mismatch", message: String(error?.message || error)};
  }
}

export function assignBeatsToParagraphs({scriptPackage, comparableWords}) {
  const paragraphs = spokenScriptParagraphs(scriptPackage.scriptText), words = paragraphs.map(text => comparableWords([{text}]).map(row => row.value));
  const owner = new Map(), beatsByParagraph = Array.from({length: paragraphs.length}, () => []);
  let p = 0, offset = 0;
  for (const beat of scriptPackage.beats) {
    while (p < words.length && offset >= words[p].length) { p++; offset = 0; }
    const expected = comparableWords([{text: beat.narration}]).map(row => row.value);
    if (p >= words.length || !expected.length || expected.some((word, i) => words[p][offset + i] !== word)) throw rereadError("beat-paragraph-mapping-unavailable", `beat ${beat.beatId} is not the next contiguous run of script paragraph ${p + 1}`);
    owner.set(beat.beatId, p); beatsByParagraph[p].push(beat.beatId); offset += expected.length;
  }
  while (p < words.length && offset >= words[p].length) { p++; offset = 0; }
  if (p !== words.length) throw rereadError("beat-paragraph-mapping-unavailable", "script paragraphs contain words that no beat narrates");
  return {paragraphs, owner, beatsByParagraph};
}

export function buildRereadGroups({paragraphs, owner, beatsByParagraph, mismatches, matchedBeatSpans, durationMs}) {
  const spanByBeat = new Map((matchedBeatSpans || []).map(span => [span.beatId, span]));
  const bad = [...new Set(mismatches.map(m => owner.get(m.beatId)))].sort((a, b) => a - b);
  if (bad.some(i => !Number.isInteger(i))) throw rereadError("beat-paragraph-mapping-unavailable", `mismatched beat ${mismatches.find(m => !owner.has(m.beatId))?.beatId} has no script paragraph`);
  const groups = [];
  for (let i = 0; i < bad.length;) {
    let j = i; while (j + 1 < bad.length && bad[j + 1] === bad[j] + 1) j++;
    const paragraphIndexes = bad.slice(i, j + 1), first = paragraphIndexes[0], last = paragraphIndexes.at(-1);
    const before = first === 0 ? null : spanByBeat.get(beatsByParagraph[first - 1]?.at(-1));
    const after = last === paragraphs.length - 1 ? null : spanByBeat.get(beatsByParagraph[last + 1]?.[0]);
    if (first > 0 && !before || last < paragraphs.length - 1 && !after) throw rereadError("beat-paragraph-mapping-unavailable", "a paragraph next to a re-read group has an unmatched beat");
    const regionStartMs = before ? before.endMs : 0, regionEndMs = after ? after.startMs : durationMs;
    if (!(regionEndMs > regionStartMs)) throw rereadError("beat-paragraph-mapping-unavailable", "re-read region is empty");
    groups.push({paragraphIndexes, beatIds: paragraphIndexes.flatMap(index => beatsByParagraph[index]), text: paragraphIndexes.map(index => paragraphs[index]).join("\n\n"), regionStartMs, regionEndMs});
    i = j + 1;
  }
  const badSet = new Set(bad), gaps = [];
  for (let index = 0; index + 1 < paragraphs.length; index++) {
    if (badSet.has(index) || badSet.has(index + 1)) continue;
    const left = spanByBeat.get(beatsByParagraph[index]?.at(-1)), right = spanByBeat.get(beatsByParagraph[index + 1]?.[0]);
    if (left && right && right.startMs - left.endMs > 0) gaps.push(right.startMs - left.endMs);
  }
  if (!gaps.length) throw rereadError("no-measurable-paragraph-pause", "no pair of matched paragraphs gives a measurable pause");
  gaps.sort((a, b) => a - b);
  return {groups, pauseMs: gaps[Math.floor((gaps.length - 1) / 2)]};
}

export function spliceRereadAudio({ffmpegPath, sourceFile, durationMs, groups, pauseMs, sampleRateHz, channels, outFile, spawn = spawnSync}) {
  if (![1, 2].includes(channels) || !Number.isSafeInteger(sampleRateHz) || sampleRateHz <= 0) throw rereadError("splice-failed", "unsupported narration audio format");
  const layout = channels === 1 ? "mono" : "stereo", fmt = `aresample=${sampleRateHz},aformat=sample_fmts=fltp:channel_layouts=${layout}`;
  const trim = `silenceremove=start_periods=1:start_threshold=${NARRATION_REREAD_LIMITS.trimThresholdDb}dB,areverse,silenceremove=start_periods=1:start_threshold=${NARRATION_REREAD_LIMITS.trimThresholdDb}dB,areverse,asetpts=PTS-STARTPTS`;
  const args = ["-hide_banner", "-nostats", "-y", "-i", sourceFile, ...groups.flatMap(group => ["-i", group.partFile])], filters = [], labels = [];
  let cursor = 0;
  for (const [index, group] of [...groups].sort((a, b) => a.regionStartMs - b.regionStartMs).entries()) {
    if (group.regionStartMs > cursor) { const label = `keep${index}`; filters.push(`[0:a]atrim=start=${sec(cursor)}:end=${sec(group.regionStartMs)},asetpts=PTS-STARTPTS,${fmt}[${label}]`); labels.push(`[${label}]`); }
    const pre = `pre${index}`, fresh = `new${index}`, post = `post${index}`;
    filters.push(`anullsrc=r=${sampleRateHz}:cl=${layout},atrim=duration=${sec(pauseMs)},${fmt}[${pre}]`);
    filters.push(`[${index + 1}:a]${trim},${fmt}[${fresh}]`);
    filters.push(`anullsrc=r=${sampleRateHz}:cl=${layout},atrim=duration=${sec(pauseMs)},${fmt}[${post}]`);
    labels.push(`[${pre}]`, `[${fresh}]`, `[${post}]`); cursor = group.regionEndMs;
  }
  if (durationMs > cursor) { filters.push(`[0:a]atrim=start=${sec(cursor)},asetpts=PTS-STARTPTS,${fmt}[tail]`); labels.push("[tail]"); }
  filters.push(`${labels.join("")}concat=n=${labels.length}:v=0:a=1[out]`);
  args.push("-filter_complex", filters.join(";"), "-map", "[out]", "-c:a", "libmp3lame", "-q:a", "2", "-ar", String(sampleRateHz), outFile);
  const result = spawn(ffmpegPath, args, {...SPAWN, timeout: 1800000});
  if (result?.error || result?.status !== 0 || !fs.existsSync(outFile)) throw rereadError("splice-failed", `narration splice failed: ${String(result?.stderr || result?.error?.message || "").slice(-600)}`);
  return {file: outFile, sha256: sha256(fs.readFileSync(outFile)), args};
}

export function matchRereadLoudness({ffmpegPath, referenceFile, partFile, outFile, sampleRateHz, policy, measure = measureVoMasterAudio, spawn = spawnSync}) {
  const limiter = policy?.filters?.limiter;
  if (![limiter?.limitDbtp, limiter?.attackMs, limiter?.releaseMs].every(Number.isFinite)) throw rereadError("loudness-match-failed", "the VO master limiter policy is unavailable");
  let referenceLufs, partLufs;
  try { referenceLufs = measure(referenceFile, {ffmpegPath, policy}).integratedLufs; partLufs = measure(partFile, {ffmpegPath, policy}).integratedLufs; }
  catch (error) { throw rereadError("loudness-match-failed", `loudness measurement failed: ${String(error?.message || error).slice(-300)}`); }
  if (!Number.isFinite(referenceLufs) || !Number.isFinite(partLufs)) throw rereadError("loudness-match-failed", "integrated loudness is not measurable");
  const gainDb = Number((referenceLufs - partLufs).toFixed(2));
  if (Math.abs(gainDb) > NARRATION_REREAD_LIMITS.maxLoudnessGainDb) throw rereadError("loudness-match-failed", `the re-read needs ${gainDb} dB to match the narration (limit ${NARRATION_REREAD_LIMITS.maxLoudnessGainDb} dB)`);
  const filter = `volume=${gainDb}dB,alimiter=limit=${(10 ** (Number(limiter.limitDbtp) / 20)).toFixed(6)}:attack=${limiter.attackMs}:release=${limiter.releaseMs}:level=0`;
  const result = spawn(ffmpegPath, ["-hide_banner", "-nostats", "-y", "-i", partFile, "-af", filter, "-c:a", "libmp3lame", "-q:a", "2", "-ar", String(sampleRateHz), outFile], {...SPAWN, timeout: 600000});
  if (result?.error || result?.status !== 0 || !fs.existsSync(outFile)) throw rereadError("loudness-match-failed", `loudness match failed: ${String(result?.stderr || result?.error?.message || "").slice(-600)}`);
  let matchedLufs;
  try { matchedLufs = measure(outFile, {ffmpegPath, policy}).integratedLufs; } catch (error) { throw rereadError("loudness-match-failed", `matched loudness measurement failed: ${String(error?.message || error).slice(-300)}`); }
  if (!(Math.abs(matchedLufs - referenceLufs) <= NARRATION_REREAD_LIMITS.loudnessToleranceLu)) throw rereadError("loudness-match-failed", `the matched re-read is ${matchedLufs} LUFS against ${referenceLufs} LUFS`);
  return {file: outFile, sha256: sha256(fs.readFileSync(outFile)), referenceLufs, partLufs, gainDb, matchedLufs};
}

export function defaultRereadServices(root) {
  return {
    synth({textFile, outFile}) {
      const result = spawnSync(process.execPath, [path.join(root, "build", "tools", "tts_ai33.mjs"), "--script", textFile, "--out", outFile], {...SPAWN, cwd: root, timeout: 3600000, env: {...process.env}});
      if (result.error || result.status !== 0 || !fs.existsSync(outFile) || !fs.existsSync(`${outFile}.manifest.json`)) throw rereadError("tts-failed", `AI33 re-read failed: ${String(result.stderr || result.error?.message || "").slice(-600)}`);
      return JSON.parse(fs.readFileSync(`${outFile}.manifest.json`, "utf8"));
    },
    transcribe({audioFile, outputDir, language}) {
      const result = spawnSync(process.execPath, [path.join(root, "build", "tools", "transcribe_aai.mjs"), audioFile, "--language", language, "--output_dir", outputDir], {...SPAWN, cwd: root, timeout: 3600000, env: {...process.env}});
      const file = path.join(outputDir, "audio.json");
      if (result.error || result.status !== 0 || !fs.existsSync(file)) throw rereadError("transcription-failed", `AssemblyAI transcription failed: ${String(result.stderr || result.error?.message || "").slice(-600)}`);
      return {file, doc: JSON.parse(fs.readFileSync(file, "utf8"))};
    },
    publish: publishJobRevision,
    ffmpegPath: () => require("ffmpeg-static"),
    probeDuration: probeDurationMs,
    matchLoudness: matchRereadLoudness,
    voMasterPolicy: () => loadVoMasterPolicy(root),
    probeSampleRate: probeAudioSampleRateHz,
    probeChannels(file) {
      const ffprobe = require("ffprobe-static").path;
      const result = spawnSync(ffprobe, ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=channels", "-of", "csv=p=0", file], SPAWN);
      const channels = Number(String(result.stdout || "").trim());
      if (result.status !== 0 || !Number.isSafeInteger(channels)) throw new Error("unable to probe retained narration channel count");
      return channels;
    },
    eligibility: resolveRereadEligibility,
  };
}

export async function rereadMismatchedParagraphs({context, scriptPackage, retained, error, comparableWords, mapBeatSpans, services = {}} = {}) {
  const reportRel = `build/runtime/pipeline/${context.episode}/runs/${context.runId}/narration_reread.json`, workRel = `build/runtime/pipeline/${context.episode}/runs/${context.runId}/narration_reread`, reportFile = path.join(context.root, reportRel);
  if (fs.existsSync(reportFile)) { try { const memo = JSON.parse(fs.readFileSync(reportFile, "utf8")); if (memo.schemaVersion === "NarrationRereadReportV1") return memo; } catch {} }
  const report = {schemaVersion: "NarrationRereadReportV1", episodeId: context.episode, runId: context.runId, status: null, reason: null, message: null, voiceId: null, sourceAudioSha256: retained.audio.sha256, maxAttempts: NARRATION_REREAD_LIMITS.maxAttempts, attempts: [], paragraphCount: 0, revision: null, basis: null, authority: null, automaticRevisionCount: 0};
  const write = () => { fs.mkdirSync(path.dirname(reportFile), {recursive: true}); fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`); return report; };
  try {
    const s = {...defaultRereadServices(context.root), ...services};
    const el = s.eligibility({root: context.root, episode: context.episode});
    if (!el.eligible) { report.status = "BLOCKED"; report.reason = el.reason; report.message = el.message; return write(); }
    report.voiceId = el.voiceId;
    report.basis = el.basis || "engine-tts"; report.authority = el.authority || null;
    const priorJob = JSON.parse(fs.readFileSync(path.join(context.jobDir, "job.json"), "utf8")), priorAutomatic = (priorJob.state?.revisionLedger || []).filter(row => String(row?.reason || "").startsWith(REREAD_REVISION_REASON_PREFIX)).length; report.automaticRevisionCount = priorAutomatic;
    if (priorAutomatic >= NARRATION_REREAD_LIMITS.maxAutomaticRevisions) throw rereadError("automatic-revision-limit", `this job already adopted ${priorAutomatic} automatic re-read revision(s); the limit is ${NARRATION_REREAD_LIMITS.maxAutomaticRevisions}`);
    const language = retained.transcript?.language;
    if (typeof language !== "string" || !language.trim()) throw rereadError("transcript-language-unavailable", "the retained transcript records no language");
    const tiling = assignBeatsToParagraphs({scriptPackage, comparableWords}), reread = new Set();
    let state = {file: el.currentAudio, sha256: el.sourceSha256, durationMs: retained.audio.durationMs, mismatches: error.narrationMismatches, matched: error.matchedBeatSpans || []}, verified = null;
    // The reference narration is measured once per file: re-measuring the whole 19-minute narration for every re-read group
    // took ~5 min per group (EP001 P02 2026-10-22). Parts and matched outputs are new files and are always measured.
    const referenceLoudness = new Map(), measureOnce = (file, options) => {
      if (file !== state.file) return measureVoMasterAudio(file, options);
      if (!referenceLoudness.has(file)) referenceLoudness.set(file, measureVoMasterAudio(file, options));
      return referenceLoudness.get(file);
    };
    for (let attempt = 1; attempt <= NARRATION_REREAD_LIMITS.maxAttempts; attempt++) {
      const dir = path.join(context.root, workRel, `attempt-${attempt}`); fs.mkdirSync(dir, {recursive: true});
      const {groups, pauseMs} = buildRereadGroups({...tiling, mismatches: state.mismatches, matchedBeatSpans: state.matched, durationMs: state.durationMs});
      for (const [index, group] of groups.entries()) {
        const textFile = path.join(dir, `group-${index + 1}.txt`), partFile = path.join(dir, `group-${index + 1}.mp3`);
        fs.writeFileSync(textFile, `${group.text}\n`);
        const manifest = await s.synth({textFile, outFile: partFile});
        if (manifest?.voiceId !== el.voiceId || manifest?.provider !== "ai33-elevenlabs-v3") throw rereadError("reread-voice-mismatch", "the AI33 re-read did not use the locked narration voice");
        const matched = s.matchLoudness({ffmpegPath: typeof s.ffmpegPath === "function" ? s.ffmpegPath() : s.ffmpegPath, referenceFile: state.file, partFile, outFile: path.join(dir, `group-${index + 1}.matched.mp3`), sampleRateHz: s.probeSampleRate(state.file), policy: s.voMasterPolicy(), spawn: s.spawn || spawnSync, measure: measureOnce});
        group.partFile = matched.file; group.partSha256 = matched.sha256; group.loudness = {referenceLufs: matched.referenceLufs, partLufs: matched.partLufs, gainDb: matched.gainDb, matchedLufs: matched.matchedLufs}; group.paragraphIndexes.forEach(i => reread.add(i));
      }
      const candidate = spliceRereadAudio({ffmpegPath: typeof s.ffmpegPath === "function" ? s.ffmpegPath() : s.ffmpegPath, sourceFile: state.file, durationMs: state.durationMs, groups, pauseMs, sampleRateHz: s.probeSampleRate(state.file), channels: s.probeChannels(state.file), outFile: path.join(dir, "candidate.mp3"), spawn: s.spawn || spawnSync});
      const {file: transcriptFile, doc} = await s.transcribe({audioFile: candidate.file, outputDir: path.join(dir, "transcript"), language});
      if (doc.engine !== "assemblyai-v2" || doc.audioSha256 !== candidate.sha256) throw rereadError("transcription-failed", "the AssemblyAI transcript is not bound to the candidate narration");
      const durationMs = s.probeDuration(candidate.file), preliminary = adaptRetainedS05({transcript: doc, audio: {sha256: candidate.sha256, durationMs, sampleRateHz: s.probeSampleRate(candidate.file)}, chapters: [], episodeId: context.episode, engineCommit: context.runConfig.engineCommit});
      const row = {attempt, pauseMs, groups: groups.map(g => ({paragraphIndexes: g.paragraphIndexes.map(i => i + 1), beatIds: g.beatIds, regionStartMs: g.regionStartMs, regionEndMs: g.regionEndMs, partSha256: g.partSha256, loudness: g.loudness})), candidateSha256: candidate.sha256, transcriptSha256: sha256(fs.readFileSync(transcriptFile)), residualMismatches: []};
      try { mapBeatSpans(scriptPackage, preliminary); report.attempts.push(row); verified = {candidate, transcriptFile}; break; }
      catch (verifyError) {
        if (!Array.isArray(verifyError?.narrationMismatches)) { report.attempts.push(row); throw rereadError("verification-failed", String(verifyError?.message || verifyError)); }
        row.residualMismatches = verifyError.narrationMismatches; report.attempts.push(row);
        state = {file: candidate.file, sha256: candidate.sha256, durationMs, mismatches: verifyError.narrationMismatches, matched: verifyError.matchedBeatSpans || []};
      }
    }
    if (!verified) throw rereadError("attempts-exhausted", `narration still differs from the script after ${NARRATION_REREAD_LIMITS.maxAttempts} AI33 re-read attempt(s)`);
    const job = JSON.parse(fs.readFileSync(path.join(context.jobDir, "job.json"), "utf8")), revision = Number(job.revision || 0) + 1, paragraphs = [...reread].sort((a, b) => a - b).map(i => i + 1);
    const reason = `${REREAD_REVISION_REASON_PREFIX} of script paragraph(s) ${paragraphs.join(", ")} after a P02 narration/script mismatch; verified by AssemblyAI with no mismatched beat`;
    let published;
    try { published = s.publish({root: context.root, jobId: context.jobId, episode: context.episode, revision, reason, audio: verified.candidate.file, script: path.join(context.jobDir, job.inputs.script), transcript: verified.transcriptFile, structure: job.inputs.structure ? path.join(context.jobDir, job.inputs.structure) : null, sot: job.inputs.sot ? path.join(context.jobDir, job.inputs.sot) : null}); }
    catch (error) { throw rereadError("revision-publish-failed", String(error?.message || error)); }
    report.status = "PUBLISHED"; report.paragraphCount = paragraphs.length; report.revision = {number: revision, directory: published.directory, alignmentScore: published.validation?.alignment?.score ?? null};
  } catch (error) {
    report.status = "BLOCKED"; report.reason = error?.rereadReason || "verification-failed"; report.message = String(error?.message || error);
  }
  return write();
}
