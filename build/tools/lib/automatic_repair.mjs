import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {isDeepStrictEqual} from "node:util";
import {spawnSync} from "node:child_process";
import {computeEngineTreeHash, isEngineOwnedPath} from "./engine_tree.mjs";
import {readReleaseEvidence, validateProtectedValidationEvidence, verifyAnnotatedReleaseEvidence} from "../protected_validation_evidence.mjs";
import {readAdoptedProviderQualification} from "./provider_qualification_release.mjs";
import {resolveFailureClassification} from "./failure_policy.mjs";
import {renameWithRetry} from "./files.mjs";
import {resolveEngineRoot} from "./env.mjs";

const QUEUE_ROOT = "build/runtime/repair_queue";
const ORDER_ROOT = "plan/orders/auto";
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const norm = value => String(value || "").replaceAll("\\", "/");
const redact = value => String(value || "")
  .replace(/(["']?(?:api[_-]?key|authorization|cookie|access[_-]?token|refresh[_-]?token|password|client[_-]?secret|secret)["']?\s*:\s*["'])([^"']*)(["'])/gi, "$1[REDACTED]$3")
  .replace(/(api[_-]?key|authorization|cookie|access[_-]?token|refresh[_-]?token|password|client[_-]?secret|secret)(\s*[:=]\s*|\s+)([^\s,;}]*)/gi, "$1=[REDACTED]")
  .replace(/Bearer\s+[^\s,;}]*/gi, "Bearer [REDACTED]");
function gitRevision(root) {
  const result = spawnSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  return result.error || result.status !== 0 ? null : String(result.stdout || "").trim();
}

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, text, {flag: "wx"});
  renameWithRetry(temp, file, {removeSourceOnFailure:true});
}

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

export function resolveAutomaticRepairRoute(root, {quotaLive = false} = {}) {
  const engineRoot = resolveEngineRoot(root);
  const orchestration = readJson(path.join(engineRoot, "build/config/worker_orchestration.json"));
  const routing = readJson(path.join(engineRoot, "build/config/llm_routing.json"));
  const local = orchestration?.routingContract?.localLuna;
  const fallback = local?.fallback;
  const maxOutputTokens = routing?.ceilings?.perCallMaxTokens;
  const adapter = quotaLive ? fallback?.adapter : local?.primaryAdapter;
  const model = quotaLive ? fallback?.model : local?.model;
  const reasoningEffort = local?.reasoningEffort;
  if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 1 || !["medium", "high"].includes(reasoningEffort) || model !== "gpt-6-luna" || !["codex-subscription", "agent-space"].includes(adapter) || quotaLive && fallback?.condition !== "codex-quota-exhausted") {
    throw new Error("automatic repair route or per-call ceiling is missing or invalid in the declared routing configuration");
  }
  return {model, adapter, reasoningEffort, maxOutputTokens};
}

function inputRows(failure = {}) {
  const files = failure.inputFingerprint?.files;
  if (!files || typeof files !== "object") return [];
  return Object.entries(files).map(([file, row]) => ({path: norm(row?.path || file), sha256: row?.sha256 || null, present: row?.present !== false})).filter(row => !row.path.startsWith("@engine/")).sort((a, b) => a.path.localeCompare(b.path));
}

function quotePowerShell(value) { return `'${String(value).replaceAll("'", "''")}'`; }

export function stageReproductionCommand(stage, job) {
  const workflow = [...(stage?.persistentSupervisor?.workflow || []), ...(stage?.outerSupervisor?.workflow || [])];
  const step = workflow.find(row => row?.packageScript) || null;
  const script = step?.packageScript || stage?.script || null;
  if (!script) return {command: "node build/tools/test_p_supervisor.mjs", source: "bounded supervisor contract fixture"};
  const args = (step?.args || [job?.episode]).map(value => String(value).replaceAll("EP###", String(job?.episode || "EP###")));
  const quoted = args.map(quotePowerShell).join(" ");
  return {command: `npm.cmd run ${script}${quoted ? ` -- ${quoted}` : ""}`, source: "execution-map stage package route"};
}

