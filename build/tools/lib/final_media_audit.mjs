import fs from "node:fs";
import path from "node:path";
import {inspectProfileProbe, rateValue} from "./delivery_profiles.mjs";
import {safeProjectFile, sha256File} from "./final_watchthrough.mjs";
import {chapterFingerprint} from "./render_fingerprint.mjs";

export function validateConcatAssetClosure({root = process.cwd(), episode, mediaPass, profile, manifest, probeChapter} = {}) {
  const ep = String(episode || "").toUpperCase(), errors = [];
  if (!/^EP\d{3}$/.test(ep) || manifest?.schemaVersion !== 1 || manifest?.episode !== ep) throw new Error("concat manifest identity/schema is invalid");
  if (!mediaPass?.runId || manifest.runId !== mediaPass.runId) throw new Error("concat manifest and final media pass belong to different S25 runs");
  const manifestRelative = `build/concat_manifest_${ep}.json`, manifestPath = safeProjectFile(root, manifestRelative, "concat manifest");
  if (!fs.existsSync(manifestPath) || mediaPass.concatManifest !== manifestRelative || mediaPass.concatManifestSha256 !== sha256File(manifestPath)) throw new Error("final media pass does not bind the exact current concat manifest");
  const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
  const ids = entries.map(row => row?.id);
  if (!entries.length || new Set(ids).size !== ids.length || JSON.stringify(ids) !== JSON.stringify(manifest.orderedChapterIds)) errors.push("concat manifest chapter order is incomplete or ambiguous");
  if (entries.some(row => !Number.isFinite(Number(row?.expectedSeconds)) || Number(row.expectedSeconds) <= 0)) errors.push("concat manifest has an invalid expected chapter duration");
  const expectedTotal = entries.reduce((sum, row) => sum + Number(row?.expectedSeconds || 0), 0);
  if (!Number.isFinite(expectedTotal) || !Number.isFinite(Number(manifest.totalExpectedSeconds)) || Math.abs(expectedTotal - Number(manifest.totalExpectedSeconds || 0)) > 0.001) errors.push("concat manifest expected duration does not close over its chapter entries");
  const checked = [];
  for (const entry of entries) {
    if (!/^[A-Za-z0-9._-]+$/.test(String(entry?.id || ""))) { errors.push("concat manifest contains an unsafe chapter id"); continue; }
    const expectedPrefix = `videos/${ep}/chapters/`;
    if (typeof entry.file !== "string" || !entry.file.startsWith(expectedPrefix) || !entry.file.endsWith("/render.mp4")) { errors.push(`concat manifest chapter path is outside the current episode: ${entry.file || "missing"}`); continue; }
    let file;
    try { file = safeProjectFile(root, entry.file, "concat chapter"); }
    catch (error) { errors.push(error.message); continue; }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || sha256File(file) !== entry.sha256) { errors.push(`concat chapter is missing or changed: ${entry.file}`); continue; }
    const provenanceRelative = entry.file.replace(/render\.mp4$/, "render_provenance.json"), provenanceFile = safeProjectFile(root, provenanceRelative, "chapter render provenance");
    if (!fs.existsSync(provenanceFile)) { errors.push(`chapter render provenance is missing: ${provenanceRelative}`); continue; }
    let provenance;
    try { provenance = JSON.parse(fs.readFileSync(provenanceFile, "utf8")); }
    catch { errors.push(`chapter render provenance is unreadable: ${provenanceRelative}`); continue; }
    let currentFingerprint;
    try { currentFingerprint = chapterFingerprint(root, path.dirname(file)); }
    catch (error) { errors.push(`chapter asset-reference closure failed (${entry.id}): ${error.message}`); continue; }
    if (provenance.episode !== ep || provenance.chapter !== entry.id || provenance.outputSha256 !== entry.sha256 || Number(provenance.fps) !== profile.video.frameRate ||
        provenance.inputFingerprint !== currentFingerprint || provenance.deliveryProfile?.id !== profile.id || provenance.deliveryProfile?.sha256 !== profile.sha256) errors.push(`chapter render provenance or referenced source assets are stale or mixed-rate: ${entry.id}`);
    let chapterProbe;
    try { chapterProbe = probeChapter(file); }
    catch (error) { errors.push(`chapter cannot be probed (${entry.id}): ${error.message}`); continue; }
    const video = (chapterProbe?.streams || []).find(stream => stream.codec_type === "video");
    if (!video || Number(video.width) !== profile.video.width || Number(video.height) !== profile.video.height ||
        Math.abs(rateValue(video.avg_frame_rate) - profile.video.frameRate) > 1e-6 || Math.abs(rateValue(video.r_frame_rate) - profile.video.frameRate) > 1e-6) {
      errors.push(`chapter ${entry.id} does not match the single ${profile.video.frameRate} fps ${profile.video.width}x${profile.video.height} profile`);
      continue;
    }
    checked.push({id: entry.id, path: entry.file, sha256: entry.sha256, inputFingerprint: currentFingerprint, fps: profile.video.frameRate, width: profile.video.width, height: profile.video.height});
  }
  return {ok: errors.length === 0 && checked.length === entries.length, errors, manifestPath: manifestRelative, manifestSha256: sha256File(manifestPath), chapterCount: checked.length, expectedDurationSeconds: expectedTotal, chapters: checked};
}

