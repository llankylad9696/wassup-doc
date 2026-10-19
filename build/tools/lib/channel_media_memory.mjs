import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {compareVisualFingerprints} from "./media_geometry.mjs";

// Channel-level learning memory (W511). Three append-only JSONL ledgers live in the CHANNEL project
// (research/channel/media_memory/): usage (written at P13 close), decisions (accepted/rejected media built from the
// P05 check artifacts at P13 close, plus P12 repair verdicts via recordRepairDecision) and queries (accepted-query
// ledger). Every row is content-addressed (eventHash over the row body, no timestamps) so re-running a stage is
// idempotent. A missing ledger is the first episode (empty memory); a malformed or edited row fails closed.
// Consumers: P04 shortlistMotionOptions (penalty/boost) and P07 (priorUse flag on candidateSummary).

const HASH = /^[a-f0-9]{64}$/;
const KINDS = ["usage", "decisions", "queries"];
const ledgerCache = new Map(), memoryCache = new Map();
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const key = (...parts) => parts.join("\0");
const nonempty = value => typeof value === "string" && value.trim().length > 0;
const fileFor = (root, kind) => path.join(path.resolve(root), "research", "channel", "media_memory", `${kind}.jsonl`);
const push = (map, id, value) => { const list = map.get(id); if (list) list.push(value); else map.set(id, [value]); };
const signatureOf = file => { const stat = fs.existsSync(file) ? fs.statSync(file) : null; return stat ? `${stat.size}:${stat.mtimeMs}` : "absent"; };

function rowsFor(root, kind) {
  const file = fileFor(root, kind), signature = signatureOf(file), hit = ledgerCache.get(file);
  if (hit?.signature === signature) return hit.rows;
  const rows = signature === "absent" ? [] : fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map((line, index) => {
    let row; try { row = JSON.parse(line); } catch { throw new Error(`malformed channel media memory ${kind} row ${index + 1}`); }
    if (row?.schemaVersion !== 1 || !HASH.test(row.eventHash || "")) throw new Error(`invalid channel media memory ${kind} row ${index + 1}`);
    const {eventHash, ...body} = row;
    if (digest(body) !== eventHash) throw new Error(`changed channel media memory ${kind} row ${index + 1}`);
    return row;
  });
  ledgerCache.set(file, {signature, rows});
  return rows;
}

function appendRows(root, kind, bodies) {
  if (!KINDS.includes(kind)) throw new TypeError("unknown media memory ledger");
  const file = fileFor(root, kind), prior = rowsFor(root, kind), seen = new Set(prior.map(row => row.eventHash));
  const added = bodies.map(body => ({...body, schemaVersion: 1})).map(body => ({...body, eventHash: digest(body)})).filter(row => !seen.has(row.eventHash) && seen.add(row.eventHash));
  if (!added.length) return 0;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, [...prior, ...added].map(row => JSON.stringify(row)).join("\n") + "\n", {flag: "wx"});
    fs.renameSync(tmp, file);
  } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
  ledgerCache.set(file, {signature: signatureOf(file), rows: [...prior, ...added]});
  return added.length;
}

/** Read and index the three ledgers once per file state; repeated calls in a stage process return the same object. */
export function readChannelMediaMemory(root) {
  const usage = rowsFor(root, "usage"), decisions = rowsFor(root, "decisions"), queries = rowsFor(root, "queries");
  const signature = KINDS.map(kind => signatureOf(fileFor(root, kind))).join("|"), cacheKey = path.resolve(root), hit = memoryCache.get(cacheKey);
  if (hit?.signature === signature) return hit.memory;
  const usageByIdentity = new Map(), usageByHash = new Map(), rejectedBySubject = new Map(), verdictByItem = new Map(), fingerprinted = [];
  for (const row of usage) {
    push(usageByIdentity, key(row.providerId, row.itemId), row);
    if (row.contentHash) push(usageByHash, row.contentHash, row);
    if (row.perceptualFingerprint) fingerprinted.push(row);
  }
  for (const row of decisions) {
    if (!["ACCEPT", "REJECT"].includes(row.verdict)) continue;
    // Trust counts one verdict per (provider, class, episode, item): accepted for any requirement wins, so one asset
    // rejected against thirty requirements is one rejection, not thirty.
    const id = key(row.providerId, row.contentClass, row.episodeId, row.itemId), prior = verdictByItem.get(id);
    if (!prior || row.verdict === "ACCEPT") verdictByItem.set(id, row.verdict);
    if (row.verdict === "REJECT" && row.subject) {
      for (const identity of [key(row.subject, "id", row.providerId, row.itemId), row.contentHash ? key(row.subject, "hash", row.contentHash) : null].filter(Boolean)) rejectedBySubject.set(identity, (rejectedBySubject.get(identity) || new Set()).add(row.episodeId));
    }
  }
  const trust = new Map();
  for (const [id, verdict] of verdictByItem) {
    const [providerId, contentClass] = id.split("\0"), k = key(providerId, contentClass), entry = trust.get(k) || {accepted: 0, rejected: 0};
    entry[verdict === "ACCEPT" ? "accepted" : "rejected"]++;
    trust.set(k, entry);
  }
  const memory = {usage, decisions, queries, trust, usageByIdentity, usageByHash, rejectedBySubject, fingerprinted};
  memoryCache.set(cacheKey, {signature, memory});
  return memory;
}

