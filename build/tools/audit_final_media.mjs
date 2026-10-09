#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {requireStageContext} from "./lib/stage_context.mjs";
import {readJson, renameWithRetry} from "./lib/files.mjs";
import {measureRenderedAudio, validateAudioMetrics} from "./lib/audio_qa.mjs";
import {analyzeFramePresentationTimes, build1440UploadMasterArgs, loadDeliveryProfile, parseDetectedRuns, parsePresentationTimestamps} from "./lib/delivery_profiles.mjs";
import {FINAL_WATCHTHROUGH_PASS, validateFinalWatchthroughBundle, safeProjectFile, sha256File} from "./lib/final_watchthrough.mjs";
import {validateConcatAssetClosure, validateFinalMediaDiagnostics, validateUploadMaster} from "./lib/final_media_audit.mjs";
import {fileURLToPath} from "node:url";
import {parseDetectorRunSpans} from "./lib/render_oracle.mjs";

const require = createRequire(import.meta.url);
export function auditFinalMedia({root = process.cwd(), episode, env = process.env, log = null} = {}) {
const ep = String(episode || "").toUpperCase();
if (!/^EP\d{3}$/.test(ep)) throw new Error("final media audit requires explicit episode identity");
const profileEntry = loadDeliveryProfile(root), profile = profileEntry.profile;
const finalRelative = `videos/${ep}/${ep}_FINAL.mp4`, uploadRelative = `videos/${ep}/${ep}_UPLOAD_1440P.mp4`;
const finalFile = safeProjectFile(root, finalRelative, "1080p final master"), uploadFile = safeProjectFile(root, uploadRelative, "1440p upload master");
const mediaPassRelative = "build/final_media_pass.json", mediaPassFile = safeProjectFile(root, mediaPassRelative, "final media pass");
const audioMixRelative = `build/audio_mix_${ep}.json`, audioMixFile = safeProjectFile(root, audioMixRelative, "final audio mix attestation");
const finalSha256 = sha256File(finalFile), basePass = readJson(mediaPassFile), audioMix = readJson(audioMixFile);
if (basePass.episode !== ep || basePass.final !== finalRelative || basePass.finalSha256 !== finalSha256 || !basePass.runId) throw new Error("S25 final media pass is stale or not bound to the current assembled master");
if (audioMix.episode !== ep || audioMix.runId !== basePass.runId || audioMix.outputSha256 !== finalSha256 || audioMix.deliveryProfile?.sha256 !== profileEntry.sha256) throw new Error("audio mix attestation is stale or does not record the current delivery profile");
const watchthrough = validateFinalWatchthroughBundle({root, episode: ep, finalSha256});
const manifestPath = `build/concat_manifest_${ep}.json`, manifest = readJson(safeProjectFile(root, manifestPath, "concat manifest"));
const requirePackageBinary = (packageName, fallback) => {
  try { const value = require(packageName); const binary = typeof value === "string" ? value : value?.path; return binary && fs.existsSync(binary) ? binary : fallback; }
  catch { return fallback; }
};
const ffmpeg = env.FFMPEG_PATH || requirePackageBinary("ffmpeg-static", "ffmpeg");
const ffprobe = env.FFPROBE_PATH || requirePackageBinary("ffprobe-static", "ffprobe");
const run = (binary, args, label, timeout = 3600000) => {
  const result = spawnSync(binary, args, {encoding: "utf8", shell: false, windowsHide: true, timeout, maxBuffer: 24 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`${label} failed: ${String(result.stderr || result.error?.message || `exit ${result.status}`).slice(-1800)}`);
  return result;
};
const probe = file => JSON.parse(run(ffprobe, ["-v", "error", "-count_frames", "-show_entries", "format=duration,format_name,start_time:stream=index,codec_type,codec_name,profile,width,height,pix_fmt,color_range,color_space,color_transfer,color_primaries,avg_frame_rate,r_frame_rate,sample_rate,channels,bit_rate,start_time,duration,nb_read_frames", "-of", "json", file], `ffprobe ${path.basename(file)}`).stdout);
const currentProfile = {...profile, id: profileEntry.id, sha256: profileEntry.sha256};
const closure = validateConcatAssetClosure({root, episode: ep, mediaPass: basePass, profile: currentProfile, manifest, probeChapter: probe});
if (!closure.ok) throw new Error(`final media asset-reference closure failed: ${closure.errors.join("; ")}`);

const finalProbe = probe(finalFile);
const packetTimesText = run(ffprobe, ["-v", "error", "-select_streams", "v:0", "-show_packets", "-show_entries", "packet=pts_time", "-of", "csv=p=0", finalFile], "final-file video packet timestamp analysis").stdout;
const cadence = analyzeFramePresentationTimes(parsePresentationTimestamps(packetTimesText), {
  frameRate: profile.video.frameRate,
  durationSeconds: Number(finalProbe.format?.duration || 0),
  frameCountTolerance: profile.quality.frameCountTolerance,
});
const diagnostics = run(ffmpeg, [
  "-hide_banner", "-i", finalFile, "-vf",
  `blackdetect=d=${profile.quality.maximumBlackRunSeconds}:pix_th=0.10:pic_th=0.98,freezedetect=n=${profile.quality.freezeDetectionThresholdDb}dB:d=${profile.quality.freezeDetectionMinimumSeconds},vfrdet`,
  "-an", "-f", "null", "-",
], "final-file black/freeze/cadence analysis");
const vfr = diagnostics.stderr.match(/VFR:\s*([0-9]+(?:\.[0-9]+)?)/);
const blackRuns = parseDetectedRuns(diagnostics.stderr, "black"), freezeRuns = parseDetectedRuns(diagnostics.stderr, "freeze");
let freezeRunSpans = null, staticFreezeSpans = [];
if (basePass.renderOracle !== undefined) {
  const ref = basePass.renderOracle;
  if (!ref || typeof ref.path !== "string" || !/^[a-f0-9]{64}$/.test(String(ref.sha256 || ""))) throw new Error("final render oracle reference is malformed");
  const oracleFile = safeProjectFile(root, ref.path, "final render oracle report");
  if (sha256File(oracleFile) !== ref.sha256) throw new Error("final render oracle report changed after P12 assembly");
  const oracle = readJson(oracleFile);
  if (oracle.schemaVersion !== "RenderOracleReportV1" || oracle.scope !== "final" || oracle.ok !== true || oracle.subjectSha256 !== finalSha256 || !Array.isArray(oracle.exemptions)) throw new Error("final render oracle report is stale or not bound to the current assembled master");
  staticFreezeSpans = oracle.exemptions.map(row => ({startSeconds: Number(row?.startSeconds), durationSeconds: Number(row?.durationSeconds)}));
  if (staticFreezeSpans.some(row => !Number.isFinite(row.startSeconds) || !(row.durationSeconds > 0))) throw new Error("final render oracle static exemptions are malformed");
  if (staticFreezeSpans.length) freezeRunSpans = parseDetectorRunSpans(diagnostics.stderr, "freeze", Number(finalProbe.format?.duration || 0));
}
const audioMetrics = validateAudioMetrics(measureRenderedAudio(finalFile, {ffmpegPath: ffmpeg}));
const finalQa = validateFinalMediaDiagnostics({profile, probe: finalProbe, blackRuns, freezeRuns, freezeRunSpans, staticFreezeSpans, vfrFraction: vfr ? Number(vfr[1]) : null, cadence, audioMetrics, finalWatchthrough: watchthrough});
if (!finalQa.ok) throw new Error(`final-file QA failed closed: ${finalQa.errors.join("; ")}`);
if (Math.abs(finalQa.probe.format?.duration ? Number(finalQa.probe.format.duration) - Number(basePass.durationSeconds) : 0) > 0.75) throw new Error("profile-conformant final duration differs from the S25 locked render duration");

if (fs.existsSync(uploadFile)) {
  const stats = fs.lstatSync(uploadFile);
  if (!stats.isFile() || stats.isSymbolicLink()) throw new Error("existing 1440p output is not a regular episode media file");
}
run(ffmpeg, build1440UploadMasterArgs({input: finalFile, output: uploadFile, profile}), "1440p upload-master encode", 7200000);
const uploadProbe = probe(uploadFile);
const uploadMaster = validateUploadMaster({root, episode: ep, outputFile: uploadFile, sourceSha256: finalSha256, profile: currentProfile, probe: uploadProbe});

const updated = {
  ...basePass,
  deliveryProfile: {id: profileEntry.id, path: profileEntry.path, sha256: profileEntry.sha256, conformedAt: new Date().toISOString()},
  finalFileQa: {
    schemaVersion: 1, status: "PASS", finalSha256, profileSha256: profileEntry.sha256, checkedAt: new Date().toISOString(),
    metrics: finalQa, assetClosure: {manifest: closure.manifestPath, manifestSha256: closure.manifestSha256, chapterCount: closure.chapterCount, expectedDurationSeconds: closure.expectedDurationSeconds, chapters: closure.chapters},
    finalWatchthrough: {path: FINAL_WATCHTHROUGH_PASS, sha256: watchthrough.passSha256, reviewSheet: {path: watchthrough.sheetRelative, sha256: watchthrough.sheetSha256}, review: {path: "build/final_watchthrough_review.json", sha256: watchthrough.reviewSha256}, sampleCount: watchthrough.pass.sampleCount},
  },
  uploadMaster,
};
const tempPass = `${mediaPassFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
fs.writeFileSync(tempPass, `${JSON.stringify(updated, null, 2)}\n`, {flag: "wx"});
renameWithRetry(tempPass, mediaPassFile, {removeSourceOnFailure: true});
const result = {episode:ep,final:finalRelative,finalSha256,uploadMaster,finalFileQa:updated.finalFileQa};
if (typeof log === "function") log(`FINAL MEDIA QA PASS ${ep}: 1920x1080 H.264 High ${profile.video.frameRate} fps; upload master ${uploadRelative} (${uploadMaster.bytes} bytes)`);
return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  verifyGateIntegrity("audit_final_media.mjs");
  requireStageContext("audit_final_media.mjs");
  const episode=String(process.argv.find(value=>/^EP\d{3}$/i.test(value))||process.env.EPISODE_ID||"").toUpperCase();
  auditFinalMedia({root:process.cwd(),episode,env:process.env,log:console.log});
}
