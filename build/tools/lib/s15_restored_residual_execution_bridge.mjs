import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import {isS15VerifierEdgeExcluded} from "./s15_verifier_exclusions.mjs";
import {loadEnv} from "./env.mjs";
import {geminiBucketSetDigest, geminiConfiguredKeyBucketPairs} from "./llm_client.mjs";
import {
  executionContractSha256,
  reviewAdmissibilityContractSha256,
  selectionProjectionSha256,
  canonicalReviewIdentity,
} from "./review_contract_identity.mjs";
import {assessS15StoredVerdict} from "./s15_exact_review_scope.mjs";
import {lookupLedgerVerdict, recordLedgerVerdict} from "./media_review_ledger.mjs";
import {assertInside} from "./files.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const sha256Value = value => crypto.createHash("sha256").update(JSON.stringify(canonicalReviewIdentity(value))).digest("hex");
const fail = message => { throw new Error(`s15 restored residual execution bridge: ${message}`); };

function bucketSet(values = []) {
  return [...new Set((Array.isArray(values) ? values : [values]).map(value => text(value)).filter(Boolean))].sort();
}

function own(object, key) {
  return object != null && Object.prototype.hasOwnProperty.call(object, key);
}

function routeBucketPolicy({root, route, adapter, fallbackBucket} = {}) {
  // Presence, rather than truthiness, is authoritative here. An explicitly empty restriction is
  // a deliberate fail-closed policy and must not be replaced with the historical/fallback bucket.
  let declared = null;
  outer: for (const holder of [adapter, route]) {
    for (const key of ["allowedProviderProjectKeyBuckets", "providerProjectKeyBuckets"]) {
      if (own(holder, key)) {
        declared = bucketSet(holder[key]);
        break outer;
      }
    }
  }
  const configured = bucketSet(geminiConfiguredKeyBucketPairs(loadEnv(root)).map(pair => pair.bucketId));
  const configuredSet = new Set(configured);
  // A declared route set may only select currently configured Gemini credentials. Never append a
  // stale selected/fallback bucket: if intersection is empty, fail before a seal can be persisted.
  const allowed = bucketSet((declared === null ? configured : declared).filter(bucket => configuredSet.has(bucket)));
  if (!allowed.length) fail("selected Gemini route has no currently configured allowed provider project/key bucket");
  return {
    allowedProviderProjectKeyBuckets: allowed,
    allowedProviderProjectKeyBucketsDigest: geminiBucketSetDigest(allowed),
    rotationOwner: "direct-gemini-adapter",
  };
}

function inside(root, value) {
  try {
    const resolved=assertInside(root,path.resolve(root,String(value || "").replaceAll("\\", "/")));
    return resolved===path.resolve(root)?null:resolved;
  } catch { return null; }
}

function selectedAdapter(route) {
  if (!route || route.routeUnavailableReason) return null;
  const selected = text(route.selected);
  return selected.includes("direct") ? route.directQualifiedAdapter : route.omniRoute;
}

function readJson(file, label) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { fail(`${label} is not valid JSON: ${error.message}`); }
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function atomicJson(root, relativePath, value) {
  const target = inside(root, relativePath);
  if (!target) fail("atomic output path escapes project");
  fs.mkdirSync(path.dirname(target), {recursive: true});
  const temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try { fs.renameSync(temp, target); return; }
    catch (error) {
      lastError = error;
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error?.code) || attempt === 4) break;
      const until = Date.now() + (25 * (attempt + 1));
      while (Date.now() < until) {}
    }
  }
  try { fs.rmSync(temp, {force: true}); } catch {}
  throw lastError;
}

function edgeKey({allocationId, candidateId, sourceWorkId = "", reviewContract = "", artifactHash = ""} = {}) {
  return [text(allocationId), text(candidateId), text(sourceWorkId), text(reviewContract), lower(artifactHash)].join("\0");
}

function stableStateProjection(selectionDoc) {
  return {
    items: clone(selectionDoc?.items || {}),
    assignmentState: clone(selectionDoc?.assignmentState || {}),
    verifierExclusions: clone(selectionDoc?.verifierExclusions || null),
    topLevelContracts: {
      reviewContractSha256: selectionDoc?.reviewContractSha256 ?? null,
      reviewAdmissibilityContractSha256: selectionDoc?.reviewAdmissibilityContractSha256 ?? null,
      reviewExecutionContractSha256: selectionDoc?.reviewExecutionContractSha256 ?? null,
      selectionProjectionSha256: selectionDoc?.selectionProjectionSha256 ?? null,
    },
  };
}

function canonicalizeAdmittedSelection({reviewSelection, reviewVerdict, allocationId, candidateId, reviewedCount} = {}) {
  const selection = clone(reviewSelection);
  if (!selection || typeof selection !== "object") fail("admitted review selection is missing");
  selection.pick = text(candidateId);
  selection.rejected = Array.isArray(selection.rejected) ? selection.rejected.map(clone) : [];
  if (reviewVerdict?.passesFloor === true) selection.reviewTier = "strict";
  else if (reviewVerdict?.passesTolerance === true) selection.reviewTier = "tolerant";
  if (selection.reviewTier === "tolerant" && text(selection.honestMissNote).length < 20) {
    const semantic = selection.scorecard?.semantic ?? reviewVerdict?.scorecard?.semantic ?? "?";
    const weighted = Number(reviewVerdict?.weighted);
    const weightedText = Number.isFinite(weighted) ? weighted.toFixed(1) : "?";
    selection.honestMissNote = `No candidate among the ${Math.max(1, Number(reviewedCount) || 1)} reviewed for "${allocationId}" cleared the strict 75/8 floor; picked the best genuinely on-topic candidate (weighted ${weightedText}/100, semantic ${semantic}/10) instead of failing the beat outright.`;
  }
  return selection;
}

// A restored selection may already contain the exact five-coordinate edge from
// the pre-canonical writer.  That row is not new evidence and must not be
// appended, but it is also not safe to reject merely because the canonical
// writer now carries a few derived fields.  Permit only the known lossless
// projection differences; every admissibility-bearing field remains covered by
// the final canonical identity comparison below.
function rawEquivalentExistingEdge(existing, canonical, {candidateId} = {}) {
  if (!existing || !canonical || typeof existing !== "object" || typeof canonical !== "object") return false;
  const normalized = clone(existing);
  const expectedCandidateId = text(candidateId || canonical.candidateId || canonical.id);
  const observedCandidateId = text(normalized.candidateId);
  if (observedCandidateId && observedCandidateId !== expectedCandidateId) return false;
  if (!observedCandidateId) normalized.candidateId = expectedCandidateId;
  const observedSelection = normalized.selection;
  const expectedSelection = canonical.selection;
  if (!observedSelection || typeof observedSelection !== "object" || !expectedSelection || typeof expectedSelection !== "object") return false;
  if (text(observedSelection.pick) !== expectedCandidateId) return false;
  if (observedSelection.rejected == null) observedSelection.rejected = [];
  else if (!Array.isArray(observedSelection.rejected)) return false;
  if (!text(observedSelection.reviewTier)) observedSelection.reviewTier = expectedSelection.reviewTier;
  if (text(observedSelection.reviewTier) !== text(expectedSelection.reviewTier)) return false;
  if (!text(observedSelection.honestMissNote)) observedSelection.honestMissNote = expectedSelection.honestMissNote;
  if (text(observedSelection.honestMissNote) !== text(expectedSelection.honestMissNote)) return false;
  // Parent reconciliation may project the exact edge into the provisional planner state.
  // That state is execution metadata, not admissibility evidence.  Permit only the known
  // provisional value when the sealed verdict has no state field; arbitrary/final state
  // remains a fail-closed mismatch.
  if (expectedSelection.selectionState == null && observedSelection.selectionState === "PROVISIONALLY_SELECTED") {
    delete normalized.selection.selectionState;
  }
  if (text(normalized.selection.selectionState) !== text(expectedSelection.selectionState)) return false;
  return sha256Value(normalized) === sha256Value(canonical);
}

