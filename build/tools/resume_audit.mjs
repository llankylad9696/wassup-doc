#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {resolveRecovery} from "./lib/recovery_resolver.mjs";
import {readStageJournal} from "./lib/stage_journal.mjs";
import {resolveEpisodeAuthority} from "./lib/episode_arbitration.mjs";
import {jobDirectoryForEpisode} from "./lib/job_store.mjs";
import {AutopilotSupervisor, classifyStaleStage, loadStalenessReconciliation, s15CandidateReviewTransmissionEligibility, staleProviderAuthorization, staleReconciliationFingerprint} from "./lib/autopilot_supervisor.mjs";
import {mediaReviewTransmissionAuthority} from "./lib/build_delegation.mjs";
import {creativeCallsUsed, episodeSpendTotal, isCreativeAuthorRouteAllowed} from "./lib/llm_client.mjs";
import {selectApprovedImageRoute} from "./lib/generated_image_route_policy.mjs";
import {loadEnv, credential} from "./lib/env.mjs";
import {sanitizeSerialized} from "./lib/provider_rate_limits.mjs";
import {loadFailurePolicy, resolveFailureClassification} from "./lib/failure_policy.mjs";
import {redactSecretText, redactPersistedSecrets} from "./lib/secret_redaction.mjs";
import {activeStageProjection} from "./lib/resume_cursor_projection.mjs";

