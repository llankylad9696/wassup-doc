// BOUNDED CONFLICT-DIRECTED REVIEW FRONTIER (2026-08-08).
//
// WHAT PROBLEM THIS SOLVES. Semantic review costs real money per candidate/beat pair, so the
// pipeline reviews a fixed K candidates per beat. That budget is a guess made BEFORE anything is
// known about the whole-video assignment, and it was proven wrong live: with K=3 the reviewed
// candidates for nine beats all collapsed onto three content identities, MAX_ASSET_REUSE refused the
// video, and seven perfectly eligible candidates per beat sat unreviewed in a candidate pool that
// had already been fetched and materialized. The corpus was fine. The review budget was in the
// wrong place. Raising K globally would fix it by paying for ~26 x 2 extra judgements, almost all
// of them on beats that were never in conflict.
//
// THE FIX. Keep K as the INITIAL budget, then let the solver's own contradiction say where more
// information is worth buying. Expand only the beats the assignment search genuinely dead-ended on,
// one candidate at a time, recompute, and stop the instant the graph goes feasible.
//
// WHAT THIS FILE IS NOT. It does not decide the edit and it does not judge media. It decides only
// what is worth paying to review next. The winner among reviewed candidates remains the global
// selector's call (lib/selection_graph.mjs), which alone enforces reuse and gap on content identity.
//
// UNREVIEWED IS NOT A PASS. A candidate nobody has judged is not an edge in the semantic-pass graph;
// it is a place review budget could be spent. Conflating those two would let an unjudged candidate
// into a finished video, which is the entire failure this pipeline's review stage exists to prevent.

/** Every state a candidate can be in with respect to the review frontier. Kept explicit rather than
 *  implied by the presence of a verdict, because "no verdict" has two very different meanings --
 *  never offered, and offered but deterministically unusable -- and only one of them is buyable. */
export const CANDIDATE_STATE = {
  REVIEWED_PASS: "REVIEWED_PASS",
  REVIEWED_FAIL: "REVIEWED_FAIL",
  REVIEW_ATTEMPTED_NO_VERDICT: "REVIEW_ATTEMPTED_NO_VERDICT",
  UNREVIEWED_ELIGIBLE: "UNREVIEWED_ELIGIBLE",
  // NOT THE SAME AS INELIGIBLE (2026-08-08). "No strip on disk" was classified as deterministic
  // ineligibility, which is circular: strips are only made for shortlisted candidates, so a
  // candidate outside the initial K could never be materialized, therefore never reviewed,
  // therefore permanently invisible to a frontier whose whole purpose is to look past the initial
  // K. Missing review material is a state to resolve, not a verdict on the candidate.
  UNMATERIALIZED_ELIGIBLE: "UNMATERIALIZED_ELIGIBLE",
  DETERMINISTICALLY_INELIGIBLE: "DETERMINISTICALLY_INELIGIBLE",
};

/** The states a review budget can actually be spent on. Both are "eligible and unjudged"; they
 *  differ only in whether the media has been fetched into review form yet. */
export const BUYABLE_STATES = new Set([CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, CANDIDATE_STATE.UNMATERIALIZED_ELIGIBLE]);

/** Outcomes of asking "can more review budget help?". Separated because they demand different human
 *  responses: expandable means keep going, exhausted means buy media, relevance-blocked means the
 *  lexical scorer is hiding candidates and that is a defect to diagnose -- never a licence to widen. */
export const FRONTIER_STATUS = {
  EXPANDABLE: "REVIEWED_FRONTIER_INFEASIBLE_BUT_EXPANDABLE",
  RELEVANCE_BLOCKED: "RELEVANCE_FILTER_BLOCKING_EXPANSION",
  EXHAUSTED: "REVIEW_FRONTIER_EXHAUSTED",
  BOUNDS_EXHAUSTED: "REVIEW_FRONTIER_BOUNDS_EXHAUSTED",
};

export const EXPANSION_REQUEST_STATE = Object.freeze({STALE:"STALE",CURRENT:"CURRENT",INVALID_CURRENT:"INVALID_CURRENT"});

// Exact sparse review runs must not turn untouched beats into semantic failures. They remain
// eligible for a later bounded work order outside the current review frontier.
export function sparseReviewScopeContains(name, {frontierOnly = false, reviewNames = []} = {}) {
  return !frontierOnly || new Set(reviewNames).has(name);
}

// Batch identity is checked first because a request for a superseded batch is inert: none of its
// pairs can be materialized. Episode/schema identity remains mandatory for an exact-current request,
// where accepting a blank or foreign episode could actually cross the production boundary.
export function classifyExpansionRequest({request,batchHash,episode}){
  if(!request||request.batchHash!==batchHash)return {state:EXPANSION_REQUEST_STATE.STALE};
  const requestEpisode=String(request.episode||"").toUpperCase(),batchEpisode=String(episode||"").toUpperCase();
  if(!requestEpisode||(batchEpisode&&requestEpisode!==batchEpisode))return {state:EXPANSION_REQUEST_STATE.INVALID_CURRENT,reason:`episode ${JSON.stringify(request?.episode??"")} does not match ${JSON.stringify(episode??"")}`};
  if(request.schemaVersion!==1||!Array.isArray(request.pairs))return {state:EXPANSION_REQUEST_STATE.INVALID_CURRENT,reason:"schemaVersion 1 with pairs[] is required"};
  return {state:EXPANSION_REQUEST_STATE.CURRENT};
}

// BOUNDS ARE NOT OPTIONAL. An unbounded expansion loop is an unbounded bill, and a search that keeps
// widening until something works is the same failure as a retry loop that keeps trying until the
// error goes away. Each bound is a separate question: how many times may we reconsider, how deep may
// any one beat go, and how much may a single run spend in total.
import fs from "node:fs";
import path from "node:path";
import * as nodeCrypto from "node:crypto";
import { effectiveActionRequirement } from "./action_intent.mjs";
import { MAX_ASSET_REUSE } from "./review.mjs";

