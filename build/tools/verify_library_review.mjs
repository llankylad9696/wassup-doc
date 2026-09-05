#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {validateSelection} from "./lib/review.mjs";
import {planBindingValid, stampPlanBinding} from "./lib/plan_binding.mjs";
import {libraryReviewContractSha256,validateReviewProvenance} from "./lib/library_review_integrity.mjs";

const ROOT = process.cwd();
const args = process.argv.slice(2);
const value = flag => { const index = args.indexOf(flag); const next = index >= 0 ? args[index + 1] : ""; return next && !next.startsWith("--") ? next : ""; };
const PLAN = path.resolve(ROOT, value("--plan") || "build/media_plan.json");
const REVIEW_ROOT = path.join(ROOT, "assets", "history", "_review");
const INVENTORY = path.join(REVIEW_ROOT, "library_inventory.json");
const REVIEW = path.join(REVIEW_ROOT, "library_review.json");
const OUT = path.join(REVIEW_ROOT, "library_review_attestation.json");
const MANIFEST = path.join(ROOT, "assets", "library", "library_manifest.json");
const runId = String(process.env.STAGE_RUN_ID || "");
const agent = String(process.env.PRODUCTION_AGENT || "unknown").toLowerCase();
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const substantive = (input, length) => typeof input === "string" && input.trim().length >= length;
const safe = input => String(input).replace(/[^a-z0-9_-]+/gi, "_").replace(/^_+|_+$/g, "").slice(0, 100);

verifyGateIntegrity("verify_library_review.mjs");
if (!runId) throw new Error("owned-library review must run through stage_runner");
for (const file of [PLAN, INVENTORY, REVIEW]) if (!fs.existsSync(file)) throw new Error(`missing ${path.relative(ROOT, file)}`);
const plan = read(PLAN), inventory = read(INVENTORY), review = read(REVIEW);
if (inventory.schemaVersion !== 1 || !planBindingValid(inventory, PLAN) || !inventory.batchHash || !inventory.producerRunId) throw new Error("owned-library inventory is stale or malformed");
if (runId === inventory.producerRunId) throw new Error("owned-library review must be a separate machine-issued stage from inventory generation");
const INVENTORY_SHA=sha(INVENTORY),REVIEW_SHA=sha(REVIEW),PLAN_SHA=sha(PLAN),REVIEW_CONTRACT=libraryReviewContractSha256({episode:plan.episode,planSha256:PLAN_SHA,inventorySha256:INVENTORY_SHA,inventoryBatchHash:inventory.batchHash});
if (review.schemaVersion !== 2 || review.episode !== plan.episode || review.batchHash !== inventory.batchHash || review.planSha256 !== PLAN_SHA || review.inventorySha256 !== INVENTORY_SHA || review.reviewContractSha256 !== REVIEW_CONTRACT || review.authorRole !== "review-draft-author" || !review.authorAgent || !review.authorRunId || review.authorRunId===inventory.producerRunId || review.authorRunId===runId || !review.items) throw new Error("library_review.json must bind the exact current plan/inventory contract and identify a distinct author run");

