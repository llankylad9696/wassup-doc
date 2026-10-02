#!/usr/bin/env node
// DETERMINISTIC MEDIA SHORTLIST PRODUCER (2026-08-07).
//
// WHY THIS EXISTS. shortlist.json was authored by hand, by an agent, on every run. That made it the
// earliest manual bridge in the pipeline -- earlier than build/data.mjs -- so no episode could ever
// complete unattended no matter what happened downstream. It was also actively wrong: a hand-written
// "top 2 by relevance per beat" collapsed 26 beats onto 11 distinct assets, with one asset the top
// pick for ten separate beats, which MAX_ASSET_REUSE (3) and MIN_REUSE_GAP (4) then refuse. The
// expensive semantic reviewer was being handed a shortlist that could not possibly satisfy the
// constraints it is judged against.
//
// WHAT THIS IS NOT. This is not the global sequence optimiser. It does not solve the whole-video
// assignment; it chooses which candidates are worth a review call, per beat, deterministically, and
// records why. The later optimiser can replace the selection policy without changing this contract.
//
// SEMANTIC RELEVANCE STAYS PRIMARY within the usable exposure budget. A candidate that has already
// reached MAX_ASSET_REUSE is not a useful review alternative for another beat, so saturated assets
// are deferred behind under-exposed semantic matches. This preserves relevance while preventing
// the same library asset from consuming every shortlist slot and forcing repeated S15 recovery.
import fs from "node:fs";
import path from "node:path";
import { requireStageContext } from "./lib/stage_context.mjs";
import { episodeFrom } from "./lib/stage_journal.mjs";
import { MAX_ASSET_REUSE, MIN_REUSE_GAP } from "./lib/review.mjs";
import { disqualify } from "./lib/candidate_eligibility.mjs";
import { ensureFreshRelevance, candidateRelevanceForRecord } from "./lib/relevance_derivation.mjs";
import { candidateBatchSemanticBinding, computeBatchHash } from "./lib/batch_hash.mjs";
import { createLocalCandidateAnalyzer } from "./lib/local_candidate_analysis.mjs";
import { GEMINI_EMBEDDING_MODEL, rankCandidates } from "./lib/gemini_embedding.mjs";
import {readJson as readSharedJson, writeJson as writeSharedJson} from "./lib/files.mjs";
import { FLOW_IDS, resolveMediaFlow } from "./lib/media_flow_identity.mjs";
import { prioritizedNarrativeBrollTopicPoolVideos, resolveVisualMixTargets } from "./lib/media_role_policy.mjs";
import { sealMissShortlistContract } from "./lib/miss_shortlist_contract.mjs";
import {poolSliceShortlistCandidateIds, resolvePoolStreamReviewDirectory} from "./lib/pool_slice_stream.mjs";

const ROOT = process.cwd();
const EPISODE = episodeFrom(ROOT, process.argv.find((a) => /^EP\d{3}$/i.test(a)) || process.env.EPISODE_ID || "");
const STREAM_POOL_SLICE = process.argv.includes("--pool-slice");
const STREAM_REVIEW_DIR = resolvePoolStreamReviewDirectory(ROOT, EPISODE);
if (STREAM_POOL_SLICE && !STREAM_REVIEW_DIR) throw new Error("pool slice indexing requires a sealed-slice review directory");
const REVIEW_DIR = STREAM_REVIEW_DIR || path.join(ROOT, "assets", "history", "_review");
requireStageContext(STREAM_POOL_SLICE ? "pool-s12-slice-index" : "media-shortlist");
const CANDIDATES = path.join(REVIEW_DIR, "candidates.json");
const SHORTLIST = path.join(REVIEW_DIR, "shortlist.json");
const POOL_INDEX = path.join(REVIEW_DIR, "pool_index.json");
const POOL_OVERFLOW = path.join(REVIEW_DIR, "pool_overflow.json");
const POOL_PLAN = path.join(ROOT, "build", "media_plan.json");
const LIBRARY_INVENTORY = path.join(STREAM_POOL_SLICE ? path.join(ROOT, "assets", "history", "_review") : REVIEW_DIR, "library_inventory.json");
const TRIAGE = path.join(REVIEW_DIR, "llm_triage.json");
const PLACEMENT = path.join(REVIEW_DIR, "placement_advisory.json");
const CANDIDATES_PER_BEAT = Number(process.env.SHORTLIST_PER_BEAT || 3);
const NO_EMBEDDING = process.argv.includes("--no-embedding");

