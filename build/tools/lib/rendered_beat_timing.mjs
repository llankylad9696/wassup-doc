import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import sharp from "sharp";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — snapshot --at/--zoom and snapshot --json provide exact-time frame and crop evidence.

const HASH = /^[a-f0-9]{64}$/;
const canonical = value => value === null || typeof value !== "object" ? JSON.stringify(value) : Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
const sha = value => crypto.createHash("sha256").update(value).digest("hex");

export function loadRenderedReviewPolicy(root = process.cwd()) {
  const file = path.resolve(root, "build/config/rendered_review_policy.json");
  const policy = JSON.parse(fs.readFileSync(file, "utf8"));
  const rows = [policy.beatTiming?.maxRevealLagSeconds, policy.beatTiming?.maxDeadStillSeconds, policy.beatTiming?.sampleOffsetFrames,
    policy.narrationMix?.minimumVoiceOverMusicDb, policy.overlayClearance?.maxIntersectionAreaPixels,
    policy.overlayClearance?.snapshotZoomPaddingPixels, policy.boundedCorrection?.frameHashMode, policy.boundedCorrection?.audioWindowHashMode];
  if (policy.schemaVersion !== "RenderedReviewPolicyV1" || rows.some(row => !row || !String(row.source || "").trim() || row.value === undefined))
    throw Object.assign(new TypeError("rendered review policy is missing a sourced rule"), {code: "SCHEMA_MISMATCH"});
  if(!policy.narrationMix?.speechBandHz||!String(policy.narrationMix.speechBandHz.source||"").trim()||!String(policy.documentaryExemptions?.source||"").trim())
    throw Object.assign(new TypeError("rendered review policy is missing a source for speech-band or documentary rules"),{code:"SCHEMA_MISMATCH"});
  for (const row of rows.slice(0, 6)) if (!Number.isFinite(Number(row.value)) || Number(row.value) < 0) throw Object.assign(new TypeError("rendered review policy has an invalid numeric threshold"), {code: "SCHEMA_MISMATCH"});
  if (!Array.isArray(policy.narrationMix.speechBandHz?.value) || policy.narrationMix.speechBandHz.value.length !== 2 || policy.boundedCorrection.frameHashMode.value !== "exact" || policy.boundedCorrection.audioWindowHashMode.value !== "exact")
    throw Object.assign(new TypeError("rendered review policy has an invalid measurement contract"), {code: "SCHEMA_MISMATCH"});
  return policy;
}

function projectFile(root, relative) {
  if (typeof relative !== "string" || path.isAbsolute(relative) || relative.split(/[\\/]/).includes("..")) throw new TypeError(`unsafe rendered-review path: ${relative}`);
  const base = path.resolve(root), target = path.resolve(base, relative);
  if (!target.startsWith(`${base}${path.sep}`)) throw new TypeError(`rendered-review path escapes project root: ${relative}`);
  return target;
}

function hyperFramesCli(root) {
  const packageFile = projectFile(root, "node_modules/hyperframes/package.json");
  const packageDoc = JSON.parse(fs.readFileSync(packageFile, "utf8"));
  if (typeof packageDoc.version !== "string") throw new Error("rendered review cannot resolve the pinned HyperFrames CLI version");
  const bin = typeof packageDoc.bin === "string" ? packageDoc.bin : packageDoc.bin?.hyperframes || "bin/hyperframes.mjs";
  return {version: packageDoc.version, file: path.resolve(root, "node_modules/hyperframes", bin)};
}

