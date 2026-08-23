import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const EVIDENCE_SCHEMA_VERSION = 1;
const DEFAULT_QUALIFICATION_TTL_SECONDS = 7 * 24 * 60 * 60;
const CONTRACT_FILES = [
  path.join("build", "tools", "llm_review_media.mjs"),
  path.join("build", "tools", "lib", "review.mjs"),
  path.join("build", "tools", "lib", "review_schema.mjs"),
];
const IMAGE_SCORECARD_KEYS = ["audienceFit", "editability", "quality", "semantic", "tone"];
const TOP_LEVEL_KEYS = ["mustAvoidEvidence", "mustShowEvidence", "qualificationPanel", "reason", "scorecard", "verifiedContent"];
const PANEL_KEYS = ["chronologyId", "claimIds", "subjectId", "usable"];

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const sha256File = file => sha256(fs.readFileSync(file));
const sortedKeys = value => Object.keys(value || {}).sort();
const exactKeys = (value, expected) => JSON.stringify(sortedKeys(value)) === JSON.stringify([...expected].sort());

function insideRoot(root, relative, label) {
  const resolvedRoot = path.resolve(root);
  const absolute = path.resolve(resolvedRoot, String(relative || ""));
  if (absolute !== resolvedRoot && !absolute.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`${label} must stay inside the project root`);
  }
  return absolute;
}

function exactStringValuePresent(value, needle) {
  if (typeof value === "string") return value === needle;
  if (Array.isArray(value)) return value.some(row => exactStringValuePresent(row, needle));
  if (value && typeof value === "object") return Object.values(value).some(row => exactStringValuePresent(row, needle));
  return false;
}

function boundedText(value, label, {min = 1, max = 1000} = {}) {
  const text = String(value ?? "").trim();
  if (text.length < min || text.length > max) throw new Error(`${label} must be ${min}-${max} characters`);
  return text;
}

function optionRows(value, label, {minimum = 1, maximum = 12} = {}) {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum) {
    throw new Error(`${label} must contain ${minimum}-${maximum} options`);
  }
  const seen = new Set();
  return value.map((row, index) => {
    const id = boundedText(row?.id, `${label}[${index}].id`, {max: 80});
    const text = boundedText(row?.label, `${label}[${index}].label`, {max: 240});
    if (seen.has(id)) throw new Error(`${label} contains duplicate id ${id}`);
    seen.add(id);
    return {id, label: text};
  });
}

function listedStrings(value, label, {maximum = 8} = {}) {
  if (!Array.isArray(value) || value.length > maximum) throw new Error(`${label} must be an array with at most ${maximum} rows`);
  return value.map((row, index) => boundedText(row, `${label}[${index}]`, {max: 300}));
}

function mimeFor(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if ([".jpg", ".jpeg"].includes(ext)) return "image/jpeg";
  throw new Error(`benchmark media must be jpeg/png/webp/gif; received ${ext || "no extension"}`);
}

export function qualificationContractSha256(root = process.cwd()) {
  const rows = CONTRACT_FILES.map(relative => {
    const file = path.join(root, relative);
    if (!fs.existsSync(file)) throw new Error(`qualification contract file missing: ${relative}`);
    return [relative.replaceAll("\\", "/"), sha256File(file)];
  });
  return sha256(JSON.stringify(rows));
}

export function reviewGatewayPolicySha256(root = process.cwd()) {
  return sha256File(path.join(root, "build", "config", "review_gateway_policy.json"));
}

// Qualification belongs to one gateway/model contract, not to the mutable catalog or to
// unrelated gateway rows in the shared policy.  Keep the shared review limits/routing rules and
// the exact gateway configuration in the fingerprint, but deliberately exclude sibling gateways.
// Production episode/batch identity is enforced separately by transmission authority and S15
// evidence binding; it is not part of technical qualification.
export function reviewGatewayPolicyFingerprint(root = process.cwd(), gatewayId) {
  const policy = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "review_gateway_policy.json"), "utf8"));
  const id = String(gatewayId || "").trim().toLowerCase();
  if (!id || !policy?.gateways?.[id]) throw new Error(`review gateway policy is missing gateway ${id || "(empty)"}`);
  const {gateways: _unboundGateways, ...sharedPolicy} = policy;
  return sha256(JSON.stringify({gatewayId: id, gateway: policy.gateways[id], sharedPolicy}));
}

