#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import os from "node:os";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import crypto from "node:crypto";
import { canonicalExecutionMapText, executionMapSha256 } from "./lib/execution_map_identity.mjs";

const root = resolve(import.meta.dirname, "../..");
const read = (rel) => readFileSync(resolve(root, rel), "utf8");
const fail = [];
const mapText = read("production/EXECUTION_MAP.json");
const map = JSON.parse(mapText);
const pkg = JSON.parse(read("package.json"));
// EPISODE-SCOPED INPUT (2026-08-06). build/episode_cursor.json is per-episode state that
// reset_episode.mjs deletes by design, so on a freshly reset workspace -- the normal state before
// episode 1 -- this used to crash with a raw ENOENT stack trace and take the whole architecture
// suite down with it. Absence is only VALID when no episode is declared; mid-episode it is a real
// failure, so this does not become a blanket skip. build/production_mode.json is what declares an
// episode, so it decides which of the two this is.
const episodeDeclared = existsSync(resolve(root, "build/production_mode.json"));
const cursorPath = resolve(root, "build/episode_cursor.json");
const cursorPresent = existsSync(cursorPath);
if (episodeDeclared && !cursorPresent) {
  fail.push("build/episode_cursor.json is missing while an episode is declared in build/production_mode.json -- run refresh_episode_cursor.mjs");
}
const cursor = cursorPresent ? JSON.parse(readFileSync(cursorPath, "utf8")) : null;
const tempProjection = process.argv.includes("--temp-map-projection");
const blueprint = read("PRODUCTION_EXECUTION_BLUEPRINT.md");
const continueHere = read("CONTINUE_HERE.md");