// Owned by build/config/media_review_policy.json so every review-cost input sits in one policy file
// rather than as literals spread through reviewer code. Env vars still override for diagnosis.
const POLICY = (() => {
  const fallback = {initialReviewBudgetPerBeat: 3, maxExpansionRounds: 3, maxReviewedPerBeat: 6, maxNewJudgmentsPerRun: 12};
  try {
    const file = path.join(process.cwd(), "build", "config", "media_review_policy.json");
    const loaded = JSON.parse(fs.readFileSync(file, "utf8"));
    // Fail closed on a malformed value rather than silently reverting to an unbounded-feeling default.
    for (const key of Object.keys(fallback)) {
      const value = Number(loaded[key]);
      if (!Number.isFinite(value) || value < 1) throw new Error(`media_review_policy.json: ${key} must be a positive number, got ${JSON.stringify(loaded[key])}`);
    }
    return loaded;
  } catch (error) {
    if (error instanceof Error && /media_review_policy\.json:/.test(error.message)) throw error;
    return fallback;
  }
})();

// THE INITIAL REVIEW BUDGET IS NOT THE RESERVOIR WIDTH (2026-08-08).
//
// It used to be, by omission: llm_review_media.mjs scored every materialized shortlisted candidate
// before the solver had said anything, so "K" was whatever the shortlist happened to be. Measured on
// the accepted fixture run: 170 judgements across 26 beats (6.5/beat) with ZERO adaptive expansions.
// The frontier below cannot control spend when it sits downstream of a stage that has already bought
// everything the frontier could later expand into -- and the narrow-shortlist era only looked
// correct because cross-beat claiming was starving beats down to three candidates by accident.
//
// Four concepts, deliberately independent: the deterministic candidate pool, the review reservoir
// (shortlist), the ACTIVE semantic frontier, and the final selection. This value governs only the
// third.
export const INITIAL_REVIEW_BUDGET_PER_BEAT = Number(process.env.INITIAL_REVIEW_BUDGET || POLICY.initialReviewBudgetPerBeat);
export const MAX_EXPANSION_ROUNDS = Number(process.env.REVIEW_FRONTIER_MAX_ROUNDS || POLICY.maxExpansionRounds);
export const MAX_REVIEWED_PER_BEAT = Number(process.env.REVIEW_FRONTIER_MAX_PER_BEAT || POLICY.maxReviewedPerBeat);
export const MAX_NEW_JUDGMENTS = Number(process.env.REVIEW_FRONTIER_MAX_JUDGMENTS || POLICY.maxNewJudgmentsPerRun);
export const REVIEW_FRONTIER_INTENT_FILE = "review_frontier_intent.json";
export const REVIEW_FRONTIER_PENDING_INTENT_FILE = "review_frontier_pending_intent.json";
const REVIEW_FRONTIER_INTENT_KIND = "review-frontier-intent-journal-v1";
const REVIEW_FRONTIER_PENDING_INTENT_KIND = "review-frontier-pending-intent-v1";
const SHA256 = /^[a-f0-9]{64}$/i;
const stableIntent = value => {
  if (Array.isArray(value)) return value.map(stableIntent);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableIntent(value[key])]));
  return value;
};
const intentHash = value => nodeCrypto.createHash("sha256").update(JSON.stringify(stableIntent(value))).digest("hex");
const intentRowHash = row => { const {intentSha256: _ignored, ...rest} = row || {}; return intentHash(rest); };
const cleanIntent = value => String(value || "").trim();
const lowerIntent = value => cleanIntent(value).toLowerCase();
const normIntent = value => String(value || "").replaceAll("\\", "/");
export function validateReviewIntentJournalShape(journal, {allowMissing=true}={}) {
  if (journal == null) {
    if (allowMissing) return null;
    throw new Error("review intent journal is structurally invalid: expected an object");
  }
  if (typeof journal !== "object" || Array.isArray(journal) || journal.schemaVersion !== 1 || journal.kind !== REVIEW_FRONTIER_INTENT_KIND || !Array.isArray(journal.entries)) {
    throw new Error("review intent journal is structurally invalid: expected schemaVersion=1, kind=review-frontier-intent-journal-v1, entries=[]");
  }
  return journal;
}
export function readReviewIntentJournal(file) {
  if (!fs.existsSync(file)) return null;
  let journal;
  try { journal = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`review intent journal is unreadable: ${error.message}`); }
  return validateReviewIntentJournalShape(journal, {allowMissing:false});
}
export function validateReviewPendingIntentShape(pending, {allowMissing=true}={}) {
  if (pending == null) {
    if (allowMissing) return null;
    throw new Error("review pending intent is structurally invalid: expected an object");
  }
  if (typeof pending !== "object" || Array.isArray(pending) || pending.schemaVersion !== 1 || pending.kind !== REVIEW_FRONTIER_PENDING_INTENT_KIND || !Array.isArray(pending.entries)) {
    throw new Error("review pending intent is structurally invalid: expected schemaVersion=1, kind=review-frontier-pending-intent-v1, entries=[]");
  }
  return pending;
}
export function readReviewPendingIntent(file) {
  if (!fs.existsSync(file)) return null;
  let pending;
  try { pending = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`review pending intent is unreadable: ${error.message}`); }
  return validateReviewPendingIntentShape(pending, {allowMissing:false});
}
const recordIntentSnapshot = record => stableIntent({
  schemaVersion: 1,
  mediaType: cleanIntent(record?.mediaType).toLowerCase() || null,
  productionClass: cleanIntent(record?.productionClass) || null,
  visualIntent: cleanIntent(record?.visualIntent) || null,
  intendedUse: cleanIntent(record?.intendedUse) || null,
  narrativeContext: cleanIntent(record?.narrativeContext) || null,
  semanticRequirement: cleanIntent(record?.semanticRequirement) || null,
  mustShow: Array.isArray(record?.mustShow) ? record.mustShow.map(String) : [],
  mustAvoid: Array.isArray(record?.mustAvoid) ? record.mustAvoid.map(String) : [],
  actionRequirement: effectiveActionRequirement(record || {}) || null,
  tier: cleanIntent(record?.tier) || null,
  minWidth: Number.isFinite(Number(record?.minWidth)) ? Number(record.minWidth) : null,
  timelineStartSec: Number.isFinite(Number(record?.timelineStartSec)) ? Number(record.timelineStartSec) : null,
  timelineEndSec: Number.isFinite(Number(record?.timelineEndSec)) ? Number(record.timelineEndSec) : null,
});
const candidateIntentSnapshot = candidate => stableIntent({
  schemaVersion: 1,
  id: cleanIntent(candidate?.id) || null,
  provider: cleanIntent(candidate?.provider) || null,
  providerId: cleanIntent(candidate?.providerId) || null,
  mediaType: cleanIntent(candidate?.mediaType).toLowerCase() || null,
  title: cleanIntent(candidate?.title) || null,
  description: cleanIntent(candidate?.description) || null,
  query: cleanIntent(candidate?.query) || null,
  width: Number.isFinite(Number(candidate?.width)) ? Number(candidate.width) : null,
  height: Number.isFinite(Number(candidate?.height)) ? Number(candidate.height) : null,
  duration: Number.isFinite(Number(candidate?.duration)) ? Number(candidate.duration) : null,
  segment: candidate?.segment == null ? null : stableIntent(candidate.segment),
  license: cleanIntent(candidate?.license) || null,
  rawRights: cleanIntent(candidate?.rawRights) || null,
  rightsStatus: cleanIntent(candidate?.rightsStatus) || null,
  sourceUrl: cleanIntent(candidate?.sourceUrl || candidate?.recordUrl) || null,
  relevanceWarning: candidate?.relevanceWarning ? cleanIntent(candidate.relevanceWarning) || true : null,
});
export const reviewIntentRecordSha256 = record => intentHash(recordIntentSnapshot(record));
export const reviewIntentCandidateSha256 = candidate => intentHash(candidateIntentSnapshot(candidate));
const artifactRelativeForIntent = candidate => candidate?.mediaType === "video" ? cleanIntent(candidate?.localStrip) : candidate?.mediaType === "audio" ? cleanIntent(candidate?.localWaveform) : cleanIntent(candidate?.localPreview);
const fileSha256Intent = file => nodeCrypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
function boundIntentPair({root, sheet, allocationId, candidateId, requireMaterialized = true} = {}) {
  const record = sheet?.items?.[allocationId];
  if (!record) return {ok:false, reason:"allocation-missing"};
  const matches = (record.candidates || []).filter(candidate => String(candidate?.id || "") === String(candidateId || ""));
  if (matches.length !== 1) return {ok:false, reason:matches.length ? "candidate-ambiguous" : "candidate-missing"};
  const candidate = matches[0];
  const recordSha256 = reviewIntentRecordSha256(record);
  const candidateSha256 = reviewIntentCandidateSha256(candidate);
  const evidencePresent = candidate.reviewEvidence != null;
  const evidence = evidencePresent ? candidate.reviewEvidence : {};
  const sourceSha256 = lowerIntent(evidence?.sourceSha256);
  const artifactSha256 = lowerIntent(evidence?.artifactSha256);
  const artifactRelative = artifactRelativeForIntent(candidate);
  const reviewSkipped = cleanIntent(candidate?.reviewSkipped);
  if (reviewSkipped) return {ok:false, reason:"materialization-refused", record, candidate, recordSha256, candidateSha256};
  const batchBound = lowerIntent(evidence?.batchHash) === lowerIntent(sheet?.batchHash) && String(evidence?.candidateId || "") === String(candidateId || "");
  if (!batchBound || !SHA256.test(sourceSha256) || !SHA256.test(artifactSha256) || !artifactRelative) {
    const cleanUnmaterialized = !evidencePresent && !artifactRelative && !reviewSkipped;
    const reason = cleanUnmaterialized ? (requireMaterialized ? "materialization-required" : "unmaterialized") : "incomplete-materialization-binding";
    return {ok:false, reason, record, candidate, recordSha256, candidateSha256};
  }
  const base = path.resolve(root);
  const artifact = path.resolve(root, artifactRelative);
  if (artifact === base || !artifact.startsWith(`${base}${path.sep}`) || !fs.existsSync(artifact) || !fs.statSync(artifact).isFile() || fileSha256Intent(artifact) !== artifactSha256) {
    return {ok:false, reason:"artifact-drift", record, candidate, recordSha256, candidateSha256};
  }
  const imageLike = new Set(["image","document"]).has(cleanIntent(candidate.mediaType).toLowerCase());
  const sourceCandidate = cleanIntent(imageLike ? (candidate.previewUrl || candidate.downloadUrl) : (candidate.downloadUrl || candidate.previewUrl));
  if (sourceCandidate && !/^https?:/i.test(sourceCandidate)) {
    try {
      const sourcePath = sourceCandidate.startsWith("file:") ? new URL(sourceCandidate).pathname.replace(/^\/([A-Za-z]:)/, "$1") : sourceCandidate;
      const source = path.resolve(sourcePath);
      if (fs.existsSync(source) && fs.statSync(source).isFile() && fileSha256Intent(source) !== sourceSha256) return {ok:false, reason:"source-drift", record, candidate, recordSha256, candidateSha256};
    } catch { return {ok:false, reason:"source-drift", record, candidate, recordSha256, candidateSha256}; }
  }
  return {ok:true, record, candidate, recordSha256, candidateSha256, sourceSha256, artifactSha256, artifactPath:normIntent(path.relative(root, artifact))};
}
function validateBoundReviewIntentRow(row) {
  if (!SHA256.test(String(row?.intentSha256 || "")) || intentRowHash(row) !== lowerIntent(row.intentSha256)) throw new Error("review intent journal entry integrity check failed");
  if (!/^EP\d{3,}$/.test(String(row?.episode || "").toUpperCase()) || !cleanIntent(row?.allocationId) || !cleanIntent(row?.candidateId) || !SHA256.test(String(row?.recordSha256 || "")) || !SHA256.test(String(row?.candidateSha256 || "")) || !SHA256.test(String(row?.sourceSha256 || "")) || !SHA256.test(String(row?.artifactSha256 || "")) || !cleanIntent(row?.artifactPath) || !SHA256.test(String(row?.originBatchHash || ""))) throw new Error("review intent journal contains a non-bound entry");
  if (row?.originRequestSha256 != null && !SHA256.test(String(row.originRequestSha256))) throw new Error("review intent journal request identity is invalid");
  return row;
}
function validatePendingReviewIntentRow(row) {
  if (!SHA256.test(String(row?.intentSha256 || "")) || intentRowHash(row) !== lowerIntent(row.intentSha256)) throw new Error("review pending intent entry integrity check failed");
  if (row?.schemaVersion !== 1 || row?.bindingState !== "materialization-required" || !/^EP\d{3,}$/.test(String(row?.episode || "").toUpperCase()) || !cleanIntent(row?.allocationId) || !cleanIntent(row?.candidateId) || !SHA256.test(String(row?.recordSha256 || "")) || !SHA256.test(String(row?.candidateSha256 || "")) || !SHA256.test(String(row?.originBatchHash || "")) || !SHA256.test(String(row?.originRequestSha256 || ""))) throw new Error("review pending intent entry identity is invalid");
  if (row?.sourceSha256 !== null || row?.artifactSha256 !== null || row?.artifactPath !== null) throw new Error("review pending intent must carry explicit null source/artifact bindings");
  const allowed = new Set(["schemaVersion","bindingState","episode","allocationId","candidateId","recordSha256","candidateSha256","sourceSha256","artifactSha256","artifactPath","originBatchHash","originRequestSha256","capturedAt","intentSha256"]);
  if (Object.keys(row || {}).some(key => !allowed.has(key))) throw new Error("review pending intent contains non-identity authority fields");
  return row;
}
export function buildReviewIntentJournalUpdate({root=process.cwd(), episode="", sheet={}, selections=null, request=null, journal=null, now=new Date().toISOString(), skipUnmaterializedFrontier=false}={}) {
  const normalizedEpisode = String(episode || sheet?.episode || "").toUpperCase();
  if (!/^EP\d{3,}$/.test(normalizedEpisode) || String(sheet?.episode || "").toUpperCase() !== normalizedEpisode || !SHA256.test(String(sheet?.batchHash || ""))) throw new Error("review intent journal requires an exact current episode/candidate batch");
  const prior = validateReviewIntentJournalShape(journal) || {schemaVersion:1,kind:REVIEW_FRONTIER_INTENT_KIND,entries:[]};
  for (const row of prior.entries) validateBoundReviewIntentRow(row);
  const requested = request ? classifyExpansionRequest({request,batchHash:sheet.batchHash,episode:normalizedEpisode}) : {state:EXPANSION_REQUEST_STATE.STALE};
  if (requested.state === EXPANSION_REQUEST_STATE.INVALID_CURRENT) throw new Error(`review intent journal refuses invalid current frontier: ${requested.reason || "invalid"}`);
  const pairs = new Map();
  if (selections?.batchHash === sheet.batchHash && selections?.candidateVerdicts && typeof selections.candidateVerdicts === "object") {
    for (const [allocationId, rows] of Object.entries(selections.candidateVerdicts)) for (const row of Array.isArray(rows) ? rows : []) {
      const candidateId = cleanIntent(row?.id || row?.candidateId);
      if (!candidateId) continue;
      const verdictArtifactSha256 = lowerIntent(row?.contentHash || row?.artifactHash);
      if (!SHA256.test(verdictArtifactSha256)) throw new Error(`review intent journal refuses ${allocationId}/${candidateId} without an exact verdict artifact hash`);
      const key = `${allocationId}\u0000${candidateId}`;
      const current = pairs.get(key) || {allocationId,candidateId,sources:new Set(),verdictArtifactHashes:new Set()}; current.sources.add("candidate-verdict"); current.verdictArtifactHashes.add(verdictArtifactSha256); pairs.set(key,current);
    }
  }
  if (requested.state === EXPANSION_REQUEST_STATE.CURRENT) for (const row of request.pairs) {
    const allocationId = cleanIntent(row?.name || row?.allocationId), candidateId = cleanIntent(row?.candidateId);
    if (!allocationId || !candidateId) throw new Error("review intent journal refuses malformed current frontier pair");
    const key = `${allocationId}\u0000${candidateId}`;
    const current = pairs.get(key) || {allocationId,candidateId,sources:new Set()}; current.sources.add("frontier-request"); pairs.set(key,current);
  }
  const additions = [];
  const requestSha256 = requested.state === EXPANSION_REQUEST_STATE.CURRENT ? intentHash(request) : null;
  for (const pair of pairs.values()) {
    const bound = boundIntentPair({root,sheet,allocationId:pair.allocationId,candidateId:pair.candidateId,requireMaterialized:true});
    if (bound.ok && pair.verdictArtifactHashes && [...pair.verdictArtifactHashes].some(hash => hash !== bound.artifactSha256)) throw new Error(`review intent journal refuses stale verdict artifact identity for ${pair.allocationId}/${pair.candidateId}`);
    if (!bound.ok) {
      if (skipUnmaterializedFrontier && pair.sources.has("frontier-request") && bound.reason === "materialization-required" && bound.record && bound.candidate) continue;
      if (pair.sources.has("frontier-request") || bound.reason === "materialization-required") throw new Error(`MATERIALIZATION_REQUIRED ${pair.allocationId}/${pair.candidateId}: ${bound.reason}`);
      continue;
    }
    const row = stableIntent({schemaVersion:1,episode:normalizedEpisode,allocationId:pair.allocationId,candidateId:pair.candidateId,recordSha256:bound.recordSha256,candidateSha256:bound.candidateSha256,sourceSha256:bound.sourceSha256,artifactSha256:bound.artifactSha256,artifactPath:bound.artifactPath,originBatchHash:lowerIntent(sheet.batchHash),originRequestSha256:pair.sources.has("frontier-request")?requestSha256:null,capturedFrom:[...pair.sources].sort(),capturedAt:now});
    row.intentSha256 = intentRowHash(row);
    additions.push(row);
  }
  const entries = [...prior.entries];
  const seen = new Set(entries.map(row => lowerIntent(row?.intentSha256)).filter(value => SHA256.test(value)));
  for (const row of additions) if (!seen.has(row.intentSha256)) { seen.add(row.intentSha256); entries.push(row); }
  return stableIntent({...prior,schemaVersion:1,kind:"review-frontier-intent-journal-v1",entries,updatedAt:now});
}
export function buildReviewIntentStateUpdate({root=process.cwd(),episode="",sheet={},selections=null,request=null,journal=null,pending=null,now=new Date().toISOString()}={}) {
  const normalizedEpisode=String(episode||sheet?.episode||"").toUpperCase();
  if(!/^EP\d{3,}$/.test(normalizedEpisode)||String(sheet?.episode||"").toUpperCase()!==normalizedEpisode||!SHA256.test(String(sheet?.batchHash||""))) throw new Error("review intent state requires an exact current episode/candidate batch");
  const priorPending=validateReviewPendingIntentShape(pending)||{schemaVersion:1,kind:REVIEW_FRONTIER_PENDING_INTENT_KIND,entries:[]};
  for(const row of priorPending.entries) validatePendingReviewIntentRow(row);
  const requested=request?classifyExpansionRequest({request,batchHash:sheet.batchHash,episode:normalizedEpisode}):{state:EXPANSION_REQUEST_STATE.STALE};
  if(requested.state===EXPANSION_REQUEST_STATE.INVALID_CURRENT) throw new Error(`review pending intent refuses invalid current frontier: ${requested.reason||"invalid"}`);
  const keepPending=[]; const promotions=[];
  for(const row of priorPending.entries){
    if(String(row.episode||"").toUpperCase()!==normalizedEpisode) continue;
    const bound=boundIntentPair({root,sheet,allocationId:row.allocationId,candidateId:row.candidateId,requireMaterialized:false});
    if(!bound.record||!bound.candidate||bound.recordSha256!==lowerIntent(row.recordSha256)||bound.candidateSha256!==lowerIntent(row.candidateSha256)) continue;
    if(bound.ok) promotions.push({row,bound});
    else if(bound.reason==="unmaterialized") keepPending.push(row);
    else throw new Error(`review pending intent exact binding failed for ${row.allocationId}/${row.candidateId}: ${bound.reason}`);
  }
  if(requested.state===EXPANSION_REQUEST_STATE.CURRENT){
    const requestSha256=intentHash(request);
    const seenPairs=new Set();
    for(const item of request.pairs){
      const allocationId=cleanIntent(item?.name||item?.allocationId),candidateId=cleanIntent(item?.candidateId),key=`${allocationId}\u0000${candidateId}`;
      if(!allocationId||!candidateId||seenPairs.has(key)) { if(!allocationId||!candidateId) throw new Error("review pending intent refuses malformed current frontier pair"); else continue; }
      seenPairs.add(key);
      const bound=boundIntentPair({root,sheet,allocationId,candidateId,requireMaterialized:false});
      if(!bound.record||!bound.candidate) throw new Error(`review pending intent refuses foreign current frontier pair ${allocationId}/${candidateId}`);
      if(bound.ok) continue;
      if(bound.reason!=="unmaterialized") throw new Error(`review pending intent refuses ${allocationId}/${candidateId}: ${bound.reason}`);
      const row=stableIntent({schemaVersion:1,bindingState:"materialization-required",episode:normalizedEpisode,allocationId,candidateId,recordSha256:bound.recordSha256,candidateSha256:bound.candidateSha256,sourceSha256:null,artifactSha256:null,artifactPath:null,originBatchHash:lowerIntent(sheet.batchHash),originRequestSha256:requestSha256,capturedAt:now});
      row.intentSha256=intentRowHash(row); keepPending.push(row);
    }
  }
  let updatedJournal=buildReviewIntentJournalUpdate({root,episode:normalizedEpisode,sheet,selections,request,journal,now,skipUnmaterializedFrontier:true});
  const journalEntries=[...updatedJournal.entries];
  const boundKeys=new Set(journalEntries.map(row=>`${row.allocationId}\u0000${row.candidateId}\u0000${lowerIntent(row.sourceSha256)}\u0000${lowerIntent(row.artifactSha256)}`));
  for(const {row,bound} of promotions){
    const key=`${row.allocationId}\u0000${row.candidateId}\u0000${bound.sourceSha256}\u0000${bound.artifactSha256}`; if(boundKeys.has(key)) continue;
    const promoted=stableIntent({schemaVersion:1,episode:normalizedEpisode,allocationId:row.allocationId,candidateId:row.candidateId,recordSha256:bound.recordSha256,candidateSha256:bound.candidateSha256,sourceSha256:bound.sourceSha256,artifactSha256:bound.artifactSha256,artifactPath:bound.artifactPath,originBatchHash:lowerIntent(row.originBatchHash),originRequestSha256:lowerIntent(row.originRequestSha256),capturedFrom:["pending-intent"],capturedAt:now});
    promoted.intentSha256=intentRowHash(promoted); journalEntries.push(promoted); boundKeys.add(key);
  }
  const pendingEntries=[]; const pendingSeen=new Set();
  for(const row of keepPending){ const key=lowerIntent(row.intentSha256); if(!pendingSeen.has(key)){pendingSeen.add(key);pendingEntries.push(row);} }
  updatedJournal=stableIntent({...updatedJournal,schemaVersion:1,kind:REVIEW_FRONTIER_INTENT_KIND,entries:journalEntries,updatedAt:now});
  const updatedPending=stableIntent({schemaVersion:1,kind:REVIEW_FRONTIER_PENDING_INTENT_KIND,entries:pendingEntries,updatedAt:now});
  return {journal:updatedJournal,pending:updatedPending};
}
export function reviewPendingIntentCarryByAllocation({root=process.cwd(),sheet={},pending=null}={}) {
  const result=new Map(); const current=validateReviewPendingIntentShape(pending); if(!current) return result;
  const episode=String(sheet?.episode||"").toUpperCase();
  for(const row of current.entries){ validatePendingReviewIntentRow(row); if(String(row.episode||"").toUpperCase()!==episode) continue;
    const bound=boundIntentPair({root,sheet,allocationId:row.allocationId,candidateId:row.candidateId,requireMaterialized:false});
    if(!bound.record||!bound.candidate||bound.recordSha256!==lowerIntent(row.recordSha256)||bound.candidateSha256!==lowerIntent(row.candidateSha256)) continue;
    if(!bound.ok&&bound.reason!=="unmaterialized") throw new Error(`pending review intent exact binding failed for ${row.allocationId}/${row.candidateId}: ${bound.reason}`);
    const ids=result.get(row.allocationId)||[]; if(!ids.includes(row.candidateId)) ids.push(row.candidateId); result.set(row.allocationId,ids);
  }
  for(const [allocationId,ids] of result) if(ids.length>MAX_REVIEWED_PER_BEAT) throw new Error(`pending review intent for ${allocationId} exceeds the existing ${MAX_REVIEWED_PER_BEAT}-candidate adaptive review ceiling`);
  return result;
}
export function reviewIntentCarryByAllocation({root=process.cwd(),sheet={},journal=null}={}) {
  const result = new Map();
  const currentJournal = validateReviewIntentJournalShape(journal);
  if (!currentJournal) return result;
  const episode = String(sheet?.episode || "").toUpperCase();
  for (const row of currentJournal.entries) {
    validateBoundReviewIntentRow(row);
    if (String(row?.episode || "").toUpperCase() !== episode || !row?.allocationId || !row?.candidateId) continue;
    const bound = boundIntentPair({root,sheet,allocationId:row.allocationId,candidateId:row.candidateId,requireMaterialized:false});
    if (!bound.record || !bound.candidate || bound.recordSha256 !== lowerIntent(row.recordSha256) || bound.candidateSha256 !== lowerIntent(row.candidateSha256)) continue;
    if (!bound.ok) {
      // S12 regeneration intentionally drops current review bytes. A historically bound row with
      // exact semantic identity may carry only the stable candidate ID when the current candidate
      // is cleanly unmaterialized; S14 must create fresh current-batch artifact authority.
      if (bound.reason !== "unmaterialized") continue;
    } else if (bound.sourceSha256 !== lowerIntent(row.sourceSha256) || bound.artifactSha256 !== lowerIntent(row.artifactSha256)) continue;
    const ids = result.get(row.allocationId) || [];
    if (!ids.includes(row.candidateId)) ids.push(row.candidateId);
    result.set(row.allocationId, ids);
  }
  for (const [allocationId, ids] of result) if (ids.length > MAX_REVIEWED_PER_BEAT) throw new Error(`review intent for ${allocationId} exceeds the existing ${MAX_REVIEWED_PER_BEAT}-candidate adaptive review ceiling`);
  return result;
}
export function mergeReviewIntentShortlist({baseIds=[],intendedIds=[],hardRequiredIds=[],eligibleIds=[],maxWidth=7,initialBudget=INITIAL_REVIEW_BUDGET_PER_BEAT}={}) {
  const eligible = new Set(eligibleIds.map(String));
  const base = [...new Set(baseIds.map(String).filter(id => eligible.has(id)))];
  const intended = [...new Set(intendedIds.map(String).filter(id => eligible.has(id)))];
  const hardRequired = [...new Set(hardRequiredIds.map(String).filter(id => eligible.has(id)))];
  if (intended.length > MAX_REVIEWED_PER_BEAT) throw new Error(`review intent exceeds the existing ${MAX_REVIEWED_PER_BEAT}-candidate adaptive review ceiling`);
  const mandatory = [...new Set([...hardRequired, ...intended])];
  if (mandatory.length > maxWidth) throw new Error(`mandatory review intent plus hard-required current evidence requires ${mandatory.length} candidates, exceeding the existing shortlist cap ${maxWidth}`);
  const mandatorySet = new Set(mandatory);
  const optionalInitial = [];
  for (const id of base.slice(0, initialBudget)) {
    if (mandatorySet.has(id)) continue;
    if (optionalInitial.length >= maxWidth - mandatory.length) break;
    optionalInitial.push(id);
  }
  const selectedInitial = new Set([...optionalInitial, ...base.slice(0, initialBudget).filter(id => mandatorySet.has(id))]);
  const merged = [];
  for (const id of base) if ((selectedInitial.has(id) || mandatorySet.has(id)) && !merged.includes(id)) merged.push(id);
  for (const id of mandatory) if (!merged.includes(id)) merged.push(id);
  for (const id of base) if (!merged.includes(id) && merged.length < maxWidth) merged.push(id);
  return merged;
}

