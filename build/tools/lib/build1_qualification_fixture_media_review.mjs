import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

import { resolveQualificationPreflightContext } from "../build1_qualification_campaign.mjs";
import { FIXTURE_PROVIDER_ID, SYNTHETIC_MARKER } from "./fixture_episode.mjs";
import { effectiveActionRequirement } from "./action_intent.mjs";
import { buildReviewResponseJsonSchema } from "./review_contract_identity.mjs";

export const BUILD1_FIXTURE_REVIEW_MODEL = "deterministic-synthetic-fixture-media-review-v1";

const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const norm = value => String(value || "").replaceAll("\\", "/");
const clean = value => String(value || "").trim();
const lower = value => clean(value).toLowerCase();
const HASH = /^[a-f0-9]{64}$/i;
const QUALIFICATION_REVIEW_EVIDENCE_KIND = "build1-qualification-semantic-review-evidence-v1";
const QUALIFICATION_REVIEW_WORKLIST_KIND = "build1-qualification-semantic-review-worklist-v1";
const REVIEW_CONTRACT_FILES = Object.freeze([
  "build/tools/llm_review_media.mjs",
  "build/tools/lib/review.mjs",
  "build/tools/lib/review_contract_identity.mjs",
  "build/tools/lib/action_intent.mjs",
  "build/tools/lib/build1_qualification_fixture_media_review.mjs",
]);
const WORD_STOP = new Set(["a","an","and","as","at","be","by","for","from","in","into","is","it","of","on","or","the","to","with"]);

function realContained(root, target, label) {
  if (!target || !fs.existsSync(target)) throw new Error(`Build-1 fixture review ${label} is missing`);
  const base = fs.realpathSync(root);
  const actual = fs.realpathSync(target);
  const prefix = `${base}${path.sep}`;
  if (actual !== base && !actual.startsWith(prefix)) throw new Error(`Build-1 fixture review ${label} escapes its canonical root`);
  return actual;
}

function words(value) {
  return [...new Set(lower(value).split(/[^a-z0-9]+/).filter(token => token.length >= 3 && !WORD_STOP.has(token)))];
}

function overlap(required, observed) {
  const need = words(required);
  if (!need.length) return 0;
  const have = new Set(words(observed));
  return need.filter(token => have.has(token)).length / need.length;
}

function round1(value) { return Math.round(value * 10) / 10; }

function currentHeadJson(root, relative) {
  const file = path.join(root, ...norm(relative).split("/"));
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  const committed = spawnSync("git", ["show", `HEAD:${norm(relative)}`], {
    cwd: root, encoding: null, windowsHide: true, shell: false, maxBuffer: 16 * 1024 * 1024,
  });
  if (committed.status !== 0 || !Buffer.isBuffer(committed.stdout)) return null;
  const live = fs.readFileSync(file);
  if (!crypto.timingSafeEqual(Buffer.from(crypto.createHash("sha256").update(live).digest()), Buffer.from(crypto.createHash("sha256").update(committed.stdout).digest()))) return null;
  try { return JSON.parse(live.toString("utf8").replace(/^\uFEFF/, "")); } catch { return null; }
}

const stable = value => {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
};
const sha256Json = value => crypto.createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");

function currentHeadBytes(root, relative) {
  const normalized = norm(relative);
  const file = path.join(root, ...normalized.split("/"));
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  const committed = spawnSync("git", ["show", `HEAD:${normalized}`], {
    cwd: root, encoding: null, windowsHide: true, shell: false, maxBuffer: 16 * 1024 * 1024,
  });
  if (committed.status !== 0 || !Buffer.isBuffer(committed.stdout)) return null;
  const live = fs.readFileSync(file);
  const liveHash = crypto.createHash("sha256").update(live).digest();
  const committedHash = crypto.createHash("sha256").update(committed.stdout).digest();
  if (!crypto.timingSafeEqual(liveHash, committedHash)) return null;
  return live;
}

export function qualificationFixtureReviewContractSha256(root = process.cwd()) {
  const rows = [];
  for (const relative of REVIEW_CONTRACT_FILES) {
    const bytes = currentHeadBytes(root, relative);
    if (!bytes) return null;
    rows.push([relative, crypto.createHash("sha256").update(bytes).digest("hex")]);
  }
  return sha256Json(rows);
}

export function qualificationFixtureReviewRecordSnapshot(record = {}) {
  const action = effectiveActionRequirement(record);
  return stable({
    schemaVersion: 1,
    mediaType: clean(record.mediaType).toLowerCase() || null,
    productionClass: clean(record.productionClass) || null,
    visualIntent: clean(record.visualIntent) || null,
    intendedUse: clean(record.intendedUse) || null,
    narrativeContext: clean(record.narrativeContext) || null,
    semanticRequirement: clean(record.semanticRequirement) || null,
    mustShow: Array.isArray(record.mustShow) ? record.mustShow.map(String) : [],
    mustAvoid: Array.isArray(record.mustAvoid) ? record.mustAvoid.map(String) : [],
    actionRequirement: action ? stable(action) : null,
    tier: clean(record.tier) || null,
    minWidth: Number.isFinite(Number(record.minWidth)) ? Number(record.minWidth) : null,
    timelineStartSec: Number.isFinite(Number(record.timelineStartSec)) ? Number(record.timelineStartSec) : null,
    timelineEndSec: Number.isFinite(Number(record.timelineEndSec)) ? Number(record.timelineEndSec) : null,
  });
}

export function qualificationFixtureReviewRecordSha256(record = {}) {
  return sha256Json(qualificationFixtureReviewRecordSnapshot(record));
}

export function qualificationFixtureReviewCandidateSnapshot(candidate = {}) {
  return stable({
    schemaVersion: 1,
    id: clean(candidate.id) || null,
    provider: clean(candidate.provider) || null,
    providerId: clean(candidate.providerId) || null,
    mediaType: clean(candidate.mediaType).toLowerCase() || null,
    title: clean(candidate.title) || null,
    description: clean(candidate.description) || null,
    query: clean(candidate.query) || null,
    width: Number.isFinite(Number(candidate.width)) ? Number(candidate.width) : null,
    height: Number.isFinite(Number(candidate.height)) ? Number(candidate.height) : null,
    duration: Number.isFinite(Number(candidate.duration)) ? Number(candidate.duration) : null,
    segment: candidate.segment == null ? null : stable(candidate.segment),
    license: clean(candidate.license) || null,
    rawRights: clean(candidate.rawRights) || null,
    rightsStatus: clean(candidate.rightsStatus) || null,
    sourceUrl: clean(candidate.sourceUrl || candidate.recordUrl) || null,
    relevanceWarning: candidate.relevanceWarning ? clean(candidate.relevanceWarning) || true : null,
  });
}