export function validateCurrentAssetClosure({root = process.cwd(), episode, mediaPass, profile} = {}) {
  const ep = String(episode || "").toUpperCase(), errors = [], relative = `build/concat_manifest_${ep}.json`, closure = mediaPass?.finalFileQa?.assetClosure;
  if (!/^EP\d{3}$/.test(ep) || !closure || closure.manifest !== relative || !/^[a-f0-9]{64}$/i.test(String(closure.manifestSha256 || ""))) throw new Error("final-file QA asset closure identity is missing or invalid");
  const manifestFile = safeProjectFile(root, relative, "current concat manifest");
  if (!fs.existsSync(manifestFile) || !fs.lstatSync(manifestFile).isFile() || sha256File(manifestFile) !== closure.manifestSha256) throw new Error("final-file QA concat manifest changed after the S28 scan");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8")), entries = Array.isArray(manifest.entries) ? manifest.entries : [], chapters = Array.isArray(closure.chapters) ? closure.chapters : [];
  if (manifest.schemaVersion !== 1 || manifest.episode !== ep || manifest.runId !== mediaPass.runId || entries.length !== Number(closure.chapterCount) || chapters.length !== entries.length || !entries.length) errors.push("current concat manifest and recorded closure chapter coverage disagree");
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index], recorded = chapters[index];
    if (entry.id !== recorded?.id || entry.file !== recorded?.path || entry.sha256 !== recorded?.sha256 || !entry.file?.startsWith(`videos/${ep}/chapters/`) || !entry.file.endsWith("/render.mp4")) {
      errors.push(`final-file QA asset closure no longer matches ordered chapter ${entry.id || index + 1}`);
      continue;
    }
    let chapterFile, provenanceFile;
    try { chapterFile = safeProjectFile(root, entry.file, "current concat chapter"); provenanceFile = safeProjectFile(root, entry.file.replace(/render\.mp4$/, "render_provenance.json"), "current render provenance"); }
    catch (error) { errors.push(error.message); continue; }
    if (!fs.existsSync(chapterFile) || !fs.lstatSync(chapterFile).isFile() || sha256File(chapterFile) !== entry.sha256) { errors.push(`current concat chapter changed after QA: ${entry.file}`); continue; }
    if (!fs.existsSync(provenanceFile) || !fs.lstatSync(provenanceFile).isFile()) { errors.push(`current render provenance is missing: ${path.relative(root, provenanceFile)}`); continue; }
    let provenance, currentFingerprint;
    try { provenance = JSON.parse(fs.readFileSync(provenanceFile, "utf8")); currentFingerprint = chapterFingerprint(root, path.dirname(chapterFile)); }
    catch (error) { errors.push(`current chapter asset references are invalid (${entry.id}): ${error.message}`); continue; }
    if (currentFingerprint !== recorded.inputFingerprint || provenance.inputFingerprint !== currentFingerprint || provenance.outputSha256 !== entry.sha256 ||
        provenance.episode !== ep || provenance.chapter !== entry.id || Number(provenance.fps) !== profile.video.frameRate ||
        provenance.deliveryProfile?.id !== profile.id || provenance.deliveryProfile?.sha256 !== profile.sha256) errors.push(`current chapter source assets or profile changed after final-file QA: ${entry.id}`);
  }
  return {ok: errors.length === 0, errors, chapterCount: chapters.length, manifestPath: relative, manifestSha256: sha256File(manifestFile)};
}