export function loadQualificationManifest(root, manifestFile, benchmarkPolicy = {}) {
  const absoluteManifest = insideRoot(root, manifestFile, "--benchmark-manifest");
  if (!fs.existsSync(absoluteManifest)) throw new Error(`benchmark manifest missing: ${manifestFile}`);
  const doc = JSON.parse(fs.readFileSync(absoluteManifest, "utf8"));
  if (doc?.schemaVersion !== 1) throw new Error("benchmark manifest schemaVersion must be 1");
  const source = boundedText(doc.source, "benchmark manifest source", {max: 120});
  if (benchmarkPolicy.source && source !== benchmarkPolicy.source) {
    throw new Error(`benchmark manifest source must be ${benchmarkPolicy.source}`);
  }
  const episodeId = boundedText(doc.episodeId, "benchmark manifest episodeId", {max: 80});
  const adjudicationFile = insideRoot(root, boundedText(doc.adjudicationFile, "benchmark manifest adjudicationFile", {max: 500}), "adjudicationFile");
  if (!fs.existsSync(adjudicationFile)) throw new Error(`adjudication file missing: ${path.relative(root, adjudicationFile)}`);
  const adjudication = JSON.parse(fs.readFileSync(adjudicationFile, "utf8"));
  const minimumCases = Math.max(1, Number(benchmarkPolicy.minimumCases || 20));
  if (!Array.isArray(doc.cases) || doc.cases.length < minimumCases) {
    throw new Error(`benchmark manifest requires at least ${minimumCases} adjudicated cases`);
  }

  const seen = new Set();
  const cases = doc.cases.map((row, index) => {
    const caseId = boundedText(row?.caseId, `cases[${index}].caseId`, {max: 120});
    if (seen.has(caseId)) throw new Error(`duplicate benchmark caseId ${caseId}`);
    seen.add(caseId);
    const adjudicationRef = boundedText(row?.adjudicationRef, `cases[${index}].adjudicationRef`, {max: 200});
    if (!exactStringValuePresent(adjudication, adjudicationRef)) {
      throw new Error(`benchmark case ${caseId} adjudicationRef ${adjudicationRef} is not an exact string value in the adjudication file`);
    }
    const mediaFile = insideRoot(root, boundedText(row?.mediaFile, `cases[${index}].mediaFile`, {max: 500}), `cases[${index}].mediaFile`);
    if (!fs.existsSync(mediaFile) || !fs.statSync(mediaFile).isFile()) throw new Error(`benchmark media missing: ${path.relative(root, mediaFile)}`);
    const mustShow = listedStrings(row?.intent?.mustShow || [], `cases[${index}].intent.mustShow`);
    const mustAvoid = listedStrings(row?.intent?.mustAvoid || [], `cases[${index}].intent.mustAvoid`);
    const subjectOptions = optionRows(row?.expected?.subjectOptions, `cases[${index}].expected.subjectOptions`, {minimum: 2, maximum: 8});
    const subjectIds = new Set(subjectOptions.map(option => option.id));
    const subjectId = boundedText(row?.expected?.subjectId, `cases[${index}].expected.subjectId`, {max: 80});
    if (!subjectIds.has(subjectId)) throw new Error(`benchmark case ${caseId} expected subjectId is not in subjectOptions`);
    const chronologyOptions = row?.expected?.chronologyOptions == null ? [] : optionRows(row.expected.chronologyOptions, `cases[${index}].expected.chronologyOptions`, {minimum: 2, maximum: 8});
    const chronologyIds = new Set(chronologyOptions.map(option => option.id));
    const chronologyId = row?.expected?.chronologyId == null ? null : boundedText(row.expected.chronologyId, `cases[${index}].expected.chronologyId`, {max: 80});
    if ((chronologyId == null) !== (chronologyOptions.length === 0)) throw new Error(`benchmark case ${caseId} must either omit both chronologyOptions/chronologyId or provide both`);
    if (chronologyId != null && !chronologyIds.has(chronologyId)) throw new Error(`benchmark case ${caseId} expected chronologyId is not in chronologyOptions`);
    if (typeof row?.expected?.usable !== "boolean") throw new Error(`benchmark case ${caseId} expected.usable must be boolean`);
    const claimOptions = optionRows(row?.expected?.claimOptions, `cases[${index}].expected.claimOptions`, {minimum: 1, maximum: 12});
    const claimIds = new Set(claimOptions.map(option => option.id));
    const supportedClaimIds = listedStrings(row?.expected?.supportedClaimIds || [], `cases[${index}].expected.supportedClaimIds`, {maximum: 12});
    const requiredClaimIds = listedStrings(row?.expected?.requiredClaimIds || [], `cases[${index}].expected.requiredClaimIds`, {maximum: 12});
    for (const id of [...supportedClaimIds, ...requiredClaimIds]) if (!claimIds.has(id)) throw new Error(`benchmark case ${caseId} claim id ${id} is not in claimOptions`);
    for (const id of requiredClaimIds) if (!supportedClaimIds.includes(id)) throw new Error(`benchmark case ${caseId} required claim ${id} must also be supported`);
    return {
      caseId,
      adjudicationRef,
      mediaFile,
      mimeType: mimeFor(mediaFile),
      mediaSha256: sha256File(mediaFile),
      intent: {mustShow, mustAvoid},
      expected: {
        subjectOptions,
        subjectId,
        chronologyOptions,
        chronologyId,
        usable: row.expected.usable,
        claimOptions,
        supportedClaimIds,
        requiredClaimIds,
      },
    };
  });

  return {
    manifestFile: absoluteManifest,
    manifestSha256: sha256File(absoluteManifest),
    source,
    episodeId,
    adjudicationFile,
    adjudicationSha256: sha256File(adjudicationFile),
    cases,
  };
}

