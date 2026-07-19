#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {validateSelection} from "./lib/review.mjs";
import {validateExhaustionAttestation} from "./lib/sourcing_policy.mjs";

const ROOT = process.cwd();
const REVIEW = path.join(ROOT, "assets", "history", "_review");
const CANDIDATES = path.join(REVIEW, "candidates.json");
const SELECTIONS = path.join(REVIEW, "selections.json");
const MISSES = path.join(REVIEW, "misses.json");
const SHORTLIST = path.join(REVIEW, "shortlist.json");
const OUT = path.join(REVIEW, "review_attestation.json");
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const substantive = (input, length) => typeof input === "string" && input.trim().length >= length;

verifyGateIntegrity("verify_media_review.mjs");
for (const file of [CANDIDATES, SELECTIONS]) if (!fs.existsSync(file)) throw new Error(`review input missing: ${path.relative(ROOT, file)}`);
const sheet = read(CANDIDATES), selectionDoc = read(SELECTIONS);
const runId = String(process.env.STAGE_RUN_ID || ""), agent = String(process.env.PRODUCTION_AGENT || "unknown").toLowerCase();
if (!runId || !sheet.producerRunId || runId === sheet.producerRunId) throw new Error("independent review must run in a new machine-issued stage, separate from candidate generation");
if (selectionDoc.batchHash !== sheet.batchHash || selectionDoc.reviewerRole !== "independent-media-critic" || !selectionDoc.items) throw new Error("selections must bind to the current batch and declare independent-media-critic");

const missRecords = Object.entries(sheet.items || {}).filter(([, record]) => record.outcome === "documented-miss");
if (missRecords.length) for (const file of [MISSES, SHORTLIST]) if (!fs.existsSync(file)) throw new Error(`documented miss review input missing: ${path.relative(ROOT, file)}`);
const missDoc = missRecords.length ? read(MISSES) : {items: {}}, shortlistDoc = missRecords.length ? read(SHORTLIST) : {items: {}};
if (missRecords.length && (missDoc.batchHash !== sheet.batchHash || shortlistDoc.batchHash !== sheet.batchHash || missDoc.reviewerRole !== "independent-media-critic")) throw new Error("misses and shortlist must bind the current batch and declare independent-media-critic");

const errors = [];
// 2026-07-18 (gate-reapproved): hard cap on a SELECTED item's shortlist size. Documented misses
// were already capped (min(5, candidates.length), enforced below), but a selected item's
// shortlist had no such bound -- only a log-message asking the agent nicely not to pad it. This
// project already hit a real slow --strips run this session from a padded shortlist. --strips
// materializes (downloads + hashes + ffmpeg) every ID listed, so an unbounded shortlist is an
// unbounded amount of wasted work, not just a style nit. 5 matches the existing miss-shortlist
// cap for consistency (pick + up to 4 real comparison candidates is enough for any genuine
// side-by-side review).
const SELECTED_SHORTLIST_MAX = 5;
const selectedCandidateOwners = new Map();
for (const [name, selection] of Object.entries(selectionDoc.items)) {
  const record = sheet.items?.[name], candidate = record?.candidates?.find(row => row.id === selection.pick);
  if (!record || record.outcome !== "selected" || !candidate) { errors.push(`${name}: pick is not a selected rung candidate in the current batch`); continue; }
  const priorOwner = selectedCandidateOwners.get(selection.pick);
  if (priorOwner) {
    errors.push(`${name}: pick ${selection.pick} is already selected by ${priorOwner}; Grocery Verdict forbids cross-allocation asset reuse`);
  } else {
    selectedCandidateOwners.set(selection.pick, name);
  }
  if (candidate.mediaType !== record.mediaType) {
    errors.push(`${name}: candidate media type ${candidate.mediaType} does not match required ${record.mediaType}`);
  }
  if (candidate.relevanceWarning && String(selection.relevanceOverride || "").trim().length < 40) {
    errors.push(`${name}: relevance-warning candidate cannot be selected without a 40+ character visible-content relevanceOverride proving the exact requested subject`);
  }
  if (candidate.mediaType === "video") {
    const requiredSeconds = Number(record.timelineEndSec) - Number(record.timelineStartSec);
    const usableSeconds = Number(selection.actionVisibleUntil) - Number(selection.actionVisibleFrom);
    if (!Number.isFinite(requiredSeconds) || requiredSeconds <= 0 || !Number.isFinite(usableSeconds) || usableSeconds + 0.25 < requiredSeconds) {
      errors.push(`${name}: reviewed usable video ${Number.isFinite(usableSeconds) ? usableSeconds.toFixed(3) : "invalid"}s does not cover the full ${Number.isFinite(requiredSeconds) ? requiredSeconds.toFixed(3) : "invalid"}s allocation; choose a longer clip or revise/split this allocation before census`);
    }
  }
  const shortlistForName = shortlistDoc.items?.[name];
  if (Array.isArray(shortlistForName) && shortlistForName.length > SELECTED_SHORTLIST_MAX) errors.push(`${name}: shortlist has ${shortlistForName.length} candidate(s), exceeding the ${SELECTED_SHORTLIST_MAX} cap -- --strips materializes every listed ID; trim to the pick plus a few genuine comparison candidates, never the full rejected/audit-trail set`);
  const artifact = candidate.mediaType === "video" ? candidate.localStrip : candidate.mediaType === "audio" ? candidate.localWaveform : candidate.localPreview;
  if (!artifact || !candidate.reviewEvidence || !fs.existsSync(path.resolve(ROOT, artifact)) || sha(path.resolve(ROOT, artifact)) !== candidate.reviewEvidence.artifactSha256) {
    // 2026-07-18: distinguish "never materialized because it hard-failed review download" (most
    // often the review size cap, fetch_history_media.mjs's materializeStrips ~150MB limit) from a
    // genuinely stale/missing artifact. The old generic message sent the agent (Claude or Codex)
    // in circles rerunning --strips, which can never fix a hard size-cap skip -- the candidate
    // must be swapped for a different, smaller real one. If reviewSkipped is set, say so plainly.
    if (candidate.reviewSkipped) errors.push(`${name}: selected pick ${selection.pick} was never materialized -- ${candidate.reviewSkipped} -- rerunning --strips will NOT fix this; choose a different, smaller real candidate for this item in selections.json`);
    else errors.push(`${name}: current review artifact missing or changed`);
    continue;
  }
  errors.push(...validateSelection(selection, candidate, record.candidates, record).map(error => `${name}: ${error}`));
}
for (const [name, record] of Object.entries(sheet.items || {})) if (record.outcome === "selected" && !selectionDoc.items[name]) errors.push(`${name}: selected plan rung lacks a reviewed selection`);