export function failureLogExcerpt(root, stageId, {journal = null, maxEntries = 6, maxChars = 6000} = {}) {
  const document = journal || readJson(path.join(root, "build/stage_journal.json"), {});
  const history = Array.isArray(document?.history) ? document.history : [];
  const rows = history.filter(row => row?.stage === stageId || row?.stageId === stageId).slice(-maxEntries).map(row => ({
    stage: row.stage || row.stageId || stageId,
    status: row.status || null,
    event: row.event || null,
    updatedAt: row.updatedAt || null,
    command: Array.isArray(row.command) ? row.command.slice(0, 12) : null,
    summary: redact(row.summary || row.outputSummary || row.reason || "").slice(0, 1200),
  }));
  const text = JSON.stringify(rows, null, 2).slice(-maxChars);
  return {source: "build/stage_journal.json", rows, excerpt: text || "No stage-journal rows are available for this stage."};
}

export function computeRepairFingerprint({job, stage, failure, logExcerpt, reproduction, channelSlug = null} = {}) {
  const stableInputs = inputRows(failure);
  const identity = {
    episode: job?.episode || null,
    channel: channelSlug || null,
    stage: stage?.id || failure?.stage || null,
    classification: failure?.classification || null,
    message: redact(failure?.message || failure?.error || ""),
    stageInputs: stableInputs,
    reproductionCommand: reproduction?.command || null,
  };
  return sha(JSON.stringify(identity));
}