export function qualificationFixtureReviewCandidateSha256(candidate = {}) {
  return sha256Json(qualificationFixtureReviewCandidateSnapshot(candidate));
}

function evidencePackRelative(context) {
  const scenario = norm(context?.scenario);
  if (!scenario || !scenario.endsWith(".scenario.json")) return null;
  return scenario.replace(/\.scenario\.json$/i, ".semantic_reviews.json");
}

function exactEvidenceRows(selection, record, candidate) {
  const errors = [];
  const mustShow = Array.isArray(record.mustShow) ? record.mustShow : [];
  const mustAvoid = Array.isArray(record.mustAvoid) ? record.mustAvoid : [];
  const mediaType = clean(candidate.mediaType).toLowerCase();
  const isVideo = mediaType === "video";
  const isAudio = mediaType === "audio";
  const allowed = new Set(["verifiedContent","scorecard","reason","mustShowEvidence","mustAvoidEvidence",
    ...(isVideo ? ["actionVisibleFrom","actionVisibleUntil","hasCameraMotion"] : []),
    ...(isAudio ? ["auditioned","audibleFrom","audibleUntil"] : []),
    ...(candidate.relevanceWarning ? ["relevanceOverride"] : [])]);
  const required = new Set(allowed);
  for (const key of Object.keys(selection || {})) if (!allowed.has(key)) errors.push(`unexpected review evidence field ${key}`);
  for (const key of required) if (!Object.prototype.hasOwnProperty.call(selection || {}, key)) errors.push(`missing review evidence field ${key}`);
  if (clean(selection?.verifiedContent).length < 20) errors.push("verifiedContent is not substantive");
  if (clean(selection?.reason).length < 20) errors.push("review reason is not substantive");
  const scorecard = selection?.scorecard;
  const dimensions = ["semantic", ...(isVideo ? ["action"] : []), "tone", "audienceFit", "editability", "quality"];
  if (!scorecard || typeof scorecard !== "object" || Array.isArray(scorecard) ||
      JSON.stringify(Object.keys(scorecard).sort()) !== JSON.stringify([...dimensions].sort())) errors.push("scorecard dimensions do not exactly match the current media contract");
  else for (const dimension of dimensions) {
    const value = scorecard[dimension];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 10) errors.push(`scorecard.${dimension} must be 0-10`);
  }
  const show = Array.isArray(selection?.mustShowEvidence) ? selection.mustShowEvidence : [];
  const avoid = Array.isArray(selection?.mustAvoidEvidence) ? selection.mustAvoidEvidence : [];
  if (show.length !== mustShow.length || show.some((row, index) => row?.requirement !== mustShow[index] || clean(row?.evidence).length < 10)) errors.push("mustShow evidence does not exactly substantiate the current requirements");
  if (avoid.length !== mustAvoid.length || avoid.some((row, index) => row?.exclusion !== mustAvoid[index] || typeof row?.verifiedAbsent !== "boolean" || clean(row?.evidence).length < 10)) errors.push("mustAvoid evidence does not exactly report every current exclusion");
  if (isVideo) {
    if (typeof selection?.hasCameraMotion !== "boolean") errors.push("video review evidence must include observed camera-motion state");
    const action = effectiveActionRequirement(record);
    const contextual = action?.mode === "contextual";
    const from = selection?.actionVisibleFrom, until = selection?.actionVisibleUntil;
    const absent = from === null && until === null;
    const present = typeof from === "number" && Number.isFinite(from) && typeof until === "number" && Number.isFinite(until) && until > from && from >= 0;
    if (contextual ? !(absent || present) : !present) errors.push("video action window does not satisfy the exact current action contract");
    const duration = Number(candidate.duration || 0);
    if (present && duration > 0 && until > duration + 0.25) errors.push("video action window exceeds current candidate duration");
  }
  if (isAudio) {
    if (selection?.auditioned !== true) errors.push("audio review evidence must explicitly attest auditioned=true");
    const from = selection?.audibleFrom, until = selection?.audibleUntil;
    if (typeof from !== "number" || !Number.isFinite(from) || typeof until !== "number" || !Number.isFinite(until) || from < 0 || until <= from) errors.push("audio audible window is invalid");
  }
  if (candidate.relevanceWarning && clean(selection?.relevanceOverride).length < 40) errors.push("relevance-warning evidence lacks a substantive independent override");
  return errors;
}

export function loadBuild1QualificationFixtureReviewEvidence({
  root = process.cwd(), context = {}, record = {}, candidate = {}, sourceSha256 = "", reviewArtifactSha256 = "",
} = {}) {
  const relative = evidencePackRelative(context);
  if (!relative) return null;
  const pack = currentHeadJson(root, relative);
  if (!pack || pack.schemaVersion !== 1 || pack.kind !== QUALIFICATION_REVIEW_EVIDENCE_KIND) return null;
  if (pack.campaignId !== context.campaignId || pack.campaignEpisodeId !== context.episodeId ||
      pack.context !== context.context || pack.profile !== context.profile || pack.scenario !== norm(context.scenario) ||
      lower(pack.scenarioSha256) !== lower(context.scenarioSha256) ||
      lower(pack.channelIntelligenceSha256) !== lower(context.channelIntelligenceSha256)) return null;
  const currentContract = qualificationFixtureReviewContractSha256(root);
  if (!currentContract || lower(pack.reviewContractSha256) !== lower(currentContract)) return null;
  const exact = qualificationFixtureReviewWorklistEntryBinding({record, candidate, sourceSha256, reviewArtifactSha256, reviewContractSha256: currentContract});
  const recordSha256 = exact.recordSha256;
  const rows = Array.isArray(pack.entries) ? pack.entries : [];
  const matches = rows.filter(entry =>
    entry?.assetId === candidate.providerId &&
    entry?.candidateId === candidate.id &&
    clean(entry?.mediaType).toLowerCase() === clean(candidate.mediaType).toLowerCase() &&
    lower(entry?.sourceSha256) === lower(sourceSha256) &&
    lower(entry?.reviewArtifactSha256) === lower(reviewArtifactSha256) &&
    lower(entry?.recordSha256) === lower(recordSha256) &&
    lower(entry?.candidateSha256) === lower(exact.candidateSha256) &&
    lower(entry?.responseSchemaSha256) === lower(exact.responseSchemaSha256) &&
    lower(entry?.worklistEntrySha256) === lower(exact.worklistEntrySha256));
  if (matches.length !== 1) return null;
  const entry = matches[0];
  const authoredBy = entry.authoredBy || {};
  if (!clean(authoredBy.provider) || !clean(authoredBy.model) || !HASH.test(clean(authoredBy.promptSha256)) ||
      (authoredBy.syntheticQualification !== undefined && authoredBy.syntheticQualification !== false) || authoredBy.qualificationEvidenceReplay === true ||
      lower(authoredBy.provider) === lower(FIXTURE_PROVIDER_ID) || lower(authoredBy.model) === lower(BUILD1_FIXTURE_REVIEW_MODEL)) return null;
  if (!clean(entry.reviewerRunId) || !clean(entry.candidateProducerRunId) || entry.reviewerRunId === entry.candidateProducerRunId) return null;
  if (lower(entry.attestedSourceSha256) !== lower(sourceSha256) || lower(entry.attestedReviewArtifactSha256) !== lower(reviewArtifactSha256)) return null;
  const selection = entry.selection;
  if (!selection || typeof selection !== "object" || Array.isArray(selection) || exactEvidenceRows(selection, record, candidate).length) return null;
  return {selection, authoredBy, evidencePack: relative, recordSha256, reviewContractSha256: currentContract};
}