function formatOptions(options) {
  return options.map(option => `${option.id}: ${option.label}`).join("\n");
}

export function buildQualificationPrompt(row) {
  const showSchema = row.intent.mustShow.map(requirement => `{"requirement":${JSON.stringify(requirement)},"evidence":"<what is actually visible, min 12 chars>"}`).join(",");
  const avoidSchema = row.intent.mustAvoid.map(exclusion => `{"exclusion":${JSON.stringify(exclusion)},"verifiedAbsent":true|false,"evidence":"<what is actually visible, min 12 chars>"}`).join(",");
  const chronology = row.expected.chronologyOptions.length
    ? `Choose chronologyId from these exact IDs:\n${formatOptions(row.expected.chronologyOptions)}`
    : "This case has no chronology classification. chronologyId must be null.";
  return `You are qualifying as an independent visual reviewer. Judge only what is visible in the supplied image. Do not use outside knowledge.\n\nBeat mustShow:\n${row.intent.mustShow.map(value => `- ${value}`).join("\n") || "- none"}\nBeat mustAvoid:\n${row.intent.mustAvoid.map(value => `- ${value}`).join("\n") || "- none"}\n\nChoose subjectId from these exact IDs:\n${formatOptions(row.expected.subjectOptions)}\n\n${chronology}\n\nChoose zero or more claimIds ONLY from these exact claim IDs, selecting only claims directly supported by the image:\n${formatOptions(row.expected.claimOptions)}\n\nReply with ONLY one JSON object using exactly this shape and no extra keys:\n{\n  "verifiedContent":"<literal visible content, min 20 chars>",\n  "scorecard":{"semantic":0-10,"tone":0-10,"audienceFit":0-10,"editability":0-10,"quality":0-10},\n  "reason":"<why this fits or fails the beat, min 30 chars>",\n  "mustShowEvidence":[${showSchema}],\n  "mustAvoidEvidence":[${avoidSchema}],\n  "qualificationPanel":{"subjectId":"<one subject option id>","chronologyId":${row.expected.chronologyOptions.length ? '"<one chronology option id>"' : "null"},"usable":true|false,"claimIds":["<supported claim option id>"]}\n}`;
}