function serializedJsonSha256(value) {
  return crypto.createHash("sha256").update(`${JSON.stringify(value, null, 2)}\n`).digest("hex");
}

function selectionShaMatches(value, expectedSha) {
  return sha256Value(value) === expectedSha || serializedJsonSha256(value) === expectedSha;
}

function selectionPreimageVariants({current, priorRows, allocationId, matchingIndex, targetKey} = {}) {
  const variants = [];
  const addVariant = value => {
    variants.push(value);
    // Hydration may complete a missing legacy episode identity in the same atomic
    // replace as the admitted edge.  Permit the exact preimage without weakening
    // the CAS: only the one known identity completion is projected away.
    if (text(value?.episode)) {
      const legacy = clone(value);
      delete legacy.episode;
      variants.push(legacy);
    }
  };
  const addRows = rows => {
    const value = clone(current);
    value.candidateVerdicts = value.candidateVerdicts && typeof value.candidateVerdicts === "object" ? value.candidateVerdicts : {};
    value.candidateVerdicts[allocationId] = rows;
    addVariant(value);
    if (rows.length === 0) {
      const deletedAllocation = clone(value);
      if (deletedAllocation.candidateVerdicts && typeof deletedAllocation.candidateVerdicts === "object") {
        delete deletedAllocation.candidateVerdicts[allocationId];
        addVariant(deletedAllocation);
        if (!Object.keys(deletedAllocation.candidateVerdicts).length) {
          const deletedContainer = clone(deletedAllocation);
          delete deletedContainer.candidateVerdicts;
          addVariant(deletedContainer);
        }
      }
    }
  };
  const withoutRows = priorRows.filter(row => edgeKey({allocationId, candidateId: row?.candidateId || row?.id, sourceWorkId: row?.sourceWorkId, reviewContract: row?.reviewContract || current.reviewContractSha256, artifactHash: row?.artifactHash || row?.contentHash}) !== targetKey);
  if (matchingIndex >= 0) {
    const canonicalRow = priorRows[matchingIndex];
    const optionalFields = [
      ["candidateId"],
      ["selection", "rejected"],
      ["selection", "reviewTier"],
      ["selection", "honestMissNote"],
      ["selection", "selectionState"],
    ];
    const legacySelectionStates = canonicalRow?.selection?.selectionState == null
      ? [null, "PROVISIONALLY_SELECTED"]
      : [null];
    for (const legacySelectionState of legacySelectionStates) {
      for (let mask = 1; mask < (1 << optionalFields.length); mask += 1) {
        const rawRow = clone(canonicalRow);
        if (legacySelectionState) rawRow.selection.selectionState = legacySelectionState;
        for (let index = 0; index < optionalFields.length; index += 1) if (mask & (1 << index)) {
          const [holder, key] = optionalFields[index].length === 1 ? [null, optionalFields[index][0]] : optionalFields[index];
          if (holder === "selection") delete rawRow.selection?.[key];
          else delete rawRow[key];
        }
        addRows(priorRows.map((row, index) => index === matchingIndex ? rawRow : row));
      }
    }
  }
  addRows(withoutRows);
  return variants;
}

function requireSha(value, label) {
  if (!SHA256.test(lower(value))) fail(`${label} is missing or malformed`);
  return lower(value);
}

function ledgerEntryMatches(entry, {candidate, artifactHash, reviewInputSha256, allocationId, sourceWorkId, reviewContract} = {}) {
  if (!entry || lower(entry.contentSha256) !== lower(artifactHash) || lower(entry.reviewInputSha256) !== lower(reviewInputSha256)) return false;
  if (text(entry.provider) !== text(candidate?.provider) || text(entry.providerId) !== text(candidate?.providerId || candidate?.id)) return false;
  const row = entry.verdict || {};
  return text(row.id) === text(candidate?.id)
    && lower(row.contentHash || row.artifactHash) === lower(artifactHash)
    && text(row.allocationId) === text(allocationId)
    && text(row.sourceWorkId) === text(sourceWorkId)
    && text(row.reviewContract) === text(reviewContract);
}

// Legacy ledger rows may predate allocationId/reviewContract fields. They are
// admissible only when the immutable sidecar's raw verdict/selection and route
// identity are an exact match. A later canonical write upgrades the row to the
// full edge shape checked by ledgerEntryMatches above.
function ledgerEntryMatchesSidecar(entry, {candidate, artifactHash, reviewInputSha256, reviewVerdict, reviewSelection, semanticContract} = {}) {
  if (!entry || lower(entry.contentSha256) !== lower(artifactHash) || lower(entry.reviewInputSha256) !== lower(reviewInputSha256)) return false;
  if (text(entry.provider) !== text(candidate?.provider) || text(entry.providerId) !== text(candidate?.providerId || candidate?.id)) return false;
  const row = entry.verdict || {};
  const observedSelection = row.selection || {};
  const expectedSelection = reviewSelection || reviewVerdict?.selection || {};
  const expectedAuthoredBy = expectedSelection.authoritativeAuthoredBy || expectedSelection.authoredBy || null;
  const observedAuthoredBy = entry.authoredBy || observedSelection.authoritativeAuthoredBy || observedSelection.authoredBy || null;
  const scorecard = value => value == null ? null : sha256Value(value);
  const same = (observed, expected) => observed == null ? expected == null : expected != null && scorecard(observed) === scorecard(expected);
  if (text(observedSelection.pick) !== text(candidate?.id)) return false;
  if (lower(row.contentHash || row.artifactHash || entry.contentSha256) !== lower(artifactHash)) return false;
  if (text(row.allocationId) && text(row.allocationId) !== text(reviewVerdict?.allocationId)) return false;
  if (text(row.candidateId) && text(row.candidateId) !== text(candidate?.id)) return false;
  if (text(row.reviewContract) && text(row.reviewContract) !== text(reviewVerdict?.reviewContract)) return false;
  if (text(row.sourceWorkId) && text(row.sourceWorkId) !== text(reviewVerdict?.sourceWorkId || expectedSelection.sourceWorkId || "")) return false;
  for (const key of ["weighted", "passesFloor", "passesTolerance"]) if (row[key] !== undefined && row[key] !== reviewVerdict?.[key]) return false;
  for (const key of ["scorecard", "reason", "verifiedContent", "mustShowEvidence", "mustAvoidEvidence", "rightsVerdict", "rightsEvidence"]) {
    const expected = reviewVerdict?.[key] ?? expectedSelection?.[key];
    const observed = row[key] ?? observedSelection?.[key];
    if (!same(observed, expected)) return false;
  }
  const observedStable = row.reviewAdmissibilityContractSha256 || observedSelection.reviewAdmissibilityContractSha256;
  if (lower(observedStable) !== lower(semanticContract)) return false;
  for (const key of ["reviewExecutionContractSha256", "selectionProjectionSha256"]) {
    const expected = reviewVerdict?.[key] || expectedSelection?.[key];
    const observed = row[key] || observedSelection?.[key];
    if (expected && lower(observed) !== lower(expected)) return false;
  }
  if (!observedAuthoredBy?.model || !expectedAuthoredBy?.model) return false;
  const expectedIdentity = {
    provider: expectedAuthoredBy.provider,
    model: expectedAuthoredBy.actualResolvedModel || expectedAuthoredBy.model,
    actualProvider: expectedAuthoredBy.actualResolvedProvider || expectedAuthoredBy.provider,
    bucket: expectedAuthoredBy.actualProviderProjectKeyBucket || expectedAuthoredBy.providerProjectKeyBucket || expectedAuthoredBy.routeProvenance?.actualProviderProjectKeyBucket || expectedAuthoredBy.routeProvenance?.providerProjectKeyBucket,
    fingerprint: expectedAuthoredBy.actualQualificationFingerprint || expectedAuthoredBy.qualificationFingerprint || expectedAuthoredBy.routeProvenance?.actualQualificationFingerprint || expectedAuthoredBy.routeProvenance?.qualificationFingerprint,
  };
  const observedIdentity = {
    provider: observedAuthoredBy.provider,
    model: observedAuthoredBy.actualResolvedModel || observedAuthoredBy.model,
    actualProvider: observedAuthoredBy.actualResolvedProvider || observedAuthoredBy.provider,
    bucket: observedAuthoredBy.actualProviderProjectKeyBucket || observedAuthoredBy.providerProjectKeyBucket || observedAuthoredBy.routeProvenance?.actualProviderProjectKeyBucket || observedAuthoredBy.routeProvenance?.providerProjectKeyBucket,
    fingerprint: observedAuthoredBy.actualQualificationFingerprint || observedAuthoredBy.qualificationFingerprint || observedAuthoredBy.routeProvenance?.actualQualificationFingerprint || observedAuthoredBy.routeProvenance?.qualificationFingerprint,
  };
  return text(observedIdentity.provider) === text(expectedIdentity.provider)
    && text(observedIdentity.model) === text(expectedIdentity.model)
    && text(observedIdentity.actualProvider) === text(expectedIdentity.actualProvider)
    && text(observedIdentity.bucket) === text(expectedIdentity.bucket)
    && text(observedIdentity.fingerprint) === text(expectedIdentity.fingerprint);
}