// A candidate can be surfaced under a new allocation/record after the same exact media bytes have
// already received an independent qualification review.  The allocation-bound replay above must
// remain strict, but refusing to reuse the already-reviewed asset would buy duplicate review for a
// deterministic fixture.  This fallback is deliberately narrower than ordinary semantic review:
// it binds only the current committed pack, exact asset/source/review-artifact identity, and an
// independently authored admissible record.  The caller still recomputes current mustShow support;
// allocation-specific positive evidence is never carried across.
export function loadBuild1QualificationFixtureReviewAssetEvidence({
  root = process.cwd(), context = {}, record = {}, candidate = {}, sourceSha256 = "", reviewArtifactSha256 = "",
} = {}) {
  const relative = evidencePackRelative(context);
  if (!relative) return null;
  const pack = currentHeadJson(root, relative);
  if (!pack || pack.schemaVersion !== 1 || pack.kind !== QUALIFICATION_REVIEW_EVIDENCE_KIND) return null;
  if (pack.campaignId !== context.campaignId || pack.campaignEpisodeId !== context.episodeId ||
      pack.context !== context.context || pack.profile !== context.profile || pack.scenario !== norm(context.scenario) ||
      lower(pack.scenarioSha256) !== lower(context.scenarioSha256) ||
      lower(pack.channelIntelligenceSha256) !== lower(context.channelIntelligenceSha256)) return null;
  const currentContract = qualificationFixtureReviewContractSha256(root);
  if (!currentContract || lower(pack.reviewContractSha256) !== lower(currentContract)) return null;
  const mediaType = clean(candidate.mediaType).toLowerCase();
  const isVideo = mediaType === "video";
  const isAudio = mediaType === "audio";
  const mustAvoid = Array.isArray(record.mustAvoid) ? record.mustAvoid : [];
  const duration = Number(candidate.duration || 0);
  const matches = (Array.isArray(pack.entries) ? pack.entries : []).filter(entry =>
    entry?.assetId === candidate.providerId &&
    entry?.candidateId === candidate.id &&
    clean(entry?.mediaType).toLowerCase() === mediaType &&
    lower(entry?.sourceSha256) === lower(sourceSha256) &&
    lower(entry?.reviewArtifactSha256) === lower(reviewArtifactSha256) &&
    lower(entry?.attestedSourceSha256) === lower(sourceSha256) &&
    lower(entry?.attestedReviewArtifactSha256) === lower(reviewArtifactSha256));
  const admissible = [];
  for (const entry of matches) {
    const authoredBy = entry.authoredBy || {};
    if (!clean(authoredBy.provider) || !clean(authoredBy.model) || !HASH.test(clean(authoredBy.promptSha256)) ||
        (authoredBy.syntheticQualification !== undefined && authoredBy.syntheticQualification !== false) || authoredBy.qualificationEvidenceReplay === true ||
        lower(authoredBy.provider) === lower(FIXTURE_PROVIDER_ID) || lower(authoredBy.model) === lower(BUILD1_FIXTURE_REVIEW_MODEL) ||
        !clean(entry.reviewerRunId) || !clean(entry.candidateProducerRunId) || entry.reviewerRunId === entry.candidateProducerRunId) continue;
    const selection = entry.selection;
    if (!selection || typeof selection !== "object" || Array.isArray(selection) ||
        clean(selection.verifiedContent).length < 20 || clean(selection.reason).length < 20) continue;
    const scorecard = currentScorecard({reviewScorecard: selection.scorecard}, {isVideo});
    if (!scorecard) continue;
    // Only a strict-floor semantic review can be reused as qualification evidence. A
    // tolerant allocation-specific verdict is not portable to a new beat, even when its
    // source bytes are identical.
    if (Number(scorecard.semantic) < 8) continue;
    const negativeEvidence = currentNegativeEvidence(selection, mustAvoid);
    if (mustAvoid.length && negativeEvidence.some(row => !row)) continue;
    if (isVideo) {
      if (typeof selection.hasCameraMotion !== "boolean") continue;
      const action = effectiveActionRequirement(record);
      const actionRequired = action?.mode !== "contextual";
      const from = Number(selection.actionVisibleFrom), until = Number(selection.actionVisibleUntil);
      const present = Number.isFinite(from) && Number.isFinite(until) && until > from && from >= 0 &&
        !(duration > 0 && until > duration + 0.25);
      const absent = selection.actionVisibleFrom === null && selection.actionVisibleUntil === null;
      if (actionRequired ? !present : !(absent || present)) continue;
    }
    if (isAudio && (selection.auditioned !== true || !Number.isFinite(Number(selection.audibleFrom)) ||
        !Number.isFinite(Number(selection.audibleUntil)) || Number(selection.audibleUntil) <= Number(selection.audibleFrom))) continue;
    admissible.push({entry, selection, authoredBy, scorecard});
  }
  if (!admissible.length) return null;
  // Reuse only a consensus semantic record. Positive mustShow evidence is intentionally excluded
  // from this fingerprint because it is allocation-specific and is recomputed by the caller.
  const reusableFingerprint = row => JSON.stringify(stable({
    verifiedContent: row.selection.verifiedContent,
    scorecard: row.scorecard,
    mustAvoidEvidence: row.selection.mustAvoidEvidence,
    ...(isVideo ? {hasCameraMotion: row.selection.hasCameraMotion, actionVisibleFrom: row.selection.actionVisibleFrom, actionVisibleUntil: row.selection.actionVisibleUntil} : {}),
    ...(isAudio ? {auditioned: row.selection.auditioned, audibleFrom: row.selection.audibleFrom, audibleUntil: row.selection.audibleUntil} : {}),
  }));
  if (new Set(admissible.map(reusableFingerprint)).size !== 1) return null;
  // Stable allocation identity is only a tie-breaker after consensus has been established.
  admissible.sort((a, b) => Number(b.scorecard.semantic) - Number(a.scorecard.semantic) ||
    String(a.entry.allocationId || "").localeCompare(String(b.entry.allocationId || "")) ||
    String(a.entry.worklistEntrySha256 || "").localeCompare(String(b.entry.worklistEntrySha256 || "")));
  const chosen = admissible[0];
  const selection = chosen.selection;
  return {
    selection,
    authoredBy: chosen.authoredBy,
    evidencePack: relative,
    reviewContractSha256: currentContract,
    sourceAllocationId: chosen.entry.allocationId || null,
    semantic: {
      depicts: true,
      observed: clean(selection.verifiedContent),
      reviewScorecard: chosen.scorecard,
      mustAvoidEvidence: Array.isArray(selection.mustAvoidEvidence) ? selection.mustAvoidEvidence : [],
      ...(isVideo ? {
        hasCameraMotion: selection.hasCameraMotion,
        actionVisibleFrom: selection.actionVisibleFrom,
        actionVisibleUntil: selection.actionVisibleUntil,
      } : {}),
      ...(isAudio ? {
        auditioned: selection.auditioned,
        audibleFrom: selection.audibleFrom,
        audibleUntil: selection.audibleUntil,
      } : {}),
    },
  };
}