// A failed global review writes a current-batch gap manifest.  On the next deterministic
// shortlist pass, widen only those named beats to the already-approved review ceiling.  This is
// deliberately downstream of candidate acquisition: it reuses the immutable 80-result pool and
// never invalidates S12 or asks a provider for more data.  Stale/foreign manifests are inert.
const REVIEW_CEILING = Number(process.env.REVIEW_FRONTIER_MAX_PER_BEAT || 6);
const currentBatchOnlyPreflight = (() => {
  try {
    const value = readSharedJson(path.join(ROOT, "build", "media_preflight_pass.json"));
    return value?.status === "PASS" && value?.coverageMode === "current-batch"
      && !(value.providers || []).some((provider) => provider?.liveProbe === true && provider?.status === "pass");
  } catch {
    return false;
  }
})();
const expansionNames = (() => {
  try {
    const value = readSharedJson(path.join(REVIEW_DIR, "shortlist_gaps.json"));
    if (value?.episode && String(value.episode).toUpperCase() !== String(EPISODE).toUpperCase()) return new Set();
    const current = fs.existsSync(CANDIDATES) ? readSharedJson(CANDIDATES) : null;
    if (!current?.batchHash || value?.batchHash !== current.batchHash) return new Set();
    return new Set((value.gaps || []).map((gap) => gap?.name).filter(Boolean));
  } catch {
    return new Set();
  }
})();

const rel = (p) => path.relative(ROOT, p).replace(/\\/g, "/");

// LOCAL DETERMINISTIC ANALYSIS (2026-08-23). When a candidate already has a local preview or
// materialized library byte, bind its exact content hash before the global reuse solver runs. Two
// provider IDs carrying the same local bytes must not masquerade as independent assets and make
// the whole-video reuse constraints look feasible when they are not. Remote/unmaterialized rows
// remain on their candidate ID and are never downloaded by S13 merely to compute a hint.
const {analysisFor: localAnalysisFor, assetKey: candidateAssetKey} = createLocalCandidateAnalyzer({root: ROOT});

// The deterministic disqualification rule now lives in lib/candidate_eligibility.mjs, shared with
// the adaptive review frontier -- both stages must refuse exactly the same candidates.

function eligibility(sheet) {
  const beats = [];
  for (const [name, record] of Object.entries(sheet.items || {})) {
    const eligible = [], rejected = [];
    for (const candidate of record.candidates || []) {
      const reason = disqualify(record, candidate);
      if (reason) rejected.push({ id: candidate.id, reason });
      else {
        const localAnalysis = localAnalysisFor(candidate);
        if (localAnalysis) candidate.localAnalysis = localAnalysis;
        eligible.push(candidate);
      }
    }
    eligible.sort((a, b) => candidateRelevanceForRecord(record, b) - candidateRelevanceForRecord(record, a)
      || (Number(a.embeddingRank || Number.MAX_SAFE_INTEGER) - Number(b.embeddingRank || Number.MAX_SAFE_INTEGER))
      || String(a.id).localeCompare(String(b.id)));
    beats.push({ name, record, eligible, rejected, order: beats.length });
  }
  return beats;
}

function embeddingText(record, candidate) {
  return [
    candidate?.title,
    candidate?.description,
    candidate?.query,
    candidate?.provider,
    record?.visualIntent,
    record?.intendedUse,
  ].filter(Boolean).join(" ");
}

/**
 * Embedding 2 is an advisory ranking lane, never a review lane. With no exact transmission
 * authorization this is a deterministic no-network fallback; when authorized for this exact
 * episode and candidate-ranking purpose it only supplies a tie-break order to S13.
 */