export function buildS15RestoredResidualExecutionBridge({
  root = process.cwd(),
  planPath,
  planSha256,
  routeSummaryPath,
  routeSummarySha256,
  unitSelector,
  candidatesPath = "assets/history/_review/candidates.json",
  selectionsPath = "assets/history/_review/selections.json",
} = {}) {
  const planFile = inside(root, planPath);
  const routeFile = inside(root, routeSummaryPath);
  const candidateFile = inside(root, candidatesPath);
  const selectionFile = inside(root, selectionsPath);
  if (!planFile || !routeFile || !candidateFile || !selectionFile) fail("an input path is missing or unsafe");
  if (!SHA256.test(lower(planSha256)) || !SHA256.test(lower(routeSummarySha256))) fail("plan or route-summary SHA is missing");
  for (const file of [planFile, routeFile, candidateFile, selectionFile]) if (!fs.existsSync(file)) fail(`input is missing: ${path.relative(root, file)}`);
  if (sha256File(planFile) !== lower(planSha256)) fail("plan bytes drifted");
  if (sha256File(routeFile) !== lower(routeSummarySha256)) fail("route-summary bytes drifted");

  const plan = JSON.parse(fs.readFileSync(planFile, "utf8"));
  const routeSummary = JSON.parse(fs.readFileSync(routeFile, "utf8"));
  const candidates = JSON.parse(fs.readFileSync(candidateFile, "utf8"));
  const selections = JSON.parse(fs.readFileSync(selectionFile, "utf8"));
  if (plan.kind !== "s15-restored-residual-dispatch-summary-v1" || plan.status !== "read-only-plan" || plan.stage !== "S15" || !text(plan.planIdentity)) fail("plan identity is malformed");
  if (plan.episode !== routeSummary.episode || plan.episode !== candidates.episode || lower(plan.batchHash) !== lower(routeSummary.batchHash) || lower(plan.batchHash) !== lower(candidates.batchHash)) fail("episode or batch identity differs across sealed inputs");

  const [allocationId, candidateId] = text(unitSelector).split("::");
  if (!allocationId || !candidateId) fail("unit selector must be allocationId::candidateId");
  const matches = (Array.isArray(plan.units) ? plan.units : []).filter(row => text(row.allocationId) === allocationId && text(row.candidateId) === candidateId);
  if (matches.length !== 1) fail(matches.length ? "unit selector is ambiguous" : "unit is outside the restored residual plan");
  const unit = matches[0];
  if ((unit.evidenceSources || []).length || unit.evidenceValidation?.admissible === true) fail("unit already has admissible evidence");
  if (!SHA256.test(lower(unit.artifactHash)) || !text(unit.reviewContract) || !["image-semantic", "temporal-video-review"].includes(text(unit.capability))) fail("unit binding is incomplete");
  if (!SHA256.test(lower(unit.reviewAdmissibilityContractSha256)) || !SHA256.test(lower(unit.reviewExecutionContractSha256)) || !SHA256.test(lower(unit.selectionProjectionSha256))) fail("stable review-unit identities are missing");
  if (unit.reviewAdmissibilityManifest && reviewAdmissibilityContractSha256(unit.reviewAdmissibilityManifest) !== lower(unit.reviewAdmissibilityContractSha256)) fail("review admissibility manifest drifted");
  if (unit.reviewExecutionManifest && executionContractSha256(unit.reviewExecutionManifest) !== lower(unit.reviewExecutionContractSha256)) fail("review execution manifest drifted");
  if (unit.selectionProjectionManifest && selectionProjectionSha256(unit.selectionProjectionManifest) !== lower(unit.selectionProjectionSha256)) fail("selection projection manifest drifted");
  if (isS15VerifierEdgeExcluded(selections.verifierExclusions, unit)) fail("unit is canonically verifier-excluded");

  const candidate = candidates.items?.[allocationId]?.candidates?.find(row => text(row?.id) === candidateId);
  if (!candidate) fail("candidate is absent from the current batch");
  const artifactPath = candidate.mediaType === "video" ? candidate.localStrip : candidate.mediaType === "audio" ? candidate.localWaveform : candidate.localPreview;
  const artifactFile = inside(root, artifactPath);
  if (!artifactFile || !fs.existsSync(artifactFile) || sha256File(artifactFile) !== lower(unit.artifactHash) || lower(candidate.reviewEvidence?.artifactSha256) !== lower(unit.artifactHash)) fail("candidate artifact is missing or hash-drifted");

  const route = routeSummary.routing?.[unit.capability];
  const adapter = selectedAdapter(route);
  if (!adapter) fail(`qualified ${unit.capability} route is unavailable`);
  const selected = text(route.selected);
  const actualProvider = lower(adapter.actualResolvedProvider || adapter.provider);
  const actualModel = text(adapter.actualResolvedModel || adapter.model);
  const fingerprint = text(adapter.actualQualificationFingerprint || adapter.qualificationFingerprint);
  const configuredBuckets = actualProvider === "gemini" ? geminiConfiguredKeyBucketPairs(loadEnv(root)).map(pair => pair.bucketId) : [];
  const bucket = text(adapter.actualProviderProjectKeyBucket || adapter.providerProjectKeyBucket || route.providerProjectKeyBucket || configuredBuckets[0]);
  const contract = text(adapter.adapterContractVersion || adapter.contract || route.contract);
  if (!actualProvider || !actualModel || !fingerprint || !bucket || !contract) fail("selected route lacks complete resolved qualification provenance");
  if (text(unit.reviewContract) !== text(selections.reviewContractSha256)) fail("unit review contract is no longer current");
  const bucketPolicy = actualProvider === "gemini"
    ? routeBucketPolicy({root, route, adapter, fallbackBucket: bucket})
    : {allowedProviderProjectKeyBuckets: bucketSet([bucket]), allowedProviderProjectKeyBucketsDigest: geminiBucketSetDigest([bucket]), rotationOwner: null};
  const sealedAdapter = {
    ...adapter,
    providerProjectKeyBucket: bucket,
    actualProviderProjectKeyBucket: bucket,
    allowedProviderProjectKeyBuckets: bucketPolicy.allowedProviderProjectKeyBuckets,
    allowedProviderProjectKeyBucketsDigest: bucketPolicy.allowedProviderProjectKeyBucketsDigest,
    rotationOwner: bucketPolicy.rotationOwner,
  };
  const sealedRoute = {
    ...route,
    directQualifiedAdapter: selected.includes("direct") ? sealedAdapter : route.directQualifiedAdapter,
    omniRoute: selected.includes("direct") ? route.omniRoute : sealedAdapter,
    allowedProviderProjectKeyBuckets: bucketPolicy.allowedProviderProjectKeyBuckets,
    allowedProviderProjectKeyBucketsDigest: bucketPolicy.allowedProviderProjectKeyBucketsDigest,
    rotationOwner: bucketPolicy.rotationOwner,
  };

  const canonicalUnit = {...unit, artifactPath: path.relative(root, artifactFile).replaceAll("\\", "/")};
  const executionIdentity = crypto.createHash("sha256").update(JSON.stringify([plan.planIdentity, lower(planSha256), allocationId, candidateId, lower(unit.artifactHash), unit.reviewContract, unit.capability, lower(routeSummarySha256)])).digest("hex");
  return {
    executionIdentity,
    plan,
    candidate,
    routeExpectation: {
      requestedCapability: unit.capability,
      routeId: text(adapter.route || route.selected),
      requestedProvider: lower(adapter.provider),
      requestedModel: text(adapter.model),
      actualResolvedProvider: actualProvider,
      actualResolvedModel: actualModel,
      adapterContractVersion: contract,
      qualificationFingerprint: fingerprint,
      actualQualificationFingerprint: fingerprint,
      providerProjectKeyBucket: bucket,
      actualProviderProjectKeyBucket: bucket,
      reviewAdmissibilityContractSha256: lower(unit.reviewAdmissibilityContractSha256),
      reviewExecutionContractSha256: lower(unit.reviewExecutionContractSha256),
      selectionProjectionSha256: lower(unit.selectionProjectionSha256),
      allowedProviderProjectKeyBuckets: bucketPolicy.allowedProviderProjectKeyBuckets,
      allowedProviderProjectKeyBucketsDigest: bucketPolicy.allowedProviderProjectKeyBucketsDigest,
      rotationOwner: bucketPolicy.rotationOwner,
      directBypassReason: text(route.bypassReason) || null,
    },
    summary: {
      schemaVersion: 1,
      kind: "s15-restored-residual-execution-seal-v1",
      status: "read-only-plan",
      episode: plan.episode,
      stage: "S15",
      batchHash: plan.batchHash,
      recoveryId: "",
      frontierDigest: executionIdentity,
      executionIdentity,
      reviewAdmissibilityContractSha256: lower(unit.reviewAdmissibilityContractSha256),
      reviewExecutionContractSha256: lower(unit.reviewExecutionContractSha256),
      selectionProjectionSha256: lower(unit.selectionProjectionSha256),
      planIdentity: plan.planIdentity,
      parentPlanPath: path.relative(root, planFile).replaceAll("\\", "/"),
      parentPlanSha256: lower(planSha256),
      routeQualificationPath: path.relative(root, routeFile).replaceAll("\\", "/"),
      routeQualificationSha256: lower(routeSummarySha256),
      candidateBatchPath: path.relative(root, candidateFile).replaceAll("\\", "/"),
      candidateBatchSha256: sha256File(candidateFile),
      verifierExclusions: selections.verifierExclusions || null,
      units: [canonicalUnit],
      routing: {[unit.capability]: sealedRoute},
      transmissionOpened: false,
      providerCalls: 0,
      networkRequests: 0,
      adaptiveWidening: false,
      broadReplayForbidden: true,
    },
  };
}