function reviewArtifactRelativeFor(candidate = {}) {
  if (candidate.mediaType === "video") return clean(candidate.localStrip);
  if (candidate.mediaType === "audio") return clean(candidate.localWaveform);
  return clean(candidate.localPreview);
}

function resolveQualificationFixtureCandidateBinding({root, context, candidate, expectedBatchHash = ""} = {}) {
  if (candidate.provider !== FIXTURE_PROVIDER_ID) {
    throw new Error(`Build-1 fixture review refuses non-${FIXTURE_PROVIDER_ID} candidate ${candidate.id || "(unknown)"}`);
  }
  if (!clean(candidate.providerId) || candidate.id !== `${FIXTURE_PROVIDER_ID}:${candidate.providerId}`) {
    throw new Error("Build-1 fixture review candidate identity is malformed");
  }
  const fixtureManifestFile = path.join(root, "build", "fixtures", `${context.canonicalEpisode}_manifest.json`);
  const fixtureManifest = JSON.parse(fs.readFileSync(fixtureManifestFile, "utf8"));
  const fixtureDir = realContained(root, path.resolve(root, fixtureManifest.mediaDir), "fixture media directory");
  const historyFile = realContained(fixtureDir, path.resolve(fixtureDir, "history_manifest.json"), "fixture history manifest");
  const history = JSON.parse(fs.readFileSync(historyFile, "utf8"));
  if (history.synthetic !== SYNTHETIC_MARKER || history.syntheticEpisode !== context.canonicalEpisode || history.episode !== context.canonicalEpisode) {
    throw new Error("Build-1 fixture review history manifest is not the exact synthetic qualification episode");
  }
  const matches = (history.assets || []).filter(row => row.id === candidate.providerId);
  if (matches.length !== 1) throw new Error("Build-1 fixture review candidate is not uniquely bound to the fixture history manifest");
  const asset = matches[0];
  if (asset.mediaType !== candidate.mediaType || !HASH.test(String(asset.sha256 || ""))) throw new Error("Build-1 fixture review media identity does not match the fixture history manifest");
  const sourceFile = realContained(fixtureDir, path.resolve(root, asset.file), "source asset");
  const candidateSource = realContained(fixtureDir, path.resolve(candidate.downloadUrl || candidate.previewUrl || ""), "candidate source path");
  if (sourceFile !== candidateSource) throw new Error("Build-1 fixture review candidate source path does not match its fixture manifest row");
  const sourceHash = sha256File(sourceFile);
  if (sourceHash !== lower(asset.sha256)) throw new Error("Build-1 fixture review source bytes changed from the fixture manifest hash");
  const evidence = candidate.reviewEvidence || {};
  if (!HASH.test(String(evidence.artifactSha256 || "")) || !HASH.test(String(evidence.sourceSha256 || "")) || lower(evidence.sourceSha256) !== sourceHash) {
    throw new Error("Build-1 fixture review candidate lacks current hash-bound review/source evidence");
  }
  if (expectedBatchHash && lower(evidence.batchHash) !== lower(expectedBatchHash)) throw new Error("Build-1 fixture review S14 evidence is not bound to the current candidate batch");
  if (evidence.mediaSha256 && lower(evidence.mediaSha256) !== sourceHash) throw new Error("Build-1 fixture review materialized media hash differs from the fixture source hash");
  const reviewArtifactRelative = reviewArtifactRelativeFor(candidate);
  if (!reviewArtifactRelative) throw new Error("Build-1 fixture review candidate has no S14 review artifact path");
  const reviewArtifact = realContained(root, path.resolve(root, reviewArtifactRelative), "review artifact");
  if (sha256File(reviewArtifact) !== lower(evidence.artifactSha256)) throw new Error("Build-1 fixture review artifact bytes changed after S14 materialization");
  return {
    asset,
    sourceFile,
    sourceRelative: norm(path.relative(root, sourceFile)),
    sourceSha256: sourceHash,
    reviewArtifactFile: reviewArtifact,
    reviewArtifactRelative: norm(path.relative(root, reviewArtifact)),
    reviewArtifactSha256: lower(evidence.artifactSha256),
    evidence,
  };
}

export function qualificationFixtureReviewWorklistEntryBinding({record = {}, candidate = {}, sourceSha256 = "", reviewArtifactSha256 = "", reviewContractSha256 = ""} = {}) {
  const responseSchema = buildReviewResponseJsonSchema({requirements: record, candidate});
  const binding = stable({
    schemaVersion: 1,
    recordSha256: qualificationFixtureReviewRecordSha256(record),
    candidateSha256: qualificationFixtureReviewCandidateSha256(candidate),
    sourceSha256: lower(sourceSha256),
    reviewArtifactSha256: lower(reviewArtifactSha256),
    reviewContractSha256: lower(reviewContractSha256),
    responseSchemaSha256: sha256Json(responseSchema),
  });
  return {...binding, responseSchema, worklistEntrySha256: sha256Json(binding)};
}