async function applyEmbeddingHints(sheet) {
  const byBeat = new Map();
  let embeddingRuns = 0;
  let fallbackRuns = 0;
  for (const [name, record] of Object.entries(sheet.items || {})) {
    const candidates = (record.candidates || []).filter(candidate => candidate?.id != null);
    if (candidates.length < 2) {
      byBeat.set(name, {status: "skipped", method: "insufficient-candidates", cacheHit: false});
      continue;
    }
    const result = await rankCandidates({
      root: ROOT,
      episode: EPISODE,
      query: [record.visualIntent, record.intendedUse, ...(record.queries || [])].filter(Boolean).join(" "),
      candidates: candidates.map(candidate => ({id: candidate.id, text: embeddingText(record, candidate)})),
      maxCandidates: 8,
    });
    const method = result.value?.method || "unavailable";
    const active = method === GEMINI_EMBEDDING_MODEL;
    if (active) embeddingRuns += 1;
    else fallbackRuns += 1;
    if (active) {
      const ranks = new Map((result.value.ranking || []).map(row => [String(row.id), row]));
      for (const candidate of candidates) {
        const row = ranks.get(String(candidate.id));
        if (row) {
          candidate.embeddingRank = Number(row.rank);
          candidate.embeddingScore = Number(row.score);
          candidate.embeddingMethod = method;
        }
      }
    }
    byBeat.set(name, {
      status: result.status,
      method,
      cacheHit: result.cache?.hit === true,
      authoritative: false,
      evidenceAdmission: false,
    });
  }
  return {byBeat, embeddingRuns, fallbackRuns};
}

// FEASIBILITY, NOT A GUESS. "More allocations than assets" does not imply the corpus is too small,
// because reuse is allowed. The only honest answer comes from asking whether a global assignment
// exists under the real constraints -- so ask, by search. 26 beats over a small pool is tiny; a
// deterministic backtracking search settles it exactly and needs no solver dependency.
function findAssignment(beats) {
  const assigned = new Map();          // beat index -> candidate
  const uses = new Map();              // exact local content identity (or candidate id) -> [beat indices]
  const ordered = [...beats].sort((a, b) => a.eligible.length - b.eligible.length || a.order - b.order);

  const conflictsFor = (candidate, beat) => {
    const assetKey = candidateAssetKey(candidate);
    const prior = uses.get(assetKey) || [];
    if (prior.length >= MAX_ASSET_REUSE) return `already used ${prior.length}x (MAX_ASSET_REUSE ${MAX_ASSET_REUSE})`;
    for (const other of prior) if (Math.abs(other - beat.order) < MIN_REUSE_GAP) return `within MIN_REUSE_GAP ${MIN_REUSE_GAP} of beat ${other}`;
    return null;
  };

  const blockers = new Map();
  const place = (depth) => {
    if (depth === ordered.length) return true;
    const beat = ordered[depth];
    const why = [];
    for (const candidate of beat.eligible) {
      const conflict = conflictsFor(candidate, beat);
      if (conflict) { why.push(`${candidate.id}: ${conflict}`); continue; }
      assigned.set(beat.order, candidate);
      const assetKey = candidateAssetKey(candidate);
      uses.set(assetKey, [...(uses.get(assetKey) || []), beat.order]);
      if (place(depth + 1)) return true;
      uses.set(assetKey, (uses.get(assetKey) || []).filter((b) => b !== beat.order));
      assigned.delete(beat.order);
    }
    if (!beat.eligible.length) why.push("no eligible candidate at all");
    blockers.set(beat.name, why);
    return false;
  };

  const ok = place(0);
  return { feasible: ok, assignment: assigned, blockers };
}

