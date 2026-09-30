import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createClipUseDecision, validateClipUseDecision } from "./clip_use_decision.mjs";

const oneLine = value => String(value ?? "").replace(/[\r\n]+/g, " ").trim();
const norm = value => String(value || "").replaceAll("\\", "/").replace(/^\.\//, "").replace(/^\//, "").toLowerCase();
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

export function assertThirdPartyCreditCoverage(rows = []) {
  const errors = [];
  for (const row of rows) {
    if (row.thirdParty !== true) continue;
    if (!row.decision) errors.push(`${row.id || row.file}: missing clip-use decision`);
    else {
      try { validateClipUseDecision(row.decision); }
      catch (error) { errors.push(`${row.id || row.file}: ${error.message}`); continue; }
      if (row.decision.decision === "reject") errors.push(`${row.id || row.file}: rejected third-party clip remains in the render plan`);
      if (row.decision.mediaType !== "video") continue;
      if (row.decision.mediaType === "video" && row.decision.sourceAudioRetained !== false) errors.push(`${row.id || row.file}: source audio must be stripped`);
      if (row.creditText !== row.decision.credit.text) errors.push(`${row.id || row.file}: credit overlay does not match the decision record`);
      if (row.muted !== true) errors.push(`${row.id || row.file}: third-party source video must be muted in the render`);
      if (!row.creditOverlay || row.creditOverlay.position !== "bottom-left" || row.creditOverlay.visible !== true || row.creditOverlay.requiredForEntireClip !== true) errors.push(`${row.id || row.file}: persistent lower-left credit overlay is missing`);
      else if (row.creditOverlay.text !== row.decision.credit.text) errors.push(`${row.id || row.file}: on-screen credit text differs from the decision record`);
    }
  }
  return { ok: errors.length === 0, errors };
}

function manifestSources(root) {
  const rows = [];
  const add = (document, kind, base = "") => {
    const items = Array.isArray(document) ? document : document?.assets || document?.media || document?.items || [];
    for (const item of items) {
      const file = String(item.file || item.path || item.name || "");
      if (!file) continue;
      const prefix = base && !file.includes("/") ? `${base}/${file}` : file;
      rows.push({ ...item, file: prefix, manifestKind: kind });
    }
  };
  for (const [file, kind, base] of [
    ["assets/history/history_manifest.json", "history", ""],
    ["assets/credited_excerpts/manifest.json", "credited-excerpt", ""],
    ["assets/stock/stock_manifest.json", "stock", "assets/stock"],
    ["assets/openmedia/openmedia_manifest.json", "open-license", "assets/openmedia"],
  ]) {
    const doc = readJson(path.join(root, file));
    if (doc) add(doc, kind, base);
  }
  const exact = new Map(rows.map(row => [norm(row.file), row]));
  const basenameRows = new Map();
  for (const row of rows) {
    const key = path.basename(norm(row.file));
    const prior = basenameRows.get(key);
    basenameRows.set(key, prior === undefined ? row : null);
  }
  for (const [key, row] of basenameRows) if (row) exact.set(`basename:${key}`, row);
  return exact;
}

function canonicalRightsBasis(row = {}) {
  const raw = String(row.rightsBasis || row.rightsVerdict || row.license || "").toLowerCase();
  if (/public.?domain|public-domain|no known restrictions/.test(raw)) return "public-domain";
  if (/federal|u\.s\. government|us government/.test(raw) || ["nara", "nasa", "loc", "loc-labs", "federal-release"].includes(String(row.source || row.provider || "").toLowerCase())) return "federal-work";
  if (/cc[- _]?by|creative commons|open.?license|open source/.test(raw) || row.manifestKind === "open-license") return "open-license";
  if (/permission/.test(raw)) return "creator-permission";
  if (/transformative|fair.?use|editorial.?excerpt/.test(raw) || String(row.source || row.provider || "").toLowerCase() === "youtube") return "fair-use-assessed";
  if (raw || row.manifestKind === "stock") return "licensed";
  return null;
}

function isThirdPartyMedia(media = {}) {
  const source = String(media.source || media.provider || "");
  const file = norm(media.file || "");
  return Boolean(media.clipUseDecision || media.rightsBasis || media.sourceUrl || media.license ||
    /youtube|stock|openmedia|excerpt|history|archive|pexels|pixabay/i.test(source) ||
    /^(?:assets\/(?:stock|openmedia|history|credited_excerpts|sot)\/)/i.test(file));
}

/** Enrich locked storyboard third-party video/audio placements with use decisions and overlay instructions. */
export function buildStoryboardClipUseDecisions({ root = process.cwd(), storyboard, scriptBeats = [] } = {}) {
  if (!storyboard || !Array.isArray(storyboard.beats)) throw new Error("clip-use binding requires storyboard beats[]");
  const sources = manifestSources(root), decisions = [], seenWindows = new Set();
  const script = new Map((scriptBeats || []).map(beat => [beat.id, beat]));
  const rows = [];
  for (const [beatOrder, beat] of (storyboard.beats || []).entries()) {
    const refs = [beat.media, ...(beat.segments || []).map(segment => segment.media)].filter(Boolean);
    for (const [mediaOrder, media] of refs.entries()) rows.push({ beat, media, beatOrder, mediaOrder });
  }
  for (const [audioOrder, media] of (storyboard.audioAllocations || []).entries()) rows.push({ beat: { id: `audio-${audioOrder + 1}` }, media, beatOrder: -1, mediaOrder: audioOrder });

  for (const { beat, media, beatOrder, mediaOrder } of rows) {
    const file = String(media.file || ""), ext = path.extname(file).toLowerCase();
    const mediaType = String(media.mediaType || (/\.(?:mp3|wav|m4a|flac|ogg)$/i.test(file) ? "audio" : /\.(?:mp4|mov|webm|m4v|avi|mkv)$/i.test(file) ? "video" : "")).toLowerCase();
    if (!new Set(["video", "audio"]).has(mediaType)) continue;
    const source = sources.get(norm(file)) || sources.get(`basename:${path.basename(norm(file))}`) || null;
    if (!source && !isThirdPartyMedia(media)) continue;
    const absoluteFile = path.resolve(root, file), relativeFile = path.relative(path.resolve(root), absoluteFile);
    if (path.isAbsolute(file) || relativeFile === ".." || relativeFile.startsWith(`..${path.sep}`) || path.isAbsolute(relativeFile) || !fs.existsSync(absoluteFile) || !fs.statSync(absoluteFile).isFile()) throw new Error(`third-party clip ${file || "(missing file)"} is not a project-local file`);
    const localSha256 = sha256File(absoluteFile), expectedSha256 = media.fileSha256 || source?.fileSha256 || source?.sha256;
    if (/^[a-f0-9]{64}$/i.test(String(expectedSha256 || "")) && String(expectedSha256).toLowerCase() !== localSha256) throw new Error(`third-party clip ${file} hash differs from its source manifest`);
    const assessment = media.clipUseAssessment || source?.clipUseAssessment || {};
    const timelineStart = Number(media.timelineStartSec ?? beat.timelineStartSec ?? beat.startSec);
    const timelineEnd = Number(media.timelineEndSec ?? beat.timelineEndSec ?? beat.endSec);
    const selectedStart = Number(media.clipIn ?? media.sourceStartSec ?? source?.sourceStartSec ?? 0);
    const selectedEnd = Number(media.clipOut ?? media.sourceEndSec ?? source?.sourceEndSec ?? (selectedStart + timelineEnd - timelineStart));
    const sourceLength = Number(media.sourceLengthSec ?? media.sourceDurationSec ?? source?.sourceLengthSec ?? source?.sourceDurationSec ?? source?.actualMedia?.duration ?? source?.durationSec ?? source?.duration ?? selectedEnd);
    const useKey = `${norm(source?.sourceUrl || media.sourceUrl || source?.file || file)}|${selectedStart}|${selectedEnd}`;
    const reused = seenWindows.has(useKey);
    seenWindows.add(useKey);
    const scriptBeat = script.get(beat.scriptBeatId) || script.get(beat.id) || {};
    const narrationQuote = String(assessment.narrationQuote || scriptBeat.narration || beat.narrationText || beat.cue || media.narrationQuote || "").trim();
    const owner = source?.creator || source?.author || source?.photographer || source?.sourceChannel || source?.sourceChannelHandle || source?.owner || media.sourceOwner || media.creator || media.author || media.provider || media.source || "Unknown source";
    const title = source?.title || source?.sourceTitle || media.sourceTitle || media.title || path.basename(file);
    const sourceUrl = source?.sourceUrl || source?.source_url || source?.recordUrl || media.sourceUrl || media.recordUrl || "";
    const rightsBasis = media.rightsBasis || source?.rightsBasis || canonicalRightsBasis(source || media);
    const rightsEvidence = media.rightsEvidence || source?.rightsEvidence || source?.rightsEvidenceText || source?.license || source?.rightsVerdict || "";
    const suppliedCredit = media.creditText || source?.creditText || source?.attribution || "";
    const creditText = `CREDIT: ${oneLine(owner)}`;
    const id = `clip-${String(beat.id || beatOrder).replace(/[^a-z0-9._-]/gi, "_")}-${mediaOrder + 1}`;
    const decision = createClipUseDecision({
      id, mediaType, sourceUrl, sourceTitle: title, sourceOwner: owner,
      sourceProvider: source?.source || source?.provider || media.provider || media.source || "unknown",
      sourceStartSec: selectedStart, sourceEndSec: selectedEnd, sourceLengthSec: sourceLength,
      usedStartSec: timelineStart, usedEndSec: timelineEnd,
      rightsBasis, rightsEvidence, creditText,
      creditPosition: "bottom-left",
      sourceAudioRetained: media.sourceAudioRetained === true || source?.sourceAudioRetained === true || (source?.actualMedia?.streams || []).some(stream => stream.codec_type === "audio"),
      audioRights: media.audioRights,
      narrationQuote,
      commentaryPurpose: assessment.commentaryPurpose || media.commentaryPurpose || source?.commentaryPurpose || source?.transformativeUseNote,
      fourFactors: assessment.fourFactors || assessment,
      natureKind: assessment.natureKind,
      natureNote: assessment.natureNote,
      amountAssessment: assessment.amountAssessment,
      marketEffect: assessment.marketEffect,
      substitutesForSource: assessment.substitutesForSource,
      heartOfWorkUsed: assessment.heartOfWorkUsed,
      flags: {
        ...(source?.flags || {}), ...(assessment.flags || {}),
        musicOrPerformanceIsPoint: media.musicOrPerformanceIsPoint === true || source?.musicOrPerformanceIsPoint === true || assessment.flags?.musicOrPerformanceIsPoint === true,
        sportsEntertainment: media.sportsEntertainment === true || source?.sportsEntertainment === true || assessment.flags?.sportsEntertainment === true,
        filmEntertainment: media.filmEntertainment === true || source?.filmEntertainment === true || assessment.flags?.filmEntertainment === true,
        televisionEntertainment: media.televisionEntertainment === true || source?.televisionEntertainment === true || assessment.flags?.televisionEntertainment === true,
        isFullSegment: media.isFullSegment === true || source?.isFullSegment === true || assessment.flags?.isFullSegment === true,
        sourceThumbnailOrHook: media.sourceThumbnailOrHook === true || source?.sourceThumbnailOrHook === true || assessment.flags?.sourceThumbnailOrHook === true,
        contentIdMusicResidual: media.contentIdMusicResidual === true || source?.contentIdMusicResidual === true || assessment.flags?.contentIdMusicResidual === true,
        looped: reused || assessment.flags?.looped === true,
      },
      privateIndividual: assessment.privateIndividual === true || media.privateIndividual === true || source?.privateIndividual === true,
    });
    if (decision.decision === "reject") throw new Error(`third-party clip ${id} is not allowed in the storyboard: ${decision.reasons.join(", ")}`);
    decision.localMedia = { file: String(file).replaceAll("\\", "/"), sha256: localSha256 };
    decision.renderPlacement = beatOrder === -1 ? "audio-allocation" : "storyboard-media";
    media.clipUseDecision = decision;
    media.creditText = decision.credit.text;
    media.muted = mediaType === "video" ? true : media.muted;
    media.sourceAudioRetained = false;
    media.creditOverlay = { text: decision.credit.text, position: "bottom-left", visible: true, requiredForEntireClip: mediaType === "video" || source?.manifestKind === "credited-excerpt" || media.creditOverlay?.requiredForEntireClip === true };
    decisions.push(decision);
  }
  return decisions;
}

/** Return locked decisions and verify that every third-party placement has a renderable credit overlay. */
export function collectStoryboardClipUse({ storyboard } = {}) {
  const records = (storyboard?.clipUseDecisions || []).map(validateClipUseDecision);
  const ids = new Set();
  for (const record of records) {
    if (ids.has(record.id)) throw new Error(`duplicate clip-use decision id: ${record.id}`);
    ids.add(record.id);
  }
  const placements = [];
  for (const [beatOrder, beat] of (storyboard?.beats || []).entries()) {
    const refs = [beat.media, ...(beat.segments || []).map(segment => segment.media)].filter(Boolean);
    for (const [mediaOrder, media] of refs.entries()) placements.push({ id: media.clipUseDecision?.id || `${beat.id || beatOrder}-${mediaOrder + 1}`, thirdParty: isThirdPartyMedia(media), decision: media.clipUseDecision, creditText: media.creditText, creditOverlay: media.creditOverlay, muted: media.muted, file: media.file });
  }
  for (const [index, media] of (storyboard?.audioAllocations || []).entries()) placements.push({ id: media.clipUseDecision?.id || `audio-${index + 1}`, thirdParty: isThirdPartyMedia(media), decision: media.clipUseDecision, creditText: media.creditText, creditOverlay: media.creditOverlay, muted: media.muted, file: media.file });
  for (const sot of storyboard?.sotBeats || []) placements.push({ id: sot.id, thirdParty: true, decision: sot, creditText: sot.credit?.text, creditOverlay: sot.creditOverlay, muted: sot.muted, file: sot.file });
  const coverage = assertThirdPartyCreditCoverage(placements);
  if (!coverage.ok) throw new Error(`storyboard third-party credit coverage failed: ${coverage.errors.join("; ")}`);
  const placedIds = new Set(placements.filter(row => row.thirdParty).map(row => row.decision.id));
  for (const record of records) if (record.decision !== "reject" && !placedIds.has(record.id)) throw new Error(`clip-use decision ${record.id} is not bound to a storyboard placement`);
  return { records, placements };
}
