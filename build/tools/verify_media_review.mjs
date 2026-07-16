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
for (const [name, selection] of Object.entries(selectionDoc.items)) {
  const record = sheet.items?.[name], candidate = record?.candidates?.find(row => row.id === selection.pick);
  if (!record || record.outcome !== "selected" || !candidate) { errors.push(`${name}: pick is not a selected rung candidate in the current batch`); continue; }
  const artifact = candidate.mediaType === "video" ? candidate.localStrip : candidate.mediaType === "audio" ? candidate.localWaveform : candidate.localPreview;
  if (!artifact || !candidate.reviewEvidence || !fs.existsSync(path.resolve(ROOT, artifact)) || sha(path.resolve(ROOT, artifact)) !== candidate.reviewEvidence.artifactSha256) { errors.push(`${name}: current review artifact missing or changed`); continue; }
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