export function writeAutomaticRepairOrder({
  root = process.cwd(),
  job,
  stage,
  failure,
  policy,
  now = new Date(),
  getEngineTreeHash = () => computeEngineTreeHash(resolveEngineRoot(root), "HEAD").hash,
  getSourceRevision = () => gitRevision(resolveEngineRoot(root)),
  journal = null,
} = {}) {
  const projectRoot = path.resolve(root);
  const engineRoot = resolveEngineRoot(projectRoot);
  const channelProject = readJson(path.join(projectRoot, "build/channel_project.json"));
  const channelSlug = typeof channelProject?.slug === "string" && channelProject.slug.trim() ? channelProject.slug.trim() : null;
  const disposition = resolveFailureClassification(failure?.classification, policy);
  if (disposition.class !== "engine-defect") throw new Error("automatic repair orders require an engine-defect classification");
  if (!job?.episode || !/^EP\d{3}$/.test(job.episode) || !stage?.id || !/^S\d{2}$/.test(stage.id)) throw new Error("automatic repair order requires canonical episode and stage identities");
  const reproduction = stageReproductionCommand(stage, job);
  const log = failureLogExcerpt(projectRoot, stage.id, {journal});
  const fingerprint = computeRepairFingerprint({job, stage, failure, logExcerpt: log, reproduction, channelSlug});
  const history = Array.isArray(job.state?.automaticRepairs) ? job.state.automaticRepairs : [];
  const maxRepairs = Number(disposition.policy.maxRepairsPerStageEpisode) || 0;
  if (history.some(row => row.stage === stage.id && row.fingerprint === fingerprint)) {
    return {ok: false, humanRequired: true, reason: "identical-engine-defect-fingerprint-recurred", fingerprint};
  }
  const stageRepairs = history.filter(row => row.stage === stage.id).length;
  if (stageRepairs >= maxRepairs) return {ok: false, humanRequired: true, reason: "engine-defect-repair-bound-exhausted", fingerprint, repairCount: stageRepairs, maxRepairs};

  const engineTreeHash = (getEngineTreeHash || (() => computeEngineTreeHash(engineRoot, "HEAD").hash))(engineRoot);
  if (!/^[a-f0-9]{64}$/i.test(String(engineTreeHash || ""))) throw new Error("automatic repair requires a current engine tree hash");
  const sourceRevision = (getSourceRevision || (() => gitRevision(engineRoot)))(engineRoot);
  if (!/^[a-f0-9]{40,64}$/i.test(String(sourceRevision || ""))) throw new Error("automatic repair requires the exact source revision");
  const date = now.toISOString().slice(0, 10);
  const repairId = `repair-${job.episode.toLowerCase()}-${stage.id.toLowerCase()}-${fingerprint.slice(0, 16)}`;
  const orderRelative = `${ORDER_ROOT}/${date}-${stage.id}-${fingerprint}.md`;
  const queueRelative = `${QUEUE_ROOT}/${repairId}.json`;
  const queueFile = path.join(engineRoot, queueRelative);
  const prior = readJson(queueFile);
  if (prior) {
    if (prior.repairId !== repairId || prior.failureFingerprint !== fingerprint) throw new Error("repair queue id collides with different failure evidence");
    return {ok: true, reused: true, repairId, fingerprint, orderPath: prior.orderPath, queuePath: queueRelative, status: prior.status};
  }
  const createdAt = now.toISOString();
  const stageInputs = inputRows(failure);
  const sourcePaths = [...new Set(stageInputs.map(row => row.path))].sort();
  const sourceFileEvidence = sourcePaths.map(relative => {
    const file = path.resolve(engineRoot, relative), absoluteRoot = path.resolve(engineRoot);
    if (path.isAbsolute(relative) || relative.replaceAll("\\", "/").split("/").includes("..") || !file.startsWith(`${absoluteRoot}${path.sep}`)) return {path: relative, sha256: null, status: "unsafe"};
    try { const stat = fs.statSync(file); return stat.isFile() ? {path: relative, sha256: sha(fs.readFileSync(file)), status: "file"} : {path: relative, sha256: null, status: "not-file"}; }
    catch (error) { return {path: relative, sha256: null, status: error?.code === "ENOENT" ? "missing" : "unreadable"}; }
  });
  const failureEvidence = {
    classification: failure.classification,
    message: redact(failure.message || failure.error || ""),
    recordedAt: failure.recordedAt || null,
    inputFingerprint: failure.inputFingerprint?.sha256 || null,
    stageJournalPath: log.source,
  };
  const repairRoute = resolveAutomaticRepairRoute(engineRoot);
  const order = `# Automatic engine repair ${repairId}\n\n` +
    `Repair id: \`${repairId}\`  \nEpisode: \`${job.episode}\`  \nStage: \`${stage.id}\`  \nFailure fingerprint: \`${fingerprint}\`  \nSource revision: \`${sourceRevision}\`  \nSource engine tree: \`${engineTreeHash}\`\n\n` +
    `## Failure evidence\n\n\`\`\`json\n${JSON.stringify(failureEvidence, null, 2)}\n\`\`\`\n\n` +
    `## Stage inputs\n\n` + (stageInputs.length ? stageInputs.map(row => `- \`${row.path}\` — SHA-256 \`${row.sha256 || "unavailable"}\`; present=${row.present}`).join("\n") : "No current stage-input fingerprint was available; reproduce before editing.") +
    `\n\n## Log excerpt\n\nSource: \`${log.source}\`\n\n\`\`\`json\n${log.excerpt}\n\`\`\`\n\n` +
    `## Reproduction command\n\n\`\`\`powershell\n${reproduction.command}\n\`\`\`\n\nSource: ${reproduction.source}. Use a fixture or isolated diagnostic equivalent. Do not run a production stage, provider call, network request, paid route, or command with external side effects. First add or locate a deterministic test that reproduces this failure; stop as a typed blocker if it cannot be reproduced locally.\n\n` +
    `## Worker boundary\n\n` +
    `- Authority packet: .codex/control-packet.json plus runtime identity .codex/control-packet.runtime.json; bounded authorizing work order: W68-FAILUREPOLICY. Reload the effective packet and order before work; stop if live head, authority mode, order, or delegation does not validate.\n` +
    `- Evidence paths: ${queueRelative}, ${log.source}, and stage-input paths listed above. The Markdown order and final JSON report are the durable lane checkpoint.\n` +
    `- The dispatcher requires the active protected-engineering-repair capability scoped to this episode.\n` +
    `- Use \`gpt-6-luna\` at \`${repairRoute.reasoningEffort}\` with \`workspace-write\`; use Agent.Space only while the shared Codex quota marker is live.\n` +
    `- Do not change gates, validators, policy, delegation, authorization, production state, or the control packet. Never commit or re-pin.\n` +
    `- Explicitly authorized policy-file edits: none. A policy, threshold, rights, or creative policy file is forbidden unless the relevant order section names its exact path.\n` +
    `- Fix only the engine source proven by the test; add the regression fixture under \`os.tmpdir()\`.\n` +
    `- Return strict compact JSON only. \`max_output_tokens=${repairRoute.maxOutputTokens}\`; reserve at least 35% for the final report. Include requested/returned model and effort, protocol, authority mode, request/response ids when available, exact usage or unavailable status, completion status, changed paths, tests, evidence hashes, unresolved blockers, and next permitted action.\n\n` +
    `## Required report\n\nReport path: \`${queueRelative.replace(`${QUEUE_ROOT}/`, `${QUEUE_ROOT}/`)}.report.json\`\n\nThe supervisor parks this job until a newer validated engine release/tree hash is adopted. A repeated identical fingerprint or the per-stage repair bound escalates to human review.\n`;
  const queue = {
    schemaVersion: 1,
    repairId,
    episode: job.episode,
    stage: stage.id,
    status: "pending",
    failureClass: disposition.class,
    failureClassification: failure.classification,
    failureFingerprint: fingerprint,
    sourceRevision,
    inputFingerprint: failure.inputFingerprint?.sha256 || null,
    engineTreeHash,
    repairNumber: stageRepairs + 1,
    maxRepairs,
    orderPath: orderRelative,
    reportPath: `${QUEUE_ROOT}/${repairId}.report.json`,
    logPath: `${QUEUE_ROOT}/${repairId}.log`,
    sourcePaths,
    sourceFileEvidence,
    createdAt,
    retry: {maxAttempts: 1, status: "waiting-for-new-engine-release", attempted: false},
    channelSlug,
  };
  atomicWrite(path.join(engineRoot, orderRelative), order);
  atomicWrite(queueFile, `${JSON.stringify(queue, null, 2)}\n`);
  return {ok: true, repairId, fingerprint, engineTreeHash, orderPath: orderRelative, queuePath: queueRelative, status: queue.status, repairNumber: queue.repairNumber};
}