// FRONTIER MEMBERSHIP IS NOT CACHE AVAILABILITY (2026-08-08).
//
// The verdict ledger persists across runs, so a reservoir candidate the current run never activated
// can still have a perfectly valid historical PASS sitting on disk. Letting that verdict into the
// current semantic-pass graph would honour the new budget in remote calls while quietly restoring
// the old fan-out in DECISIONS -- the selector would again be choosing among all 6-7, just for free.
// A cached verdict makes an ACTIVATED candidate cost nothing. It never activates one.
export function activatedVerdicts(verdicts = [], activatedIds) {
  if (!activatedIds) return verdicts;
  const active = activatedIds instanceof Set ? activatedIds : new Set(activatedIds);
  return verdicts.filter((v) => active.has(v.id));
}

/** Label each candidate in a beat's full deterministic pool. `verdicts` are the reviewer's own
 *  recorded judgements; `ineligible` is the model-free disqualification map (wrong media type, rights,
 *  no artifact, too short to cover the slot). `attemptedNoVerdict` is a run-local paid-attempt set: it
 *  prevents buying the same pair twice in one run without pretending a transport/no-verdict result
 *  was a semantic FAIL. A candidate is only buyable if none of those states applies. */
export function classifyCandidates({ pool = [], verdicts = [], ineligible = new Map(), attemptedNoVerdict = new Set(), isMaterialized = () => true } = {}) {
  const byId = new Map(verdicts.map((v) => [v.id, v]));
  return pool.map((c) => {
    const verdict = byId.get(c.id);
    const relevance = Number(c.relevanceScore || 0);
    if (verdict) {
      const passed = !!(verdict.passesFloor || verdict.passesTolerance);
      return {
        id: c.id,
        state: passed ? CANDIDATE_STATE.REVIEWED_PASS : CANDIDATE_STATE.REVIEWED_FAIL,
        relevance,
        contentHash: verdict.contentHash || null,
        contentIdentity: verdict.contentHash || c.contentIdentity || null,
        planningIdentity: c.planningIdentity || c.id || null,
        weighted: verdict.weighted ?? null,
      };
    }
    if (attemptedNoVerdict?.has?.(c.id)) {
      return { id: c.id, state: CANDIDATE_STATE.REVIEW_ATTEMPTED_NO_VERDICT, relevance, contentHash: null, contentIdentity: c.contentIdentity || null, planningIdentity: c.planningIdentity || c.id || null };
    }
    const reason = ineligible.get(c.id);
    if (reason) {
      return { id: c.id, state: CANDIDATE_STATE.DETERMINISTICALLY_INELIGIBLE, relevance, contentHash: null, contentIdentity: c.contentIdentity || null, planningIdentity: c.planningIdentity || c.id || null, ineligibleReason: reason };
    }
    const materialized = isMaterialized(c);
    return {
      id: c.id,
      state: materialized ? CANDIDATE_STATE.UNREVIEWED_ELIGIBLE : CANDIDATE_STATE.UNMATERIALIZED_ELIGIBLE,
      relevance,
      contentHash: null,
      // A materialized candidate can carry an artifact hash before it has been activated by the
      // review frontier.  Keeping that identity here lets conflict-directed expansion avoid
      // buying a fourth opinion on bytes the global solver already proved unusable.
      contentIdentity: c.contentIdentity || null,
      // Candidate ids are only a within-batch diversification hint, never final content proof.
      // They prevent one shared unmaterialized alias from being exposed for every binding beat in
      // the same round while the real artifact hash is still unknown.
      planningIdentity: c.planningIdentity || c.id || null,
      materializationRequired: !materialized,
    };
  });
}