export function validateQualificationResponse(value, row) {
  const errors = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) return {schemaValid: false, panelValid: false, errors:["response must be a JSON object"]};
  if (!exactKeys(value, TOP_LEVEL_KEYS)) errors.push("top-level keys do not exactly match the qualification review schema");
  if (typeof value.verifiedContent !== "string" || value.verifiedContent.trim().length < 20) errors.push("verifiedContent must be at least 20 characters");
  if (typeof value.reason !== "string" || value.reason.trim().length < 30) errors.push("reason must be at least 30 characters");
  if (!value.scorecard || typeof value.scorecard !== "object" || Array.isArray(value.scorecard) || !exactKeys(value.scorecard, IMAGE_SCORECARD_KEYS)) {
    errors.push("scorecard keys do not exactly match the image review schema");
  } else {
    for (const key of IMAGE_SCORECARD_KEYS) if (typeof value.scorecard[key] !== "number" || value.scorecard[key] < 0 || value.scorecard[key] > 10) errors.push(`scorecard.${key} must be 0-10`);
  }
  if (!Array.isArray(value.mustShowEvidence) || value.mustShowEvidence.length !== row.intent.mustShow.length) errors.push("mustShowEvidence length mismatch");
  else value.mustShowEvidence.forEach((evidence, index) => {
    if (!exactKeys(evidence, ["evidence", "requirement"])) errors.push(`mustShowEvidence[${index}] keys invalid`);
    if (evidence?.requirement !== row.intent.mustShow[index]) errors.push(`mustShowEvidence[${index}].requirement mismatch`);
    if (typeof evidence?.evidence !== "string" || evidence.evidence.trim().length < 12) errors.push(`mustShowEvidence[${index}].evidence too short`);
  });
  if (!Array.isArray(value.mustAvoidEvidence) || value.mustAvoidEvidence.length !== row.intent.mustAvoid.length) errors.push("mustAvoidEvidence length mismatch");
  else value.mustAvoidEvidence.forEach((evidence, index) => {
    if (!exactKeys(evidence, ["evidence", "exclusion", "verifiedAbsent"])) errors.push(`mustAvoidEvidence[${index}] keys invalid`);
    if (evidence?.exclusion !== row.intent.mustAvoid[index]) errors.push(`mustAvoidEvidence[${index}].exclusion mismatch`);
    if (typeof evidence?.verifiedAbsent !== "boolean") errors.push(`mustAvoidEvidence[${index}].verifiedAbsent must be boolean`);
    if (typeof evidence?.evidence !== "string" || evidence.evidence.trim().length < 12) errors.push(`mustAvoidEvidence[${index}].evidence too short`);
  });

  const panelErrors = [];
  const panel = value.qualificationPanel;
  if (!panel || typeof panel !== "object" || Array.isArray(panel) || !exactKeys(panel, PANEL_KEYS)) panelErrors.push("qualificationPanel keys invalid");
  else {
    const subjectIds = new Set(row.expected.subjectOptions.map(option => option.id));
    if (!subjectIds.has(panel.subjectId)) panelErrors.push("qualificationPanel.subjectId is not a supplied option id");
    const chronologyIds = new Set(row.expected.chronologyOptions.map(option => option.id));
    if (row.expected.chronologyId == null ? panel.chronologyId !== null : !chronologyIds.has(panel.chronologyId)) panelErrors.push("qualificationPanel.chronologyId is invalid");
    if (typeof panel.usable !== "boolean") panelErrors.push("qualificationPanel.usable must be boolean");
    const claimIds = new Set(row.expected.claimOptions.map(option => option.id));
    if (!Array.isArray(panel.claimIds) || new Set(panel.claimIds).size !== panel.claimIds.length || panel.claimIds.some(id => typeof id !== "string" || !claimIds.has(id))) panelErrors.push("qualificationPanel.claimIds contains invalid or duplicate ids");
  }
  return {schemaValid: errors.length === 0, panelValid: errors.length === 0 && panelErrors.length === 0, errors:[...errors, ...panelErrors]};
}

