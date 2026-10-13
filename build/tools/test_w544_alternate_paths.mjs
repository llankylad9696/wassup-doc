import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {reconcileWorkflowResumeCursor} from "./lib/workflow_resume_cursor.mjs";
import {resolveReviewVocabulary} from "./lib/review.mjs";
import {loadReviewGatewayHealth, gatewayQualificationStatus, eligibleOmniRouteFreeImageLanes} from "./lib/review_provider_pool.mjs";
import {createS12PoolRouting} from "./lib/s12_pool_routing.mjs";
import {beginStage} from "./lib/stage_journal.mjs";
import {autoPlaceSfx} from "./lib/sfx_autoplace.mjs";
import {authorSfxAutoplace} from "./author_sfx_autoplace.mjs";
import {deriveSectionEmotionPlan} from "./author_music_plan.mjs";
import {readJson as readRepairJson} from "./auto_repair_runner.mjs";
import {resolveFinalAuditBinary} from "./audit_final_media.mjs";
import {providerFitsContentClass, loadDomainProviderQueryPlan} from "./lib/sourcing_query_planner.mjs";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "w544-alternates-"));
const file = (root, relative, value) => { const target = path.join(root, relative); fs.mkdirSync(path.dirname(target), {recursive:true}); fs.writeFileSync(target, typeof value === "string" ? value : JSON.stringify(value)); return target; };
const typed = (fn, code) => assert.throws(fn, error => error?.code === code, code);
try {
  // W541 stage boundary: an exception and missing durable store are separate typed inputs.
  typed(() => reconcileWorkflowResumeCursor({root:temp, supervisor:{inspectBoundary(){throw new Error("injected");}}}), "WORKFLOW_BOUNDARY_INSPECTION_FAILED");
  typed(() => reconcileWorkflowResumeCursor({root:temp, snapshot:{job:{episode:"EP900",jobId:"w544"},map:{stages:[]}}}), "WORKFLOW_WORK_ORDER_STORE_MISSING");

  // W541 review criteria: unreadable active domain inputs cannot select neutral criteria.
  typed(() => resolveReviewVocabulary(temp), "REVIEW_VOCABULARY_INVALID");
  const absentHealth = loadReviewGatewayHealth(temp);
  assert.equal(absentHealth.stateResolution.event, "optional-review-health-absent");
  file(temp, "build/runtime/review_gateway_health.json", "{");
  typed(() => loadReviewGatewayHealth(temp), "REVIEW_PROVIDER_INPUT_INVALID");
  assert(gatewayQualificationStatus(temp,"agentrouter",{requireCurrentEvidence:false}).reasons.includes("qualification-state-missing"));
  assert.deepEqual(eligibleOmniRouteFreeImageLanes(temp),[]);
  const reviewSkips = fs.readFileSync(path.join(temp,"build/runtime/review_gateway_decisions.jsonl"),"utf8").trim().split(/\r?\n/).map(JSON.parse);
  assert(reviewSkips.some(row => row.event === "optional-review-provider-skip" && row.reason === "qualification-input-absent"));
  assert(reviewSkips.some(row => row.event === "optional-review-provider-skip" && row.reason === "free-inventory-absent"));
  file(temp,"build/runtime/maintenance/omniroute_free_lane_inventory.json",{schemaVersion:2});
  typed(() => eligibleOmniRouteFreeImageLanes(temp), "REVIEW_PROVIDER_INVENTORY_INVALID");
  file(temp,"build/runtime/maintenance/review_gateway_capabilities.json","{");
  typed(() => gatewayQualificationStatus(temp,"agentrouter"), "REVIEW_PROVIDER_INPUT_INVALID");

  // W450 provider ladder: the route change names the entity, media and chosen provider.
  const events = [], provider = {id:"fixture",enabled:true,capabilities:["image"]};
  const routing = createS12PoolRouting({registry:{providers:[provider]},acquisitionProviderIds:new Set(["fixture"]),configured:()=>true,relevantProviders:()=>[],onSkip:event=>events.push(event)});
  assert.deepEqual(routing.providersFor({entity:{entityId:"entity-one"},mediaType:"image",slots:[{mediaType:"image"}]}).map(row=>row.id), ["fixture"]);
  assert.deepEqual(events.find(row=>row.event === "provider-routing-fallback-ladder")?.providerIds, ["fixture"]);
  const priorRoutingCwd = process.cwd();
  try {
    process.chdir(temp);
    createS12PoolRouting({registry:{providers:[provider]},acquisitionProviderIds:new Set(["fixture"]),configured:()=>true,relevantProviders:()=>[]}).providersFor({entity:{entityId:"entity-two"},mediaType:"image",slots:[{mediaType:"image"}]});
    const recorded = JSON.parse(fs.readFileSync(path.join(temp,"build/runtime/s12_pool_routing_events.jsonl"),"utf8").trim());
    assert.equal(recorded.event, "provider-routing-fallback-ladder");
    assert.equal(recorded.entityId, "entity-two");
  } finally { process.chdir(priorRoutingCwd); }

  // W541-declared journal paths: a terminal outcome under lock contention is kept as a resolvable completion receipt (never
  // lost), and a heartbeat on a held lock is skipped without throwing (a throwing heartbeat killed Video 1 S13, 2026-09-29).
  const journalRoot = path.join(temp, "journal"); fs.mkdirSync(journalRoot);
  const stage = beginStage("W544-fixture", {root:journalRoot,terminalLockTimeoutMs:0});
  file(journalRoot, "build/stage_journal.json.lock", JSON.stringify({pid:process.pid}));
  stage.complete();
  assert.equal(fs.existsSync(path.join(journalRoot,"build/runtime/stage_journal/completion-receipts",`${stage.runId}.json`)), true, "terminal outcome under lock contention is a declared completion receipt");
  const heartbeatRoot = path.join(temp, "heartbeat"); fs.mkdirSync(heartbeatRoot);
  const live = beginStage("W544-fixture", {root:heartbeatRoot,terminalLockTimeoutMs:0});
  file(heartbeatRoot, "build/stage_journal.json.lock", JSON.stringify({pid:process.pid}));
  assert.doesNotThrow(() => live.heartbeat(), "a heartbeat on a held journal lock is skipped, never fatal");

  // W541 and P09 audio policy: profile, owned library and role inputs fail by name.
  typed(() => authorSfxAutoplace({root:temp,episode:"EP900",renderInput:{episode:"EP900",beats:[]}}), "SFX_CHANNEL_PROFILE_MISSING");
  file(temp,"build/intelligence/channel_profile.json","{");
  typed(() => authorSfxAutoplace({root:temp,episode:"EP900",renderInput:{episode:"EP900",beats:[]}}), "SFX_CHANNEL_PROFILE_INVALID");
  const disabledSfx = authorSfxAutoplace({root:temp,episode:"EP900",renderInput:{episode:"EP900",beats:[]},look:{sfxPalette:[]},library:{cues:[],review:{reviewedCueNames:[]}},outFile:path.join(temp,"disabled-sfx.json")});
  assert.equal(disabledSfx.disabled,true);
  assert(disabledSfx.optionalInputEvents.some(row => row.event === "optional-audio-context-absent" && row.path === "build/music_plan.json"));
  typed(() => autoPlaceSfx({root:temp,episode:"EP900",beats:[],look:{sfxPalette:["impact"]}}), "SFX_OWNED_LIBRARY_INVALID");
  typed(() => autoPlaceSfx({root:temp,episode:"EP900",beats:[],look:{sfxPalette:[]},library:{cues:[]},audioEventPolicy:{ceilings:{totalEventsPerMinuteHighEnergyMax:-1}}}), "SFX_EVENT_CEILING_INVALID");
  const policy = JSON.parse(fs.readFileSync("build/config/section_sound_policy.json", "utf8"));
  const section = [{id:"section-one",startSec:0,endSec:4,text:"A quiet opening."}];
  typed(() => deriveSectionEmotionPlan(section,{policy:{...policy,hysteresis:{...policy.hysteresis,noEvidenceFallbackRole:""}},sonicIdentity:{id:"documentary-neutral"}}), "MUSIC_FALLBACK_ROLE_INVALID");
  typed(() => deriveSectionEmotionPlan(section,{policy:{...policy,hysteresis:{...policy.hysteresis,scoreMargin:"bad"}},sonicIdentity:{id:"documentary-neutral"}}), "MUSIC_HYSTERESIS_POLICY_INVALID");
  typed(() => deriveSectionEmotionPlan(section,{policy:{...policy,roleProfiles:{...policy.roleProfiles,"setup-context":undefined}},sonicIdentity:{id:"documentary-neutral"}}), "MUSIC_FALLBACK_ROLE_INVALID");

  // W541 repair state: absence and parse failure are distinct typed failures.
  typed(() => readRepairJson(path.join(temp,"repair.json")), "AUTO_REPAIR_JSON_MISSING");
  const malformed = file(temp,"repair.json","{");
  typed(() => readRepairJson(malformed), "AUTO_REPAIR_JSON_INVALID");

  // W541 gate binary alternate: injected PATH selection records path and version, failure is typed.
  const spawn = (binary,args) => binary === "which" ? {status:0,stdout:"/usr/bin/ffmpeg\n"} : {status:0,stdout:"ffmpeg version fixture\n"};
  const resolved = resolveFinalAuditBinary({envName:"FFMPEG_PATH",packageName:"missing",fallback:"ffmpeg",env:{},requireModule:()=>{throw new Error("absent");},spawn,realpath:value=>value,platform:"linux"});
  assert.deepEqual(resolved,{path:"/usr/bin/ffmpeg",source:"PATH",reason:"package-binary-unavailable",version:"ffmpeg version fixture"});
  typed(() => resolveFinalAuditBinary({envName:"FFPROBE_PATH",packageName:"missing",fallback:"ffprobe",env:{},requireModule:()=>{throw new Error("absent");},spawn:()=>({status:1,stdout:""}),failureCode:"FINAL_WATCH_BINARY_UNAVAILABLE"}), "FINAL_WATCH_BINARY_UNAVAILABLE");

  // W535 provider capability configuration: the first failed load cannot be cached as an empty map.
  const priorCwd = process.cwd();
  try {
    process.chdir(temp);
    typed(() => providerFitsContentClass("pexels",{mediaType:"video"}), "PROVIDER_CAPABILITY_CONFIG_INVALID");
    await assert.rejects(import(`./lib/sourcing_policy.mjs?w544-policy=${Date.now()}`).then(module => module.assertSourcingVocabulary()), error => error.code === "SOURCING_POLICY_VOCABULARY_INVALID");
    const sourcingPolicy = JSON.parse(fs.readFileSync(path.join(priorCwd,"build/config/documentary_sourcing_policy.json"),"utf8"));
    file(temp,"build/config/documentary_sourcing_policy.json",sourcingPolicy);
    await assert.rejects(import(`./lib/sourcing_policy.mjs?w544-missing=${Date.now()}`).then(module => module.assertSourcingVocabulary()), error => error.code === "SOURCING_DOMAIN_VOCABULARY_INVALID");
    file(temp,"build/config/domain_strategies.json",{defaultStrategy:"generic",strategies:{generic:{sourcing:{}}}});
    file(temp,"build/intelligence/channel_profile.json",{});
    const optionalDomainPlan = loadDomainProviderQueryPlan(temp);
    assert.equal(optionalDomainPlan.decisionEvent?.event,"optional-domain-query-plan-absent");
    assert(fs.readFileSync(path.join(temp,"build/runtime/sourcing_query_plan_events.jsonl"),"utf8").includes("optional-domain-query-plan-absent"));
    await assert.rejects(import(`./lib/sourcing_policy.mjs?w544-domain=${Date.now()}`).then(module => module.assertSourcingVocabulary()), error => error.code === "SOURCING_DOMAIN_VOCABULARY_MISSING");
  }
  finally { process.chdir(priorCwd); }
  console.log("W544 ALTERNATE PATHS PASS: typed failures and recorded optional outcomes");
} finally { fs.rmSync(temp,{recursive:true,force:true}); }