export function adoptedEngineRelease(root = process.cwd(), {getEngineTreeHash = null,cache="use"} = {}) {
  try {
    const engineTreeHash = getEngineTreeHash ? getEngineTreeHash() : computeEngineTreeHash(root, "HEAD", {cache}).hash;
    if (!/^[a-f0-9]{64}$/i.test(String(engineTreeHash || ""))) return null;
    const qualification = readAdoptedProviderQualification({root,cache});
    if (qualification.acceptedIdentity.engineTreeHash !== engineTreeHash) return null;
    const projectionDigest = qualification.binding.projectionDigest;
    const evidence = readReleaseEvidence(root, engineTreeHash, projectionDigest);
    if (!isDeepStrictEqual(evidence.qualificationBinding, qualification.binding) || evidence.releaseIdentityHash !== qualification.acceptedIdentity.releaseIdentityHash) return null;
    validateProtectedValidationEvidence(evidence, {root, engineTreeHash, requireReleaseRecord: true});
    verifyAnnotatedReleaseEvidence(root, evidence, {targetRef: "HEAD", requireAncestor: true,cache});
    const manifest = readJson(path.join(root, "build/gate_manifest.json"));
    if (!manifest?.files || typeof manifest.files !== "object") return null;
    // Only ENGINE-owned protected files must match the release: a channel's own profile/brand/narration files are
    // protected too but legitimately differ from the engine's copies, so comparing them made every channel look
    // un-adopted and no repair retry could ever fire (Video 1, 2026-09-26).
    for (const [relative, expected] of Object.entries(evidence.protectedFiles || {})) if (isEngineOwnedPath(relative, root) && manifest.files[relative] !== expected) return null;
    return {engineTreeHash, sourceCommit: evidence.sourceCommit, tagName: evidence.tagName, evidencePath: evidence.releaseFile};
  } catch { return null; }
}

