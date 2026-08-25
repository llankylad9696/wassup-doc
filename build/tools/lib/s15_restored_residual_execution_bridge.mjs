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
} from "./review_contract_identity.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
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
  const base = path.resolve(root);
  const resolved = path.resolve(base, String(value || "").replaceAll("\\", "/"));
  if (resolved === base || !resolved.startsWith(`${base}${path.sep}`)) return null;
  return resolved;
}

function selectedAdapter(route) {
  if (!route || route.routeUnavailableReason) return null;
  const selected = text(route.selected);
  return selected.includes("direct") ? route.directQualifiedAdapter : route.omniRoute;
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