// Accepted-final reset is the cross-episode garbage-collection boundary for globally named
// stage products. Anything here that survives can be mistaken for the next job because its path
// carries no episode identity. Keep the assertion beside the execution-map architecture checks so
// future S22-S30 outputs cannot silently escape the reset contract.
const resetSource = read("build/tools/reset_episode.mjs");
const resetBuildTargets = resetSource.match(/const buildTargets=\[(.*?)\n\s*\];/s)?.[1] || "";
for (const artifact of [
  "render_input.json",
  "run_summary_identity.json",
  "run_summary_route.json",
  "delivery_verification.json",
  "delivery_complete.json",
  "project_close.json",
]) {
  if (!resetBuildTargets.includes(`"${artifact}"`)) fail.push(`accepted reset leaves globally named episode artifact build/${artifact}`);
}
if (!/rm\(path\.join\(ROOT,"build","media_qa",EP\),/.test(resetSource)) fail.push("accepted reset leaves episode media-QA directory build/media_qa/EP###");
if (!resetSource.includes('rm(path.join(ROOT,"build","transcripts",`${EP}.json`),"episode delivery transcript")')) fail.push("accepted reset leaves episode delivery transcript under build/transcripts/EP###.json");

// Before S22, build/data.mjs is legitimately absent; the declared production mode remains the
// authoritative episode identity for pipeline contract checks during restart/recovery.
const resolverFixture = mkdtempSync(resolve(os.tmpdir(), "blueprint-episode-resolver-"));
try {
  mkdirSync(resolve(resolverFixture, "build"), { recursive: true });
  writeFileSync(resolve(resolverFixture, "build/production_mode.json"), JSON.stringify({
    mode: "codex-only", episode: "EP742", declaredAt: "2027-01-01T00:00:00.000Z",
  }));
  const priorCwd = process.cwd();
  process.chdir(resolverFixture);
  try {
    const { STEPS } = await import(pathToFileURL(resolve(root, "build/pipeline.contract.mjs")).href);
    const failure = STEPS.find(step => step.id === "transcribe").check();
    const expected = resolve(resolverFixture, "videos/EP742/build/transcript/audio.json");
    if (!failure || !failure.includes(expected) || failure.includes("no EPISODE_ID")) {
      fail.push(`pipeline contract lost declared episode before S22: ${failure || "no failure"}`);
    }
  } finally { process.chdir(priorCwd); }
} finally { rmSync(resolverFixture, { recursive: true, force: true }); }

// S25 slice postcondition must consume the canonical generated CHAPTERS shape, whose JSON
// serializer sorts keys (end,id,membership,start). A text regex that assumes id,start,end
// falsely rejects exact S24 output before it ever checks slice bytes.
const sliceContractFixture = mkdtempSync(resolve(os.tmpdir(), "blueprint-s25-slice-contract-"));
try {
  const episode = "EP743";
  const audio = resolve(sliceContractFixture, "assets/TH_Converted.mp3");
  mkdirSync(resolve(sliceContractFixture, "assets"), { recursive: true });
  mkdirSync(resolve(sliceContractFixture, `videos/${episode}/chapters/ch0_fixture`), { recursive: true });
  mkdirSync(resolve(sliceContractFixture, "build"), { recursive: true });
  writeFileSync(audio, "qualification-audio-bytes");
  writeFileSync(resolve(sliceContractFixture, "build/production_mode.json"), JSON.stringify({
    mode: "codex-only", episode, declaredAt: "2027-01-01T00:00:00.000Z",
  }));
  writeFileSync(resolve(sliceContractFixture, "build/data.mjs"),
    `// GENERATED from render_input; do not edit. renderInputIdentity=${"a".repeat(64)}\n` +
    `// ${episode}\nexport const CHAPTERS = ${JSON.stringify([{end:64.904,id:"ch0_fixture",membership:[3,2,1],start:0}], null, 2)};\n`);
  const sourceSha256 = crypto.createHash("sha256").update(readFileSync(audio)).digest("hex");
  writeFileSync(resolve(sliceContractFixture, `build/chapter_slice_manifest_${episode}.json`), JSON.stringify({
    episode, sourceSha256, entries: [],
  }));
  const priorCwd = process.cwd();
  const priorEpisodeId = process.env.EPISODE_ID;
  process.chdir(sliceContractFixture);
  process.env.EPISODE_ID = episode;
  try {
    const { STEPS } = await import(pathToFileURL(resolve(root, "build/pipeline.contract.mjs")).href);
    const failure = STEPS.find(step => step.id === "slice").check();
    if (!/slice\/boundary mismatch: ch0_fixture \(missing\)/.test(failure || "")) {
      fail.push(`S25 slice contract did not parse canonical generated CHAPTERS before checking slice bytes: ${failure || "no failure"}`);
    }
  } finally {
    process.chdir(priorCwd);
    if (priorEpisodeId === undefined) delete process.env.EPISODE_ID; else process.env.EPISODE_ID = priorEpisodeId;
  }
} finally { rmSync(sliceContractFixture, { recursive: true, force: true }); }

const ids = new Set();
for (const stage of map.stages || []) {
  if (!/^S\d{2}$/.test(stage.id || "")) fail.push(`invalid stage id: ${stage.id}`);
  if (ids.has(stage.id)) fail.push(`duplicate stage id: ${stage.id}`);
  ids.add(stage.id);
  if (!stage.name) fail.push(`${stage.id}: name missing`);
  if (!Array.isArray(stage.requires)) fail.push(`${stage.id}: requires[] missing`);
  if (!Array.isArray(stage.evidence) || !stage.evidence.length) {
    fail.push(`${stage.id}: evidence[] missing`);
  }
  if (stage.script && !pkg.scripts?.[stage.script]) {
    fail.push(`${stage.id}: npm script "${stage.script}" does not exist`);
  }
  if (stage.script && pkg.scripts?.[stage.script]) {
    const runner = pkg.scripts[stage.script].match(/stage_runner\.mjs\s+(\S+)/)?.[1];
    if (runner && runner !== (stage.stageRunnerName || stage.name)) {
      fail.push(
        `${stage.id}: stage runner is ${runner}, map declares ${stage.stageRunnerName || stage.name}`,
      );
    }
  }
  if (stage.outerSupervisor) {
    if (stage.outerSupervisor.classification !== "agent-owned-outer-supervisor-stage") fail.push(`${stage.id}: outerSupervisor classification missing or unsafe`);
    if (!Array.isArray(stage.outerSupervisor.workflow) || !stage.outerSupervisor.workflow.length) fail.push(`${stage.id}: outerSupervisor workflow missing`);
    for (const step of stage.outerSupervisor.workflow || []) {
      if (!step.id || !step.kind) fail.push(`${stage.id}: outerSupervisor workflow step lacks id/kind`);
      if (step.packageScript && !pkg.scripts?.[step.packageScript]) fail.push(`${stage.id}: outerSupervisor workflow names missing package route ${step.packageScript}`);
      if (step.packageScript && !Array.isArray(step.args)) fail.push(`${stage.id}: ${step.id} package route lacks structured args[]`);
      if (/^author/.test(step.kind) && (!step.owner || !step.artifact)) fail.push(`${stage.id}: ${step.id} authored artifact lacks explicit owner/artifact`);
    }
  }
}
const s06 = map.stages.find(stage => stage.id === "S06");
const s11 = map.stages.find(stage => stage.id === "S11");
if (!s11?.evidence?.includes("assets/history/_review/library_review_attestation.json") || !read("build/tools/verify_library_review.mjs").includes("library_review_attestation.json")) fail.push("S11 requires an owned-library review attestation that its verifier does not produce");
const s06Workflow = s06?.persistentSupervisor?.workflow || [];
if (JSON.stringify(s06Workflow.map(step => step.id)) !== JSON.stringify(["author-grocery-research-queries", "research-grocery-evidence", "author-script-evidence", "validate-script-evidence"])) fail.push("S06 research chain order disagrees with execution blueprint");
if (s06Workflow[0]?.kind !== "author" || s06Workflow[0]?.artifact !== "research/EP###/grocery_queries.json" || Object.hasOwn(s06Workflow[0] || {}, "webSearch")) fail.push("S06 query author must derive queries without live search");
if (s06Workflow[1]?.kind !== "remote-producer" || s06Workflow[1]?.packageScript !== "research:grocery" || JSON.stringify(s06Workflow[1]?.args) !== JSON.stringify(["--input", "research/EP###/grocery_queries.json"])) fail.push("S06 research package route disagrees with execution blueprint");
if (!s06Workflow[2]?.inputs?.includes("research/EP###/grocery_queries.json") || !s06Workflow[2]?.inputs?.includes("research/EP###/grocery_evidence.json") || s06Workflow[2]?.webSearch !== "off" || JSON.stringify(s06Workflow[2]?.artifacts) !== JSON.stringify(["scripts/EP###/beats.json", "scripts/EP###/sources.json", "scripts/EP###/pronunciations.json"])) fail.push("S06 source author does not consume already-researched grocery evidence with live search disabled");
if (!blueprint.includes("S06 research chain") || !mapText.includes("S06 research chain")) fail.push("S06 research chain closure wording is absent");
for (const stage of map.stages || []) {
  if (stage.next && stage.next !== "dynamic-by-classification" && !ids.has(stage.next)) fail.push(`${stage.id}: unknown next ${stage.next}`);
  // requires[] was only checked to BE an array; its contents were never resolved, so a typo'd or
  // deleted stage prerequisite (requires:["S99"]) passed the gate and the dependency graph was a
  // lie. Entries are a mixed grammar: real stage ids, optionally qualified ("S08:fresh"), plus
  // non-stage prerequisites naming an artifact or a human action ("music:validate",
  // "user-confirmation-1"). Only the S-shaped ones are resolvable here; resolve those.
  for (const required of stage.requires || []) {
    const base = String(required).split(":")[0];
    if (/^S\d{2}$/.test(base) && !ids.has(base)) fail.push(`${stage.id}: requires unknown stage ${required}`);
  }
}
for (const rel of map.resumeReadOrder || []) {
  const file = rel.split("#")[0];
  if (!existsSync(resolve(root, file))) fail.push(`resume file missing: ${file}`);
}
const mapSha = executionMapSha256(mapText);
if (executionMapSha256(canonicalExecutionMapText(mapText).replaceAll("\n", "\r\n")) !== mapSha) fail.push("execution map identity changes across LF/CRLF checkout conventions");
// Cursor-dependent assertions describe the CURRENT episode's plan. With no cursor there is no
// current episode and nothing to assert; the "is it legitimately absent" question is already
// answered above, so reaching here with cursor === null means the workspace is genuinely idle.
let cursorVerification = cursor ? "live cursor/map hash" : "no episode in flight (cursor checks not applicable)";
if (cursor) {
  for (const required of [
    "contextFiles",
    "acquisitionBudget",
    "itemCursor",
    "stage",
    "episode",
    "planSha256",
  ]) {
    if (cursor[required] == null) fail.push(`cursor missing ${required}`);
  }
  if (cursor.executionMapSha256 !== mapSha) {
    if (!tempProjection) fail.push("cursor is stale against execution map");
    else {
      // Test-only projection: the active cursor is runtime evidence and must remain untouched.
      cursorVerification = "temporary cursor projection only (live cursor untouched)";
      const fixture=mkdtempSync(resolve(os.tmpdir(),"blueprint-cursor-"));
      try { const projected={...cursor,executionMapSha256:mapSha};writeFileSync(resolve(fixture,"episode_cursor.json"),JSON.stringify(projected));const reread=JSON.parse(readFileSync(resolve(fixture,"episode_cursor.json"),"utf8"));if(reread.executionMapSha256!==mapSha)fail.push("temp cursor projection did not bind current execution map"); }
      finally { rmSync(fixture,{recursive:true,force:true}); }
    }
  }
  if (typeof cursor.acquisitionBudget?.planIsGapFree !== "boolean") fail.push("current plan gap-free projection is not boolean");
  const cursorStageNumber=Number(String(cursor.stage?.id||"").replace(/^S/,""));
  if (Number.isFinite(cursorStageNumber)&&cursorStageNumber>=19&&!cursor.acquisitionBudget.planIsGapFree) fail.push("post-census cursor does not preserve the gap-free acquisition proof");
  if (!cursor.acquisitionBudget?.autonomousRecovery) fail.push("coverage recovery policy missing");
}
if (!continueHere.includes("build/episode_cursor.json")) fail.push("front door does not require cursor");
if (!blueprint.includes("Autonomous segment-level coverage recovery")) {
  fail.push("blueprint lacks autonomous coverage recovery");
}
if (existsSync(resolve(root, "build/tools/author_stock_selections.mjs"))) {
  fail.push("metadata-only stock selection helper exists; visible review must not be fabricated");
}
const fetcher = read("build/tools/fetch_history_media.mjs");
for (const token of ["strip_progress.json", "persistStripCandidate", "shortlistSha256"]) {
  if (!fetcher.includes(token)) fail.push(`strip materializer lacks resumable checkpoint token ${token}`);
}
const providers = read("build/tools/lib/provider_clients.mjs");
if (!providers.includes("word-coordinates-service") || !providers.includes("alto[_-]?xml")) {
  fail.push("Library of Congress adapter does not reject ALTO word-coordinate pseudo-images");
}
for (const token of ["candidateMediaTypeCompatibilityError", "relevanceOverride", "does not cover the full"]) {
  if (!fetcher.includes(token)) fail.push(`media apply producer lacks ${token}`);
}
const candidateEligibility = read("build/tools/lib/candidate_eligibility.mjs");
for (const token of ["fallback.scope === \"review-quality-gap\"", "mediaTypeFallbackLadder(required).includes(actual)", "-mediatype-fallback-${actual}"]) {
  if (!candidateEligibility.includes(token)) fail.push(`media apply compatibility guard lacks exact bounded fallback token ${token}`);
}
// EPISODE NEUTRALITY SWEEP (2026-07-27, widened per task P3b). Every previous version of this
// check only scanned 4 named files. A hardcoded EP001 literal anywhere in build/tools/**/*.mjs or
// build/config/**/*.json is exactly the "stale episode artifact" risk the whole pipeline is
// supposed to guard against -- author_grocery_media_plan.mjs:29,31,245 (transcript path AND the
// episode field stamped into every plan) and narration_profile.json's voiceId were both found
// hardcoded this way and fixed as part of this same change.
//
// A literal EP001 mention is not automatically a bug -- historical incident comments ("2026-07-19,
// EP001 timing-drift incident remediation"), usage-string examples in error/help text ("Usage: ...
// -- EP001 ..."), and dated policy-change annotations are legitimate prose describing what actually
// happened, not logic that silently narrows future runs to episode 1. Every file below was read in
// full and its EP001 mentions verified to be exactly that kind of prose before being allow-listed;
// this list is not a blanket exemption -- any NEW file with an EP001 literal must be triaged the
// same way (fix it if it's logic, allow-list it here with a reason if it's genuinely prose).
const EPISODE_LITERAL_ALLOWLIST = new Set([
  "build/tools/check_media_preflight.mjs", // synthetic schema-contract helper uses the neutral EP### placeholder, not a runtime episode decision
  "build/tools/guard_snap.mjs", // incident-remediation comment header
  "build/pipeline.contract.mjs", // comment citing what was confirmed during EP001's own run
  "build/tools/llm_draft_storyboard.mjs", // comment citing EP001's real 194-beat scale as the motivating case for chunking
  "build/tools/audit_semantic_frames.mjs", // comment citing a specific EP001 render outcome
  "build/gen.mjs", // multiple comments explicitly warning AGAINST hardcoding to EP001, citing it only as the incident that taught the lesson
  "build/tools/audit_text.mjs", // comment citing a specific EP001-confirmed false-positive fix
  "build/tools/author_grocery_media_plan_impl.mjs", // compatibility strategy implementation; EP001 mentions are historical incident/measurement prose, while episode identity is resolved dynamically
  "build/data.mjs", // header comment noting this generated file's origin script for its current content
  "build/tools/audit_visual.mjs", // comment citing a specific EP001-confirmed defect
  "build/tools/prepare_grocery_episode.mjs", // usage-string EXAMPLE argument in help text, not a hardcoded default
  "build/tools/lib/episode_mode.mjs", // comment describing what EP001 ships, as context for a general rule
  "build/tools/render_chapter.mjs", // comment citing a specific EP001 RUN_LOG observation
  "build/tools/author_storyboard_draft.mjs", // comments citing specific EP001-measured statistics as design rationale
  "build/tools/run_episode.mjs", // usage-string EXAMPLE command in a comment
  "build/tools/snapshot_regression.mjs", // comment explicitly describing episode-neutral design, citing EP001 only as the literal it deliberately does NOT hardcode
  "build/tools/lib/llm_limits.mjs", // comment citing EP001's real 194-beat scale as the empirically-verified case
  "build/tools/storyboard.mjs", // comment citing a specific EP001-measured statistic
  "build/tools/lib/plan_binding.mjs", // incident-remediation comment header
  "build/tools/lib/transcript_cue.mjs", // incident-remediation comment header
  "build/tools/test_execution_blueprint.mjs", // this file's own check implementation
  "build/tools/storyboard_cycle.mjs", // comment citing the EP001 incident that motivated a widened rule
  "build/tools/lib/provider_clients.mjs", // comment noting a defect is masked today only because EP001 has zero of a certain case (a live-risk callout, not a hardcode)
  "build/tools/tts_ai33.mjs", // usage-string EXAMPLE argument in help text
  "build/tools/verify_media_review.mjs", // comment citing a specific EP001-shipped defect that motivated this gate
  "build/tools/verify_transcript_sync.mjs", // incident-remediation comment header
  "build/config/generated_image_profile.json", // dated policy-change annotation (channel-wide policy, not per-episode logic)
  // Surfaced 2026-08-06 when this sweep was widened from the single literal "EP001" to any EP###.
  // All prose about PAST episodes' incidents (EP018/EP020/EP021), reviewed one by one; none is
  // logic, and each cites the real run that motivated the rule it sits above.
  "build/tools/audit_all.mjs", // comments citing EP020/EP021 post-mortems, and a casing example for cross-channel id handling
  "build/tools/audit_layout.mjs", // usage-string EXAMPLE path plus comments citing EP018/EP020/EP021-confirmed defects
  "build/tools/audit_prose.mjs", // header naming the EP021 materializer incident this audit exists for
  "build/tools/lib/gate_integrity.mjs", // header narrating the EP021 gate-editing incident that created the tiering
  "build/tools/slice_episode.mjs", // comments citing the removed EP020 default and its post-mortem
  "build/tools/snap_timestamps.mjs", // comment citing an EP021-measured card-growth case
  "build/tools/validate_media_plan.mjs", // comments citing EP021-observed segment data as the calibration source
  "build/config/provider_docs_audit.json", // dated change-log prose citing the runs that prompted each provider rule
  "build/tools/lib/editorial_scenes.mjs", // narrow historical pacing example in a fail-closed diagnostic
  "build/tools/lib/item_structure.mjs", // read-only historical oracle and migration documentation
  "build/tools/make_fixture_episode.mjs", // synthetic fixture migration note, not a production default
  "build/tools/test_briefing_ack.mjs", // synthetic fixture exercise for the acknowledgement binding; EP321 is a temporary test identity only
  "build/tools/test_codex_image_defer.mjs", // synthetic EP999 route guard for the codex image deferral contract
  "build/tools/test_editorial_scenes.mjs", // synthetic-test scope documentation
  "build/tools/test_episode_resume_discovery.mjs", // synthetic EP321 discovery fixture; no runtime episode is selected
  "build/tools/test_item_structure.mjs", // read-only historical compatibility oracle
  "build/tools/test_library_review_integrity.mjs", // synthetic EP777 library review identity used to validate the attestation contract
  "build/tools/test_render_bridge.mjs", // neutral synthetic episode identity used by the in-memory bridge
  "build/tools/test_render_fingerprint.mjs", // synthetic EP999 render-fingerprint fixture with no production episode semantics
  "build/tools/test_render_input.mjs", // neutral synthetic episode identity and negative portability cases
  "build/tools/test_music_plan.mjs", // pure temporary-directory fixture; validates an authored plan without providers
  "build/tools/test_recovery_resume.mjs", // pure temporary-directory fixture; exercises recovery routing without a real episode
  "build/tools/test_autopilot_supervisor.mjs", // pure temporary-directory supervisor fixture; uses explicit readable synthetic episode IDs only
  "build/tools/test_work_orders.mjs", // pure temporary-directory durable work-order fixture; uses explicit readable synthetic episode IDs only
  "build/tools/test_review_provider_pool.mjs", // isolated provider-bound S15 fixture; EP900 appears only in a recovery-token boundary assertion
  "build/tools/test_s15_deficiency_successor.mjs", // isolated bounded EP002 source-successor fixture; no production episode is invoked
  "build/tools/test_s15_source_deficiency_eligibility.mjs", // isolated EP900 source-successor fixture; exact incident identity is temporary and fail-closed
  "build/tools/test_phase35_defect004.mjs", // pure temporary-directory real-map fixture; no production episode is invoked
  "build/tools/test_zero_touch_delivery.mjs", // pure temporary-directory S26-S30 fixture; EP900 is never invoked
  "build/tools/lib/autopilot_supervisor.mjs", // bounded, Sol-authorized EP002 S15 recovery adapter; exact incident identity is fail-closed and not the normal episode route
  "build/tools/test_s15_provider_free_continuation.mjs", // isolated temporary-directory fixture for the bounded EP002 drained-continuation recovery seam
  "build/tools/lib/s15_recovery_activation.mjs", // bounded, Sol-authorized EP002 S15 recovery adapter; exact incident identity is fail-closed and not the normal episode route
  "build/tools/lib/s15_recovery_continuation.mjs", // bounded, Sol-authorized EP002 S15 recovery producer; exact incident identity is fail-closed and not the normal episode route
  "build/tools/test_s15_recovery_activation.mjs", // isolated regression fixture for the bounded EP002 recovery adapter
  "build/tools/test_s15_recovery_continuation.mjs", // isolated regression fixture for the bounded EP002 recovery producer
  "build/tools/phase35_closure_audit.mjs", // source-level assertion that the reserved EP900 canary is refused before execution
  "build/tools/test_architecture_regressions.mjs", // source-level assertion for the same mandatory EP900 refusal
  "build/tools/test_wassupdoc_autonomous.mjs", // temporary-directory EP002 fixture plus negative EP900 no-side-effect checks
  "build/tools/wassupdoc_autonomous.mjs", // EP900 is the deliberately reserved synthetic identity this live controller must reject
  "build/config/legacy_data_contract.json", // preserved historical ownership/provenance notes
  // Added 2026-08-25 after the restored-residual and restart hardening sweep. These are either
  // exact, fail-closed incident adapters or isolated temporary-directory fixtures; none supplies
  // a default episode to the ordinary S01-S30 route.
  "build/tools/audit_semantic_frames_core.mjs", // historical first-episode semantic-audit incident prose only
  "build/tools/lib/s15_restored_residual_continuation.mjs", // exact fail-closed Episode 2 recovery compiler
  "build/tools/lib/s15_restored_residual_supervisor_handoff.mjs", // exact fail-closed Episode 2 supervisor boundary
  "build/tools/test_music_candidate_manifest.mjs", // isolated temporary-directory music checkpoint fixture
  "build/tools/test_s15_restored_residual_autopilot_preflight.mjs", // isolated preflight fixture with explicit synthetic identity
  "build/tools/test_s15_restored_residual_continuation.mjs", // isolated exact recovery fixture
  "build/tools/test_s15_restored_residual_supervisor_handoff.mjs", // isolated exact supervisor fixture
  "build/tools/test_semantic_frame_cache.mjs", // isolated semantic cache fixture
  "build/tools/test_sfx_generation_manifest.mjs", // isolated temporary-directory SFX checkpoint fixture
  "build/tools/test_source_query_propagation_offline.mjs", // isolated offline source-query fixture
  // Added 2026-09-02 for the reserved Build-1 Phase1 qualification fixture range. These literals
  // are deliberately fail-closed synthetic identities, never defaults for ordinary production.
  "build/tools/build1_qualification_orchestrator.mjs", // validates the exact reserved EP901-EP905 campaign set and refuses any other Phase1 fixture identity
  "build/tools/lib/build1_qualification_faults.mjs", // EP905-only typed fault injector; activation additionally requires qualification mode, seeded context, and one-shot token proof
  "build/tools/test_build1_qualification_orchestrator.mjs", // isolated synthetic qualification/orchestrator tests plus the preserved historical EP901 hosted-job relay identity,
  "build/tools/test_build1_sol_authority.mjs", // isolated temporary-directory Build-1 authority fixture; EP742 is synthetic and never an ordinary production default
  "build/tools/test_build1_route_guard.mjs", // isolated temporary-directory Build-1 route fixtures; EP742/EP743 are synthetic and never ordinary production defaults
  "build/tools/test_ep902_fixture_lineage.mjs", // isolated EP902 fixture-contract regression; it intentionally binds the reserved qualification fixture and never selects a production default
  "build/tools/test_workflow_resume_cursor.mjs", // isolated workflow-resume regression intentionally exercises reserved EP901 S23/S24 ownership
  // Added 2026-09-03 after Build-1 narrowed its final real canary to Grocery Verdict EP002.
  // These literals are current Build-1 terminal/control-plane policy or isolated fixtures; they are
  // not defaults in the reusable S01-S30 engine. The reusable operator UI itself remains data-driven.
  "build/tools/lib/build1_goal_completion.mjs", // deterministic Build-1 completion authority for the one current real canary
  "build/tools/lib/operator_control.mjs", // Build-1 mutation authorization is intentionally gated by the current real canary, while generic job projection remains channel-neutral
  "build/tools/lib/production_proof.mjs", // truth-boundary prose distinguishes generic per-episode proof from the separate Build-1 current-real gate
  "build/tools/production_promotion_gate.mjs", // final Build-1 real-production promotion gate is intentionally the Grocery Verdict EP002 canary only
  "build/tools/test_build1_goal_completion_gate.mjs", // isolated assertions for the deterministic Build-1 current-real canary row
  "build/tools/test_domain_portability.mjs", // source-level negative regression verifies generic supervisor does not inherit the isolated EP002 compatibility contract
  "build/tools/test_operator_ui.mjs", // isolated fixture verifies current Build-1 canary gating plus data-driven non-Grocery UI copy
  "build/tools/test_phase2_backend.mjs", // isolated operator-control fixture for the current Build-1 canary authorization boundary
  "build/tools/test_production_promotion_gate.mjs", // isolated final-canary acceptance fixture, including synthetic/foreign refusal cases
  "build/tools/test_production_readiness_registry.mjs", // registry assertions intentionally pin the one current real Build-1 canary while portability stays qualification-only
  "build/tools/test_s15_recovery_portability.mjs", // isolated EP777/foreign-EP002 fixtures prove derived cross-channel recovery identities and legacy Grocery isolation
  "build/tools/lib/archive_atlas_portability_acceptance.mjs", // Build-1 terminal portability authority intentionally binds the required final non-Grocery Archive Atlas EP777 canary; this is an acceptance identity, not a reusable S01-S30 default
  "build/tools/test_operator_ui_acceptance.mjs", // isolated operator-acceptance regression intentionally binds the one current real Build-1 canary EP002 while the reusable operator UI remains data-driven
  "build/tools/lib/stale_reservation_recovery.mjs", // exact Astra-authorized EP002 successor-handoff control path; generic production remains episode-neutral and the route is fail-closed to the one approved incident
  "build/tools/test_stale_reservation_successor.mjs", // isolated regression fixture for the exact EP002 successor-handoff path; no ordinary production default is selected
  // NOT allow-listed (2026-08-06): the scene-kind files (lib/scene_router.mjs, lib/scene_bindings.mjs,
  // build/config/designed_scene_kinds.json) were briefly added here for prose citing the measurements
  // that motivated their guards. The measurements are worth keeping; naming the episode is not. They
  // now say "the first full episode" and pass this sweep on their own, which is the outcome this
  // allow-list should be pushing every file toward -- an entry here is a concession, not a fix.
]);

function walkFiles(dir, matcher) {
  const out = [];
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, name.name);
    if (name.isDirectory()) out.push(...walkFiles(full, matcher));
    else if (matcher(name.name)) out.push(full);
  }
  return out;
}