// Hoisted out of the per-item loop (2026-08-06): the inventory file was re-read and re-SHA-256'd,
// and the plan's relative path recomputed, once for EVERY owned-library item, even though all three
// are constant for the whole run. On a plan with ~200 owned-library items that is ~200 redundant
// full reads and digests of the same file.
const PLAN_REL = path.relative(ROOT, PLAN);
const INVENTORY_REL = path.relative(ROOT, INVENTORY);
const PLAN_BINDING = stampPlanBinding(PLAN);
const errors = [], evidenceWrites = [], selectedEntries = [], evidencePathsSeen = new Set(), reviewAuthors=[];
for (const item of plan.items.filter(entry => entry.tier === "owned-library")) {
  const record = inventory.items?.[item.name], verdict = review.items?.[item.name];
  const candidates = (record?.candidateIds || []).map(id => inventory.files.find(file => file.id === id)).filter(Boolean).map(file => ({...file, mediaType: item.mediaType, provider: "owned-library", license: "user-owned"}));
  if (!record || !verdict) { errors.push(`${item.name}: current inventory record and review are required`); continue; }
  const provenanceState=validateReviewProvenance(verdict.reviewProvenance,{semanticRequired:candidates.length>0||item.outcome==="owned-selected",inventoryProducerRunId:inventory.producerRunId,verifierRunId:runId});
  if(!provenanceState.ok){errors.push(`${item.name}: ${provenanceState.reason}`);continue;}
  const provenance=provenanceState.provenance;reviewAuthors.push(provenance);
  if (item.outcome === "documented-miss") {
    if (verdict.outcome !== "documented-miss" || !substantive(verdict.reason, 30)) errors.push(`${item.name}: documented miss needs a substantive reason`);
    const reviewed = verdict.reviewedCandidates || [];
    if (reviewed.length !== candidates.length || new Set(reviewed.map(row => row.id)).size !== candidates.length || candidates.some(candidate => !reviewed.some(row => row.id === candidate.id))) errors.push(`${item.name}: every compatible local candidate must be independently reviewed`);
    for (const row of reviewed) if (!Array.isArray(row.failedDimensions) || !row.failedDimensions.length || !substantive(row.verifiedContent, 20) || !substantive(row.reason, 24)) errors.push(`${item.name}: rejection ${row.id || "unknown"} lacks verified content, dimensions, or reason`);
    const expected = path.join(REVIEW_ROOT, `library_miss_${safe(item.name)}.json`);
    if (path.resolve(ROOT, item.localSearchEvidenceFile || "") !== expected) errors.push(`${item.name}: localSearchEvidenceFile must be ${path.relative(ROOT, expected)}`);
    // Two distinct plan item names can sanitize to the same evidence filename (e.g. "My Item" and
    // "My-Item" both -> "My_Item"); validate_media_plan.mjs only enforces raw-name uniqueness, not
    // post-sanitization uniqueness, so a silent overwrite of one item's evidence by another's was
    // otherwise possible here. Fail closed instead.
    if (evidencePathsSeen.has(expected)) errors.push(`${item.name}: evidence filename ${path.relative(ROOT, expected)} collides with another item's sanitized name -- rename one of the colliding items`);
    evidencePathsSeen.add(expected);
    evidenceWrites.push({file: expected, document: {schemaVersion: 2, status: "verified-local-miss", itemName: item.name, allocationId: item.allocationId, rung: Number(item.rung), plan: PLAN_REL, ...PLAN_BINDING, inventory: INVENTORY_REL, inventorySha256: INVENTORY_SHA, inventoryBatchHash: inventory.batchHash, inventoryProducerRunId: inventory.producerRunId, searchedRoots: inventory.searchedRoots, candidateCount: candidates.length, rejected: reviewed, reason: verdict.reason, // TWO TRUTHFUL CATEGORIES, NEVER MERGED. rejected[] is what an independent critic actually judged. deterministicExclusions[] is what never reached a critic because its declared media role categorically cannot serve this allocation. Folding the second into the first is what would have required 182 manufactured verdicts; keeping them apart makes a zero-candidate miss provable from inventory provenance instead.
      deterministicExclusions: record.deterministicExclusions || [], inventoryConsidered: record.inventoryConsidered ?? null, kindCompatibleCount: record.kindCompatibleCount ?? null, roleCompatibleCount: candidates.length, nextRung: Number(item.rung) + 1, reviewerAgent:provenance.agent,reviewerRunId:provenance.runId,reviewerRole:"independent-media-critic",reviewProvenanceKind:provenance.kind,verifierAgent:agent,verifierRunId:runId,reviewedAt: new Date().toISOString()}});
  } else if (item.outcome === "owned-selected") {
    const candidate = candidates.find(row => row.id === verdict.pick);
    if (!candidate) { errors.push(`${item.name}: selected file is not a compatible current-inventory candidate`); continue; }
    const selection = {...verdict, rightsVerdict: verdict.rightsVerdict || "user-owned"};
    errors.push(...validateSelection(selection, candidate, candidates, record).map(error => `${item.name}: ${error}`));
    if (item.treatmentClass === "credited-commentary-excerpt") {
      if (!candidate.creditedExcerpt || candidate.creditedExcerpt.id !== item.excerptId || candidate.creditedExcerpt.episode !== plan.episode) errors.push(`${item.name}: credited excerpt must match the registered current-episode excerpt id`);
      if (selection.creditText !== candidate.creditedExcerpt?.creditText || selection.creditPosition !== candidate.creditedExcerpt?.creditPosition || selection.creditEntireExcerpt !== true) errors.push(`${item.name}: source credit must match the registered text/position and remain visible for the entire excerpt`);
    } else if (candidate.creditedExcerpt) {
      errors.push(`${item.name}: a registered credited excerpt cannot be selected as ordinary uncredited owned media`);
    }
    if (path.resolve(ROOT, item.file || "") !== path.resolve(ROOT, candidate.file)) errors.push(`${item.name}: plan file does not match reviewed candidate`);
    if (path.resolve(ROOT, item.manifest || "") !== MANIFEST || item.manifestName !== item.name) errors.push(`${item.name}: owned selection must use assets/library/library_manifest.json and its plan item name`);
    selectedEntries.push({name: item.name, beatId: item.beatId, file: candidate.file, fileSha256: candidate.fileSha256, source: "owned-library", sourceId: candidate.id, license: "user-owned", rightsEvidence: selection.rightsEvidence, verifiedContent: selection.verifiedContent, mustShowEvidence: selection.mustShowEvidence, mustAvoidEvidence: selection.mustAvoidEvidence, actionVisibleFrom:selection.actionVisibleFrom,actionVisibleUntil:selection.actionVisibleUntil,hasCameraMotion:selection.hasCameraMotion,creditedExcerpt:candidate.creditedExcerpt||null,creditText:selection.creditText||null,creditPosition:selection.creditPosition||null,creditEntireExcerpt:selection.creditEntireExcerpt===true,relevance: {scorecard: selection.scorecard, reason: selection.reason, reviewedBy: provenance.agent}, inventoryBatchHash: inventory.batchHash, inventoryFileSha256: INVENTORY_SHA, inventoryProducerRunId: inventory.producerRunId, reviewerAgent:provenance.agent, reviewerRunId:provenance.runId, reviewProvenanceKind:provenance.kind, verifierAgent:agent, verifierRunId:runId, selectedAt: new Date().toISOString()});
  } else errors.push(`${item.name}: owned-library rung must be documented-miss or owned-selected`);
}
if (errors.length) throw new Error(`OWNED LIBRARY REVIEW REFUSED:\n- ${errors.join("\n- ")}`);

