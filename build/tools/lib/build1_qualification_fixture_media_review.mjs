import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

import { resolveQualificationPreflightContext } from "../build1_qualification_campaign.mjs";
import { FIXTURE_PROVIDER_ID, SYNTHETIC_MARKER } from "./fixture_episode.mjs";
import { effectiveActionRequirement } from "./action_intent.mjs";

export const BUILD1_FIXTURE_REVIEW_MODEL = "deterministic-synthetic-fixture-media-review-v1";

const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const norm = value => String(value || "").replaceAll("\\", "/");
const clean = value => String(value || "").trim();
const lower = value => clean(value).toLowerCase();
const HASH = /^[a-f0-9]{64}$/i;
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
  if (candidate.provider !== FIXTURE_PROVIDER_ID) {
    throw new Error(`Build-1 fixture review refuses non-${FIXTURE_PROVIDER_ID} candidate ${candidate.id || "(unknown)"}`);
  }
  if (!clean(candidate.providerId) || candidate.id !== `${FIXTURE_PROVIDER_ID}:${candidate.providerId}`) {
    throw new Error("Build-1 fixture review candidate identity is malformed");
  }
  const fixtureManifestFile = path.join(root, "build", "fixtures", `${context.canonicalEpisode}_manifest.json`);
  const fixtureManifest = JSON.parse(fs.readFileSync(fixtureManifestFile, "utf8"));
  const historyFile = path.resolve(root, fixtureManifest.mediaDir, "history_manifest.json");
  const history = JSON.parse(fs.readFileSync(historyFile, "utf8"));
  if (history.synthetic !== SYNTHETIC_MARKER || history.syntheticEpisode !== context.canonicalEpisode || history.episode !== context.canonicalEpisode) {
    throw new Error("Build-1 fixture review history manifest is not the exact synthetic qualification episode");
  }
  const matches = (history.assets || []).filter(row => row.id === candidate.providerId);
  if (matches.length !== 1) throw new Error("Build-1 fixture review candidate is not uniquely bound to the fixture history manifest");
  const asset = matches[0];
  if (asset.mediaType !== candidate.mediaType || !HASH.test(String(asset.sha256 || ""))) throw new Error("Build-1 fixture review media identity does not match the fixture history manifest");
  const fixtureDir = path.resolve(root, fixtureManifest.mediaDir);
  const sourceFile = realContained(fixtureDir, path.resolve(root, asset.file), "source asset");
  const candidateSource = realContained(fixtureDir, path.resolve(candidate.downloadUrl || candidate.previewUrl || ""), "candidate source path");
  if (sourceFile !== candidateSource) throw new Error("Build-1 fixture review candidate source path does not match its fixture manifest row");
  const sourceHash = sha256File(sourceFile);
  if (sourceHash !== lower(asset.sha256)) throw new Error("Build-1 fixture review source bytes changed from the fixture manifest hash");
  const evidence = candidate.reviewEvidence || {};
  if (!HASH.test(String(evidence.artifactSha256 || "")) || !HASH.test(String(evidence.sourceSha256 || "")) || lower(evidence.sourceSha256) !== sourceHash) {
    throw new Error("Build-1 fixture review candidate lacks current hash-bound review/source evidence");
  }
  if (evidence.mediaSha256 && lower(evidence.mediaSha256) !== sourceHash) throw new Error("Build-1 fixture review materialized media hash differs from the fixture source hash");
  const actualResolved = path.resolve(resolvedArtifact || "");
  if (!fs.existsSync(actualResolved) || sha256File(actualResolved) !== lower(contentSha256)) throw new Error("Build-1 fixture review resolved review artifact hash is stale");
  const reviewArtifactRelative = candidate.localStrip || candidate.localWaveform || candidate.localPreview || "";
  if (reviewArtifactRelative) {
    const reviewArtifact = realContained(root, path.resolve(root, reviewArtifactRelative), "review artifact");
    if (sha256File(reviewArtifact) !== lower(evidence.artifactSha256)) throw new Error("Build-1 fixture review artifact bytes changed after S14 materialization");
  } else if (lower(evidence.artifactSha256) !== lower(contentSha256)) {
    throw new Error("Build-1 fixture review has no current materialized artifact matching the review evidence hash");
  }

  const semantic = currentCorpusEvidence(root, asset);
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
        provider: FIXTURE_PROVIDER_ID,
        model: BUILD1_FIXTURE_REVIEW_MODEL,
        syntheticQualification: true,
        campaignId: context.campaignId,
        campaignEpisodeId: context.episodeId,
        canonicalEpisode: context.canonicalEpisode,
      },
      costUsd: 0,
      cacheHit: "qualification-fixture-local",
      rawResponseHash: crypto.createHash("sha256").update(JSON.stringify(parsed)).digest("hex"),
    },
  };
}