function candidateForShortlistId(root, context, record, candidateId, batchHash) {
  const matches = (record.candidates || []).filter(candidate => candidate?.id === candidateId);
  let lastError = null;
  for (const candidate of matches) {
    try {
      const binding = resolveQualificationFixtureCandidateBinding({root, context, candidate, expectedBatchHash: batchHash});
      return {candidate, binding};
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) throw lastError;
  throw new Error(`Build-1 fixture review shortlist candidate ${candidateId} is absent from the current candidate record`);
}

export function buildBuild1QualificationFixtureReviewWorklist({root = process.cwd(), context = {}, sheet = {}, shortlist = {}, candidateFileSha256 = "", shortlistFileSha256 = ""} = {}) {
  if (!context || context.providerRoute !== FIXTURE_PROVIDER_ID) throw new Error("Build-1 fixture review worklist requires the exact seeded fixture-local qualification context");
  if (String(sheet.episode || "").toUpperCase() !== String(context.canonicalEpisode || "").toUpperCase()) throw new Error("Build-1 fixture review worklist candidate episode does not match qualification context");
  if (!HASH.test(String(sheet.batchHash || "")) || shortlist.batchHash !== sheet.batchHash || shortlist.episode && String(shortlist.episode).toUpperCase() !== String(context.canonicalEpisode).toUpperCase()) {
    throw new Error("Build-1 fixture review worklist requires the exact current-batch shortlist");
  }
  if (!HASH.test(String(candidateFileSha256 || "")) || !HASH.test(String(shortlistFileSha256 || ""))) {
    throw new Error("Build-1 fixture review worklist requires exact candidate/shortlist file hashes");
  }
  const reviewContractSha256 = qualificationFixtureReviewContractSha256(root);
  if (!reviewContractSha256) throw new Error("Build-1 fixture review worklist cannot bind the current committed review contract");
  const units = [];
  for (const [allocationId, record] of Object.entries(sheet.items || {})) {
    if (record?.outcome !== "selected") continue;
    const ids = shortlist.items?.[allocationId];
    if (!Array.isArray(ids) || !ids.length) throw new Error(`Build-1 fixture review worklist has no bounded current shortlist for ${allocationId}`);
    for (const candidateId of [...new Set(ids.map(String))]) {
      const {candidate, binding} = candidateForShortlistId(root, context, record, candidateId, sheet.batchHash);
      const exact = qualificationFixtureReviewWorklistEntryBinding({
        record, candidate, sourceSha256: binding.sourceSha256, reviewArtifactSha256: binding.reviewArtifactSha256, reviewContractSha256,
      });
      units.push(stable({
        allocationId,
        assetId: candidate.providerId,
        candidateId: candidate.id,
        mediaType: candidate.mediaType,
        record: qualificationFixtureReviewRecordSnapshot(record),
        candidate: qualificationFixtureReviewCandidateSnapshot(candidate),
        source: {path: binding.sourceRelative, sha256: binding.sourceSha256},
        reviewArtifact: {path: binding.reviewArtifactRelative, sha256: binding.reviewArtifactSha256},
        recordSha256: exact.recordSha256,
        candidateSha256: exact.candidateSha256,
        reviewContractSha256: exact.reviewContractSha256,
        responseSchemaSha256: exact.responseSchemaSha256,
        responseSchema: exact.responseSchema,
        worklistEntrySha256: exact.worklistEntrySha256,
      }));
    }
  }
  if (!units.length) throw new Error("Build-1 fixture review worklist contains no current materialized review units");
  return stable({
    schemaVersion: 1,
    kind: QUALIFICATION_REVIEW_WORKLIST_KIND,
    unsigned: true,
    containsReviewerVerdicts: false,
    networkRequired: false,
    providerCalls: 0,
    campaignId: context.campaignId,
    campaignEpisodeId: context.episodeId,
    canonicalEpisode: context.canonicalEpisode,
    context: context.context,
    profile: context.profile,
    scenario: norm(context.scenario),
    scenarioSha256: lower(context.scenarioSha256),
    channelIntelligenceSha256: lower(context.channelIntelligenceSha256),
    reviewContractSha256,
    candidateBatch: {
      path: "assets/history/_review/candidates.json",
      sha256: lower(candidateFileSha256),
      batchHash: sheet.batchHash,
      producerRunId: clean(sheet.producerRunId) || null,
    },
    shortlist: {path: "assets/history/_review/shortlist.json", sha256: lower(shortlistFileSha256)},
    instructions: "Independent reviewer must inspect the exact source/review-artifact bytes and return one response matching responseSchema. This unsigned worklist contains no verdict, score, absence claim, motion claim, or action-window evidence.",
    units,
  });
}

export function prepareBuild1QualificationFixtureReviewWorklist({root = process.cwd(), env = process.env, episode = ""} = {}) {
  const context = resolveBuild1QualificationFixtureReviewContext({root, env, episode, sheetEpisode: episode});
  if (!context) throw new Error("Build-1 fixture review worklist is inactive outside an exact seeded qualification process");
  const candidateFile = path.join(root, "assets", "history", "_review", "candidates.json");
  const shortlistFile = path.join(root, "assets", "history", "_review", "shortlist.json");
  for (const [label, file] of [["candidate batch", candidateFile], ["shortlist", shortlistFile]]) {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`Build-1 fixture review worklist ${label} is missing`);
  }
  const sheet = JSON.parse(fs.readFileSync(candidateFile, "utf8"));
  const shortlist = JSON.parse(fs.readFileSync(shortlistFile, "utf8"));
  const document = buildBuild1QualificationFixtureReviewWorklist({
    root, context, sheet, shortlist, candidateFileSha256: sha256File(candidateFile), shortlistFileSha256: sha256File(shortlistFile),
  });
  const relativePath = `build/qualification/${context.campaignId}/${context.episodeId}/s15-semantic-review-worklist.json`;
  return {relativePath, document};
}

function assertExactUnsignedWorklistCurrent(worklist, current) {
  if (!worklist || worklist.schemaVersion !== 1 || worklist.kind !== QUALIFICATION_REVIEW_WORKLIST_KIND ||
      worklist.unsigned !== true || worklist.containsReviewerVerdicts !== false || worklist.networkRequired !== false || Number(worklist.providerCalls) !== 0) {
    throw new Error("Build-1 qualification review import requires the exact unsigned zero-egress worklist");
  }
  if (JSON.stringify(stable(worklist)) !== JSON.stringify(stable(current))) {
    throw new Error("Build-1 qualification review worklist is stale or differs from current seeded S15 bindings");
  }
  return current;
}

function independentReviewerIdentity(response, producerRunId) {
  const authoredBy = response?.authoredBy;
  const reviewerRunId = clean(response?.reviewerRunId);
  if (!authoredBy || typeof authoredBy !== "object" || Array.isArray(authoredBy)) {
    throw new Error("Build-1 qualification review response requires explicit authoredBy provenance");
  }
  const provider = clean(authoredBy.provider);
  const model = clean(authoredBy.model);
  const promptSha256 = lower(authoredBy.promptSha256);
  if (!provider || !model || !HASH.test(promptSha256)) {
    throw new Error("Build-1 qualification review response requires explicit provider/model/promptSha256");
  }
  if ((authoredBy.syntheticQualification !== undefined && authoredBy.syntheticQualification !== false) || authoredBy.qualificationEvidenceReplay === true ||
      lower(provider) === lower(FIXTURE_PROVIDER_ID) || lower(model) === lower(BUILD1_FIXTURE_REVIEW_MODEL)) {
    throw new Error("Build-1 qualification review response cannot be fixture-local, synthetic, or self-authored");
  }
  if (!reviewerRunId || reviewerRunId === clean(producerRunId)) {
    throw new Error("Build-1 qualification review response reviewerRunId must be explicit and independent of candidate production");
  }
  return {authoredBy: {provider, model, promptSha256}, reviewerRunId};
}