export function persistS15RestoredResidualExecutionSeal({root = process.cwd(), summary, outputPath} = {}) {
  const target = inside(root, outputPath);
  if (!target || !summary) fail("execution seal output is missing or unsafe");
  fs.mkdirSync(path.dirname(target), {recursive: true});
  const temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(summary, null, 2)}\n`);
  fs.renameSync(temp, target);
  return {path: path.relative(root, target).replaceAll("\\", "/"), sha256: sha256File(target)};
}

/**
 * Rehydrate execution authority from the immutable execution-seal bytes alone.
 * The parent plan/route files referenced by a seal may have been regenerated
 * after the provider call; those current files are intentionally not read here.
 * Current candidate/artifact and selections bytes remain live CAS inputs and are
 * checked by the persistence API immediately before mutation.
 */
export function buildS15RestoredResidualExecutionBridgeFromSeal({
  root = process.cwd(),
  seal,
  sealSha256,
  unitSelector,
  candidatesPath,
  selectionsPath = "assets/history/_review/selections.json",
} = {}) {
  if (!seal || seal.kind !== "s15-restored-residual-execution-seal-v1" || seal.status !== "read-only-plan" || seal.stage !== "S15") fail("immutable execution seal is malformed");
  if (!text(seal.executionIdentity) || text(seal.frontierDigest) !== text(seal.executionIdentity)) fail("immutable execution seal identity is incomplete");
  if (!SHA256.test(lower(sealSha256))) fail("immutable execution seal SHA is missing or malformed");
  const candidateFile = inside(root, candidatesPath || seal.candidateBatchPath);
  const selectionFile = inside(root, selectionsPath);
  if (!candidateFile || !selectionFile || !fs.existsSync(candidateFile) || !fs.existsSync(selectionFile)) fail("immutable seal current inputs are missing");
  if (lower(seal.candidateBatchSha256) !== sha256File(candidateFile)) fail("current candidate batch drifted from immutable execution seal");
  const candidates = readJson(candidateFile, "candidate batch");
  const selections = readJson(selectionFile, "selections");
  if (text(candidates.episode) !== text(seal.episode) || lower(candidates.batchHash) !== lower(seal.batchHash)) fail("candidate batch episode/batch differs from immutable execution seal");
  const [allocationId, candidateId] = text(unitSelector).split("::");
  if (!allocationId || !candidateId) fail("unit selector must be allocationId::candidateId");
  const matches = (Array.isArray(seal.units) ? seal.units : []).filter(row => text(row?.allocationId) === allocationId && text(row?.candidateId) === candidateId);
  if (matches.length !== 1) fail(matches.length ? "unit selector is ambiguous in immutable execution seal" : "unit is outside immutable execution seal");
  const unit = clone(matches[0]);
  if (!SHA256.test(lower(unit.artifactHash)) || !text(unit.reviewContract) || !["image-semantic", "temporal-video-review"].includes(text(unit.capability))) fail("immutable sealed unit binding is incomplete");
  if (!SHA256.test(lower(unit.reviewAdmissibilityContractSha256)) || !SHA256.test(lower(unit.reviewExecutionContractSha256)) || !SHA256.test(lower(unit.selectionProjectionSha256))) fail("immutable sealed review identities are missing");
  if (unit.reviewAdmissibilityManifest && reviewAdmissibilityContractSha256(unit.reviewAdmissibilityManifest) !== lower(unit.reviewAdmissibilityContractSha256)) fail("immutable sealed admissibility manifest drifted");
  if (unit.reviewExecutionManifest && executionContractSha256(unit.reviewExecutionManifest) !== lower(unit.reviewExecutionContractSha256)) fail("immutable sealed execution manifest drifted");
  if (unit.selectionProjectionManifest && selectionProjectionSha256(unit.selectionProjectionManifest) !== lower(unit.selectionProjectionSha256)) fail("immutable sealed projection manifest drifted");
  if (isS15VerifierEdgeExcluded(selections.verifierExclusions, unit)) fail("unit is canonically verifier-excluded");
  const candidate = candidates.items?.[allocationId]?.candidates?.find(row => text(row?.id) === candidateId);
  if (!candidate) fail("candidate is absent from current batch");
  const artifactPath = candidate.mediaType === "video" ? candidate.localStrip : candidate.mediaType === "audio" ? candidate.localWaveform : candidate.localPreview;
  const artifactFile = inside(root, artifactPath);
  if (!artifactFile || !fs.existsSync(artifactFile) || sha256File(artifactFile) !== lower(unit.artifactHash) || lower(candidate.reviewEvidence?.artifactSha256) !== lower(unit.artifactHash)) fail("candidate artifact is missing or hash-drifted");

  const route = seal.routing?.[unit.capability];
  if (!route || route.routeUnavailableReason) fail(`qualified ${unit.capability} route is unavailable in immutable execution seal`);
  const selected = text(route.selected);
  const adapter = selected.includes("direct") ? route.directQualifiedAdapter : route.omniRoute;
  if (!adapter) fail("immutable execution seal route adapter is missing");
  const actualProvider = lower(route.actualResolvedProvider || adapter.actualResolvedProvider || adapter.provider);
  const actualModel = text(route.actualResolvedModel || adapter.actualResolvedModel || adapter.model);
  const fingerprint = text(route.actualQualificationFingerprint || adapter.actualQualificationFingerprint || route.qualificationFingerprint || adapter.qualificationFingerprint);
  const bucket = text(route.actualProviderProjectKeyBucket || adapter.actualProviderProjectKeyBucket || route.providerProjectKeyBucket || adapter.providerProjectKeyBucket);
  const contract = text(route.adapterContractVersion || adapter.adapterContractVersion || adapter.contract || route.contract);
  const allowedBuckets = bucketSet(route.allowedProviderProjectKeyBuckets || adapter.allowedProviderProjectKeyBuckets || [bucket]);
  const allowedBucketsDigest = text(route.allowedProviderProjectKeyBucketsDigest || adapter.allowedProviderProjectKeyBucketsDigest || geminiBucketSetDigest(allowedBuckets));
  if (!actualProvider || !actualModel || !fingerprint || !bucket || !contract || !allowedBuckets.length) fail("immutable execution seal route provenance is incomplete");
  if (allowedBucketsDigest !== geminiBucketSetDigest(allowedBuckets) || !allowedBuckets.includes(bucket)) fail("immutable execution seal route bucket policy drifted");
  const canonicalUnit = {...unit, artifactPath: path.relative(root, artifactFile).replaceAll("\\", "/")};
  const sealedPlan = {
    kind: "s15-restored-residual-dispatch-summary-v1",
    status: "read-only-plan",
    stage: "S15",
    episode: seal.episode,
    batchHash: seal.batchHash,
    planIdentity: seal.planIdentity,
    units: [canonicalUnit],
  };
  const sealedRoute = {
    ...route,
    selected,
    actualResolvedProvider: actualProvider,
    actualResolvedModel: actualModel,
    qualificationFingerprint: fingerprint,
    actualQualificationFingerprint: fingerprint,
    providerProjectKeyBucket: bucket,
    actualProviderProjectKeyBucket: bucket,
    adapterContractVersion: contract,
    allowedProviderProjectKeyBuckets: allowedBuckets,
    allowedProviderProjectKeyBucketsDigest: allowedBucketsDigest,
  };
  return {
    sealAuthority: true,
    executionIdentity: text(seal.executionIdentity),
    sealedPlan,
    plan: sealedPlan,
    candidate,
    routeExpectation: {
      requestedCapability: unit.capability,
      routeId: text(adapter.route || route.selected),
      requestedProvider: lower(adapter.requestedProvider || adapter.provider || route.requestedProvider),
      requestedModel: text(adapter.requestedModel || adapter.model || route.requestedModel),
      actualResolvedProvider: actualProvider,
      actualResolvedModel: actualModel,
      adapterContractVersion: contract,
      qualificationFingerprint: fingerprint,
      actualQualificationFingerprint: fingerprint,
      providerProjectKeyBucket: bucket,
      actualProviderProjectKeyBucket: bucket,
      reviewAdmissibilityContractSha256: lower(unit.reviewAdmissibilityContractSha256),
      reviewExecutionContractSha256: lower(unit.reviewExecutionContractSha256),
      selectionProjectionSha256: lower(unit.selectionProjectionSha256),
      allowedProviderProjectKeyBuckets: allowedBuckets,
      allowedProviderProjectKeyBucketsDigest: allowedBucketsDigest,
      rotationOwner: text(route.rotationOwner || adapter.rotationOwner) || null,
      directBypassReason: text(route.bypassReason) || null,
    },
    summary: {
      ...clone(seal),
      units: [canonicalUnit],
      executionIdentity: text(seal.executionIdentity),
      frontierDigest: text(seal.executionIdentity),
      candidateBatchPath: path.relative(root, candidateFile).replaceAll("\\", "/"),
      candidateBatchSha256: sha256File(candidateFile),
      routing: {[unit.capability]: sealedRoute},
      transmissionOpened: false,
      providerCalls: 0,
      networkRequests: 0,
      adaptiveWidening: false,
      broadReplayForbidden: true,
      executionSealSha256: lower(sealSha256),
    },
  };
}

export function validateS15RestoredResidualVerdict({execution, reviewVerdict, reviewSelection} = {}) {
  const unit = execution?.summary?.units?.[0];
  const expected = execution?.routeExpectation || {};
  const authoredBy = reviewSelection?.authoritativeAuthoredBy || reviewSelection?.authoredBy || null;
  const provenance = authoredBy?.routeProvenance || {};
  const actualProvider = lower(authoredBy?.actualResolvedProvider || authoredBy?.provider);
  const actualModel = text(authoredBy?.actualResolvedModel || authoredBy?.model);
  const fingerprint = text(authoredBy?.actualQualificationFingerprint || provenance.actualQualificationFingerprint || provenance.qualificationFingerprint);
  const bucket = text(authoredBy?.actualProviderProjectKeyBucket || provenance.actualProviderProjectKeyBucket || provenance.providerProjectKeyBucket);
  const verdictHash = lower(reviewVerdict?.contentHash || reviewVerdict?.artifactHash);
  const allowedBuckets = bucketSet(expected.allowedProviderProjectKeyBuckets);
  const allowedBucketsDigest = text(expected.allowedProviderProjectKeyBucketsDigest);
  const calculatedDigest = geminiBucketSetDigest(allowedBuckets);
  if (!unit || lower(reviewVerdict?.reviewAdmissibilityContractSha256) !== lower(unit?.reviewAdmissibilityContractSha256)
    || lower(reviewVerdict?.reviewExecutionContractSha256) !== lower(unit?.reviewExecutionContractSha256)
    || lower(reviewVerdict?.selectionProjectionSha256) !== lower(unit?.selectionProjectionSha256)
    || lower(reviewSelection?.reviewAdmissibilityContractSha256 || reviewSelection?.routeProvenance?.reviewAdmissibilityContractSha256) !== lower(unit?.reviewAdmissibilityContractSha256)) {
    fail("review contract identity or projection drifted");
  }
  // Rotation is explicit route policy.  Do not turn a singleton sealed set into a
  // fixed route: the current bucket may be B while the historical expected bucket is A.
  const rotating = text(expected.rotationOwner) === "direct-gemini-adapter";
  if (allowedBucketsDigest && allowedBucketsDigest !== calculatedDigest) fail("sealed Gemini bucket-membership digest drifted");
  if (rotating && (!allowedBuckets.length || !SHA256.test(allowedBucketsDigest) || !allowedBucketsDigest || allowedBucketsDigest !== calculatedDigest || !allowedBuckets.includes(bucket))) fail("review verdict resolved provenance or exact unit identity mismatched");
  if (!unit || !reviewVerdict || !reviewSelection || reviewSelection.pick !== unit.candidateId
    || verdictHash !== lower(unit.artifactHash) || text(reviewVerdict.reviewContract) !== text(unit.reviewContract)
    || actualProvider !== lower(expected.actualResolvedProvider) || actualModel !== text(expected.actualResolvedModel)
    || fingerprint !== text(expected.qualificationFingerprint)
    || (!rotating && bucket !== text(expected.providerProjectKeyBucket))
    || (allowedBuckets.length > 0 && !allowedBuckets.includes(bucket))) {
    fail("review verdict resolved provenance or exact unit identity mismatched");
  }
  return {unit, expected, actualProvider, actualModel, fingerprint, bucket};
}

export function admitS15RestoredResidualVerdict({execution, reviewVerdict, reviewSelection, selectionDoc} = {}) {
  const validated = validateS15RestoredResidualVerdict({execution, reviewVerdict, reviewSelection});
  const next = JSON.parse(JSON.stringify(selectionDoc || {}));
  next.candidateVerdicts = next.candidateVerdicts || {};
  const prior = new Map((next.candidateVerdicts[validated.unit.allocationId] || []).map(row => [text(row?.id), row]));
  // The independently validated selection carries the actual resolved bucket. Bind it into the
  // stored verdict even if a caller supplied a stale/shallow verdict wrapper, so ledger/evidence
  // cannot silently revert B to the historical sealed bucket A after admission.
  prior.set(validated.unit.candidateId, {...reviewVerdict, selection: reviewSelection});
  next.candidateVerdicts[validated.unit.allocationId] = [...prior.values()];
  return {selectionDoc: next, ...validated};
}

/**
 * Persist exactly one already-admitted restored-residual verdict.  This is intentionally a
 * narrow state-owner operation: it never runs the global reducer and never calls the broad
 * reviewer flush.  All identity checks complete before the canonical ledger/selection writes.
 */
export function persistAdmittedS15RestoredResidualVerdict({
  root = process.cwd(),
  execution,
  reviewVerdict,
  reviewSelection,
  reviewInputSha256,
  sourceSidecarPath,
  sourceSidecarSHA256,
  sourceSidecarSha256,
  parentSnapshotPath,
  parentSnapshotSHA256,
  parentSnapshotSha256,
  planPath,
  planSHA256,
  planSha256,
  selectionsPath = "assets/history/_review/selections.json",
  expectedSelectionsSHA,
  expectedSelectionsSha256,
  receiptPath,
  requireExistingLedger = false,
} = {}) {
  const unit = execution?.summary?.units?.[0];
  if (!execution?.summary || !unit) fail("execution seal/unit is missing");
  const sidecarSha = requireSha(sourceSidecarSHA256 || sourceSidecarSha256, "source sidecar SHA");
  const parentSha = requireSha(parentSnapshotSHA256 || parentSnapshotSha256, "parent snapshot SHA");
  const sealedPlanSha = requireSha(planSHA256 || planSha256, "sealed plan SHA");
  const expectedSelectionSha = requireSha(expectedSelectionsSHA || expectedSelectionsSha256, "expected selections SHA");
  const inputSha = requireSha(reviewInputSha256, "review input SHA");
  const sidecarFile = inside(root, sourceSidecarPath);
  const parentFile = inside(root, parentSnapshotPath);
  const planFile = inside(root, planPath);
  const selectionFile = inside(root, selectionsPath);
  const receiptFile = inside(root, receiptPath);
  if (!sidecarFile || !parentFile || !planFile || !selectionFile || !receiptFile) fail("hydration path is missing or unsafe");
  for (const [file, label] of [[sidecarFile, "source sidecar"], [parentFile, "parent snapshot"], [planFile, "sealed plan"], [selectionFile, "selections"]]) {
    if (!fs.existsSync(file)) fail(`${label} is missing`);
  }

  // A completed receipt is the only permitted restart shortcut. It still requires the current
  // canonical bytes to equal the recorded after-state; a foreign receipt cannot suppress CAS.
  const existingReceipt = fs.existsSync(receiptFile) ? readJson(receiptFile, "hydration receipt") : null;
  const currentSelectionSha = sha256File(selectionFile);
  const executionIdentity = text(execution.executionIdentity || execution.summary.executionIdentity);
  const reviewExecutionSha = text(unit.reviewExecutionContractSha256);
  const selectionProjectionSha = text(unit.selectionProjectionSha256);
  if (existingReceipt && existingReceipt.kind === "s15-restored-residual-hydration-receipt-v1"
    && text(existingReceipt.executionIdentity) === executionIdentity
    && text(existingReceipt.reviewInputSha256) === inputSha
    && lower(existingReceipt.sourceSidecarSha256) === sidecarSha
    && lower(existingReceipt.parentSnapshotSha256) === parentSha
    && lower(existingReceipt.planSha256) === sealedPlanSha
    && text(existingReceipt.reviewExecutionContractSha256) === reviewExecutionSha
    && text(existingReceipt.selectionProjectionSha256) === selectionProjectionSha
    && lower(existingReceipt.afterSelectionsSha256) === currentSelectionSha
    && existingReceipt.providerCalls === 0
    && existingReceipt.networkRequests === 0
    && existingReceipt.transmissionOpened === false
    && sha256File(sidecarFile) === sidecarSha
    && sha256File(parentFile) === parentSha
    && sha256File(planFile) === sealedPlanSha) {
    return {status: "already-applied", idempotent: true, receipt: existingReceipt, beforeSelectionsSha256: existingReceipt.beforeSelectionsSha256, afterSelectionsSha256: currentSelectionSha};
  }

  if (sha256File(sidecarFile) !== sidecarSha) fail("source sidecar bytes drifted");
  if (sha256File(parentFile) !== parentSha) fail("parent snapshot bytes drifted");
  if (sha256File(planFile) !== sealedPlanSha) fail("sealed plan bytes drifted");

  const plan = execution?.sealAuthority
    ? clone(execution.sealedPlan || execution.plan)
    : readJson(planFile, "sealed plan");
  const parent = readJson(parentFile, "parent snapshot");
  const sidecar = readJson(sidecarFile, "source sidecar");
  const current = readJson(selectionFile, "selections");
  const expectedEpisode = text(execution.plan?.episode || execution.summary.episode);
  const expectedBatch = lower(execution.plan?.batchHash || execution.summary.batchHash);
  const allocationId = text(unit.allocationId);
  const candidateId = text(unit.candidateId);
  const sourceWorkId = text(unit.sourceWorkId);
  const artifactHash = lower(unit.artifactHash);
  const semanticContract = lower(unit.reviewAdmissibilityContractSha256);
  const reviewContract = text(unit.reviewContract);
  if (plan.kind !== "s15-restored-residual-dispatch-summary-v1" || plan.status !== "read-only-plan" || plan.stage !== "S15") fail("sealed plan kind/status is not exact");
  if (text(plan.episode) !== expectedEpisode || lower(plan.batchHash) !== expectedBatch || text(plan.planIdentity) !== text(execution.plan?.planIdentity || plan.planIdentity)) fail("sealed plan identity does not match execution");
  if (text(parent.kind) !== "s15-parent-assignment-snapshot-v1" || text(parent.episode) !== expectedEpisode || lower(parent.currentBatchHash) !== expectedBatch || !SHA256.test(lower(parent.parentAssignmentSha256))) fail("parent snapshot identity is not exact");
  if (text(current.episode) && text(current.episode) !== expectedEpisode) fail("selections episode drifted");
  if (lower(current.batchHash) !== expectedBatch) fail("selections batch drifted");
  if (!execution?.sealAuthority && text(execution.summary.parentPlanSha256) && lower(execution.summary.parentPlanSha256) !== sealedPlanSha) fail("execution seal plan SHA drifted");
  if (lower(execution.summary.batchHash) !== expectedBatch || text(execution.summary.episode) !== expectedEpisode) fail("execution seal episode/batch drifted");
  const sidecarFields = [
    [sidecar.episode, expectedEpisode, "source sidecar episode"],
    [sidecar.planIdentity, text(execution.plan?.planIdentity || plan.planIdentity), "source sidecar plan identity"],
    [sidecar.executionIdentity, executionIdentity, "source sidecar execution identity"],
    [sidecar.allocationId, allocationId, "source sidecar allocation"],
    [sidecar.candidateId, candidateId, "source sidecar candidate"],
    [sidecar.sourceWorkId, sourceWorkId, "source sidecar source lineage"],
    [lower(sidecar.artifactHash), artifactHash, "source sidecar artifact"],
    [lower(sidecar.reviewAdmissibilityContractSha256), semanticContract, "source sidecar semantic contract"],
  ];
  for (const [observed, expected, label] of sidecarFields) if (text(observed) !== text(expected)) fail(`${label} drifted`);
  if (sidecar.admissible !== true) fail("source sidecar is not admissible");
  if (lower(plan.units?.find(row => text(row?.allocationId) === allocationId && text(row?.candidateId) === candidateId)?.artifactHash) !== artifactHash) fail("sealed plan membership is absent or hash-drifted");

  const candidateBatchPath = text(execution.summary.candidateBatchPath || "assets/history/_review/candidates.json");
  const candidateBatchFile = inside(root, candidateBatchPath);
  if (!candidateBatchFile || !fs.existsSync(candidateBatchFile) || lower(execution.summary.candidateBatchSha256) !== sha256File(candidateBatchFile)) fail("current candidate batch drifted");
  const candidates = readJson(candidateBatchFile, "candidate batch");
  if (text(candidates.episode) !== expectedEpisode || lower(candidates.batchHash) !== expectedBatch) fail("candidate batch identity drifted");
  const item = candidates.items?.[allocationId];
  const candidate = item?.candidates?.find(row => text(row?.id) === candidateId);
  if (!candidate) fail("candidate is absent from current batch");
  const artifactPath = candidate.mediaType === "video" ? candidate.localStrip : candidate.mediaType === "audio" ? candidate.localWaveform : candidate.localPreview;
  const artifactFile = inside(root, artifactPath);
  if (!artifactFile || !fs.existsSync(artifactFile) || sha256File(artifactFile) !== artifactHash || lower(candidate.reviewEvidence?.artifactSha256) !== artifactHash) fail("current artifact bytes do not match sealed hash");

  const validated = validateS15RestoredResidualVerdict({execution, reviewVerdict, reviewSelection});
  if (text(validated.unit.allocationId) !== allocationId || text(validated.unit.candidateId) !== candidateId || text(validated.unit.sourceWorkId) !== sourceWorkId || lower(validated.unit.reviewAdmissibilityContractSha256) !== semanticContract) fail("validated verdict unit identity drifted");
  const beforeProjection = stableStateProjection(current);
  const priorRows = Array.isArray(current.candidateVerdicts?.[allocationId]) ? current.candidateVerdicts[allocationId] : [];
  const targetKey = edgeKey({allocationId, candidateId, sourceWorkId, reviewContract, artifactHash});
  const matching = priorRows.filter(row => edgeKey({allocationId, candidateId: row?.candidateId || row?.id, sourceWorkId: row?.sourceWorkId, reviewContract: row?.reviewContract || current.reviewContractSha256, artifactHash: row?.artifactHash || row?.contentHash}) === targetKey);
  if (matching.length > 1) fail("canonical selections contain duplicate exact verdict edges");
  const matchingIndex = matching.length === 1 ? priorRows.findIndex(row => row === matching[0]) : -1;
  const replacingExistingRawEdge = matching.length === 1;
  // Replacing an old raw row does not increase the denominator: it was already
  // one reviewed row before canonicalization.  Only a genuinely new edge adds
  // one to the exact reviewed count.
  const reviewedCount = priorRows.length + (replacingExistingRawEdge ? 0 : 1);
  const canonicalSelection = canonicalizeAdmittedSelection({reviewSelection, reviewVerdict, allocationId, candidateId, reviewedCount});
  const admittedVerdict = {
    ...clone(reviewVerdict),
    id: candidateId,
    allocationId,
    candidateId,
    sourceWorkId,
    contentHash: artifactHash,
    artifactHash,
    reviewContract,
    reviewAdmissibilityContractSha256: semanticContract,
    selection: canonicalSelection,
  };
  const assessed = assessS15StoredVerdict({verdict: admittedVerdict, candidate, item, artifactHash, selectionOverride: canonicalSelection, selected: false, reviewedCount});
  if (!assessed.admissible) fail(`inadmissible restored verdict: ${(assessed.errors || []).join("; ")}`);

  let replaceExisting = false;
  if (matching.length === 1) {
    if (sha256Value(matching[0]) !== sha256Value(admittedVerdict)) {
      if (!rawEquivalentExistingEdge(matching[0], admittedVerdict, {candidateId})) {
        fail("existing exact verdict edge differs");
      }
      replaceExisting = true;
    }
  }
  const next = clone(current);
  // Older selection checkpoints may be batch-bound but omit the episode identity.
  // Hydrating an exact restored-residual edge is the canonical provider-free place
  // to complete that identity; a present foreign episode was rejected above.
  next.episode = expectedEpisode;
  next.candidateVerdicts = next.candidateVerdicts && typeof next.candidateVerdicts === "object" ? next.candidateVerdicts : {};
  next.candidateVerdicts[allocationId] = matching.length
    ? priorRows.map((row, index) => index === matchingIndex ? admittedVerdict : row)
    : [...priorRows, admittedVerdict];
  const afterProjection = stableStateProjection(next);
  if (sha256Value(beforeProjection.items) !== sha256Value(afterProjection.items)
    || sha256Value(beforeProjection.assignmentState) !== sha256Value(afterProjection.assignmentState)
    || sha256Value(beforeProjection.verifierExclusions) !== sha256Value(afterProjection.verifierExclusions)
    || sha256Value(beforeProjection.topLevelContracts) !== sha256Value(afterProjection.topLevelContracts)) fail("hydration changed locked assignments, exclusions, or top-level contracts");
  const expectedCanonicalPostimageSha = serializedJsonSha256(next);
  const canonicalPostimageAlreadyApplied = matching.length === 1 && currentSelectionSha === expectedCanonicalPostimageSha;
  // A crash is allowed between the selections replace and ledger write. In
  // that narrow restart case the exact canonical edge is already present, and
  // the pre-image must be provably the caller's sealed expected bytes before
  // continuing with ledger repair. No unrelated selection drift is accepted.
  const episodeIdentityAlreadyApplied = text(current.episode) === expectedEpisode;
  let selectionAlreadyApplied = matching.length === 1 && !replaceExisting && episodeIdentityAlreadyApplied;
  const preimageVariants = selectionPreimageVariants({current, priorRows, allocationId, matchingIndex, targetKey});
  if (currentSelectionSha !== expectedSelectionSha && !canonicalPostimageAlreadyApplied) {
    if (!selectionAlreadyApplied) fail("current selections SHA drifted before CAS");
    if (!preimageVariants.some(value => selectionShaMatches(value, expectedSelectionSha))) fail("current selections SHA drifted before CAS (partial hydration preimage unavailable)");
  } else if (currentSelectionSha !== expectedSelectionSha && canonicalPostimageAlreadyApplied
    && !preimageVariants.some(value => selectionShaMatches(value, expectedSelectionSha))) {
    // A canonical postimage is only a valid restart when the caller's sealed
    // hash is one of the exact old-row/old-frontier preimages.  An arbitrary
    // stale hash must still fail closed.
    fail("current selections SHA drifted before CAS (partial hydration preimage unavailable)");
  }
  const provider = text(candidate.provider);
  const providerId = text(candidate.providerId || candidate.id);
  const authoredBy = canonicalSelection.authoritativeAuthoredBy || canonicalSelection.authoredBy || null;
  if (!provider || !providerId || !authoredBy?.model) fail("canonical ledger identity is incomplete");
  // Resolve the exact canonical ledger key before the first selections write.
  // Legacy rows are acceptable only when their raw verdict/selection and
  // resolved reviewer identity are byte-equivalent in all admissibility fields
  // to this immutable sidecar. A shallow row is upgraded below by the canonical
  // writer; a mismatch fails with zero selection mutation.
  const priorLedger = lookupLedgerVerdict(root, {provider, providerId, contentSha256: artifactHash, reviewInputSha256: inputSha});
  if (!priorLedger && requireExistingLedger) fail("legacy sidecar exact ledger row is missing");
  if (priorLedger && !ledgerEntryMatchesSidecar(priorLedger, {candidate, artifactHash, reviewInputSha256: inputSha, reviewVerdict, reviewSelection, semanticContract})) fail("exact ledger row does not match immutable sidecar");
  const beforeSelectionsSha256 = expectedSelectionSha;
  // Recheck sealed inputs immediately before the first state write. A partial
  // restart has the exact canonical postimage and therefore may repair only the
  // missing ledger row, even though the caller still presents the old preimage.
  if ((!selectionAlreadyApplied && !canonicalPostimageAlreadyApplied && sha256File(selectionFile) !== expectedSelectionSha)
    || (selectionAlreadyApplied && !canonicalPostimageAlreadyApplied && sha256File(selectionFile) !== currentSelectionSha)
    || sha256File(planFile) !== sealedPlanSha
    || sha256File(parentFile) !== parentSha
    || sha256File(sidecarFile) !== sidecarSha) fail("state drifted during CAS preflight");
  if (!selectionAlreadyApplied && !canonicalPostimageAlreadyApplied) atomicJson(root, selectionsPath, next);
  const afterSelectionsSha256 = sha256File(selectionFile);
  const persisted = readJson(selectionFile, "persisted selections");
  const persistedRows = persisted.candidateVerdicts?.[allocationId] || [];
  if (!persistedRows.some(row => edgeKey({allocationId, candidateId: row?.candidateId || row?.id, sourceWorkId: row?.sourceWorkId, reviewContract: row?.reviewContract || persisted.reviewContractSha256, artifactHash: row?.artifactHash || row?.contentHash}) === targetKey)) fail("persisted selections omitted the exact admitted edge");

  // Ledger admission follows the atomic selections replace. If the process
  // dies after the replace, a restart observes the exact edge and finishes only
  // the missing ledger row, without a broad selections flush or replay.
  if (sha256File(selectionFile) !== afterSelectionsSha256
    || sha256File(planFile) !== sealedPlanSha
    || sha256File(parentFile) !== parentSha
    || sha256File(sidecarFile) !== sidecarSha) fail("state drifted before ledger admission");
  const canonicalLedgerMatch = priorLedger && ledgerEntryMatches(priorLedger, {candidate, artifactHash, reviewInputSha256: inputSha, allocationId, sourceWorkId, reviewContract});
  if (!canonicalLedgerMatch) {
    recordLedgerVerdict(root, {provider, providerId, contentSha256: artifactHash, reviewInputSha256: inputSha, mediaType: candidate.mediaType, verdict: admittedVerdict, episodeId: expectedEpisode, authoredBy});
  }
  const ledger = lookupLedgerVerdict(root, {provider, providerId, contentSha256: artifactHash, reviewInputSha256: inputSha});
  if (!ledger || !ledgerEntryMatches(ledger, {candidate, artifactHash, reviewInputSha256: inputSha, allocationId, sourceWorkId, reviewContract})) fail("canonical ledger read-back did not prove the exact edge");
  const receipt = {
    schemaVersion: 1,
    kind: "s15-restored-residual-hydration-receipt-v1",
    status: "complete",
    episode: expectedEpisode,
    batchHash: expectedBatch,
    executionIdentity,
    planIdentity: text(execution.plan?.planIdentity || plan.planIdentity),
    allocationId,
    candidateId,
    sourceWorkId,
    artifactHash,
    reviewContract,
    reviewAdmissibilityContractSha256: semanticContract,
    reviewExecutionContractSha256: reviewExecutionSha,
    selectionProjectionSha256: selectionProjectionSha,
    reviewInputSha256: inputSha,
    sourceSidecarPath: path.relative(root, sidecarFile).replaceAll("\\", "/"),
    sourceSidecarSha256: sidecarSha,
    parentSnapshotPath: path.relative(root, parentFile).replaceAll("\\", "/"),
    parentSnapshotSha256: parentSha,
    parentAssignmentSha256: lower(parent.parentAssignmentSha256),
    planPath: path.relative(root, planFile).replaceAll("\\", "/"),
    planSha256: sealedPlanSha,
    selectionsPath: path.relative(root, selectionFile).replaceAll("\\", "/"),
    beforeSelectionsSha256,
    afterSelectionsSha256,
    // A hydration receipt is itself a provider-free authority record. Persist the counters
    // explicitly so a later exact solver can reject legacy/foreign receipts before any merge.
    providerCalls: 0,
    networkRequests: 0,
    transmissionOpened: false,
    ledgerIdentity: {provider, providerId, contentSha256: artifactHash, reviewInputSha256: inputSha, ledgerKey: ledger.ledgerKey},
    idempotent: selectionAlreadyApplied,
  };
  atomicJson(root, receiptPath, receipt);
  return {status: "persisted", idempotent: selectionAlreadyApplied, receipt, beforeSelectionsSha256, afterSelectionsSha256, ledger};
}