export function readRepairQueue(root = process.cwd()) {
  const directory = path.join(root, QUEUE_ROOT);
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, {withFileTypes: true}).filter(entry => entry.isFile() && entry.name.endsWith(".json") && !entry.name.endsWith(".report.json"))
    .map(entry => readJson(path.join(directory, entry.name))).filter(Boolean).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || String(a.repairId).localeCompare(String(b.repairId)));
}

export function validateRepairReport(report, {maxOutputTokens, reasoningEffort} = {}) {
  if (!report || typeof report !== "object" || Array.isArray(report)) return {ok: false, reason: "repair report is not a JSON object"};
  const required = ["sourceRevision", "requestedModel", "returnedModel", "requestedEffort", "returnedEffort", "protocol", "authorityMode", "requestId", "responseId", "completionStatus", "changedPaths", "tests", "evidenceHashes", "unresolvedBlockers", "nextPermittedAction", "usage", "maxOutputTokens", "reservedHeadroomPercent", "outputCeiling"];
  const missing = required.filter(key => !Object.prototype.hasOwnProperty.call(report, key));
  if (missing.length) return {ok: false, reason: `repair report is missing ${missing.join(", ")}`};
  const identityFields = ["requestedModel", "returnedModel", "requestedEffort", "returnedEffort", "protocol", "authorityMode"];
  if (!/^[a-f0-9]{40,64}$/i.test(String(report.sourceRevision || "")) || identityFields.some(key => typeof report[key] !== "string" || !report[key].trim()) || ![null, undefined].includes(report.requestId) && typeof report.requestId !== "string" || ![null, undefined].includes(report.responseId) && typeof report.responseId !== "string") return {ok: false, reason: "repair report has invalid revision, route, or request identity"};
  if (!Array.isArray(report.changedPaths) || !Array.isArray(report.tests) || !Array.isArray(report.unresolvedBlockers) || !report.evidenceHashes || typeof report.evidenceHashes !== "object" || Array.isArray(report.evidenceHashes) || typeof report.nextPermittedAction !== "string" || !report.nextPermittedAction.trim()) return {ok: false, reason: "repair report has invalid completion fields"};
  if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 1 || !["medium", "high"].includes(reasoningEffort) || Number(report.maxOutputTokens) !== maxOutputTokens || report.requestedEffort !== reasoningEffort || report.returnedEffort !== reasoningEffort || Number(report.reservedHeadroomPercent) < 35 || Number(report.reservedHeadroomPercent) > 100 || !report.outputCeiling || typeof report.outputCeiling !== "object") return {ok: false, reason: "repair report violates the configured effort or output-ceiling contract"};
  if (report.outputCeiling.truncated !== false || report.outputCeiling.complete !== true || typeof report.outputCeiling.finishReason !== "string" || !report.outputCeiling.finishReason.trim() || /length|limit|truncat|ceiling|token/i.test(report.outputCeiling.finishReason)) return {ok: false, reason: "repair report does not attest complete, non-truncated termination"};
  if (report.completionStatus === "completed" && (!Array.isArray(report.tests) || report.tests.length === 0 || !Object.values(report.evidenceHashes).some(value => /^[a-f0-9]{64}$/i.test(String(value || ""))))) return {ok: false, reason: "completed repair requires test results and hash-bound evidence"};
  if (!report.usage || !((Number.isFinite(report.usage.inputTokens) && report.usage.inputTokens >= 0) || report.usage.status === "unavailable") || !((Number.isFinite(report.usage.outputTokens) && report.usage.outputTokens >= 0) || report.usage.status === "unavailable")) return {ok: false, reason: "repair report usage must be exact or explicitly unavailable"};
  if (Number.isFinite(report.usage.outputTokens) && report.usage.outputTokens > maxOutputTokens) return {ok: false, reason: "repair report usage exceeds the declared output-token ceiling"};
  if (!["completed", "blocked"].includes(report.completionStatus)) return {ok: false, reason: "repair report completionStatus must be completed or blocked"};
  return {ok: true};
}