function importAgainstCurrentWorklist({context, current, worklist, reviewerResponses}) {
  assertExactUnsignedWorklistCurrent(worklist, current);
  if (!clean(current?.candidateBatch?.producerRunId)) {
    throw new Error("Build-1 qualification review import requires an explicit candidate producer run identity");
  }
  const responses = reviewerResponses?.responses && typeof reviewerResponses.responses === "object" && !Array.isArray(reviewerResponses.responses)
    ? reviewerResponses.responses
    : reviewerResponses;
  if (!responses || typeof responses !== "object" || Array.isArray(responses)) {
    throw new Error("Build-1 qualification review responses must be keyed by worklistEntrySha256");
  }
  const units = new Map(current.units.map(unit => [lower(unit.worklistEntrySha256), unit]));
  const entries = [];
  for (const [rawKey, response] of Object.entries(responses)) {
    const key = lower(rawKey);
    if (!HASH.test(key) || !units.has(key)) {
      throw new Error(`Build-1 qualification review response key ${rawKey} is not a current worklistEntrySha256`);
    }
    if (!response || typeof response !== "object" || Array.isArray(response)) {
      throw new Error(`Build-1 qualification review response ${rawKey} is malformed`);
    }
    if (response.worklistEntrySha256 != null && lower(response.worklistEntrySha256) !== key) {
      throw new Error(`Build-1 qualification review response ${rawKey} carries a conflicting worklistEntrySha256`);
    }
    const unit = units.get(key);
    const {authoredBy, reviewerRunId} = independentReviewerIdentity(response, current.candidateBatch.producerRunId);
    const selection = response.response;
    if (!selection || typeof selection !== "object" || Array.isArray(selection)) {
      throw new Error(`Build-1 qualification review response ${rawKey} has no explicit response object`);
    }
    const record = unit.record;
    const candidate = unit.candidate;
    const schemaNow = buildReviewResponseJsonSchema({requirements: record, candidate});
    const schemaShaNow = sha256Json(schemaNow);
    if (schemaShaNow !== lower(unit.responseSchemaSha256) || JSON.stringify(stable(schemaNow)) !== JSON.stringify(stable(unit.responseSchema))) {
      throw new Error(`Build-1 qualification review response ${rawKey} no longer matches the current response schema`);
    }
    const evidenceErrors = exactEvidenceRows(selection, record, candidate);
    if (evidenceErrors.length) {
      throw new Error(`Build-1 qualification review response ${rawKey} violates the exact response schema/evidence contract: ${evidenceErrors.join("; ")}`);
    }
    entries.push(stable({
      allocationId: unit.allocationId,
      assetId: unit.assetId,
      candidateId: unit.candidateId,
      mediaType: unit.mediaType,
      sourceSha256: unit.source.sha256,
      reviewArtifactSha256: unit.reviewArtifact.sha256,
      recordSha256: unit.recordSha256,
      candidateSha256: unit.candidateSha256,
      responseSchemaSha256: unit.responseSchemaSha256,
      worklistEntrySha256: unit.worklistEntrySha256,
      attestedSourceSha256: unit.source.sha256,
      attestedReviewArtifactSha256: unit.reviewArtifact.sha256,
      candidateProducerRunId: current.candidateBatch.producerRunId,
      reviewerRunId,
      authoredBy,
      selection: JSON.parse(JSON.stringify(selection)),
    }));
  }
  entries.sort((a, b) => a.worklistEntrySha256.localeCompare(b.worklistEntrySha256));
  const document = stable({
    schemaVersion: 1,
    kind: QUALIFICATION_REVIEW_EVIDENCE_KIND,
    campaignId: context.campaignId,
    campaignEpisodeId: context.episodeId,
    context: context.context,
    profile: context.profile,
    scenario: norm(context.scenario),
    scenarioSha256: lower(context.scenarioSha256),
    channelIntelligenceSha256: lower(context.channelIntelligenceSha256),
    reviewContractSha256: current.reviewContractSha256,
    entries,
  });
  const relativePath = evidencePackRelative(context);
  if (!relativePath) throw new Error("Build-1 qualification review import could not resolve the scenario evidence-pack path");
  return {relativePath, document};
}

/** Testable/current-binding form used by the CLI wrapper below. It still recomputes all source and
 * S14 artifact hashes and the committed review-contract fingerprint before comparing the supplied
 * unsigned worklist. */
export function importBuild1QualificationFixtureReviewResponsesFromBindings({
  root = process.cwd(), context = {}, sheet = {}, shortlist = {}, candidateFileSha256 = "", shortlistFileSha256 = "", worklist = {}, reviewerResponses = {},
} = {}) {
  const current = buildBuild1QualificationFixtureReviewWorklist({root, context, sheet, shortlist, candidateFileSha256, shortlistFileSha256});
  return importAgainstCurrentWorklist({context, current, worklist, reviewerResponses});
}

/**
 * Convert explicit independent reviewer responses into the committed-evidence pack shape. This is
 * an importer only: it never calls a model/provider, never fills omitted units, and never derives a
 * score or semantic claim. The exact unsigned worklist is rebuilt from current workspace bytes before
 * any response can be admitted, so a record/source/S14 artifact/shortlist/review-contract drift fails
 * closed instead of carrying a verdict across semantic identities.
 */
export function importBuild1QualificationFixtureReviewResponses({
  root = process.cwd(), env = process.env, episode = "", worklist = {}, reviewerResponses = {},
} = {}) {
  const context = resolveBuild1QualificationFixtureReviewContext({root, env, episode, sheetEpisode: episode});
  if (!context) throw new Error("Build-1 qualification review import is inactive outside an exact seeded qualification process");
  const candidateFile = path.join(root, "assets", "history", "_review", "candidates.json");
  const shortlistFile = path.join(root, "assets", "history", "_review", "shortlist.json");
  for (const [label, file] of [["candidate batch", candidateFile], ["shortlist", shortlistFile]]) {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`Build-1 qualification review import ${label} is missing`);
  }
  const sheet = JSON.parse(fs.readFileSync(candidateFile, "utf8"));
  const shortlist = JSON.parse(fs.readFileSync(shortlistFile, "utf8"));
  return importBuild1QualificationFixtureReviewResponsesFromBindings({
    root, context, sheet, shortlist,
    candidateFileSha256: sha256File(candidateFile), shortlistFileSha256: sha256File(shortlistFile),
    worklist, reviewerResponses,
  });
}