/** Return whether an unreviewed candidate is already represented by a solver-blocked identity.
 *
 * Exact hashes are the normal path.  The library's stable id is derived from the first 16 hex
 * characters of the immutable file hash, so a materialized library alias can be compared safely
 * against the full artifact hash without treating a provider id or title as proof of equality.
 * Unknown identities deliberately return false: the planner must still be able to buy a candidate
 * whose bytes have not been opened yet.
 */
export function contentIdentityContested(contentIdentity, contestedHashes = []) {
  const identity = String(contentIdentity || "");
  if (!identity) return false;
  const contested = (contestedHashes || []).map((entry) => String(entry?.contentHash ?? (entry || ""))).filter(Boolean);
  if (contested.includes(identity)) return true;
  if (identity.startsWith("library:")) {
    const prefix = identity.slice("library:".length).toLowerCase();
    if (/^[0-9a-f]{8,64}$/.test(prefix)) return contested.some((hash) => /^[0-9a-f]{64}$/i.test(hash) && hash.toLowerCase().startsWith(prefix));
  }
  return false;
}

const planningKeys = (candidate) => [...new Set([candidate?.contentIdentity, candidate?.planningIdentity].map((v) => String(v || "")).filter(Boolean))];

/** Choose the smallest useful set of new candidate/beat pairs to review.
 *
 *  `bindingBeats` comes from the solver's own dead-end record, not from a demand estimate: widening
 *  a beat the search never got stuck on cannot relieve the contradiction, it just costs money.
 *
 *  `mode` is "positive" (only candidates the relevance scorer actually scored above zero) or "any".
 *  The first expansion round is always "positive": a zero relevance score is weak evidence either
 *  way -- this scorer matches whole tokens, so "cans" does not match "canned" -- but responding to
 *  that by treating every zero as reviewable would spend the budget on genuinely irrelevant media.
 *  When positive-relevance candidates run out while zero-scored eligible ones remain, that is
 *  reported as RELEVANCE_FILTER_BLOCKING_EXPANSION and handed back for diagnosis, not auto-widened. */