// One eligibility rule for the adopted-release retry (claim filter, resume path and markRepairRetry use this).
// A shipped auto-repair carries its report into the queue before its isolated lane is removed.
// A lane that never produced a usable report (report-invalid, blocked: e.g. the director shipped the fix first and the
// lane saw a stale source revision) must not park the job forever: a newer adopted release still earns the one retry.
const NO_REPORT_STATUSES = ["pending", "report-invalid", "blocked"];
export const repairRetryEligibleStatus = queue => ["awaiting-engine-release", "shipped", ...NO_REPORT_STATUSES].includes(queue?.status) && !queue?.retry?.attempted;

export function markRepairRetry({root = process.cwd(), job, queue, adoptedRelease, now = new Date()} = {}) {
  if (!job?.episode || !queue?.repairId || !adoptedRelease?.engineTreeHash) return {ok: false, reason: "repair retry identity is incomplete"};
  if (!repairRetryEligibleStatus(queue)) return {ok: false, reason: "repair is not eligible for a first post-release retry"};
  if (queue.repairId !== job.state?.failure?.repairId || queue.failureFingerprint !== job.state?.failure?.repairFingerprint) return {ok: false, reason: "job failure does not match the queued repair"};
  const repairedEngineTreeHash = queue.shippedEngineTreeHash || queue.engineTreeHash;
  if (adoptedRelease.engineTreeHash === queue.engineTreeHash || (queue.shippedEngineTreeHash && adoptedRelease.engineTreeHash !== repairedEngineTreeHash)) return {ok: false, reason: "engine release tree hash is unchanged or differs from the shipped repair"};
  // A newer validated release adopted after the failure is the retry trigger. A shipped auto-repair has already
  // proved its source report and release hash; director-shipped pending repairs retain the same one-shot behavior.
  if (NO_REPORT_STATUSES.includes(queue.status)) {
    const updated = {...queue, status: "retry-authorized", retry: {maxAttempts: 1, attempted: true, basis: "adopted-release-without-lane-report", laneStatus: queue.status, previousEngineTreeHash: queue.engineTreeHash, adoptedEngineTreeHash: adoptedRelease.engineTreeHash, authorizedAt: now.toISOString()}};
    atomicWrite(path.join(root, `${QUEUE_ROOT}/${queue.repairId}.json`), `${JSON.stringify(updated, null, 2)}\n`);
    return {ok: true, repairId: queue.repairId, stage: queue.stage, adoptedEngineTreeHash: adoptedRelease.engineTreeHash, queue: updated};
  }
  const reportPath = queue.reportPath ? path.join(root, queue.reportPath) : null;
  const storedReportPath = queue.repairReport?.path ? path.join(root, queue.repairReport.path) : null;
  const report = readJson(storedReportPath || reportPath);
  const reportCheck = validateRepairReport(report, {maxOutputTokens: queue.dispatch?.maxOutputTokens, reasoningEffort: queue.dispatch?.effort});
  const hashPath = storedReportPath || reportPath;
  const expectedReportHash = queue.repairReport?.sha256 || queue.reportSha256;
  if (!reportCheck.ok || report.sourceRevision !== queue.sourceRevision || !hashPath || !expectedReportHash || expectedReportHash !== sha(fs.readFileSync(hashPath))) return {ok: false, reason: reportCheck.reason || "repair report identity or content hash differs from the queued report"};
  if (report.completionStatus !== "completed" || !report.changedPaths.length || report.unresolvedBlockers.length) return {ok: false, reason: "repair report is not a clean source completion"};
  const updated = {...queue, status: "retry-authorized", retry: {maxAttempts: 1, attempted: true, previousEngineTreeHash: queue.engineTreeHash, adoptedEngineTreeHash: adoptedRelease.engineTreeHash, authorizedAt: now.toISOString()}};
  atomicWrite(path.join(root, `${QUEUE_ROOT}/${queue.repairId}.json`), `${JSON.stringify(updated, null, 2)}\n`);
  return {ok: true, repairId: queue.repairId, stage: queue.stage, adoptedEngineTreeHash: adoptedRelease.engineTreeHash, queue: updated};
}

export {QUEUE_ROOT as REPAIR_QUEUE_ROOT, ORDER_ROOT as AUTO_REPAIR_ORDER_ROOT};