export function validateFinalMediaDiagnostics({profile, probe, blackRuns = [], freezeRuns = [], freezeRunSpans = null, staticFreezeSpans = [], flashDetection = null, vfrFraction = null, cadence = null, audioMetrics, finalWatchthrough = null} = {}) {
  const errors = [], profileResult = inspectProfileProbe(probe, profile);
  errors.push(...profileResult.issues);
  if (vfrFraction === null || vfrFraction === undefined || !Number.isFinite(Number(vfrFraction))) errors.push("frame-cadence analyzer returned no measurable result");
  else if (Number(vfrFraction) > 0) errors.push(`variable-frame-rate/drop cadence detected (${vfrFraction})`);
  if (!cadence || cadence.ok !== true) errors.push(...(cadence?.issues?.length ? cadence.issues : ["video packet presentation timestamps are missing or irregular"]));
  const blackLimit = Number(profile.quality.maximumBlackRunSeconds);
  for (const duration of blackRuns) if (Number(duration) > blackLimit + 0.001) errors.push(`black frame run is too long (${Number(duration).toFixed(3)}s)`);
  const freezeLimit = Number(profile.quality.maximumFreezeRunSeconds), exemptFreezeRuns = [];
  let effectiveFreezeRuns = freezeRuns;
  if (Array.isArray(freezeRunSpans)) {
    const tolerance = 2 / Number(profile.video.frameRate);
    if (!(tolerance > 0) || !Array.isArray(staticFreezeSpans) || staticFreezeSpans.some(row => !Number.isFinite(Number(row?.startSeconds)) || !(Number(row?.durationSeconds) > 0))) errors.push("static freeze exemption evidence is malformed");
    else {
      effectiveFreezeRuns = [];
      for (const run of freezeRunSpans) {
        const start = Number(run?.startSeconds), duration = Number(run?.durationSeconds);
        if (!Number.isFinite(start) || !Number.isFinite(duration)) { errors.push("freeze run measurement is malformed"); continue; }
        const covered = staticFreezeSpans.some(row => start >= Number(row.startSeconds) - tolerance && start + duration <= Number(row.startSeconds) + Number(row.durationSeconds) + tolerance);
        if (covered && duration > freezeLimit + 0.001) exemptFreezeRuns.push({startSeconds: start, durationSeconds: duration}); else effectiveFreezeRuns.push(duration);
      }
    }
  }
  for (const duration of effectiveFreezeRuns) if (Number(duration) > freezeLimit + 0.001) errors.push(`freeze run is too long (${Number(duration).toFixed(3)}s)`);
  const photosensitiveFlash = {status: flashDetection?.status === "measured" ? "measured" : "measurement-failure", frameCount: Number(flashDetection?.frameCount || 0), windows: Array.isArray(flashDetection?.windows) ? flashDetection.windows : []};
  const flashFrames = flashDetection?.frames, validFlashFrames = Array.isArray(flashFrames) && flashFrames.length === photosensitiveFlash.frameCount && flashFrames.every((row, index) =>
    Number.isFinite(row?.ptsTime) && row.ptsTime >= 0 && Number.isFinite(row?.yAvg) && row.yAvg >= 0 && row.yAvg <= 255 && (index === 0 || row.ptsTime > flashFrames[index - 1].ptsTime));
  if (photosensitiveFlash.status !== "measured" || !Number.isInteger(photosensitiveFlash.frameCount) || photosensitiveFlash.frameCount <= 0 || !validFlashFrames ||
      photosensitiveFlash.windows.some(row => !Number.isFinite(Number(row?.startSec)) || Number(row.startSec) < 0 || !Number.isInteger(row?.count) || row.count <= Number(profile?.quality?.maxFlashesPerSecond ?? 3))) {
    photosensitiveFlash.status = "measurement-failure";
    errors.push(flashDetection?.status === "measured" ? "photosensitive flash detector returned malformed measurements" : "photosensitive flash measurement is missing or failed");
  }
  if (photosensitiveFlash.status === "measured" && photosensitiveFlash.windows.length) {
    photosensitiveFlash.defects = [{class: "photosensitive-flash", windows: photosensitiveFlash.windows}];
    errors.push(`photosensitive-flash defect: ${photosensitiveFlash.windows.map(row => `${Number(row.startSec).toFixed(3)}s (${row.count})`).join(", ")}`);
  } else photosensitiveFlash.defects = [];
  if (!audioMetrics || audioMetrics.clipping !== false || !Number.isFinite(Number(audioMetrics.truePeakDbtp))) errors.push("final-file clipping analysis is missing or detected clipping");
  const watchRows = finalWatchthrough?.review?.verdicts;
  if (!Array.isArray(watchRows) || !watchRows.length || watchRows.some(row => row.verdict !== "PASS" || row.narrationVisualMatch !== true || row.textOverflow !== false)) errors.push("composited-pixel text overflow review is missing or failed");
  return {
    ok: errors.length === 0,
    errors,
    probe: {
      format: probe?.format || null,
      video: profileResult.video,
      audio: profileResult.audio,
      profileConformant: profileResult.ok,
    },
    cadence: {constantFrameRate: cadence?.ok === true && Number(vfrFraction) === 0, vfrFraction: Number(vfrFraction), frameCount: Number(profileResult.video?.nb_read_frames || 0), frameRate: Number(profile.video.frameRate), packetFrameCount: cadence?.frameCount ?? null, expectedFrameCount: cadence?.expectedFrameCount ?? null, droppedIntervals: cadence?.droppedIntervals || [], duplicateIntervals: cadence?.duplicateIntervals || []},
    blackRunsSeconds: blackRuns,
    freezeRunsSeconds: effectiveFreezeRuns,
    exemptFreezeRuns,
    photosensitiveFlash,
    avDriftSeconds: profileResult.audio && profileResult.video ? Math.abs(Number(profileResult.audio.duration || 0) - Number(profileResult.video.duration || 0)) : null,
    audioMetrics,
    textOverflow: finalWatchthrough ? {status: watchRows?.every(row => row.textOverflow === false) ? "PASS" : "FAIL", source: "independent-review-of-sampled-composited-final-frames", sampleCount: watchRows?.length || 0, finalSha256: finalWatchthrough.pass?.finalSha256 || null, reviewSha256: finalWatchthrough.reviewSha256 || null} : null,
  };
}