export function planExpansion({ bindingBeats = [], pools = new Map(), reviewedCounts = new Map(), spent = 0, round = 0, mode = "positive" } = {}) {
  if (round >= MAX_EXPANSION_ROUNDS) {
    return { status: FRONTIER_STATUS.BOUNDS_EXHAUSTED, exposures: [], bound: `expansion rounds (${MAX_EXPANSION_ROUNDS})` };
  }
  const remainingBudget = MAX_NEW_JUDGMENTS - spent;
  if (remainingBudget <= 0) {
    return { status: FRONTIER_STATUS.BOUNDS_EXHAUSTED, exposures: [], bound: `new judgements per run (${MAX_NEW_JUDGMENTS})` };
  }

  const exposures = [];
  const plannedIdentityUses = new Map();
  let suppressedByRelevance = 0;
  let suppressedByPerBeatCap = 0;

  for (const binding of bindingBeats) {
    const name = binding.beat;
    const reviewed = reviewedCounts.get(name) ?? 0;
    const contested = (binding.contestedHashes || []).map((h) => h.contentHash).filter(Boolean);
    const unreviewed = (pools.get(name) || []).filter((c) => BUYABLE_STATES.has(c.state));
    if (!unreviewed.length) continue;
    if (reviewed >= MAX_REVIEWED_PER_BEAT) { suppressedByPerBeatCap += unreviewed.length; continue; }

    const usable = mode === "positive" ? unreviewed.filter((c) => c.relevance > 0) : unreviewed;
    suppressedByRelevance += unreviewed.length - usable.length;
    if (!usable.length) continue;

    // CONFLICT-DIRECTED DIVERSIFICATION (2026-08-16). The old planner sorted only by lexical
    // relevance, so a library alias whose artifact hash was already blocked by MAX_ASSET_REUSE /
    // MIN_REUSE_GAP was repeatedly bought before genuinely distinct candidates. This is wasted
    // model spend and cannot change the assignment. Prefer a known-distinct identity; if every
    // candidate is contested or unknown, retain the old relevance order. Unknown bytes stay
    // buyable because absence of identity is not evidence of a collision.
    const distinct = usable.filter((candidate) => !contentIdentityContested(candidate.contentIdentity, contested));
    const identityPool = distinct.length ? distinct : usable;
    // DIVERSIFY WITHIN THE ROUND (2026-08-16). Under-reviewed beats have no solver conflict hash
    // yet, so a relevance-only pass can expose the same library alias for every beat in the batch.
    // Prefer an identity that has not already been planned up to the reuse cap; this is only a
    // review-budget ordering hint. The final content-hash assignment remains authoritative.
    const belowRoundCap = identityPool.filter((candidate) => planningKeys(candidate).every((key) => (plannedIdentityUses.get(key) || 0) < MAX_ASSET_REUSE));
    const ranked = belowRoundCap.length ? belowRoundCap : identityPool;

    // ONE PER BEAT PER ROUND. The point is the smallest frontier that could relieve the conflict --
    // the graph is recomputed after every round, so a second candidate for a beat already unblocked
    // by its first is money spent on a contradiction that no longer exists.
    const plannedUse = (candidate) => Math.max(0, ...planningKeys(candidate).map((key) => plannedIdentityUses.get(key) || 0));
    const pick = [...ranked].sort((a, b) => plannedUse(a) - plannedUse(b) || b.relevance - a.relevance || String(a.id).localeCompare(String(b.id)))[0];
    for (const key of planningKeys(pick)) plannedIdentityUses.set(key, (plannedIdentityUses.get(key) || 0) + 1);
    exposures.push({
      beat: name,
      candidateId: pick.id,
      relevance: pick.relevance,
      // Honest about what is and is not known: content identity is only established by opening the
      // media during review, so before that this can describe the conflict but not promise relief.
      relief: (contested.size
        ? `the ${contested.size} content ${contested.size === 1 ? "identity" : "identities"} currently eligible here were refused by the reuse cap or the minimum gap; this candidate has not been judged, so it is a distinct source of a possible edge rather than a fourth claim on the same bytes`
        : "every reviewed candidate for this beat failed the semantic floors, so the beat has no edge at all and only a new judgement can give it one")
        + (mode === "positive" ? "" : "; it scores zero lexical relevance, which ranks it last but says nothing about whether it satisfies the beat -- the semantic reviewer decides that"),
      priorVerdict: false,
      remoteCallRequired: true,
      // Materialize ONLY what the conflict selected. Fetching every candidate eagerly would trade
      // one avoidable cost for a larger one, on beats that were never in conflict.
      materializationRequired: !!pick.materializationRequired,
      state: pick.state,
      deadEndCount: binding.deadEndCount ?? null,
      // Which expansion tier bought this judgement. Tier 2 means the lexical signal had nothing left
      // to offer for this beat and the semantic reviewer is being asked the question directly.
      tier: mode === "positive" ? 1 : 2,
    });
    if (exposures.length >= remainingBudget) break;
  }

  if (exposures.length) return { status: FRONTIER_STATUS.EXPANDABLE, exposures, mode, round };
  if (suppressedByRelevance) {
    return {
      status: FRONTIER_STATUS.RELEVANCE_BLOCKED,
      exposures: [],
      suppressedByRelevance,
      reason: `every remaining unreviewed eligible candidate on the binding beats scores zero relevance; ${suppressedByRelevance} candidate/beat pair(s) are being withheld from review by the lexical relevance filter, not by a judgement that they are unsuitable`,
    };
  }
  if (suppressedByPerBeatCap) {
    return { status: FRONTIER_STATUS.BOUNDS_EXHAUSTED, exposures: [], bound: `reviewed candidates per beat (${MAX_REVIEWED_PER_BEAT})` };
  }
  return { status: FRONTIER_STATUS.EXHAUSTED, exposures: [], reason: "no unreviewed deterministically-eligible candidate remains on any binding beat" };
}