export function scoreQualificationResults(results, benchmarkPolicy = {}) {
  const total = results.length;
  if (!total) throw new Error("qualification benchmark produced no results");
  let panelValid = 0, subjectCorrect = 0, chronologyCorrect = 0, chronologyTotal = 0, unsupportedClaims = 0, selectedClaims = 0, weightedTotal = 0;
  for (const result of results) {
    if (!result.panelValid) continue;
    panelValid += 1;
    const panel = result.parsed.qualificationPanel;
    const expected = result.case.expected;
    const dimensions = [];
    const subject = panel.subjectId === expected.subjectId ? 1 : 0;
    subjectCorrect += subject;
    dimensions.push(subject);
    const usable = panel.usable === expected.usable ? 1 : 0;
    dimensions.push(usable);
    if (expected.chronologyId != null) {
      chronologyTotal += 1;
      const chronology = panel.chronologyId === expected.chronologyId ? 1 : 0;
      chronologyCorrect += chronology;
      dimensions.push(chronology);
    }
    const selected = panel.claimIds;
    selectedClaims += selected.length;
    unsupportedClaims += selected.filter(id => !expected.supportedClaimIds.includes(id)).length;
    const requiredCoverage = expected.requiredClaimIds.length
      ? expected.requiredClaimIds.filter(id => selected.includes(id)).length / expected.requiredClaimIds.length
      : 1;
    dimensions.push(requiredCoverage);
    weightedTotal += dimensions.reduce((sum, value) => sum + value, 0) / dimensions.length;
  }
  const metrics = {
    caseCount: total,
    panelCoverage: panelValid / total,
    subjectAccuracy: subjectCorrect / total,
    chronologyAccuracy: chronologyTotal ? chronologyCorrect / chronologyTotal : 1,
    hallucinationRate: unsupportedClaims / Math.max(1, selectedClaims),
    weightedAccuracy: weightedTotal / total,
  };
  const thresholds = {
    minimumCases: Math.max(1, Number(benchmarkPolicy.minimumCases || 20)),
    minimumWeightedAccuracy: Number(benchmarkPolicy.minimumWeightedAccuracy ?? 0.9),
    minimumPanelCoverage: Number(benchmarkPolicy.minimumPanelCoverage ?? 0.95),
    minimumSubjectAccuracy: Number(benchmarkPolicy.minimumSubjectAccuracy ?? 0.92),
    minimumChronologyAccuracy: Number(benchmarkPolicy.minimumChronologyAccuracy ?? 0.9),
    maximumHallucinationRate: Number(benchmarkPolicy.maximumHallucinationRate ?? 0.03),
  };
  const pass = metrics.caseCount >= thresholds.minimumCases
    && metrics.weightedAccuracy >= thresholds.minimumWeightedAccuracy
    && metrics.panelCoverage >= thresholds.minimumPanelCoverage
    && metrics.subjectAccuracy >= thresholds.minimumSubjectAccuracy
    && metrics.chronologyAccuracy >= thresholds.minimumChronologyAccuracy
    && metrics.hallucinationRate <= thresholds.maximumHallucinationRate;
  return {metrics, thresholds, pass};
}