export function validateUploadMaster({root = process.cwd(), episode, outputFile, sourceSha256, profile, probe} = {}) {
  const ep = String(episode || "").toUpperCase(), expectedRelative = `videos/${ep}/${ep}_UPLOAD_1440P.mp4`;
  const relative = path.relative(root, outputFile).replaceAll("\\", "/");
  if (!/^EP\d{3}$/.test(ep) || relative !== expectedRelative) throw new Error("1440p upload master must remain in the exact episode output folder");
  if (!fs.existsSync(outputFile) || !fs.statSync(outputFile).isFile()) throw new Error("1440p upload master was not written");
  const result = inspectProfileProbe(probe, profile, {uploadMaster: true});
  if (!result.ok) throw new Error(`1440p upload master profile failed: ${result.issues.join("; ")}`);
  const fileSha256 = sha256File(outputFile), bytes = fs.statSync(outputFile).size;
  if (!/^[a-f0-9]{64}$/i.test(String(sourceSha256 || "")) || !bytes) throw new Error("1440p upload master lacks current source identity or bytes");
  const videoBitRateKbps = Number(result.video?.bit_rate || 0) / 1000;
  if (!(videoBitRateKbps >= profile.uploadMaster.videoBitRateKbps * 0.8 && videoBitRateKbps <= profile.uploadMaster.videoBitRateKbps * 1.2)) throw new Error("1440p upload master video bitrate is outside the configured 24 Mb/s delivery range");
  return {path: expectedRelative, sha256: fileSha256, bytes, sourceSha256, profileSha256: profile.sha256, videoBitRateKbps, probe: {format: probe.format, video: result.video, audio: result.audio}};
}