const read = (root, relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8").replace(/^\uFEFF/, ""));
const safeReason = value => sanitizeSerialized(String(value || ""));

/** Local evidence only: no probes, lock files, cursor refreshes, or journal writes. */
export function buildResumeAudit({root = process.cwd(), episode, now = new Date(), env, imageAvailability} = {}) {
  const cursorFile = path.join(root, "build/episode_cursor.json");
  const cursor = fs.existsSync(cursorFile) ? read(root, "build/episode_cursor.json") : null;
  const authority = resolveEpisodeAuthority(root, {explicit: episode, cursor, source: "resume"});
  episode = authority.episode;
  if (!episode) return {schemaVersion: 1, status: "idle", episode: null, checkedAt: now.toISOString(), activeStages: [], stages: [], gates: [], humanStops: 0, exitCode: 0};
  const map = read(root, "production/EXECUTION_MAP.json"), journal = readStageJournal(root);
  const config = loadStalenessReconciliation(root);
  if (!config || config.invalid) throw new Error("staleness reconciliation policy is missing or malformed");
  const job = authority.jobId ? read(root, path.relative(root, path.join(jobDirectoryForEpisode(root, episode, authority.jobId), "job.json"))) : {};
  const supervisor = new AutopilotSupervisor({root});
  const recovery = resolveRecovery({root, episode, map, journal});
  const stages = map.stages.map(declared => {
    const row = recovery.stages.find(item => item.id === declared.id);
    if (!row) return {stage: declared.id, state: declared.recoveryExcluded ? "SUPERVISOR_OWNED" : "UNKNOWN",
      staleClass: null, staleCause: null, decision: declared.recoveryExcluded ? "AUTO_PROCEED" : "STOP",
      humanInput: !declared.recoveryExcluded, detail: declared.recoveryExcluded ? "resolved by supervisor startup" : "stage missing from resolver"};
    const stage = {...map.stages.find(item => item.id === row.id), ...row};
    const cause = classifyStaleStage(stage, config);
    let decision = "AUTO_PROCEED", detail = row.reason;
    if (row.state === "COMPLETED_VALID") decision = "REUSE";
    else if (row.state === "RUNNING") decision = "WAIT_OWNER";
    else if (cause?.class === "upstream-pending") decision = "WAIT_UPSTREAM";
    else if (cause) {
      const fingerprint = staleReconciliationFingerprint({root, episode, stage, cause: cause.id});
      if (supervisor.staleReconciliationAlreadyUsed({episode, stage: row.id, cause: cause.id, fingerprint, job})) {
        decision = "STOP"; detail = "stale-reconciliation-repeat: unchanged evidence fingerprint already attempted";
      } else if (cause.class === "c" || (cause.class === "b" && !staleProviderAuthorization(job, stage))) {
        decision = "STOP"; detail = cause.class === "b" ? `${row.id} requires an existing scoped provider budget/authorization` : cause.action;
      } else if (cause.class === "a" && cause.rebuildSafe && (cause.steps.length || cause.workflow)) decision = "AUTO_REFRESH";
      else if (cause.class !== "b") {decision = "STOP"; detail = "No valid bounded reconciliation producer";}
    } else if (row.state === "FAILED_NONRETRYABLE") {
      decision = "STOP";
      const failure = job.state?.failure || job.failure;
      if (failure?.stage === row.id && job.state?.status !== "blocked-human-review") {
        try {
          const classification = resolveFailureClassification(failure.classification, loadFailurePolicy(root));
          if (classification.class === "transient") {
            decision = "WAIT_PROVIDER"; detail = `Automatic bounded retry after ${job.state?.failureDisposition?.nextEligibleAt || job.state?.deferredWorker?.nextEligibleAt || "provider eligibility refresh"}`;
          } else if (classification.class === "creative-quality") {
            decision = "AUTO_REVIEW"; detail = "Supervisor routes the current failure to the independent creative decision workflow";
          }
        } catch { /* unknown failure policy remains a visible stop */ }
      }
      if (job.state?.status === "blocked-engine-defect-repair-pending" && authority.jobId) {
        const dir = jobDirectoryForEpisode(root, episode, authority.jobId);
        const policy = read(root, "production/SUPERVISOR_POLICY.json");
        if (supervisor.isClaimable(dir, policy)) {decision = "AUTO_PROCEED"; detail = "Newer adopted release is eligible for bounded repair retry";}
        else {decision = "WAIT_REPAIR"; detail = "Waiting for a newer validated engine release or current repair evidence";}
      }
    } else if (!stage.unattended?.safe && !stage.persistentSupervisor?.workflow?.length && !stage.outerSupervisor?.workflow?.length) decision = "STOP";
    return {stage: row.id, state: row.state, staleClass: cause?.class || null, staleCause: cause?.id || null, decision, humanInput: decision === "STOP", detail: safeReason(detail)};
  });
  const gates = [];
  const upcoming = id => stages.some(row => row.stage === id && row.state !== "COMPLETED_VALID");
  const gate = (id, stage, inspect) => {
    if (!upcoming(stage)) return;
    try {gates.push({id, stage, ...inspect()});}
    catch {gates.push({id, stage, status: "INVALID", decision: "STOP", humanInput: true, missingAuthority: `Repair missing or malformed local evidence for ${id}`});}
  };
  const result = (ok, missingAuthority, detail = {}) => ({status: ok ? "READY" : "MISSING", decision: ok ? "AUTO_PROCEED" : "STOP", humanInput: !ok, missingAuthority: ok ? null : missingAuthority, ...detail});
  gate("media-transmission", "S15", () => {
    const transmission = s15CandidateReviewTransmissionEligibility({root, episode});
    return result(transmission.eligible, `build/runtime/build_delegation.json: active user-bound mediaReviewTransmission for episode=${episode}, purpose=candidate-review, provider in ${transmission.providers.join(",")}`, {reasonCode: transmission.reasonCode, providers: transmission.providers, authorizedProviders: transmission.authorizedProviders});
  });
  for (const [stage, purpose] of [["S13", "candidate-triage"], ["S17", "generated-media-review"], ["S19", "audio-review"], ["S20", "audio-review"], ["S27", "semantic-frame-review"]]) {
    gate(`media-transmission:${purpose}`, stage, () => result(Boolean(mediaReviewTransmissionAuthority(root, {episode, purpose, provider: "gemini"})), `build/runtime/build_delegation.json: active user-bound mediaReviewTransmission for episode=${episode}, purpose=${purpose}, provider=gemini`));
  }
  const providerStage = stages.find(row => row.state !== "COMPLETED_VALID" && Number(row.stage.slice(1)) >= 5)?.stage;
  if (providerStage) gate("provider-budget", providerStage, () => {
    const routing = read(root, "build/config/llm_routing.json");
    const ceilingUsd = Number(routing.ceilings?.perEpisodeUsd);
    const spend = episodeSpendTotal(root, episode, {readOnly: true});
    return result(Number.isFinite(ceilingUsd) && ceilingUsd > spend.total, `build/config/llm_routing.json: positive perEpisodeUsd ceiling above current ${episode} spend`, {ceilingUsd, spentUsd: spend.total, unpricedCalls: spend.unpricedCalls, estimateOnly: spend.unpricedCalls > 0});
  });
  let policy = {}, routing = {};
  try {policy = read(root, "production/SUPERVISOR_POLICY.json");} catch { /* each task gate reports its missing budget below */ }
  try {routing = read(root, "build/config/llm_routing.json");} catch { /* each task gate reports its missing route below */ }
  for (const stage of map.stages) for (const step of [...(stage.persistentSupervisor?.workflow || []), ...(stage.outerSupervisor?.workflow || [])]) {
    const task = step.creativeAuthorTask || step.taskName;
    if (!task) continue;
    gate(`task-route:${task}`, stage.id, () => {
      const route = routing.tasks?.[task], ceiling = Number(policy.creativeAuthor?.maxCallsPerEpisode?.[task]);
      const used = creativeCallsUsed(root, {episode, taskName: task, readOnly: true});
      return result(Boolean(route?.provider && route?.model && isCreativeAuthorRouteAllowed(routing, route) && Number.isInteger(ceiling) && ceiling > used), `Configured allowlisted task route and remaining creativeAuthor.maxCallsPerEpisode.${task} in production/SUPERVISOR_POLICY.json`, {task, provider: route?.provider || null, model: route?.model || null, ceiling: Number.isFinite(ceiling) ? ceiling : null, used, cacheMaySatisfy: true});
    });
  }
  const environment = env || loadEnv(root);
  for (const stage of ["S19", "S20"]) gate("ai33-credits", stage, () => {
    const planFile = stage === "S19" ? "build/music_plan.json" : "build/sfx_generation_plan.json";
    if (fs.existsSync(path.join(root, planFile))) {
      const plan = read(root, planFile);
      if (plan.episode === episode && Array.isArray(plan.cues) && !plan.cues.some(cue => stage === "S19"
        ? cue.mode === "suno-generated"
        : String(cue.mode || cue.source || "generated-sfx").toLowerCase().replaceAll("_", "-") === "generated-sfx"))
        return {status: "NOT_REQUIRED", decision: "AUTO_PROCEED", humanInput: false, missingAuthority: null, detail: "Current audio plan requires no AI33 generation"};
    }
    const hasCredential = Boolean(credential(environment, "AI33_API_KEY"));
    return hasCredential
      ? {status: "UNKNOWN", decision: "CHECK_AT_DISPATCH", humanInput: false, missingAuthority: null, detail: "AI33 credential is present. No persisted credit-balance contract exists; remaining credits cannot be verified offline."}
      : result(false, "AI33_API_KEY credential for the configured audio generation route", {credits: "unknown; no offline balance evidence"});
  });
  for (const stage of ["S17", "S28"]) gate("image-routes", stage, () => {
    const profile = read(root, "build/config/generated_image_profile.json");
    try {
      const selected = selectApprovedImageRoute(profile, {root, env: environment, now: now.getTime(), availability: imageAvailability});
      return result(true, null, {route: selected.id, models: selected.models, conditional: true});
    } catch (error) {
      return result(false, "build/config/generated_image_profile.json: enabled approved automatic route with Agent.Space credential or active Codex subscription", {reasonCode: error.code || "image-route-invalid", conditional: true});
    }
  });
  const activeStages = activeStageProjection(map, recovery, {root, episode});
  for (const active of activeStages) if (active.slot === "side") {
    const row = stages.find(stage => stage.stage === active.id);
    if (row) Object.assign(row, {state: "RUNNING", decision: "WAIT_OWNER", humanInput: false, detail: active.reason});
  }
  const humanStops = stages.filter(row => row.humanInput).length + gates.filter(row => row.humanInput).length;
  const unknownGates = gates.filter(row => row.status === "UNKNOWN").length;
  const report = {schemaVersion: 1, status: humanStops ? "stops-visible" : unknownGates ? "verification-pending" : "auto-resumable", episode, jobId: authority.jobId, checkedAt: now.toISOString(), firstRequired: recovery.firstRequired?.id || null, activeStages, stages, gates, timeBoundInputs: config.timeBoundInputs || [], humanStops, unknownGates, exitCode: humanStops ? 1 : 0};
  return redactPersistedSecrets(report, {root, env: env || process.env});
}

export function formatResumeAudit(report) {
  return [
    `RESUME AUDIT ${report.episode || "idle"}: ${report.status}`,
    ...report.stages.map(row => `${row.stage} ${row.state} class=${row.staleClass || "-"} cause=${row.staleCause || "-"} ${row.decision} ${row.detail || ""}`),
    ...report.gates.map(row => `GATE ${row.stage} ${row.id} ${row.status} ${row.decision} ${row.missingAuthority || row.detail || ""}`),
    `Human-input stops: ${report.humanStops}`,
  ].join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2), at = args.indexOf("--episode");
    const report = buildResumeAudit({episode: at >= 0 ? args[at + 1] : args.find(value => /^EP\d{3}$/i.test(value))});
    console.log(args.includes("--json") ? JSON.stringify(report, null, 2) : formatResumeAudit(report));
    process.exitCode = report.exitCode;
  } catch (error) {
    console.error(`RESUME AUDIT STOP: ${redactSecretText(safeReason(error.message))}`);
    process.exitCode = 1;
  }
}