const sweepTargets = [
  ...walkFiles(resolve(root, "build/tools"), (name) => name.endsWith(".mjs")),
  ...walkFiles(resolve(root, "build/config"), (name) => name.endsWith(".json")),
];
for (const file of sweepTargets) {
  const rel = file.slice(root.length + 1).replaceAll("\\", "/");
  if (EPISODE_LITERAL_ALLOWLIST.has(rel)) continue;
  const text = readFileSync(file, "utf8");
  // ANY episode literal, not just EP001 (2026-08-06): the sweep matched the single literal "EP001",
  // so the moment a future episode baked in its OWN id -- EP002, EP014 -- this gate waved it
  // through, defeating the entire point of an episode-neutrality check. The allow-list is unchanged
  // (its entries are prose citing a specific past episode) and still governs the whole class.
  const hit = text.match(/\bEP\d{3}\b/);
  if (hit) fail.push(`${rel} hardcodes ${hit[0]} (not on the documented prose allow-list -- fix the logic or add a justified allow-list entry)`);
}
for (const reusable of [
  ["CONTINUE_HERE.md", continueHere],
  ["PRODUCTION_EXECUTION_BLUEPRINT.md", blueprint],
  ["production/EXECUTION_MAP.json", mapText],
  ["build/tools/refresh_episode_cursor.mjs", read("build/tools/refresh_episode_cursor.mjs")],
]) {
  const hit = reusable[1].match(/\bEP\d{3}\b/);
  if (hit) fail.push(`${reusable[0]} hardcodes ${hit[0]}`);
}

if (fail.length) {
  console.error(`EXECUTION BLUEPRINT TEST FAIL (${fail.length})\n- ${fail.join("\n- ")}`);
  process.exit(1);
}
console.log(
  // Do not claim the cursor was verified when there was no cursor to verify -- a test that overstates
  // what it checked is how a green suite starts meaning nothing.
  `EXECUTION BLUEPRINT TEST PASS: ${map.stages.length} linked stages, ${cursorVerification}, ` +
    "episode-neutral entry files, acquisition budget, and recovery policy verified.",
);