export function benchmarkEvidenceIsCurrent(evidence, {root = process.cwd(), gatewayId, model, nowMs = Date.now()} = {}) {
  if (!evidence || evidence.schemaVersion !== EVIDENCE_SCHEMA_VERSION || evidence.qualificationPassed !== true) return false;
  if (String(evidence.gatewayId || "") !== String(gatewayId || "") || String(evidence.requestedModel || "") !== String(model || "")) return false;
  if (!evidence.actualModelStable || !String(evidence.actualModel || "")) return false;
  if (String(gatewayId || "").toLowerCase() === "omniroute" && (!evidence.provenanceQualified || !evidence.actualProviderStable || !String(evidence.actualProvider || "") || !evidence.providerProjectKeyBucketStable || !String(evidence.providerProjectKeyBucket || ""))) return false;
  const generatedAtMs = Date.parse(String(evidence.generatedAt || ""));
  if (!Number.isFinite(generatedAtMs)) return false;
  const ttlSeconds = Number(evidence.qualificationTtlSeconds ?? DEFAULT_QUALIFICATION_TTL_SECONDS);
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) return false;
  const expiresAtMs = evidence.expiresAt ? Date.parse(String(evidence.expiresAt)) : generatedAtMs + ttlSeconds * 1000;
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Number(nowMs)) return false;
  try {
    const policyCurrent = evidence.gatewayPolicySha256
      ? evidence.gatewayPolicySha256 === reviewGatewayPolicyFingerprint(root, gatewayId)
      : evidence.policySha256 === reviewGatewayPolicySha256(root);
    return policyCurrent
      && evidence.reviewContractSha256 === qualificationContractSha256(root);
  } catch {
    return false;
  }
}