for (const [name, record] of missRecords) {
  const miss = missDoc.items?.[name], candidateIds = shortlistDoc.items?.[name] || [], candidates = record.candidates || [], required = Math.min(5, candidates.length);
  if (!miss || miss.status !== "verified-miss" || !substantive(miss.reason, 30) || Number(miss.nextRung) !== Number(record.rung) + 1) errors.push(`${name}: miss lacks substantive evidence and the immediate next rung`);
  else errors.push(...validateExhaustionAttestation(miss, record, name));
  if (candidateIds.length !== required || new Set(candidateIds).size !== required || candidateIds.some(id => !candidates.some(candidate => candidate.id === id))) errors.push(`${name}: shortlist must contain exactly the top ${required} current candidate IDs`);
  for (const id of candidateIds) {
    const row = miss?.reviewedCandidates?.find(entry => entry.id === id);
    if (!row || !Array.isArray(row.failedDimensions) || !row.failedDimensions.length || !substantive(row.verifiedContent, 20) || !substantive(row.reason, 24)) errors.push(`${name}: rejection ${id} lacks verified content, failed dimensions, or a substantive reason`);
  }
  if (!candidates.length && miss?.verifiedZeroResult !== true) errors.push(`${name}: zero-result miss requires verifiedZeroResult=true`);
}
if (errors.length) throw new Error(`MEDIA REVIEW REFUSED:\n- ${errors.join("\n- ")}`);

const doc = {
  schemaVersion: 2,
  batchHash: sheet.batchHash,
  candidateFile: path.relative(ROOT, CANDIDATES),
  candidateFileSha256: sha(CANDIDATES),
  candidateProducerAgent: sheet.producerAgent,
  candidateProducerRunId: sheet.producerRunId,
  selectionFile: path.relative(ROOT, SELECTIONS),
  selectionFileSha256: sha(SELECTIONS),
  missFile: missRecords.length ? path.relative(ROOT, MISSES) : null,
  missFileSha256: missRecords.length ? sha(MISSES) : null,
  shortlistFile: missRecords.length ? path.relative(ROOT, SHORTLIST) : null,
  shortlistFileSha256: missRecords.length ? sha(SHORTLIST) : null,
  reviewerAgent: agent,
  reviewerRunId: runId,
  reviewerRole: "independent-media-critic",
  selectedCount: Object.keys(selectionDoc.items).length,
  missCount: missRecords.length,
  reviewedAt: new Date().toISOString(),
};
const temporary = `${OUT}.${process.pid}.tmp`;
fs.writeFileSync(temporary, `${JSON.stringify(doc, null, 2)}\n`, {flag: "wx"});
fs.renameSync(temporary, OUT);
console.log(`INDEPENDENT MEDIA REVIEW ATTESTED ${sheet.batchHash}: ${doc.selectedCount} selections, ${doc.missCount} misses -> ${path.relative(ROOT, OUT)}`);