function shortlistFor(beats, backbone, embeddingByBeat = new Map(), {prioritizeTopicPoolVideos = false} = {}) {
  const exposure = new Map();
  const out = {};
  const detail = {};
  for (const beat of beats) {
    const expandedForGap = expansionNames.has(beat.name);
    // Current-batch preflight authorizes reuse of already-materialized/local bytes, not a new
    // remote download.  Prefer library matches and existing local previews for a gap expansion;
    // if none exist, retain the ordinary shortlist and let the normal provider-coverage route
    // make a fresh acquisition decision later.
    const localExpansion = expandedForGap && currentBatchOnlyPreflight
      ? beat.eligible.filter((candidate) => candidate.provider === "library" || candidate.libraryMatch || candidate.localPreview)
      : [];
    const shortlistEligible = localExpansion.length ? localExpansion : beat.eligible;
    const topicPoolVideos = prioritizeTopicPoolVideos
      ? prioritizedNarrativeBrollTopicPoolVideos(shortlistEligible, {topVideoCount: 3})
      : [];
    const topicPoolPriority = new Map(topicPoolVideos.map((candidate, index) => [String(candidate.id), index]));
    const width = expandedForGap || topicPoolVideos.length
      ? Math.max(CANDIDATES_PER_BEAT, REVIEW_CEILING)
      : CANDIDATES_PER_BEAT;
    // RELEVANCE IS STRICTLY PRIMARY, DIVERSITY IS ONLY A TIEBREAK. A subtractive score was tried
    // first and was wrong in the exact case that matters: with min(relevance, exposure*N) the
    // penalty is zero for every zero-relevance candidate, so the assets with no keyword match --
    // the ones most in need of spreading -- were the only ones never spread.
    const ranked = [...shortlistEligible].map((candidate) => ({
      candidate,
      relevance: candidateRelevanceForRecord(beat.record, candidate),
        priorExposure: exposure.get(candidateAssetKey(candidate)) || 0,
    })).sort((a, b) => b.relevance - a.relevance
      || a.priorExposure - b.priorExposure
      || String(a.candidate.id).localeCompare(String(b.candidate.id)));

    // Keep relevance primary among usable alternatives, but do not spend review slots on an
    // asset that can no longer participate in the downstream whole-video assignment. The
    // feasible backbone remains explicitly reserved below, so this only changes the comparative
    // alternatives shown to the independent reviewer.
    const rankedForShortlist = [...ranked].sort((a, b) => {
      const aTopic = topicPoolPriority.has(String(a.candidate.id));
      const bTopic = topicPoolPriority.has(String(b.candidate.id));
      return Number(!aTopic) - Number(!bTopic)
        || (aTopic && bTopic
          ? Number(a.priorExposure >= MAX_ASSET_REUSE) - Number(b.priorExposure >= MAX_ASSET_REUSE)
            || a.priorExposure - b.priorExposure
            || topicPoolPriority.get(String(a.candidate.id)) - topicPoolPriority.get(String(b.candidate.id))
          : 0)
        || Number(a.priorExposure >= MAX_ASSET_REUSE) - Number(b.priorExposure >= MAX_ASSET_REUSE)
        || b.relevance - a.relevance
        || a.priorExposure - b.priorExposure
        || String(a.candidate.id).localeCompare(String(b.candidate.id));
    });

    // FEASIBLE BACKBONE (2026-08-07). Choosing the top N independently per beat is structurally
    // unable to respect MAX_ASSET_REUSE and MIN_REUSE_GAP, because those are WHOLE-VIDEO
    // constraints, and it failed in exactly that way: a globally feasible assignment provably
    // existed, but the single asset that dominated keyword relevance took 12 of 26 shortlists, so
    // the candidates forming the feasible path were never shown to the reviewer at all. The corpus
    // was fine. The shortlist hid the answer.
    //
    // The fix is deliberately narrow: reserve ONE slot per beat for that beat's candidate in a
    // proven-feasible global assignment, so a valid path always survives into review. It does NOT
    // pre-decide the edit. The backbone candidate is not promoted to rank 1 and gets no scoring
    // advantage; it is only guaranteed to be present. Which candidate actually wins remains the
    // reviewer's judgement, and the whole-video choice among reviewed-valid candidates belongs to
    // the global selection stage downstream, not here.
    const chosen = [];
    const add = (entry, role) => {
      if (!entry || chosen.some((c) => c.candidate.id === entry.candidate.id)) return;
      chosen.push({ ...entry, role });
    };
    const backboneCandidate = backbone.get(beat.order);
    const backboneEntry = backboneCandidate ? ranked.find((r) => r.candidate.id === backboneCandidate.id) : null;
    // Strongest first, holding one slot back so the backbone never displaces the best candidate.
    for (const entry of rankedForShortlist) {
      if (chosen.length >= width - (backboneEntry ? 1 : 0)) break;
      add(entry, "strongest");
    }
    add(backboneEntry, "feasible-backbone");
    for (const entry of rankedForShortlist) {
      if (chosen.length >= width) break;
      add(entry, "alternative");
    }

    out[beat.name] = chosen.map((c) => c.candidate.id);
    detail[beat.name] = {
      mediaType: beat.record.mediaType,
      embeddingRanking: embeddingByBeat.get(beat.name) || {status: "not-run", method: "none", cacheHit: false},
      expandedForGap,
      movingFootageBelowTarget: topicPoolVideos.length > 0,
      topicPoolReviewPriority: topicPoolVideos.map(candidate => candidate.id),
      localOnlyExpansion: expandedForGap && localExpansion.length > 0,
      backboneCandidateId: backboneCandidate?.id || null,
      candidates: chosen.map((c) => ({
        assetId: c.candidate.id,
        localContentHash: c.candidate.localAnalysis?.contentHash || null,
        localAnalysis: c.candidate.localAnalysis ? "byte-identity" : "not-materialized",
        relevance: c.relevance,
        embeddingRank: c.candidate.embeddingRank || null,
        embeddingScore: Number.isFinite(c.candidate.embeddingScore) ? c.candidate.embeddingScore : null,
        priorExposure: c.priorExposure,
        role: c.role,
        reason: c.role === "feasible-backbone"
          ? "carries a globally feasible assignment through review -- reuse and gap are whole-video constraints that per-beat ranking cannot satisfy"
          : c.relevance > 0
            ? (c.priorExposure ? "subject match, already exposed elsewhere this episode" : "strong subject match")
            : "no keyword subject match; included as a comparative alternative so the beat is not judged against a single candidate",
      })),
      disqualified: beat.rejected,
    };
    for (const c of chosen) {
      const assetKey = candidateAssetKey(c.candidate);
      exposure.set(assetKey, (exposure.get(assetKey) || 0) + 1);
    }
  }
  return { shortlist: out, detail, exposure };
}