// Drop any prior manifest entry whose plan item is no longer owned-selected in THIS run -- e.g. it
// flipped to documented-miss -- so a verified local miss can never leave a stale "selected" asset
// behind in library_manifest.json for downstream consumers to trust (confirmed independently by
// both review sweeps: manifest previously only ever replaced same-name entries, never removed them).
const noLongerSelectedNames = new Set(plan.items.filter(entry => entry.tier === "owned-library" && entry.outcome !== "owned-selected").map(entry => entry.name));
const existing = fs.existsSync(MANIFEST) ? read(MANIFEST) : {schemaVersion: 1, assets: []};
const manifestChanged = (existing.assets || []).some(entry => noLongerSelectedNames.has(entry.name));
const manifest = {schemaVersion: 1, assets: [...(existing.assets || []).filter(entry => !selectedEntries.some(selected => selected.name === entry.name) && !noLongerSelectedNames.has(entry.name)), ...selectedEntries]};
const authorIdentities=[...new Map(reviewAuthors.map(row=>[`${row.kind}:${row.agent}:${row.runId}`,row])).values()];
const attestation = {schemaVersion: 2, episode: plan.episode, plan: PLAN_REL, ...PLAN_BINDING, inventory: INVENTORY_REL, inventorySha256: INVENTORY_SHA, inventoryBatchHash: inventory.batchHash, inventoryProducerRunId: inventory.producerRunId, review: path.relative(ROOT, REVIEW), reviewSha256: REVIEW_SHA, reviewContractSha256:REVIEW_CONTRACT, reviewAuthorAgent:review.authorAgent,reviewAuthorRunId:review.authorRunId,reviewAuthors:authorIdentities,verifierAgent:agent,verifierRunId:runId, verifiedMissCount: evidenceWrites.length, selectedCount: selectedEntries.length, reviewedAt: new Date().toISOString()};
const writes = [...evidenceWrites, ...(selectedEntries.length || manifestChanged ? [{file: MANIFEST, document: manifest}] : []), {file: OUT, document: attestation}];
for (const write of writes) fs.mkdirSync(path.dirname(write.file), {recursive: true});
for (const write of writes) fs.rmSync(`${write.file}.${process.pid}.tmp`, {force: true});
for (const write of writes) fs.writeFileSync(`${write.file}.${process.pid}.tmp`, `${JSON.stringify(write.document, null, 2)}\n`, {flag: "wx"});
for (const write of writes) fs.renameSync(`${write.file}.${process.pid}.tmp`, write.file);
console.log(`OWNED LIBRARY REVIEW PASS: ${evidenceWrites.length} verified misses, ${selectedEntries.length} selected assets -> ${path.relative(ROOT, OUT)}`);