function currentCorpusEvidence(root, asset) {
  // Generated source documents are hash-bound inputs, but generation alone is not an independent
  // visual review. They therefore need a separately committed semantic-review envelope before this
  // S15 adapter may judge them; knowing what the generator intended is not evidence of what pixels
  // actually show.
  const index = currentHeadJson(root, "assets/fixtures/corpus/index.json");
  const indexed = (index?.assets || []).find(row => row.fixtureId === asset.id &&
    lower(row.contentHash).replace(/^sha256:/, "") === lower(asset.sha256));
  if (indexed?.semanticVerification?.depicts === true && clean(indexed.semanticVerification.observed)) {
    return indexed.semanticVerification;
  }
  const audit = currentHeadJson(root, "build/fixtures/corpus_semantic_audit.json");
  const row = (audit?.assets || []).find(entry => entry.fixtureId === asset.id && entry.depicts === true &&
    lower(entry.contentHash).replace(/^sha256:/, "") === lower(asset.sha256) && clean(entry.observed));
  return row || null;
}

function currentNegativeEvidence(semantic, exclusions) {
  const rows = Array.isArray(semantic?.mustAvoidEvidence) ? semantic.mustAvoidEvidence : [];
  return exclusions.map(exclusion => {
    const row = rows.find(entry => entry?.exclusion === exclusion && entry?.verifiedAbsent === true && clean(entry?.evidence).length >= 12);
    return row ? { exclusion, verifiedAbsent: true, evidence: clean(row.evidence) } : null;
  });
}

function currentScorecard(semantic, {isVideo = false} = {}) {
  const source = semantic?.reviewScorecard;
  if (!source || typeof source !== "object" || Array.isArray(source)) return null;
  const dimensions = ["semantic", ...(isVideo ? ["action"] : []), "tone", "audienceFit", "editability", "quality"];
  const result = {};
  for (const dimension of dimensions) {
    const value = Number(source[dimension]);
    if (!Number.isFinite(value) || value < 0 || value > 10) return null;
    result[dimension] = value;
  }
  return result;
}

function requirementEvidence({requirement, asset, semantic, context, candidate}) {
  const text = lower(requirement);
  const observed = `${asset.subject || ""} ${semantic?.observed || ""}`;
  const subjectCoverage = overlap(requirement, observed);
  if (text.includes("truthful ") && text.includes(" context connected to this beat")) {
    return {supported: true, evidence: `Exact seeded ${context.context}/${context.profile} qualification identity binds this synthetic beat; the verdict makes no real-world claim.`};
  }
  if (text.includes("clear editable 16:9 framing")) {
    const width = Number(candidate.width || asset.width || 0), height = Number(candidate.height || asset.height || 0);
    const landscapeEditable = width >= 1200 && height >= 700 && width / Math.max(height, 1) >= 1.25;
    return landscapeEditable
      ? {supported: true, evidence: `Hash-bound fixture geometry is ${width}x${height}, a landscape frame with sufficient pixels for the synthetic 16:9 edit test.`}
      : {supported: false, evidence: `Hash-bound fixture geometry is ${width}x${height}; safe 16:9 editability is not established, so this requirement is not credited.`};
  }
  if (text.includes("genuine attributable evidence artifact")) {
    const generatedDoc = asset.source === FIXTURE_PROVIDER_ID && String(asset.sourceUrl || "").startsWith("fixture://build1-qualification/");
    return generatedDoc
      ? {supported: true, evidence: `This exact CC0 source-document hash was generated from the seeded synthetic scenario and is attributable only as qualification evidence.`}
      : {supported: false, evidence: "This frozen media row is not the repository-authored qualification source-document class required by this beat."};
  }
  if (text.includes("legible evidence or unmistakable source identity")) {
    const generatedDoc = asset.source === FIXTURE_PROVIDER_ID && Number(asset.width) >= 1200 && Number(asset.height) >= 700;
    return generatedDoc
      ? {supported: true, evidence: `The deterministic source document is ${asset.width}x${asset.height} and embeds its synthetic qualification/source identity in the generated artifact.`}
      : {supported: false, evidence: "The current fixture evidence does not establish the document-legibility/source-identity requirement."};
  }
  return subjectCoverage >= 0.45 && semantic?.depicts === true
    ? {supported: true, evidence: `Hash-matched fixture semantic evidence observes: ${clean(semantic.observed).slice(0, 220)}.`}
    : {supported: false, evidence: `Current hash-bound semantic evidence does not substantiate this requirement; observed content: ${clean(semantic?.observed || "unverified").slice(0, 180)}.`};
}

export function resolveBuild1QualificationFixtureReviewContext({root = process.cwd(), env = process.env, episode = "", sheetEpisode = ""} = {}) {
  const context = resolveQualificationPreflightContext({root, env});
  if (!context) return null;
  const expected = String(context.canonicalEpisode || "").toUpperCase();
  if (expected !== String(episode || "").toUpperCase() || expected !== String(sheetEpisode || "").toUpperCase()) {
    throw new Error("Build-1 fixture review episode identity does not match the exact seeded qualification context");
  }
  if (context.providerRoute !== FIXTURE_PROVIDER_ID) throw new Error("Build-1 fixture review requires the fixture-local qualification route");
  return context;
}

// Supervisor-side admission for the same seeded S15 contract. This is deliberately not a
// transmission authority: it only says the current package may execute because every candidate
// review is resolved by the local fixture oracle below. Candidate/source/artifact checks remain
// inside build1QualificationFixtureReview immediately before any verdict is produced.
export function build1QualificationFixtureReviewNoEgressEligibility({root = process.cwd(), env = process.env, episode = ""} = {}) {
  try {
    const context = resolveBuild1QualificationFixtureReviewContext({root, env, episode, sheetEpisode: episode});
    if (!context) return {eligible: false, mode: null, reasonCode: "QUALIFICATION_FIXTURE_REVIEW_INACTIVE"};
    return {
      eligible: true,
      mode: "qualification-fixture-local",
      providerRoute: context.providerRoute,
      campaignId: context.campaignId,
      campaignEpisodeId: context.episodeId,
      canonicalEpisode: context.canonicalEpisode,
      networkAllowed: false,
      providerCalls: 0,
      reasonCode: null,
    };
  } catch (error) {
    return {eligible: false, mode: null, reasonCode: "QUALIFICATION_FIXTURE_REVIEW_IDENTITY_INVALID", error: error.message};
  }
}

/**
 * Produce a deterministic S15 judgment only for the exact seeded Build-1 qualification root.
 * This does not grant transmission authority and never opens a provider. The caller feeds the
 * returned parsed verdict through the ordinary S15 normalization, solver, ledger and independent
 * verifier. Missing semantic/temporal fixture evidence fails the candidate rather than inventing it.
 */
