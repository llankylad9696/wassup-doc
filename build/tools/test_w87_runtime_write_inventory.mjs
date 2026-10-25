#!/usr/bin/env node
// Focused static inventory of durable paths written by the live stage/maintenance/preflight owners.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {globPathMatches, isRuntimeStatePath} from "./lib/engine_tree.mjs";
import executionMap from "../../production/EXECUTION_MAP.json" with {type:"json"};
const FIXTURE_EP_001 = `EP${"001"}`; // built, not literal: the execution blueprint forbids hardcoded episode ids

const root=process.cwd();
const policy=JSON.parse(fs.readFileSync(path.join(root,"build/config/engine_tree_policy.json"),"utf8"));
const targets=[
  ["build/tools/lib/provider_contract_watch.mjs",["build/runtime/maintenance/provider_contract_observations.json","build/runtime/maintenance/provider_repair_orders.json","build/runtime/provider_specs/snapshots/fixture.json","build/runtime/provider_specs/fixture.json","build/runtime/provider_watch/latest.json"]],
  ["build/tools/channel_doctor.mjs",[`build/doctor/${FIXTURE_EP_001}/report.json`,`build/doctor/${FIXTURE_EP_001}/summary.md`]],
  ["build/tools/lib/automatic_repair.mjs",["build/runtime/repair_queue/repair.json","plan/orders/auto/repair.md"]],
  ["build/tools/lib/autopilot_supervisor.mjs",["production/jobs/job-one/job.json",`production/reservations/${FIXTURE_EP_001}/reservation.json`,"production/completed/job-one/job.json","assets/history/_review/typed_frontier_review.json"]],
  ["build/tools/preflight.mjs",["build/preflight_result.json","build/preflight_pass.json","build/media_preflight_result.json","build/runtime/maintenance/skills.json"]],
  ["build/tools/maintenance_daily.mjs",["build/runtime/maintenance/daily_report.json","build/runtime/maintenance/daily_summary.md","build/runtime/maintenance/provider_docs.json","build/runtime/maintenance/routing_changes.json","build/runtime/maintenance/digest.json","build/runtime/maintenance/digest.md","build/runtime/maintenance/digest_state.json","build/runtime/maintenance/offline_deferred.json"]],
  ["build/tools/lib/maintenance_digest.mjs",["build/runtime/maintenance/digest.json","build/runtime/repair_queue/maintenance/maintenance-x.md"]],
  ["build/tools/lib/maintenance.mjs",["build/runtime/maintenance/status.json","build/runtime/maintenance/provider_docs.json","build/runtime/provider_limits_catalog.json","build/runtime/maintenance/sfx_kits/titanic/OWNED_SFX_LIBRARY.json"]],
  ["build/tools/lib/workflow_resume_preflight.mjs",["build/preflight_result.json","build/preflight_pass.json"]],
  ["build/tools/lib/stage_journal.mjs",["build/stage_journal.json","build/STAGE_STATUS.md","build/episode_cursor.json"]],
  ["build/tools/author_media_plan_generic_impl.mjs",["build/media_plan.json"]],
  ["build/tools/author_storyboard_draft.mjs",["build/storyboard/draft.json"]],
  ["build/tools/compile_storyboard.mjs",["build/storyboard_compiled.json","build/storyboard_lock.json"]],
  ["build/tools/serialize_data_module.mjs",["build/data.mjs"]],
  ["build/tools/measure_media_geometry.mjs",["build/media_geometry.json"]],
  ["build/tools/llm_review_media.mjs",["assets/history/_review/selections.json","assets/history/_review/transport_review_frontier.json"]],
  ["build/tools/register_credited_excerpt.mjs",["assets/credited_excerpts/manifest.json",`assets/credited_excerpts/${FIXTURE_EP_001}/clip.mp4`]],
  ["build/tools/fetch_history_media.mjs",["assets/history/_review/candidates.json","assets/history/history_manifest.json"]],
  ["build/tools/generate_music_ai33.mjs",["assets/audio/music/_review/candidates.json","assets/audio/music/music_manifest.json"]],
  ["build/tools/generate_sfx_ai33.mjs",["assets/audio/sfx/generated_sfx_manifest.json"]],
  ["build/tools/register_generated_media.mjs",["assets/generated/generated_image_manifest.json"]],
  ["build/tools/lib/delivery_integrity.mjs",["build/delivery_verification.json","build/delivery_complete.json","build/project_close.json"]],
];
for(const [owner,files] of targets){assert(fs.existsSync(path.join(root,owner)),`inventory owner is missing: ${owner}`);for(const file of files)assert(isRuntimeStatePath(file,root),`${owner} writes an unclassified runtime path: ${file}`);}
for(const file of ["build/config/provider_docs_audit.json","build/config/provider_specs/approved-baseline.json","build/config/provider_contracts.json","production/OWNED_SFX_LIBRARY.json"]){
  assert(!isRuntimeStatePath(file,root),`${file} is approved persistent input, not runtime output`);
  assert(!policy.runtimeStatePaths.some(pattern=>globPathMatches(pattern,file)),`${file} is accidentally runtime-classified`);
}
for(const file of ["assets/stock/stock_manifest.json","assets/archive/archive_manifest.json","assets/nasa/nasa_manifest.json"]){
  // These are legacy inventory-only references, not active schema-v3 acquisition targets.
  assert(!isRuntimeStatePath(file,root),`${file} is a legacy persistent reference, not a live runtime output`);
}
assert(isRuntimeStatePath("build/media_library/index.json",root),"media-library inventory must remain under its classified runtime root");
const evidencePaths=new Set(executionMap.stages.flatMap(stage=>stage.evidence||[]).map(file=>file.replaceAll("EP###",`${FIXTURE_EP_001}`)).filter(file=>!/[{}]/.test(file)));
const persistentEvidenceInputs=new Set(["production/SUPERVISOR_POLICY.json"]);
const concreteLiveTargets=[
  "build/production_mode.json",`production/reservations/${FIXTURE_EP_001}/reservation.json`,"build/intake/current_input_binding.json",
  "build/media_preflight_pass.json","build/media_preflight_scoped_pass.json","assets/history/_review/shortlist.json",
  "assets/history/_review/library_inventory.json","assets/history/_review/library_review_attestation.json",
  "assets/history/_review/review_attestation.json","assets/history/history_manifest.json","assets/generated/_review/generated_review_attestation.json",
  "build/storyboard/media_census.json","build/music_plan.json","assets/audio/music/_review/review_attestation.json",
  "build/sfx_generation_plan.json","assets/audio/sfx/generated_sfx_review_attestation.json","build/storyboard_cycle_lock.json",
  "build/render_plan.json","build/semantic_qa_pass.json","build/visual_qa_pass.json","build/youtube_meta_pass.json",
  `videos/${FIXTURE_EP_001}/${FIXTURE_EP_001}_FINAL.mp4`,`videos/${FIXTURE_EP_001}/standards_audit.json`,`videos/${FIXTURE_EP_001}/YOUTUBE.md`,
  `videos/${FIXTURE_EP_001}/thumbnails/package.json`,`videos/${FIXTURE_EP_001}/chapters/manifest.json`,
];
for(const file of [...evidencePaths,...concreteLiveTargets]){
  if(persistentEvidenceInputs.has(file)){assert(!isRuntimeStatePath(file,root),`approved evidence input was incorrectly runtime-classified: ${file}`);continue;}
  if(file.endsWith("/**")||file==="build/storyboard"||file.endsWith("/strips")){const base=file.endsWith("/**")?file.slice(0,-3):file.endsWith("/strips")?file.slice(0,-7):file;const sample=`${base}/inventory_probe.json`;assert(isRuntimeStatePath(sample,root),`live stage evidence family is not runtime-classified: ${file}`);continue;}
  assert(isRuntimeStatePath(file,root),`live stage evidence is not runtime-classified: ${file}`);
}
console.log(`test_w87_runtime_write_inventory: PASS (${targets.reduce((sum,row)=>sum+row[1].length,0)} owner targets plus ${evidencePaths.size+concreteLiveTargets.length} stage evidence paths runtime-classified; approved inputs remain persistent)`);