export function runRenderedReviewSnapshot({root, chapterDir, selector, times, outputDir, run = spawnSync} = {}) {
  if (!root || !chapterDir || !Array.isArray(times) || !times.length || times.some(value => !Number.isFinite(Number(value)) || Number(value) < 0)) throw new TypeError("rendered review snapshot requires a chapter and non-negative sample times");
  const absoluteRoot = path.resolve(root), absoluteChapter = path.resolve(chapterDir), chapterRelative = path.relative(absoluteRoot, absoluteChapter);
  if (!chapterRelative || chapterRelative.startsWith("..") || path.isAbsolute(chapterRelative)) throw new TypeError("rendered review chapter must stay inside the project root");
  const output = outputDir ? path.resolve(outputDir) : path.join(absoluteChapter, ".hyperframes", "rendered-review");
  const outputRelative = path.relative(absoluteRoot, output);
  if (!outputRelative || outputRelative.startsWith("..") || path.isAbsolute(outputRelative)) throw new TypeError("rendered review snapshots must stay inside the project root");
  fs.mkdirSync(output, {recursive: true});
  const {file: cli} = hyperFramesCli(absoluteRoot);
  const args = [cli, "snapshot", "--at", [...new Set(times.map(value => Number(Number(value).toFixed(4))))].join(","), "--no-end", "--json", "--output", output];
  if (selector) args.push("--zoom", selector);
  args.push(absoluteChapter);
  const result = run(process.execPath, args, {cwd: absoluteRoot, shell: false, windowsHide: true, encoding: "utf8", timeout: 180000, maxBuffer: 16 * 1024 * 1024,
    env: {...process.env, CI: "1", DO_NOT_TRACK: "1", HYPERFRAMES_NO_TELEMETRY: "1", GEMINI_API_KEY: "", HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", ALL_PROXY: "http://127.0.0.1:9", NO_PROXY: "localhost,127.0.0.1,::1", npm_config_offline: "true", npm_config_ignore_scripts: "true"}});
  if (result?.error || result?.status !== 0) throw Object.assign(new Error(result?.error ? "rendered review snapshot command could not start" : `rendered review snapshot failed with exit ${result?.status}`), {code: "RENDER_FAILURE"});
  let envelope;
  try { envelope = JSON.parse(result.stdout || ""); } catch { throw Object.assign(new Error("rendered review snapshot returned invalid JSON"), {code: "SCHEMA_MISMATCH"}); }
  if (envelope?.ok !== true || !Array.isArray(envelope.artifacts)) throw Object.assign(new Error("rendered review snapshot returned no successful artifact list"), {code: "QA_BLOCK"});
  const artifacts = envelope.artifacts.map(row => {
    if (typeof row?.image !== "string" || !Number.isFinite(Number(row.time))) throw Object.assign(new Error("rendered review snapshot artifact lacks an image path or time"), {code: "MISSING_FIELD"});
    const image = path.resolve(row.image), relative = path.relative(absoluteChapter, image);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || !fs.existsSync(image) || !fs.lstatSync(image).isFile() || fs.lstatSync(image).isSymbolicLink()) throw Object.assign(new Error("rendered review snapshot artifact is missing or unsafe"), {code: "STALE_CHECKPOINT"});
    return {time: Number(row.time), image, metadata: row.metadata || {}};
  });
  return {ok: true, cliVersion: hyperFramesCli(absoluteRoot).version, artifacts, envelope};
}

async function pixelFingerprint(file) {
  const decoded = await sharp(file).removeAlpha().raw().toBuffer({resolveWithObject: true});
  return {sha256: sha(decoded.data), width: decoded.info.width, height: decoded.info.height, data: decoded.data};
}

function samePixels(a, b) {
  return a.width === b.width && a.height === b.height && a.data.equals(b.data);
}

function localSeconds(ms, chapterInput) {
  return Number(((Number(ms) - Number(chapterInput.presentationStartMs)) / 1000).toFixed(4));
}

function intentForNode(node, chapterInput, alignmentWords = []) {
  const p = node?.treatmentParameters || {}, evidence = p.complianceEvidence || {}, intent = evidence.renderedReviewIntent || p.renderedReviewIntent;
  if (!intent || intent.schemaVersion !== "RenderedNodeReviewIntentV1") throw Object.assign(new Error(`P10 rendered beat intent is missing for node ${node?.nodeId}`), {code: "MISSING_FIELD"});
  const raw = [intent.entranceStartMs, intent.landMs, intent.holdEndMs, intent.exitMs];
  if (!raw.every(Number.isInteger) || !(raw[0] <= raw[1] && raw[1] <= raw[2] && raw[2] <= raw[3]))
    throw Object.assign(new Error(`P10 rendered beat intent has invalid windows for node ${node.nodeId}`), {code: "SCHEMA_MISMATCH"});
  const [rawStart, rawLand, rawHoldEnd, rawExit] = raw, entranceStartMs = Math.max(rawStart, chapterInput.presentationStartMs),
    landMs = Math.max(entranceStartMs, Math.min(rawLand, chapterInput.presentationEndMs)),
    holdEndMs = Math.max(landMs, Math.min(rawHoldEnd, chapterInput.presentationEndMs)), exitMs = Math.min(rawExit, chapterInput.presentationEndMs), anchorWordId = intent.anchorWordId;
  if (anchorWordId && !alignmentWords.some(row => row.wordId === anchorWordId)) throw Object.assign(new Error(`P10 rendered beat anchor is stale for node ${node.nodeId}`), {code: "STALE_CHECKPOINT"});
  return {...intent, entranceStartMs, landMs, holdEndMs, exitMs, selector: `#${node.nodeId}`, nodeId: node.nodeId,
    entranceStartSec: localSeconds(entranceStartMs, chapterInput), landSec: localSeconds(landMs, chapterInput), holdEndSec: localSeconds(holdEndMs, chapterInput), exitSec: localSeconds(exitMs, chapterInput)};
}

function uniqueTimes(values, duration) {
  return [...new Set(values.filter(value => Number.isFinite(value) && value >= 0 && value <= duration).map(value => Number(value.toFixed(4))))].sort((a, b) => a - b);
}

function isDocumentaryExempt(intent, policy) {
  const exemption = intent?.documentaryExemption;
  return exemption?.kind === policy.documentaryExemptions.archivalHoldKind && typeof exemption.reason === "string" && exemption.reason.trim().length > 0 && typeof exemption.evidenceRef === "string" && exemption.evidenceRef.trim().length > 0;
}

function sourceTextRegions(checks, candidateId, frame) {
  const found = [], seen = new Set();
  const visit = (value, label = "", parentCandidate = null) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { for (const row of value) visit(row, label, parentCandidate); return; }
    const candidate = value.candidateId || value.selectedCandidateId || parentCandidate;
    const box = value.bbox || value.box || value.rect || value;
    const x = Number(box.x), y = Number(box.y), width = Number(box.width ?? box.w), height = Number(box.height ?? box.h);
    const kind = String(value.kind || value.type || value.source || label).toLowerCase();
    if ((!candidateId || candidate === candidateId) && /(ocr|source.?text|on.?source.?text|text.?region)/.test(kind) &&
        [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0) {
      const normalized = Math.max(Math.abs(x), Math.abs(y), Math.abs(width), Math.abs(height)) <= 1;
      const rect = normalized ? {x, y, width, height, coordinateSpace: "normalized"} : {x, y, width, height, coordinateSpace: "pixels"};
      const key = canonical({candidateId, rect});
      if (!seen.has(key)) { seen.add(key); found.push({regionId: `source-text-${sha(key).slice(0, 16)}`, kind: "source-text", rect,
        startMs: Number(value.startMs ?? value.window?.startMs ?? -Infinity), endMs: Number(value.endMs ?? value.window?.endMs ?? Infinity), evidenceRef: value.evidenceRef || value.sourceRef || null}); }
    }
    for (const [key, row] of Object.entries(value)) if (row && typeof row === "object") visit(row, key, candidate);
  };
  visit(checks);
  return found;
}

export function buildP10RenderedReviewIntent({node, alignment, rhythmPolicy, deliveryProfile, overlay = null, checks = [], treatment = null, correctionManifest = null} = {}) {
  if (!node?.nodeId || !Number.isInteger(node.wordStartMs) || !Number.isInteger(node.wordEndMs) || node.wordEndMs <= node.wordStartMs || !Array.isArray(alignment?.words))
    throw Object.assign(new TypeError("P10 rendered review intent requires a timed graph node and bound word alignment"), {code: "MISSING_FIELD"});
  const anchor = alignment.words.find(row => row?.startMs < node.wordEndMs && row?.endMs > node.wordStartMs);
  if (!anchor?.wordId) throw Object.assign(new Error(`P10 rendered beat ${node.nodeId} has no aligned narration word`), {code: "MISSING_FIELD"});
  const landMs = Math.round((node.wordStartMs + node.wordEndMs) / 2), params = node.treatmentParameters || {}, textBearing = Object.keys(params).some(key => /^(text|title|label|caption|headline|copy|displayText)$/i.test(key)) ||
    overlay && /text|title|label|caption|callout|graphic|annotation/i.test(String(overlay.kind || ""));
  const regions = [];
  const safeArea = rhythmPolicy?.geometry?.captionSafeArea || rhythmPolicy?.captionSafeArea;
  if (safeArea && [safeArea.x, safeArea.y, safeArea.width, safeArea.height].every(value => Number.isFinite(Number(value))) && safeArea.width > 0 && safeArea.height > 0)
    regions.push({regionId: "profile-caption-safe-area", kind: "caption", rect: {x: safeArea.x, y: safeArea.y, width: safeArea.width, height: safeArea.height, coordinateSpace: "normalized"}, startMs: node.wordStartMs, endMs: node.wordEndMs});
  const tracking = overlay?.trackingResult || params.trackingResult;
  for (const [index, keyframe] of (tracking?.keyframes || []).entries()) {
    const rect = {x: Number(keyframe.x), y: Number(keyframe.y), width: Number(keyframe.w), height: Number(keyframe.h), coordinateSpace: "normalized"};
    if (Object.values(rect).slice(0, 4).every(Number.isFinite) && rect.width > 0 && rect.height > 0)
      regions.push({regionId: `tracked-subject-${index + 1}`, kind: "subject", rect, startMs: node.wordStartMs, endMs: node.wordEndMs});
  }
  regions.push(...sourceTextRegions(checks, overlay?.selectedCandidateId || node.assetId, deliveryProfile?.video || {}));
  const declaredHold = Boolean(treatment?.staticHold && typeof treatment.staticHold.reason === "string" && Number(treatment.staticHold.maxHoldSeconds) > 0);
  const documentaryExemption = params.documentaryHoldExemption && typeof params.documentaryHoldExemption === "object"
    ? structuredClone(params.documentaryHoldExemption) : null;
  const protectedRegionRefs = [...new Set((overlay?.evidenceRefs || []).filter(value => String(value).startsWith("protected-region:")))].sort();
  return {schemaVersion: "RenderedNodeReviewIntentV1", nodeId: node.nodeId, anchorWordId: anchor.wordId,
    entranceStartMs: node.wordStartMs, landMs, holdEndMs: node.wordEndMs, exitMs: node.wordEndMs,
    motionExpected: textBearing, overlay: Boolean(overlay), declaredHold, documentaryExemption,
    protectedRegionRefs, protectedRegions: regions,...(correctionManifest?{correctionManifest:structuredClone(correctionManifest)}:{})};
}

export async function auditRenderedBeatTiming({root, chapterDir, renderGraph, chapterInput, alignment = null, frameRate, policy = loadRenderedReviewPolicy(root), snapshotRunner = runRenderedReviewSnapshot, motionFindings = [], audioWindowHashes = {}} = {}) {
  if (!Array.isArray(renderGraph?.nodes) || !chapterInput || !Number.isFinite(Number(frameRate)) || Number(frameRate) <= 0 || typeof snapshotRunner !== "function") throw new TypeError("rendered beat timing requires the current graph, chapter, frame rate and snapshot runner");
  const duration = (chapterInput.presentationEndMs - chapterInput.presentationStartMs) / 1000, frame = 1 / Number(frameRate), intents = [];
  const findings = [], windows = [];
  for (const node of renderGraph.nodes.filter(row => row?.kind === "visual" && row.wordStartMs < chapterInput.presentationEndMs && row.wordEndMs > chapterInput.presentationStartMs)) {
    const intent = intentForNode(node, chapterInput, alignment?.words || []),
      sampleOffset = Number(policy.beatTiming.sampleOffsetFrames.value) * frame,
      revealEnd = Number(Math.min(duration, intent.exitSec, intent.landSec + Number(policy.beatTiming.maxRevealLagSeconds.value)).toFixed(4)),
      stillEnd = Number(Math.min(duration, intent.exitSec, intent.landSec + Number(policy.beatTiming.maxDeadStillSeconds.value) + sampleOffset).toFixed(4)),
      stillSamples = Array.from({length: Math.max(0, Math.floor((stillEnd - intent.landSec) / 1))}, (_, index) => intent.landSec + 1 + index),
      sampleTimes = uniqueTimes([intent.entranceStartSec, intent.landSec - sampleOffset, intent.landSec, intent.landSec + sampleOffset,
        revealEnd, stillEnd, intent.exitSec - sampleOffset, ...stillSamples], duration);
    const snapshot = await snapshotRunner({root, chapterDir, selector: intent.selector, times: sampleTimes});
    if (snapshot?.ok !== true || !Array.isArray(snapshot.artifacts)) throw Object.assign(new Error(`rendered frame evidence is incomplete for node ${node.nodeId}`), {code: "QA_BLOCK"});
    const byTime = new Map(snapshot.artifacts.map(row => [Number(Number(row.time).toFixed(4)), row]));
    const measured = new Map();
    for (const time of sampleTimes) {
      const artifact = byTime.get(time);
      if (!artifact?.image || !fs.existsSync(artifact.image)) throw Object.assign(new Error(`rendered frame sample ${time}s is missing for node ${node.nodeId}`), {code: "MISSING_FIELD"});
      measured.set(time, {artifact, pixels: await pixelFingerprint(artifact.image)});
    }
    const landSample = measured.get(Number(intent.landSec.toFixed(4))), thresholdSample = measured.get(revealEnd),
      beforeSample = measured.get(Number(Math.max(0, intent.landSec - sampleOffset).toFixed(4)));
    const matchingMotionFinding = motionFindings.find(row => row?.code === "motion_appears_late" && (row.selector === intent.selector || row.selector === intent.nodeId || row.dataAttributes?.["data-node-id"] === intent.nodeId));
    if (matchingMotionFinding || (landSample && thresholdSample && beforeSample && samePixels(beforeSample.pixels, landSample.pixels) && samePixels(landSample.pixels, thresholdSample.pixels))) {
      findings.push({code: "RENDERED_BEAT_REVEAL_LATE", nodeId: node.nodeId, anchorWordId: intent.anchorWordId || null,
        window: {startSec: Number(Math.max(0, intent.landSec - frame).toFixed(4)), endSec: revealEnd}, evidence: matchingMotionFinding?.code || "snapshot-pixel-difference"});
    }
    const stillStart = Number((intent.landSec + sampleOffset).toFixed(4)), stillA = measured.get(stillStart), stillB = measured.get(stillEnd), heldSeconds = stillEnd - intent.landSec,
      stillSamplesMeasured=[...measured].filter(([time])=>time>=stillStart&&time<=stillEnd).map(([,row])=>row);
    const textOrGraphic = intent.motionExpected === true;
    const declared = intent.declaredHold === true || isDocumentaryExempt(intent, policy);
    if (textOrGraphic && !declared && stillB && heldSeconds > Number(policy.beatTiming.maxDeadStillSeconds.value) && stillA && stillSamplesMeasured.every(row=>samePixels(stillA.pixels,row.pixels))) {
      findings.push({code: "RENDERED_BEAT_DEAD_STILL", nodeId: node.nodeId, anchorWordId: intent.anchorWordId || null,
        window: {startSec: stillStart, endSec: stillEnd}, heldSeconds: Number((stillEnd - stillStart).toFixed(4))});
    }
    const frameHashes = Object.fromEntries([...measured].map(([time, row]) => [String(time), row.pixels.sha256]));
    const windowId = `${node.nodeId}@${intent.entranceStartMs}-${intent.exitMs}`;
    const audioWindowHash = audioWindowHashes[windowId] || null;
    windows.push({windowId, nodeId: node.nodeId, startMs: intent.entranceStartMs, endMs: intent.exitMs, frameHash: sha(canonical(frameHashes)), frameHashes,
      audioWindowHash, motionExpected: textOrGraphic, documentaryExempt: isDocumentaryExempt(intent, policy)});
    intents.push({nodeId: node.nodeId, selector: intent.selector, anchorWordId: intent.anchorWordId || null,
      entranceStartMs: intent.entranceStartMs, landMs: intent.landMs, holdEndMs: intent.holdEndMs, exitMs: intent.exitMs, declaredHold: declared});
  }
  return {schemaVersion: "RenderedBeatTimingReportV1", status: findings.length ? "FAIL" : "PASS", ok: findings.length === 0, findings, intents, windows};
}

export function auditBoundedRenderCorrection({currentWindows, previousWindows, changeManifest = null} = {}) {
  if (!Array.isArray(currentWindows) || !Array.isArray(previousWindows)) throw new TypeError("bounded render correction requires current and previous window measurements");
  const touched = Array.isArray(changeManifest?.touchedWindows) ? changeManifest.touchedWindows : [];
  const previous = new Map(previousWindows.map(row => [row.windowId, row])), current = new Map(currentWindows.map(row => [row.windowId, row]));
  const isTouched = row => touched.some(window => Number(row.startMs) < Number(window.endMs) && Number(row.endMs) > Number(window.startMs));
  const findings = [];
  for (const prior of previousWindows) {
    if (isTouched(prior)) continue;
    const now = current.get(prior.windowId);
    if (!now) { findings.push({code: "RENDER_CORRECTION_UNTOUCHED_WINDOW_MISSING", windowId: prior.windowId, startMs: prior.startMs, endMs: prior.endMs}); continue; }
    for (const field of ["frameHash", "audioWindowHash"]) if ((prior[field] || null) !== (now[field] || null)) findings.push({code: "RENDER_CORRECTION_UNTOUCHED_WINDOW_CHANGED", windowId: prior.windowId, field, startMs: prior.startMs, endMs: prior.endMs});
  }
  for (const now of currentWindows) if (!previous.has(now.windowId) && !isTouched(now)) findings.push({code: "RENDER_CORRECTION_UNDECLARED_WINDOW_ADDED", windowId: now.windowId, startMs: now.startMs, endMs: now.endMs});
  return {schemaVersion: "BoundedRenderCorrectionReportV1", status: findings.length ? "FAIL" : "PASS", ok: findings.length === 0, findings,
    changeManifest: changeManifest ? structuredClone(changeManifest) : {touchedWindows: []}};
}

export function buildP12RenderedReviewReceipt({chapterId, snapshotSheets, auditWindows, reviewerIdentity = null, reviewerRequestId = null, reviewerResponseId = null, deliveredMedia = null} = {}) {
  if (typeof chapterId !== "string" || !chapterId || !Array.isArray(snapshotSheets) || !snapshotSheets.length || !Array.isArray(auditWindows)) throw new TypeError("P12 rendered review receipt requires chapter sheets and audit windows");
  if (snapshotSheets.some(row => typeof row?.path !== "string" || !HASH.test(String(row.sha256 || "").replace(/^sha256:/, "")))) throw new TypeError("P12 rendered review receipt has an unbound snapshot sheet");
  if (auditWindows.some(row => typeof row?.windowId !== "string" || !Number.isFinite(Number(row.startMs)) || !Number.isFinite(Number(row.endMs)) || row.endMs <= row.startMs)) throw new TypeError("P12 rendered review receipt has an invalid audit window");
  if(reviewerIdentity!==null&&(!reviewerIdentity||typeof reviewerIdentity.provider!=="string"||typeof reviewerIdentity.model!=="string"||typeof reviewerRequestId!=="string"||!reviewerRequestId||typeof reviewerResponseId!=="string"||!reviewerResponseId))throw new TypeError("P12 rendered review receipt has incomplete reviewer identity");
  if(deliveredMedia!==null&&(!HASH.test(String(deliveredMedia.sourceSha256||"").replace(/^sha256:/,""))||!Array.isArray(deliveredMedia.framePacketHashes)||!deliveredMedia.framePacketHashes.length||deliveredMedia.framePacketHashes.some(value=>!HASH.test(String(value).replace(/^sha256:/,"")))||!Array.isArray(deliveredMedia.audioPacketHashes)||!deliveredMedia.audioPacketHashes.length||deliveredMedia.audioPacketHashes.some(value=>!HASH.test(String(value).replace(/^sha256:/,"")))))throw new TypeError("P12 rendered review receipt has incomplete delivered-media hashes");
  const receipt = {schemaVersion: "P12RenderedReviewReceiptV1", chapterId,
    snapshotSheets: snapshotSheets.map(row => ({path: row.path, sha256: String(row.sha256).replace(/^sha256:/, "")})).sort((a, b) => a.path.localeCompare(b.path)),
    auditWindows: auditWindows.map(row => ({windowId: row.windowId, startMs: row.startMs, endMs: row.endMs, frameHash: row.frameHash || null, audioWindowHash: row.audioWindowHash || null,
      ...(row.windowKind?{windowKind:row.windowKind}:{}),...(row.status?{status:row.status}:{}),...(Array.isArray(row.findingCodes)?{findingCodes:[...new Set(row.findingCodes)].sort()}:{}),...(row.details?{details:structuredClone(row.details)}:{})})).sort((a, b) => a.windowId.localeCompare(b.windowId)),
    ...(reviewerIdentity?{reviewerIdentity:structuredClone(reviewerIdentity)}:{}),...(reviewerRequestId?{reviewerRequestId}:{}),...(reviewerResponseId?{reviewerResponseId}:{}),
    ...(deliveredMedia?{deliveredMedia:structuredClone(deliveredMedia)}:{})};
  receipt.receiptSha256 = sha(canonical(receipt));
  return receipt;
}

export function p12RenderedReviewWindows(review) {
  if(!review?.beatTiming||!review?.overlayClearance)throw new TypeError("P12 rendered-review windows require completed beat and overlay audits");
  const beatRows=(review.beatTiming.windows||[]).map(row=>({windowId:row.windowId,startMs:row.startMs,endMs:row.endMs,frameHash:row.frameHash,audioWindowHash:row.audioWindowHash,
    windowKind:"beat-timing",status:review.beatTiming.status,details:{nodeId:row.nodeId,frameHashes:row.frameHashes,motionExpected:row.motionExpected,documentaryExempt:row.documentaryExempt},
    findingCodes:(review.beatTiming.findings||[]).filter(finding=>finding.nodeId===row.nodeId).map(finding=>finding.code)}));
  const mixRows=(review.narrationMix?.windows||[]).map(row=>({windowId:`narration:${row.windowId}`,startMs:Number(row.timelineStartMs),endMs:Number(row.timelineEndMs),frameHash:null,audioWindowHash:row.audioWindowHash,
    windowKind:"narration-mix",status:review.narrationMix.status,details:{voiceSpeechBandLufs:row.voiceSpeechBandLufs,musicSpeechBandLufs:row.musicSpeechBandLufs,voiceOverMusicDb:row.voiceOverMusicDb,requiredVoiceOverMusicDb:row.requiredVoiceOverMusicDb,wordIds:row.wordIds},
    findingCodes:(review.narrationMix.findings||[]).filter(finding=>finding.windowId===row.windowId).map(finding=>finding.code)}));
  const overlayRows=(review.overlayClearance.windows||[]).map(row=>({windowId:`overlay:${row.nodeId}@${row.atSec}`,startMs:Number(row.startMs),endMs:Number(row.endMs),frameHash:sha(canonical(row.overlayBox)),audioWindowHash:null,
    windowKind:"overlay-clearance",status:review.overlayClearance.status,details:{nodeId:row.nodeId,atSec:row.atSec,overlayBox:row.overlayBox,protectedRegionCount:row.protectedRegionCount},
    findingCodes:(review.overlayClearance.findings||[]).filter(finding=>finding.nodeId===row.nodeId&&finding.window?.atSec===row.atSec).map(finding=>finding.code)}));
  return [...beatRows,...mixRows,...overlayRows];
}