export function build1QualificationFixtureReview({
  root = process.cwd(), env = process.env, episode = "", sheetEpisode = "", record = {}, candidate = {},
  resolvedArtifact = "", contentSha256 = "",
} = {}) {
  const context = resolveBuild1QualificationFixtureReviewContext({root, env, episode, sheetEpisode});
  if (!context) return null;
  const binding = resolveQualificationFixtureCandidateBinding({root, context, candidate});
  const asset = binding.asset;
  const sourceHash = binding.sourceSha256;
  const evidence = binding.evidence;
  const actualResolved = path.resolve(resolvedArtifact || "");
  if (!fs.existsSync(actualResolved) || sha256File(actualResolved) !== lower(contentSha256)) throw new Error("Build-1 fixture review resolved review artifact hash is stale");

  const carried = loadBuild1QualificationFixtureReviewEvidence({
    root, context, record, candidate, sourceSha256: sourceHash, reviewArtifactSha256: lower(evidence.artifactSha256),
  });
  if (carried) {
    const parsed = JSON.parse(JSON.stringify(carried.selection));
    return {
      ok: true,
      parsed,
      result: {
        authoredBy: {
          ...carried.authoredBy,
          syntheticQualification: true,
          qualificationEvidenceReplay: true,
          campaignId: context.campaignId,
          campaignEpisodeId: context.episodeId,
          canonicalEpisode: context.canonicalEpisode,
          evidencePack: carried.evidencePack,
          recordSha256: carried.recordSha256,
          reviewContractSha256: carried.reviewContractSha256,
        },
        costUsd: 0,
        cacheHit: "qualification-committed-review-evidence",
        rawResponseHash: crypto.createHash("sha256").update(JSON.stringify(parsed)).digest("hex"),
      },
    };
  }

  const assetCarried = loadBuild1QualificationFixtureReviewAssetEvidence({
    root, context, record, candidate, sourceSha256: sourceHash, reviewArtifactSha256: lower(evidence.artifactSha256),
  });
  const semantic = assetCarried?.semantic || currentCorpusEvidence(root, asset);
  const mustShow = Array.isArray(record.mustShow) ? record.mustShow : [];
  const support = mustShow.map(requirement => requirementEvidence({requirement, asset, semantic, context, candidate}));
  const allShowSupported = support.length > 0 && support.every(row => row.supported);
  const primaryOverlap = overlap(mustShow[0] || asset.subject, `${asset.subject || ""} ${semantic?.observed || ""}`);
  const semanticVerified = semantic?.depicts === true && allShowSupported && primaryOverlap >= 0.45;
  const mustAvoid = Array.isArray(record.mustAvoid) ? record.mustAvoid : [];
  const negativeEvidence = currentNegativeEvidence(semantic, mustAvoid);
  if (mustAvoid.length && negativeEvidence.some(row => !row)) {
    return {
      ok: false,
      errorClass: "qualification-negative-evidence-missing",
      retryable: false,
      error: `hash-bound fixture ${asset.id} has no explicit semantic absence evidence for every mustAvoid exclusion; refusing to fabricate negative S15 evidence`,
    };
  }
  const isVideo = candidate.mediaType === "video";
  const scorecard = currentScorecard(semantic, {isVideo});
  if (!scorecard) {
    return {
      ok: false,
      errorClass: "qualification-semantic-evidence-incomplete",
      retryable: false,
      error: `hash-bound fixture ${asset.id} has no complete current-HEAD semantic review scorecard; refusing to synthesize reviewer scores from metadata or hashes`,
    };
  }
  const action = effectiveActionRequirement(record);
  const actionRequired = isVideo && action?.mode !== "contextual";
  let actionVisibleFrom = null, actionVisibleUntil = null;
  let hasCameraMotion = null;
  if (isVideo) {
    if (typeof semantic?.hasCameraMotion !== "boolean") {
      return {
        ok: false,
        errorClass: "qualification-temporal-evidence-missing",
        retryable: false,
        error: `hash-bound fixture ${asset.id} has no observed camera-motion evidence; refusing to fabricate contextual video metadata`,
      };
    }
    hasCameraMotion = semantic.hasCameraMotion;
  }
  if (actionRequired) {
    const from = Number(semantic?.actionVisibleFrom), until = Number(semantic?.actionVisibleUntil), duration = Number(candidate.duration || asset.durationSec || 0);
    if (!Number.isFinite(from) || !Number.isFinite(until) || until <= from || from < 0 || (duration > 0 && until > duration + 0.25)) {
      return {
        ok: false,
        errorClass: "qualification-temporal-evidence-missing",
        retryable: false,
        error: `hash-bound fixture ${asset.id} has no independently reviewed qualification action window; refusing to fabricate temporal S15 evidence`,
      };
    }
    actionVisibleFrom = from;
    actionVisibleUntil = until;
  }
  const parsed = {
    verifiedContent: semanticVerified
      ? `Exact hash-bound synthetic fixture evidence observes ${clean(semantic.observed)}. This is qualification media, not production reporting.`
      : `Exact fixture bytes were reviewed against current committed semantic evidence, but the complete declared must-show contract was not established for this candidate.`,
    scorecard,
    reason: semanticVerified
      ? `The exact fixture hash is semantically verified for the declared subject and its seeded qualification context; scoring remains synthetic integration evidence only.`
      : `The local qualification reviewer fails this candidate below the semantic floor because current hash-bound evidence does not establish every required visual fact.`,
    mustShowEvidence: mustShow.map((requirement, index) => ({requirement, evidence: support[index]?.evidence || "No current hash-bound fixture evidence establishes this requirement."})),
    mustAvoidEvidence: negativeEvidence,
    ...(candidate.mediaType === "video" ? {actionVisibleFrom, actionVisibleUntil, hasCameraMotion} : {}),
    ...(candidate.relevanceWarning ? {relevanceOverride: `Current hash-bound fixture semantic evidence independently verifies the declared subject despite weak lexical query coverage for candidate ${candidate.id}.`} : {}),
  };
  return {
    ok: true,
    parsed,
    result: {
      authoredBy: {
        ...(assetCarried?.authoredBy || {provider: FIXTURE_PROVIDER_ID, model: BUILD1_FIXTURE_REVIEW_MODEL}),
        syntheticQualification: true,
        qualificationEvidenceReplay: Boolean(assetCarried),
        campaignId: context.campaignId,
        campaignEpisodeId: context.episodeId,
        canonicalEpisode: context.canonicalEpisode,
        ...(assetCarried ? {evidencePack: assetCarried.evidencePack, reviewContractSha256: assetCarried.reviewContractSha256, sourceAllocationId: assetCarried.sourceAllocationId} : {}),
      },
      costUsd: 0,
      cacheHit: assetCarried ? "qualification-committed-review-evidence-asset-reuse" : "qualification-fixture-local",
      rawResponseHash: crypto.createHash("sha256").update(JSON.stringify(parsed)).digest("hex"),
    },
  };
}