/** Beta(2,2)-smoothed accept rate for one provider x content class; 0.5 until evidence exists. */
export function sourceTrust(memory, providerId, contentClass) {
  const row = memory.trust.get(key(providerId, contentClass)) || {accepted: 0, rejected: 0};
  return (row.accepted + 2) / (row.accepted + row.rejected + 4);
}

function near(a, b) {
  if (!a || !b) return false;
  try { const result = compareVisualFingerprints(a, b); return result.hammingDistance <= 6 && result.cosineSimilarity >= 0.97; } catch { return false; }
}

/** What earlier episodes of this channel did with the candidate (excluding `episodeId`). Identity is provider+item id or content hash. */
export function priorMediaUse(memory, candidate, {subject = null, episodeId = null} = {}) {
  const other = row => row.episodeId !== episodeId;
  const same = [...(memory.usageByIdentity.get(key(candidate.providerId, candidate.candidateId)) || []), ...(candidate.contentHash ? memory.usageByHash.get(candidate.contentHash) || [] : [])].filter(other);
  const fingerprint = candidate.perceptualFingerprint || null;
  const nearRows = fingerprint ? memory.fingerprinted.filter(row => other(row) && near(fingerprint, row.perceptualFingerprint)) : [];
  const rejectedEpisodes = subject ? [...(memory.rejectedBySubject.get(key(subject, "id", candidate.providerId, candidate.candidateId)) || []), ...(candidate.contentHash ? memory.rejectedBySubject.get(key(subject, "hash", candidate.contentHash)) || [] : [])].filter(id => id !== episodeId) : [];
  return {used: same.length > 0, nearDuplicate: nearRows.length > 0, rejectedForSubject: rejectedEpisodes.length > 0, episodes: [...new Set([...same, ...nearRows].map(row => row.episodeId))].sort()};
}

/** P07 helper: null when the candidate is fresh, else a compact deterministic flag for candidateSummary.priorUse. */
export function priorUseFlag(memory, candidate, options = {}) {
  const use = priorMediaUse(memory, candidate, options);
  if (!use.used && !use.nearDuplicate) return null;
  return {used: use.used, nearDuplicate: use.nearDuplicate, episodes: use.episodes};
}

/** P12 repair lane entry point: one accepted/rejected verdict for exact media identity. Returns the number of rows appended. */
export function recordRepairDecision({root, episodeId, runId, providerId, itemId, contentHash, contentClass = "visual", subject = null, verdict, reason, repairId} = {}) {
  if (!nonempty(root) || !nonempty(episodeId) || !nonempty(runId) || !nonempty(providerId) || !nonempty(itemId) || !HASH.test(contentHash || "") || !["ACCEPT", "REJECT"].includes(verdict) || !nonempty(reason) || !nonempty(repairId)) throw new TypeError("P12 repair decision requires exact media identity and verdict");
  return appendRows(root, "decisions", [{origin: "P12_REPAIR", episodeId, runId, providerId, itemId, contentHash, contentClass, subject, verdict, reasons: [reason], repairId}]);
}