export async function runGatewayQualificationBenchmark({
  root = process.cwd(),
  gatewayId,
  model,
  manifestFile,
  benchmarkPolicy = {},
  callReviewGatewayImpl,
} = {}) {
  if (typeof callReviewGatewayImpl !== "function") throw new TypeError("callReviewGatewayImpl is required");
  if (!String(gatewayId || "").trim()) throw new Error("gatewayId is required");
  if (!String(model || "").trim() || /^(?:auto|automatic|router)$/i.test(String(model).trim())) throw new Error("an explicit non-auto model id is required");
  const manifest = loadQualificationManifest(root, manifestFile, benchmarkPolicy);
  const results = [];
  const actualModels = new Set();
  const actualProviders = new Set();
  const providerProjectKeyBuckets = new Set();
  const omniRoute = String(gatewayId).toLowerCase() === "omniroute";
  let totalCostUsd = 0;
  let costKnown = true;

  for (const row of manifest.cases) {
    const mediaBytes = fs.readFileSync(row.mediaFile);
    const response = await callReviewGatewayImpl({
      root,
      gatewayId,
      model,
      systemText: "Return only the requested strict JSON object. Judge only supplied visual evidence.",
      userText: buildQualificationPrompt(row),
      media: [{mimeType: row.mimeType, base64: mediaBytes.toString("base64")}],
      temperature: 0,
      maxTokens: 1200,
      responseFormat: {type: "json_object"},
    });
    if (response?.ok && response.actualModel) actualModels.add(String(response.actualModel));
    if (response?.ok && response.actualProvider) actualProviders.add(String(response.actualProvider));
    if (response?.ok && response.providerProjectKeyBucket) providerProjectKeyBuckets.add(String(response.providerProjectKeyBucket));
    if (response?.actualCostUsd == null) costKnown = false;
    else totalCostUsd += Number(response.actualCostUsd || 0);
    let parsed = null;
    let validation = {schemaValid:false,panelValid:false,errors:[]};
    if (response?.ok) {
      try {
        parsed = JSON.parse(response.text);
        validation = validateQualificationResponse(parsed, row);
      } catch (error) {
        validation = {schemaValid:false,panelValid:false,errors:[`invalid JSON: ${error.message}`]};
      }
    } else validation.errors.push(response?.error || response?.errorClass || "gateway request failed");
    results.push({
      case: row,
      parsed,
      schemaValid: validation.schemaValid,
      panelValid: validation.panelValid,
      errors: validation.errors,
      request: {
        ok: response?.ok === true,
        requestId: response?.requestId || null,
        actualModel: response?.actualModel || null,
        actualProvider: response?.actualProvider || null,
        providerProjectKeyBucket: response?.providerProjectKeyBucket || null,
        routeProvenance: response?.routeProvenance || null,
        latencyMs: Number(response?.latencyMs || 0) || null,
        usage: response?.usage || null,
        actualCostUsd: response?.actualCostUsd ?? null,
        errorClass: response?.ok ? null : response?.errorClass || null,
      },
    });
  }

  const scored = scoreQualificationResults(results, benchmarkPolicy);
  const strictReviewSchema = results.every(result => result.schemaValid === true);
  const actualModelStable = actualModels.size === 1;
  const actualModel = actualModelStable ? [...actualModels][0] : null;
  const actualProviderStable = actualProviders.size === 1;
  const actualProvider = actualProviderStable ? [...actualProviders][0] : null;
  const providerProjectKeyBucketStable = providerProjectKeyBuckets.size === 1;
  const providerProjectKeyBucket = providerProjectKeyBucketStable ? [...providerProjectKeyBuckets][0] : null;
  const provenanceQualified = !omniRoute || (actualProviderStable && Boolean(actualProvider) && providerProjectKeyBucketStable && Boolean(providerProjectKeyBucket));
  const qualificationPassed = strictReviewSchema && actualModelStable && provenanceQualified && scored.pass;
  const toolSha256 = sha256File(fileURLToPath(import.meta.url));
  const generatedAt = new Date().toISOString();
  const qualificationTtlSeconds = Math.max(1, Number(benchmarkPolicy.qualificationTtlSeconds || DEFAULT_QUALIFICATION_TTL_SECONDS));
  return {
    schemaVersion: EVIDENCE_SCHEMA_VERSION,
    generatedAt,
    expiresAt: new Date(Date.parse(generatedAt) + qualificationTtlSeconds * 1000).toISOString(),
    qualificationTtlSeconds,
    gatewayId: String(gatewayId),
    requestedModel: String(model),
    actualModel,
    actualModelStable,
    actualProvider,
    actualProviderStable,
    providerProjectKeyBucket,
    providerProjectKeyBucketStable,
    provenanceQualified,
    source: manifest.source,
    episodeId: manifest.episodeId,
    manifestFile: path.relative(root, manifest.manifestFile).replaceAll("\\", "/"),
    manifestSha256: manifest.manifestSha256,
    adjudicationFile: path.relative(root, manifest.adjudicationFile).replaceAll("\\", "/"),
    adjudicationSha256: manifest.adjudicationSha256,
    policySha256: reviewGatewayPolicySha256(root),
    gatewayPolicySha256: reviewGatewayPolicyFingerprint(root, gatewayId),
    reviewContractSha256: qualificationContractSha256(root),
    qualificationToolSha256: toolSha256,
    strictReviewSchema,
    benchmark: scored,
    qualificationPassed,
    totalActualCostUsd: costKnown ? Number(totalCostUsd.toFixed(8)) : null,
    cases: results.map(result => ({
      caseId: result.case.caseId,
      adjudicationRef: result.case.adjudicationRef,
      mediaFile: path.relative(root, result.case.mediaFile).replaceAll("\\", "/"),
      mediaSha256: result.case.mediaSha256,
      schemaValid: result.schemaValid,
      panelValid: result.panelValid,
      subjectCorrect: result.panelValid ? result.parsed.qualificationPanel.subjectId === result.case.expected.subjectId : false,
      chronologyCorrect: result.panelValid && result.case.expected.chronologyId != null ? result.parsed.qualificationPanel.chronologyId === result.case.expected.chronologyId : null,
      usableCorrect: result.panelValid ? result.parsed.qualificationPanel.usable === result.case.expected.usable : false,
      selectedClaimIds: result.panelValid ? result.parsed.qualificationPanel.claimIds : [],
      errors: result.errors,
      ...result.request,
    })),
  };
}