async function main() {
  if (!fs.existsSync(CANDIDATES)) throw new Error(`no candidate sheet at ${rel(CANDIDATES)} -- run the candidates stage first.`);
  const candidateSource = readSharedJson(CANDIDATES);
  const sheet = structuredClone(candidateSource);
  if (sheet.batchHash !== computeBatchHash(sheet)) throw new Error("candidates.json immutable batchHash is stale or tampered; rerun the canonical S12 producer");
  const sealedBatchHash = sheet.batchHash;
  const plan = fs.existsSync(POOL_PLAN) ? readSharedJson(POOL_PLAN) : null;
  const planFlowId = plan?.flowId;
  const candidateFlowId = sheet.flowId;
  if (planFlowId === FLOW_IDS.POOL_FIRST || candidateFlowId === FLOW_IDS.POOL_FIRST) {
    if (planFlowId !== FLOW_IDS.POOL_FIRST || candidateFlowId !== FLOW_IDS.POOL_FIRST) throw new Error("mixed-flow S09 plan and S12 candidate artifacts are refused");
    const selection = resolveMediaFlow({requestedFlowId: FLOW_IDS.POOL_FIRST});
    if (!selection.ok) throw Object.assign(new Error(selection.reason.message), {code: selection.code, reason: selection.reason});
    if (!fs.existsSync(LIBRARY_INVENTORY)) throw new Error("pool-first S13 requires current metadata-only S10 library inventory");
    const inventory = readSharedJson(LIBRARY_INVENTORY);
    const triage = fs.existsSync(TRIAGE) ? readSharedJson(TRIAGE) : null;
    const placementAdvisory = fs.existsSync(PLACEMENT) ? readSharedJson(PLACEMENT) : null;
    const profilePath = path.join(ROOT, "build", "intelligence", "channel_profile.json");
    const profile = fs.existsSync(profilePath) ? readSharedJson(profilePath) : null;
    const {buildPoolIndex, buildPoolOverflowArtifact, buildPoolShortlist, computePoolShortlistSha256, discardAcceptedPoolCheckpoint} = await import("./lib/pool_index.mjs");
    const built = buildPoolIndex({
      batch: sheet,
      plan,
      libraryIndexSha256: inventory.metadataLibraryIndexSha256,
      channelId: profile?.channel_id || profile?.channelId,
      strategyId: plan.domainStrategy || plan.strategyId,
      triage,
      placementAdvisory,
    });
    const shortlist = buildPoolShortlist({index: built.index, plan, placementAdvisory: built.placementAdvisory, maxPerSlot: CANDIDATES_PER_BEAT});
    if (STREAM_POOL_SLICE) {
      // A sealed provider/pass slice is only a reviewable subset of the final plan. Keep its
      // scratch shortlist scoped to allocations that actually have candidates in this slice;
      // canonical S13 still rebuilds the complete deterministic shortlist after S12 publishes.
      const nameByAllocation = new Map(Object.entries(sheet.items || {}).map(([name, record]) => [String(record.allocationId || ""), name]));
      const scopedItems = Object.entries(shortlist.items || {}).flatMap(([allocationId, rows]) => {
        const name = nameByAllocation.get(String(allocationId));
        if (!name || !Array.isArray(rows) || !rows.length) return [];
        // buildPoolShortlist retains pool provenance as rich rows, while S14's --strips
        // consumer contract is a list of candidate IDs. The canonical S13 rebuilds this
        // artifact after S12; the slice scratch shortlist must honor that same S14 contract.
        const ids = poolSliceShortlistCandidateIds(rows, allocationId);
        return [[name, ids]];
      });
      const scopedNames = new Set(scopedItems.map(([name]) => name));
      shortlist.items = Object.fromEntries(scopedItems);
      shortlist.reasoning = Object.fromEntries(Object.entries(shortlist.reasoning || {}).flatMap(([allocationId, rows]) => {
        const name = nameByAllocation.get(String(allocationId));
        return name && scopedNames.has(name) ? [[name, rows]] : [];
      }));
      const allocationIds = new Set([...nameByAllocation.keys()]);
      shortlist.gaps = (shortlist.gaps || []).filter(row => allocationIds.has(String(row?.allocationId || "")));
      delete shortlist.shortlistHash;
      shortlist.shortlistHash = computePoolShortlistSha256(shortlist);
    }
    const acceptedShortlist = sealMissShortlistContract(shortlist, candidateSource);
    writeSharedJson(POOL_INDEX, built.index);
    writeSharedJson(POOL_OVERFLOW, buildPoolOverflowArtifact(built.index));
    writeSharedJson(SHORTLIST, acceptedShortlist);
    if (!STREAM_POOL_SLICE) discardAcceptedPoolCheckpoint({root: ROOT, batch: candidateSource, index: built.index, shortlist: acceptedShortlist});
    console.log(`${EPISODE}: pool index ${built.poolIndexSha256}, ${built.index.slices.length} slice(s), ${built.index.overflowGaps.length} overflow gap(s)`);
    console.log(`wrote ${rel(SHORTLIST)}: ${Object.keys(shortlist.items).length} slots, at most ${shortlist.maxCandidatesPerSlot} candidates each; descriptive tags mayAccept=false`);
    return;
  }
  if (planFlowId !== undefined && planFlowId !== FLOW_IDS.LEGACY || candidateFlowId !== undefined && candidateFlowId !== FLOW_IDS.LEGACY) {
    const requested = planFlowId ?? candidateFlowId;
    const selection = resolveMediaFlow({requestedFlowId: requested});
    throw Object.assign(new Error(selection.ok ? "mixed-flow S09 plan and S12 candidate artifacts are refused" : selection.reason.message), {code: selection.code || "MIXED_FLOW_ARTIFACTS"});
  }
  // FRESH RELEVANCE BEFORE ANYTHING RANKS ON IT (2026-08-08). relevanceScore is frozen into
  // candidates.json at fetch time and deliberately excluded from batchHash, so a corrected relevance
  // ALGORITHM leaves the stored numbers untouched and this ranking would silently use the old ones.
  // Proven live: the exact-token fix moved the ranked top three on 8 of 26 beats. Refreshing here,
  // in the stage that consumes the score, is what makes the guarantee automatic instead of
  // depending on an operator running materialization first.
  // S13 owns shortlist.json, not the S12 candidate sheet. Persisting these derived fields here
  // changes candidates.json's file hash after S12 completed, which correctly makes the recovery
  // resolver mark S12 stale and causes an unnecessary candidate-stage replay. Derive on the
  // in-memory copy only; S12 persists the current derivation whenever it genuinely produces a
  // candidate batch, while S13 remains a pure downstream consumer.
  const freshness = ensureFreshRelevance(sheet);
  if (freshness.refreshed) console.log(`relevance derivation ${freshness.version}: refreshed ${freshness.changed} in-memory score(s) before ranking (S12 candidates.json left unchanged)`);
  const embedding = process.argv.includes("--feasibility") || NO_EMBEDDING
    ? {byBeat: new Map(), embeddingRuns: 0, fallbackRuns: 0}
    : await applyEmbeddingHints(sheet);
  const beats = eligibility(sheet);
  const { feasible, assignment, blockers } = findAssignment(beats);

  const noEligible = beats.filter((b) => !b.eligible.length);
  console.log(`${EPISODE}: ${beats.length} beats, ${new Set(beats.flatMap((b) => b.eligible.map((c) => c.id))).size} distinct eligible assets`);
  console.log(`feasible global assignment under MAX_ASSET_REUSE ${MAX_ASSET_REUSE} / MIN_REUSE_GAP ${MIN_REUSE_GAP}: ${feasible ? "YES" : "NO"}`);
  if (noEligible.length) {
    console.log(`beats with NO eligible candidate (${noEligible.length}):`);
    for (const b of noEligible) {
      const reasons = [...new Set(b.rejected.map((r) => r.reason.replace(/[\d.]+s/g, "Ns")))];
      console.log(`  ${b.name} [${b.record.mediaType}] -- ${reasons.join("; ") || "empty candidate pool"}`);
    }
  }
  if (!feasible) {
    console.log("minimum conflict evidence:");
    for (const [name, why] of blockers) console.log(`  ${name}: ${why.slice(0, 4).join(" | ") || "no eligible candidate"}`);
  }

  if (process.argv.includes("--feasibility")) {
    // CORPUS_INFEASIBLE and CORPUS_FEASIBLE_BUT_SHORTLISTER_FAILED demand different fixes -- one
    // needs media, the other needs better selection. Never conflate them.
    console.log(feasible ? "CORPUS_FEASIBLE" : "CORPUS_INFEASIBLE");
    return;
  }

  let movingFootageBelowTarget = true;
  try {
    const receipt = readSharedJson(path.join(REVIEW_DIR, "treatment_ladder_receipt.json"));
    const profilePath = path.join(ROOT, "build", "intelligence", "channel_profile.json");
    const profile = fs.existsSync(profilePath) ? readSharedJson(profilePath) : {};
    const policy = readSharedJson(path.join(ROOT, "build", "config", "media_review_policy.json"));
    const target = resolveVisualMixTargets(policy, profile).minimumMovingFootageShare;
    if (receipt.batchHash === sheet.batchHash && Number.isFinite(Number(receipt.visualMixAssessment?.shares?.footage)))
      movingFootageBelowTarget = Number(receipt.visualMixAssessment.shares.footage) < target;
  } catch { /* No current receipt means S13 keeps the topic-pool review rung in front. */ }
  const { shortlist, detail, exposure } = shortlistFor(beats, assignment, embedding.byBeat, {prioritizeTopicPoolVideos: movingFootageBelowTarget});
  if (computeBatchHash(sheet) !== sealedBatchHash) throw new Error("S13 changed an immutable S12 candidate field; shortlist was not written");
  const perBeat = Object.values(shortlist).map((v) => v.length);
  const repeated = [...exposure.entries()].sort((a, b) => b[1] - a[1])[0];
  const shortlistDoc = sealMissShortlistContract({
    batchHash: sheet.batchHash,
    candidateIdentityBinding: candidateBatchSemanticBinding(sheet),
    episode: EPISODE,
    producedBy: "author_media_shortlist.mjs",
    candidatesPerBeat: CANDIDATES_PER_BEAT,
    maxReservoirPerBeat: Math.max(CANDIDATES_PER_BEAT, ...Object.values(shortlist).map(ids => ids.length), 0),
    movingFootageBelowTarget,
    feasibleAssignmentExists: feasible,
    items: shortlist,
    reasoning: detail,
  }, candidateSource);
  fs.writeFileSync(SHORTLIST, `${JSON.stringify(shortlistDoc, null, 2)}\n`);
  console.log(`Embedding 2 advisory ranking: ${embedding.embeddingRuns} active beat(s), ${embedding.fallbackRuns} deterministic fallback/skipped beat(s); never authoritative`);
  console.log(`wrote ${rel(SHORTLIST)}: ${Object.keys(shortlist).length} beats, ${Math.min(...perBeat)}-${Math.max(...perBeat)} candidates each, ${exposure.size} distinct assets, max exposure ${repeated?.[1]}x (${repeated?.[0]})`);
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exitCode = 1;
});