/** Build the accepted/rejected + accepted-query ledgers from P05 check artifacts. UNKNOWN/INVALID-only checks are inconclusive and teach nothing. */
export function recordP05Decisions({root, episodeId, runId, candidates, checks, requirements = [], queryLedger = []} = {}) {
  if (!nonempty(root) || !nonempty(episodeId) || !nonempty(runId) || !Array.isArray(candidates) || !Array.isArray(checks) || !Array.isArray(requirements) || !Array.isArray(queryLedger)) throw new TypeError("P05 memory inputs are malformed");
  const byId = new Map(candidates.map(row => [row.candidateId, row])), byReq = new Map(requirements.map(row => [row.opportunityId, row]));
  const decisions = [], queries = [];
  for (const check of checks) {
    const candidate = byId.get(check.candidateId), requirement = byReq.get(check.requirementId);
    if (!candidate || !requirement || !nonempty(candidate.providerId)) throw new Error("P05 memory check lacks current candidate or requirement");
    const failed = (check.checks || []).filter(row => ["REJECT", "UNKNOWN", "INVALID"].includes(row.status));
    const verdict = check.decision === "ELIGIBLE_FOR_EDITORIAL_REVIEW" ? "ACCEPT" : failed.some(row => row.status === "REJECT") ? "REJECT" : "INCONCLUSIVE";
    if (verdict === "INCONCLUSIVE") continue;
    const contentHash = check.checkedPair?.sourceContentSha256 || candidate.contentHash || null;
    if (contentHash !== null && !HASH.test(contentHash)) throw new Error("P05 memory candidate has a malformed content hash");
    const subject = requirement.visualPlan?.subject || requirement.visualPlan?.idealShot || null, contentClass = candidate.mediaType || "unknown";
    decisions.push({origin: "P05", episodeId, runId, providerId: candidate.providerId, itemId: candidate.candidateId, contentHash, contentClass, subject, requirementId: check.requirementId, verdict,
      reasons: failed.filter(row => row.status === "REJECT").map(row => `${row.type}:${row.reason}`), visualVerdict: check.visualAssessment?.verdict || null, visualScore: check.visualAssessment?.score ?? null});
    if (verdict === "ACCEPT") for (const query of queryLedger.filter(row => row.providerId === candidate.providerId && row.requirementId === check.requirementId && (row.candidateIds || []).includes(candidate.candidateId))) {
      queries.push({episodeId, runId, providerId: candidate.providerId, contentClass, subject, queryVariantId: query.queryVariantId, queryKey: query.canonicalKey || query.queryVariantId, itemId: candidate.candidateId, contentHash});
    }
  }
  return {decisions: appendRows(root, "decisions", decisions), queries: appendRows(root, "queries", queries)};
}

/** Usage ledger: one row per distinct (provider, item) rendered in the delivered graph, with the beats that use it. */
export function recordP13Usage({root, episodeId, runId, assets, graph, candidates, fingerprints = new Map()} = {}) {
  if (!nonempty(root) || !nonempty(episodeId) || !nonempty(runId) || !Array.isArray(assets) || !Array.isArray(graph?.nodes) || !Array.isArray(candidates)) throw new TypeError("P13 usage inputs are malformed");
  const byAsset = new Map(assets.map(row => [row.assetId, row])), byCandidate = new Map(candidates.map(row => [row.candidateId, row]));
  const used = new Map();
  for (const node of graph.nodes) {
    if (!node.assetId || node.kind !== "visual") continue;
    const asset = byAsset.get(node.assetId);
    if (!asset) throw new Error(`P13 usage has missing asset ${node.assetId}`);
    const candidate = byCandidate.get(asset.candidateId);
    if (!candidate) throw new Error(`P13 usage has missing candidate ${asset.candidateId}`);
    if (!HASH.test(asset.sourceHash || "")) throw new Error("P13 usage asset lacks content hash");
    const id = key(candidate.providerId, candidate.candidateId);
    const row = used.get(id) || {episodeId, runId, providerId: candidate.providerId, itemId: candidate.candidateId, contentHash: asset.sourceHash, contentClass: candidate.mediaType || asset.kind || "unknown",
      perceptualFingerprint: fingerprints.get(asset.sourceHash) || candidate.perceptualFingerprint || null, beats: []};
    if (node.beatId && !row.beats.includes(node.beatId)) row.beats.push(node.beatId);
    used.set(id, row);
  }
  return appendRows(root, "usage", [...used.values()].map(row => ({...row, beats: row.beats.sort()})).sort((a, b) => key(a.providerId, a.itemId).localeCompare(key(b.providerId, b.itemId))));
}

/**
 * P13 close hook. Reads the committed P05 check artifacts and the P08/P10 delivered selection through `readArtifact`
 * (readPArtifact bound by the caller) and appends the usage + decisions ledgers. Idempotent for a resumed run.
 */
export function recordChannelMemoryAtP13({context, readArtifact, fingerprints = new Map()} = {}) {
  if (!context?.root || !context.episode || !context.runId || typeof readArtifact !== "function") throw new TypeError("channel media memory requires current P13 context and an artifact reader");
  const read = (stageId, role, schema) => readArtifact({context, stageId, role, schema});
  const p05Candidates = read("P05", "candidates", "PipelineArtifactSetV1").items, checks = read("P05", "checks", "PipelineArtifactSetV1").items;
  const requirements = read("P03", "opportunities", "PipelineArtifactSetV1").items, queryLedger = read("P05", "query-ledger", "PipelineArtifactSetV1").items;
  const assets = read("P08", "assets", "AssetMaterializationManifestV1").assets, graph = read("P10", "graph", "RenderGraphV2");
  const p06Candidates = read("P06", "candidates", "PipelineArtifactSetV1").items;
  const decisions = recordP05Decisions({root: context.root, episodeId: context.episode, runId: context.runId, candidates: p05Candidates, checks, requirements, queryLedger});
  const usage = recordP13Usage({root: context.root, episodeId: context.episode, runId: context.runId, assets, graph, candidates: p06Candidates, fingerprints});
  return {usage, ...decisions};
}