/** The bounded loop: solve, and while the whole-video assignment is refused, buy the smallest set of
 *  judgements that could relieve the solver's own dead-ends, then solve again.
 *
 *  The caller supplies the four things that touch the outside world -- `solve` (assignment),
 *  `poolOf` (classified candidates), `reviewedCountOf`, and `reviewPair` (the paid call) -- so the
 *  control flow itself stays deterministic and testable without a model or a network.
 *
 *  It stops the INSTANT the graph is feasible. Continuing to widen a video that can already be cut
 *  is spending on a contradiction that no longer exists. */
// TIER 2: ZERO LEXICAL RELEVANCE IS A RANKING SIGNAL, NOT AN ELIGIBILITY GATE (2026-08-08).
//
// Tier 1 spends on positive-relevance candidates first -- that ordering is sound and unchanged.
// What was not defensible is stopping there. Measured on the accepted fixture assignment: 8 of 24
// selected picks scored lexical relevance 0, and the semantic reviewer graded those 96.3, 86.3 and
// 80.5. A zero score plainly does not predict a semantic refusal on this corpus, so using it as a
// HARD gate withheld six candidate/beat pairs on binding conflict beats that the reviewer would very
// likely have passed -- leaving the frontier unable to relieve the exact conflict it exists for.
//
// Tier 2 changes what may be ASKED, never what may be CONCLUDED. A zero-relevance candidate becomes
// UNREVIEWED_ELIGIBLE -> semantic review -> PASS or FAIL like any other. It never becomes an edge in
// the semantic-pass graph because scheduling needed one. It fires only when tier 1 is exhausted on a
// beat the solver itself named as binding, only for candidates already inside the deterministic
// reservoir that clear every real eligibility gate, and only within the existing round/per-beat/
// per-run bounds. Everything the lexical scorer does elsewhere is untouched.
export async function resolveByExpansion({ solve, poolOf, reviewedCountOf, reviewPair, onRound, mode = "positive" }) {
  let state = await solve();
  let rounds = 0;
  let judgments = 0;
  const beatsExpanded = new Set();
  let frontier = null;

  while (state.assignment.status !== "SEMANTIC_PASS_GRAPH_FEASIBLE") {
    const bindingBeats = state.assignment.bindingBeats || [];
    // No dead-end record means the refusal is not a scheduling conflict this loop can relieve --
    // an unproven search, or a graph with nothing in it. Widening would be guessing.
    if (!bindingBeats.length) break;
    const pools = new Map();
    const reviewedCounts = new Map();
    for (const b of bindingBeats) {
      pools.set(b.beat, await poolOf(b.beat));
      reviewedCounts.set(b.beat, await reviewedCountOf(b.beat));
    }
    frontier = planExpansion({ bindingBeats, pools, reviewedCounts, spent: judgments, round: rounds, mode });
    // Escalate to tier 2 ONLY on the specific refusal that says the lexical filter -- not a
    // judgement, not a bound, not an empty pool -- is what is withholding the remaining candidates.
    // Every other non-expandable status still ends the loop exactly as before.
    if (frontier.status === FRONTIER_STATUS.RELEVANCE_BLOCKED && mode === "positive") {
      frontier = planExpansion({ bindingBeats, pools, reviewedCounts, spent: judgments, round: rounds, mode: "any" });
    }
    if (frontier.status !== FRONTIER_STATUS.EXPANDABLE) break;

    await onRound?.({ round: rounds + 1, frontier, judgmentsSpent: judgments });
    let semanticAttemptsThisRound = 0;
    for (const exposure of frontier.exposures) {
      try {
        await reviewPair(exposure);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`adaptive review pair ${exposure.beat}/${exposure.candidateId} failed: ${detail}`, {cause: error});
      }
      // Materialization is preparation for a later semantic judgement, not a judgement itself.
      // Charging it here consumed both the per-run judgement budget and a completed expansion round,
      // then the exact S14->S15 sparse child froze widening before the newly produced bytes could
      // participate in an ordinary full-graph solve. Transport/no-verdict attempts still count:
      // they crossed the reviewer boundary and deliberately retain the existing accounting.
      if (!exposure.materializationRequired) {
        judgments += 1;
        semanticAttemptsThisRound += 1;
        beatsExpanded.add(exposure.beat);
      }
    }
    if (semanticAttemptsThisRound > 0) rounds += 1;
    // A materialization-only frontier cannot change the graph inside this process. Hand the exact
    // request back to S14 without spending semantic budget; a fresh ordinary S15 invocation may
    // continue the bounded frontier only after the sealed sparse review consumes those bytes.
    if (frontier.exposures.some((e) => e.materializationRequired)) break;
    state = await solve();
  }
  return { ...state, rounds, judgments, beatsExpanded, frontier };
}
