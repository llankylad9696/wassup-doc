#!/usr/bin/env node
import { HYPERFRAMES_VERSION } from "../lib/hyperframes_version.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {MEDIA_INTENT_MINIMUMS, bindMediaPlanIntent, mediaIntentRowConflicts} from "./bind_media_plan_intent.mjs";
import {bindStoryboardIntent, executeCreativeTask, promptFor} from "./creative_author_bridge.mjs";
import {verifyCreativeQaVerdict} from "./creative_qa_verdict.mjs";
import {cacheFile, readCache, reserveCreativeCall, creativeCallsUsed, releaseCreativeCall, releaseCreativeCallForRun, runLlmTask} from "./lib/llm_client.mjs";
import {creativeCeilingLifted, resolveCreativeAuthorModel, validateCreativeAuthorPolicy, taskFor} from "./lib/autopilot_supervisor.mjs";
import {buildHyperFramesCatalogIndex} from "./lib/hyperframes_catalog.mjs";
import {creativeAuthorRouteRevision, creativeAuthorReuseIdentity, sameCreativeReuseIdentity} from "./lib/creative_reuse_identity.mjs";
import {runScriptLoop} from "./script_loop.mjs";
import {classifyClaudeCliError} from "./lib/claude_local_client.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const roots = [];
const episodeId = number => `EP${String(number).padStart(3, "0")}`;
const tempRoot = prefix => { const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); roots.push(root); return root; };
const write = (root, relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); return file; };
const boundInput = (root, relative) => { const bytes = fs.readFileSync(path.join(root, relative)); return {path: relative, sha256: digest(bytes), exists: true, content: bytes.toString("utf8")}; };
const validMediaIntentRow = scriptBeatId => ({scriptBeatId, visualIntent: `Show the exact physical action and visible consequence for ${scriptBeatId}.`, mustShow: [`The concrete subject and action for ${scriptBeatId}`], mustAvoid: [`Generic imagery that could misstate ${scriptBeatId}`], evidenceIntent: `Tie the claim in ${scriptBeatId} to the named source basis in its supplied context.`, rationale: `This specific view makes the beat's stated event clear without implying unsupported details.`});
function promptBeatIds(prompt) {
  const match = prompt.match(/--- DETERMINISTIC S09 COMPACT INPUTS[^\n]*---\n([\s\S]*?)\n--- END S09 COMPACT INPUTS ---/);
  assert(match, "S09 provider prompt contains its compact input block");
  return JSON.parse(match[1]).beats.map(beat => beat.id);
}

const creativeRouteAllowlist = ["claude-local/claude-opus-5-5"];
const creativeRouteTasks = {
  "creative-storyboard-intent-draft": {provider: "claude-local", model: "claude-opus-5-5", maxTokens: 6000},
  "creative-media-plan-intent-draft": {provider: "claude-local", model: "claude-opus-5-5", maxTokens: 16000, mayAccept: false},
  "creative-music-plan-draft": {provider: "claude-local", model: "claude-opus-5-5", maxTokens: 5000},
  "creative-sfx-plan-draft": {provider: "claude-local", model: "claude-opus-5-5", maxTokens: 3500},
  "creative-final-qa-verdict": {provider: "claude-local", model: "claude-opus-5-5", maxTokens: 1500},
  "image-prompt-draft": {provider: "claude-local", model: "claude-opus-5-5", maxTokens: 1200},
};
function writeCreativeRouteFixture(root) {
  write(root, "build/config/llm_routing.json", {creativeAuthorRouteAllowlist: creativeRouteAllowlist, tasks: creativeRouteTasks});
  for (const name of ["media_flow.json", "media_flow_selection.json"]) fs.copyFileSync(path.join(ROOT, "build/config", name), path.join(root, "build/config", name));
}
function writeS09Inputs(root, episode, beats = null) {
  const rows = beats || [
    {id: "beat-a", sectionStart: true, sectionTitle: "Opening", narration: "The first crew marks the route before work begins.", approxDurationSec: 8, visualIntent: "Show the route markers beside the working crew.", visualAnchors: ["survey crew", "route markers"], queryFamilies: ["crew marking route", "survey route markers"], onScreenText: ["Route plan"]},
    {id: "beat-b", sectionStart: true, sectionTitle: "Measure", narration: "They compare the line with the slope and adjust it.", approxDurationSec: 7, visualIntent: "Show a surveyor checking the line against the slope.", visualAnchors: ["leveling instrument", "measured slope"], queryFamilies: ["slope survey", "route adjustment"]},
  ];
  write(root, `scripts/${episode}/beats.json`, {schemaVersion: 1, episode, beats: rows});
  fs.copyFileSync(path.join(ROOT, "build/config/domain_strategies.json"), path.join(root, "build/config/domain_strategies.json"));
  write(root, "build/intelligence/channel_profile.json", {domain_strategy: "generic"});
  return [`scripts/${episode}/beats.json`, "build/config/domain_strategies.json", "build/intelligence/channel_profile.json"].map(relative => boundInput(root, relative));
}
let s09PromptBytes = 0;

// Route validation is fixture-local: no real client or production settings are loaded.
{
  const root = tempRoot("creative-route-policy-");
  fs.mkdirSync(path.join(root, "production"), {recursive: true});
  fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
  fs.mkdirSync(path.join(root, "build/schemas"), {recursive: true});
  fs.copyFileSync(path.join(ROOT, "build/schemas/creative_author_policy.schema.json"), path.join(root, "build/schemas/creative_author_policy.schema.json"));
  const tasks = creativeRouteTasks;
  writeCreativeRouteFixture(root);
  const policy = {schemaVersion: 1, adapter: "llm-client", implementationAdapter: "llm-client", maxCallsPerEpisode: Object.fromEntries(Object.keys(tasks).map(task => [task, 2])), failClosed: true, cacheByInputHash: true};
  assert.equal(validateCreativeAuthorPolicy({creativeAuthor: policy}, root), true);
  const resolved = resolveCreativeAuthorModel(root, {creativeAuthor: policy, costPolicy: "build/config/llm_routing.json"}, {creativeAuthorTask: "creative-storyboard-intent-draft"});
  assert.equal(resolved.adapter, "llm-client");
  assert.equal(resolved.provider, "claude-local");
  assert.equal(resolved.model, "claude-opus-5-5");
  assert.equal(resolved.maxCalls, 2);
  const mediaStep = {creativeAuthorTask: "creative-media-plan-intent-draft", inputs: []};
  const mediaModel = resolveCreativeAuthorModel(root, {creativeAuthor: policy, costPolicy: "build/config/llm_routing.json"}, mediaStep);
  assert.equal(mediaModel.provider, "claude-local");
  assert.equal(mediaModel.model, "claude-opus-5-5");
  assert.equal(mediaModel.maxOutputTokens, 16000);
  const builtS09 = taskFor({...mediaStep, id: "author-media-plan-intent"}, {id: "S09"}, {episode: episodeId(799), jobId: "fixture-job"}, path.join(root, "production/jobs/fixture-job"), mediaModel, root);
  assert.equal(builtS09.model.provider, "claude-local", "S09 supervisor task uses its configured Opus route");
  assert.equal(builtS09.model.model, "claude-opus-5-5");
  let rejectedDispatches = 0;
  const rejected = await executeCreativeTask({root, task: {...builtS09, model: {...builtS09.model, provider: "claude-local", model: "gpt-6-luna"}}, runLlmTaskImpl: async () => { rejectedDispatches += 1; }});
  assert.equal(rejected.classification, "routing-policy-violation", "a non-allowlisted creative route is rejected before dispatch");
  assert.equal(rejectedDispatches, 0);
  assert.throws(() => resolveCreativeAuthorModel(root, {creativeAuthor: policy, costPolicy: "build/config/llm_routing.json"}, {creativeAuthorTask: "unknown-creative-task"}), /no configured call ceiling/);
  assert.throws(() => validateCreativeAuthorPolicy({creativeAuthor: {...policy, fallback: "codex"}}, root), /schema\.json/);
}

// Census handoff refuses an unknown candidate, then accepts Opus's bounded correction while
// preserving exact media/file/type/timing bindings in the emitted revision envelope.
{
  const root = tempRoot("creative-storyboard-handoff-");
  const episode = episodeId(742);
  writeCreativeRouteFixture(root);
  const fixtureInputs = [
    "build/config/hyperframes_catalog_adopted.json",
    "build/config/domain_strategies.json",
    "research/channels/engineering-megaprojects/summary.json",
    "research/channels/engineering-megaprojects/edit_dna.json",
    "research/channels/engineering-megaprojects/visual_measurements.json",
    "research/channels/engineering-megaprojects/packaging.md",
    "research/channels/engineering-megaprojects/comments/improvement_rules.md",
    "research/channels/engineering-megaprojects/video1_brief.md",
    "production/AUDIENCE_STYLE.md",
    "build/fixtures/orders/W37/W37-ADAPT.report.md",
    "build/fixtures/orders/W48/W48-SPOKEN.report.md",
  ];
  for (const relative of fixtureInputs) {
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(path.join(ROOT, relative), target);
  }
  const adoptedCatalog = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/hyperframes_catalog_adopted.json"), "utf8"));
  write(root, "build/runtime/maintenance/hyperframes_catalog_index.json", buildHyperFramesCatalogIndex({registryItems: [], inventoryRecords: [], adopted: adoptedCatalog, pinnedVersion: HYPERFRAMES_VERSION, now: new Date("2026-09-25T00:00:00.000Z")}));
  write(root, "build/intelligence/channel_profile.json", {
    channel_id: "engineering-megaprojects", domain_strategy: "engineering-megaprojects",
    lookProfile: {palette: {signal: "#dca64b", ink: "#101319", paper: "#f5f2e8"}, typography: {body: "Inter"}},
    catalogPolicy: {allowCategories: ["*"], avoidCategories: [], avoidItems: [], preferItems: [], notes: "fixture-only channel policy"},
  });
  const scaffold = {episode, styleProfile: "fixture", durationSec: 8, beats: [{id: "beat-01", scriptBeatId: "script-01", cue: "A clear sourced reveal", sectionName: "body", visual_intent: "Old scaffold description for a sourced reveal", media: {allocationId: "alloc-01", mediaType: "image", file: "assets/reviewed.jpg", timelineStartSec: 0, timelineEndSec: 8, motionTreatment: "layered-blur"}, timelineStartSec: 0, timelineEndSec: 8, heroMoment: false}], pacingPlan: {beatDecisions: [{beatId: "beat-01", rationale: "Old pacing rationale for this exact eight second hold."}]}};
  const census = {episode, durationSec: 8, allocations: [{allocationId: "alloc-01", beatId: "beat-01", selectedFile: "assets/reviewed.jpg", selectedMediaType: "image", timelineStartSec: 0, timelineEndSec: 8}]};
  write(root, "build/storyboard/outer_supervisor_scaffold.json", scaffold);
  write(root, "build/storyboard/media_census.json", census);
  write(root, "build/storyboard/outer_supervisor_editorial_scaffold.json", {globalSlots: [], items: []});
  write(root, "build/style_profiles/fixture.json", {motionGrammar: {treatments: ["layered-blur", "detail-push"]}});
  const task = {episode, stage: "S21", workflowStep: "author-storyboard-revision", purpose: "storyboard intent", creativeAuthorTask: "creative-storyboard-intent-draft", model: {adapter: "llm-client", provider: "claude-local", model: "claude-opus-5-5", maxOutputTokens: 6000, maxCalls: 18}, creativeCallBudget: {maxCalls: 18}, allowedArtifacts: ["build/storyboard/outer_supervisor_creative_intent.json", "build/storyboard/outer_supervisor_revision.json"], optionalInputs: [], artifactContract: {instruction: "Author creative intent and preserve exact census identity."}, inputEvidence: [boundInput(root, "build/storyboard/outer_supervisor_scaffold.json"), boundInput(root, "build/storyboard/media_census.json"), boundInput(root, "build/storyboard/outer_supervisor_editorial_scaffold.json")]};
  const intent = candidate => ({schemaVersion: 1, episode, summary: "A focused, evidence-led visual sequence that builds to a clear factual reveal.", resolvesFindingIds: [], editorialScenes: [], beats: [{beatId: "beat-01", intent: "Hold on the reviewed image while the narration names the sourced reveal and its consequence.", treatment: {family: "restrained-push", motionTreatment: "detail-push"}, mediaPreference: [candidate], timingNote: "Keep the narration-locked eight second hold unchanged.", beatThemTreatment: "Reserve the detail push for the reveal beat.", variationNote: "Use a different image treatment from neighboring holds.", rationale: "The image makes the claim legible without pretending to be the original record.", heroMoment: true}]});
  const conflict = bindStoryboardIntent({intent: intent("missing-candidate"), scaffold, census, editorialScaffold: {globalSlots: [], items: []}, root});
  assert.equal(conflict.ok, false);
  assert.equal(conflict.errorClass, "creative-binding-conflict");
  assert(conflict.conflicts.some(row => row.type === "census-candidate-unknown"));
  const alreadyClean = bindStoryboardIntent({intent: intent("alloc-01"), scaffold, census, editorialScaffold: {globalSlots: [], items: []}, priorReview: {verdict: "pass"}, root});
  assert(alreadyClean.conflicts.some(row => row.type === "previous-review-already-clean"), "clean review locks the cycle without another authored revision");
  let calls = 0;
  const mockClaude = async () => {
    calls += 1;
    return {text: JSON.stringify(intent(calls === 1 ? "missing-candidate" : "alloc-01")), finishReason: "end_turn", authoredBy: {provider: "claude-local", model: "claude-opus-5-5", requestId: `mock-${calls}`}, routeProvenance: {routeId: "claude-local/claude-opus-5-5"}};
  };
  const result = await executeCreativeTask({root, task, runLlmTaskImpl: mockClaude});
  assert.equal(result.ok, true);
  assert.equal(calls, 2, "typed census conflict is sent back to the mocked Opus route once");
  const revision = JSON.parse(fs.readFileSync(path.join(root, "build/storyboard/outer_supervisor_revision.json"), "utf8"));
  const beat = revision.storyboard.beats[0];
  assert.equal(beat.media.allocationId, "alloc-01");
  assert.equal(beat.media.file, "assets/reviewed.jpg");
  assert.equal(beat.media.timelineEndSec, 8);
  assert.equal(beat.visual_intent, intent("alloc-01").beats[0].intent);
  assert.equal(beat.media.motionTreatment, "detail-push");
  assert.equal(beat.heroMoment.type, "evidence-reveal");
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "build/storyboard/outer_supervisor_creative_intent.json"), "utf8")).authoredBy[0].model, "claude-opus-5-5");
}

// Cache identity and creative-call reservations are keyed by the configured task route and compact prompt.
{
  const root = tempRoot("creative-cache-budget-");
  const episode = episodeId(743);
  writeCreativeRouteFixture(root);
  const inputs = writeS09Inputs(root, episode);
  const task = {episode, stage: "S09", workflowStep: "author-media-plan-intent", purpose: "media intent", creativeAuthorTask: "creative-media-plan-intent-draft", model: {adapter: "llm-client", provider: "claude-local", model: "claude-opus-5-5", maxOutputTokens: 16000, maxCalls: 1}, creativeCallBudget: {maxCalls: 1}, allowedArtifacts: ["build/media_plan_creative_intent.json"], optionalInputs: [], artifactContract: {instruction: "Author visual intent."}, inputEvidence: inputs};
  const entries = new Map(); let mockProviderCalls = 0, reservationId = null, requestedOutputTokens = 0, providerMaxOutputTokens = 0;
  const mockCachedAstra = async (_root, taskName, input) => {
    requestedOutputTokens = input.requestedOutputTokens; providerMaxOutputTokens = input.providerMaxOutputTokens;
    const key = cacheFile(root, taskName, "claude-opus-5-5", `\n---\n${input.userText}`, 1, 16000, true, "", {type: "json_object"}, null, input.creativeReuseIdentity);
    if (entries.has(key)) return entries.get(key);
    const reservation = reserveCreativeCall(root, {episode: input.episode, taskName, maxCalls: input.creativeCallBudget.maxCalls, provider: "claude-local", model: "claude-opus-5-5", routeRevisionId: input.creativeCallBudget.routeRevisionId, runId: input.creativeCallBudget.runId, reuseIdentityHash: input.creativeReuseIdentity?.sha256});
    if (!reservation.ok) return {errorClass: reservation.errorClass, reason: reservation.reason};
    reservationId = reservation.reservationId;
    mockProviderCalls += 1;
    const result = {text: JSON.stringify({schemaVersion: 1, episode, beats: promptBeatIds(input.userText).map(validMediaIntentRow)}), finishReason: "stop", authoredBy: {provider: "claude-local", model: "claude-opus-5-5"}, routeProvenance: {routeId: "claude-local/claude-opus-5-5"}};
    entries.set(key, result);
    return result;
  };
  const firstCreative = await executeCreativeTask({root, task, runLlmTaskImpl: mockCachedAstra});
  assert.equal(firstCreative.ok, true, JSON.stringify(firstCreative));
  assert.equal((await executeCreativeTask({root, task: {...task, workflowStep: "author-media-plan-intent-validation-repair", purpose: "author-media-plan-intent-validation-repair", runId: "reasoning-repair-step"}, runLlmTaskImpl: mockCachedAstra})).ok, true, "step labels do not invalidate an otherwise exact creative artifact identity");
  assert.equal(mockProviderCalls, 1, "identical compact input reuses the route-specific cache result");
  assert.equal(requestedOutputTokens, 16000);
  assert.equal(providerMaxOutputTokens, 24000, "S09 keeps 35 percent provider output headroom");
  assert.notEqual(cacheFile(root, "creative-media-plan-intent-draft", "claude-opus-5-5", "prompt-A", 1, 16000, true), cacheFile(root, "creative-media-plan-intent-draft", "claude-opus-5-5", "prompt-B", 1, 16000, true), "changed input prompt gets a separate cache identity");
  assert.notEqual(cacheFile(root, "creative-media-plan-intent-draft", "claude-opus-5-5", "same prompt", 1, 16000, true, "", null, null, {sha256: "a".repeat(64)}), cacheFile(root, "creative-media-plan-intent-draft", "claude-opus-5-5", "same prompt", 1, 16000, true, "", null, null, {sha256: "b".repeat(64)}), "reuse identity participates in the persistent response cache key");
  const staleCache = cacheFile(root, "creative-media-plan-intent-draft", "claude-opus-5-5", "old durable prompt", 1, 16000, true);
  fs.mkdirSync(path.dirname(staleCache), {recursive: true});
  fs.writeFileSync(staleCache, JSON.stringify({schemaVersion: 1, result: {text: "cached creative response"}}));
  fs.utimesSync(staleCache, new Date(Date.now() - 31 * 24 * 60 * 60 * 1000), new Date(Date.now() - 31 * 24 * 60 * 60 * 1000));
  assert.equal(readCache(staleCache)?.text, undefined, "ordinary response cache keeps its configured expiry");
  assert.equal(readCache(staleCache, {persistent: true})?.text, "cached creative response", "hash-bound creative decisions remain resumable after the generic cache TTL");
  assert.equal(creativeCallsUsed(root, {episode, taskName: task.creativeAuthorTask}), 1, "Opus reservation counts against the creative task ceiling");
  assert.equal(fs.existsSync(path.join(root, "build/analytics/llm_spend.json.lock")), false, "the spend ledger lock is released after its owned directory operation");
  assert.equal(reserveCreativeCall(root, {episode, taskName: task.creativeAuthorTask, maxCalls: 1, provider: "claude-local", model: "claude-opus-5-5"}).errorClass, "creative-call-ceiling");
  releaseCreativeCall(root, reservationId, "claude-auth-required");
  assert.equal(creativeCallsUsed(root, {episode, taskName: task.creativeAuthorTask}), 0, "released Opus reservation no longer consumes the creative-call ceiling");
  const spendRows = fs.readFileSync(path.join(root, "build/analytics/llm_spend.jsonl"), "utf8").trim().split(/\r?\n/).map(JSON.parse);
  const reservation = spendRows.find(row => row.reservationId === reservationId && row.creativeCallReservation);
  const release = spendRows.find(row => row.reservationId === reservationId && row.creativeCallRelease);
  assert.equal(reservation.provider, "claude-local"); assert.equal(reservation.model, "claude-opus-5-5");
  assert.equal(release.provider, "claude-local"); assert.equal(release.model, "claude-opus-5-5");
}

// Route revisions partition the ceiling; classified engine-defect discards release only that run.
{
  const root = tempRoot("creative-route-revision-budget-");
  const episode = episodeId(743), taskName = "creative-media-plan-intent-draft", oldRevision = "a".repeat(64);
  writeCreativeRouteFixture(root);
  const currentRevision = creativeAuthorRouteRevision({root, episode, taskName, provider: "claude-local", model: "claude-opus-5-5", maxOutputTokens: 16000}).routeRevisionId;
  const old = reserveCreativeCall(root, {episode, taskName, maxCalls: 1, routeRevisionId: oldRevision, runId: "old-run"});
  assert.equal(old.ok, true);
  assert.equal(creativeCallsUsed(root, {episode, taskName, routeRevisionId: currentRevision}), 0, "superseded route reservations are outside the new revision's budget");
  assert.equal(creativeCeilingLifted(root, {message: `${taskName} used 1/1 authorized creative calls for ${episode}`, creativeBudgetRevisionId: oldRevision}), true, "a prior revision does not keep the current creative retry blocked");
  const current = reserveCreativeCall(root, {episode, taskName, maxCalls: 1, routeRevisionId: currentRevision, runId: "current-run"});
  assert.equal(current.ok, true);
  assert.equal(reserveCreativeCall(root, {episode, taskName, maxCalls: 1, routeRevisionId: currentRevision}).errorClass, "creative-call-ceiling", "the same revision still stops at its ceiling");
  assert.equal(creativeCeilingLifted(root, {message: `${taskName} used 1/1 authorized creative calls for ${episode}`, creativeBudgetRevisionId: oldRevision}), false, "current-revision spend still blocks the retry");
  const released = releaseCreativeCallForRun(root, "current-run", {classification: "engine-defect", reason: "validator-false-blocker"});
  assert.equal(released.released, 1);
  assert.equal(creativeCallsUsed(root, {episode, taskName, routeRevisionId: currentRevision}), 0);
  const rows = fs.readFileSync(path.join(root, "build/analytics/llm_spend.jsonl"), "utf8").trim().split(/\r?\n/).map(JSON.parse);
  const release = rows.find(row => row.creativeCallRelease && row.runId === "current-run");
  assert.equal(release.classification, "engine-defect");
  assert.equal(release.reason, "validator-false-blocker");
  assert.equal(creativeCallsUsed(root, {episode, taskName}), 1, "unscoped legacy diagnostics still see unreleased reservations across revisions");
  const identityA = creativeAuthorReuseIdentity({episode, taskName, inputBindings: {"b.json": "c".repeat(64), "a.json": "d".repeat(64)}, routeRevisionId: currentRevision, engineFileFingerprint: "e".repeat(64)});
  const identityB = creativeAuthorReuseIdentity({episode, taskName, inputBindings: {"a.json": "d".repeat(64), "b.json": "c".repeat(64)}, routeRevisionId: currentRevision, engineFileFingerprint: "e".repeat(64)});
  assert.equal(sameCreativeReuseIdentity(identityA, identityB), true, "binding order does not change the shared identity");
  assert.equal(sameCreativeReuseIdentity({...identityA, inputs: [{path: "tampered.json", sha256: "f".repeat(64)}]}, identityA), false, "a stored digest cannot mask changed binding fields");
  assert.notEqual(creativeAuthorReuseIdentity({episode, taskName, inputBindings: {"a.json": "f".repeat(64)}, routeRevisionId: currentRevision, engineFileFingerprint: "e".repeat(64)}).sha256, identityA.sha256, "changed input hashes invalidate reuse");
  assert.notEqual(creativeAuthorReuseIdentity({episode, taskName, inputBindings: {"a.json": "d".repeat(64), "b.json": "c".repeat(64)}, routeRevisionId: currentRevision, engineFileFingerprint: "f".repeat(64)}).sha256, identityA.sha256, "changed engine fingerprint invalidates reuse");
}

// A bounded 50-beat S09 task compacts its hash-bound inputs deterministically and omits transcript timings and unrelated strategies.
{
  const root = tempRoot("creative-s09-compact-input-");
  const episode = episodeId(744);
  writeCreativeRouteFixture(root);
  const beats = Array.from({length: 50}, (_value, index) => ({id: `beat-${String(index).padStart(2, "0")}`, sectionTitle: index < 25 ? "Opening" : "Resolution", narration: `Beat ${index} explains a distinct part of the verified story with a concise spoken sentence.`, approxDurationSec: 7 + index % 3, visualIntent: `Show the specific mechanism and consequence for beat ${index}.`, visualAnchors: [`visible subject ${index}`, `physical detail ${index}`], queryFamilies: [`subject action ${index}`, `context evidence ${index}`], onScreenText: [`Detail ${index}`]}));
  const inputs = writeS09Inputs(root, episode, beats);
  const task = {episode, stage: "S09", purpose: "media intent", creativeAuthorTask: "creative-media-plan-intent-draft", model: {provider: "claude-local", model: "claude-opus-5-5"}, artifactContract: {instruction: "Do not choose timing."}};
  const prompt = promptFor(task, inputs, null, root);
  s09PromptBytes = Buffer.byteLength(prompt, "utf8");
  assert(s09PromptBytes < 60 * 1024, `50-beat S09 prompt is ${s09PromptBytes} bytes, below 60 KiB`);
  assert.equal(prompt, promptFor(task, inputs, null, root), "source hashes produce deterministic compact prompt bytes");
  assert(prompt.includes("beat-49") && prompt.includes("visualHints"), "compact input preserves beat identity and existing visual hints");
  assert(prompt.includes(`visualIntent at least ${MEDIA_INTENT_MINIMUMS.visualIntentChars} characters`));
  assert(prompt.includes(`mustShow at least ${MEDIA_INTENT_MINIMUMS.mustShowItems} item, each at least ${MEDIA_INTENT_MINIMUMS.mustShowItemChars} characters`));
  assert(prompt.includes(`mustAvoid at least ${MEDIA_INTENT_MINIMUMS.mustAvoidItems} item, each at least ${MEDIA_INTENT_MINIMUMS.mustAvoidItemChars} characters`));
  assert(prompt.includes(`evidenceIntent at least ${MEDIA_INTENT_MINIMUMS.evidenceIntentChars} characters`) && prompt.includes(`rationale at least ${MEDIA_INTENT_MINIMUMS.rationaleChars} characters`));
  assert(prompt.includes("Every beat must be as specific as the first") && prompt.includes("never \"Reuses sources.\""));
  for (const input of inputs) assert(prompt.includes(input.sha256), `compact prompt carries the original ${input.path} source hash`);
  assert(!prompt.includes("approxDurationSec") && !prompt.includes("audio.json"), "S09 prompt excludes timing and transcript word alignments");
  assert(!prompt.includes("engineering-megaprojects"), "only the profile-selected generic strategy is included");
}

// Fresh S09 authoring chunks at 25 rows; an identical compact input reuses the artifact and repairs only thin rows.
{
  const root = tempRoot("creative-s09-targeted-repair-");
  const episode = episodeId(747);
  writeCreativeRouteFixture(root);
  const beats = Array.from({length: 50}, (_value, index) => ({id: `beat-${String(index).padStart(2, "0")}`, section: "Story", narration: `The verified narration for beat ${index} describes one concrete development.`}));
  const inputs = writeS09Inputs(root, episode, beats);
  const task = {episode, stage: "S09", workflowStep: "author-media-plan-intent", purpose: "media intent", creativeAuthorTask: "creative-media-plan-intent-draft", model: {adapter: "llm-client", provider: "claude-local", model: "claude-opus-5-5", maxOutputTokens: 16000, maxCalls: 3}, creativeCallBudget: {maxCalls: 3}, allowedArtifacts: ["build/media_plan_creative_intent.json"], optionalInputs: [], artifactContract: {instruction: "Author visual intent."}, inputEvidence: inputs};
  const fullPrompts = [];
  const mockFullAuthor = async (_root, _taskName, input) => {
    fullPrompts.push(input.userText);
    return {text: JSON.stringify({schemaVersion: 1, episode, beats: promptBeatIds(input.userText).map(validMediaIntentRow)}), finishReason: "stop", authoredBy: {provider: "claude-local", model: "claude-opus-5-5"}, routeProvenance: {routeId: "claude-local/claude-opus-5-5"}};
  };
  const first = await executeCreativeTask({root, task, runLlmTaskImpl: mockFullAuthor});
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(fullPrompts.length, 2, "50 beats produce two author calls");
  assert.deepEqual(fullPrompts.map(promptBeatIds), [beats.slice(0, 25).map(row => row.id), beats.slice(25).map(row => row.id)], "fresh calls contain consecutive 25-beat chunks");
  const artifactPath = path.join(root, "build/media_plan_creative_intent.json");
  const original = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
  assert.match(original.authoringContext.compactInputsSha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(original.authoringContext.task, {stage: "S09", creativeAuthorTask: "creative-media-plan-intent-draft"});
  assert.match(original.authoringContext.creativeReuseIdentity.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(original.authoringContext.route, {provider: "claude-local", model: "claude-opus-5-5", maxOutputTokens: 16000});
  const thinIds = ["beat-43", "beat-49"];
  original.beats = original.beats.map(row => row.scriptBeatId === "beat-43"
    ? {...row, evidenceIntent: "Reuses sources."}
    : row.scriptBeatId === "beat-49"
      ? {...row, evidenceIntent: "Reuses sources.", rationale: "A calm finale reset."}
      : row);
  write(root, "build/media_plan_creative_intent.json", original);
  const repairPrompts = [];
  const mockRepair = async (_root, taskName, input) => {
    assert.equal(taskName, task.creativeAuthorTask, "repair uses the configured author task route");
    assert.equal(input.creativeCallBudget.taskName, task.creativeAuthorTask);
    assert.equal(input.creativeCallBudget.maxCalls, 3);
    assert.match(input.creativeCallBudget.routeRevisionId, /^[a-f0-9]{64}$/);
    repairPrompts.push(input.userText);
    return {text: JSON.stringify({schemaVersion: 1, episode, beats: promptBeatIds(input.userText).map(validMediaIntentRow)}), finishReason: "stop", authoredBy: {provider: "claude-local", model: "claude-opus-5-5"}, routeProvenance: {routeId: "claude-local/claude-opus-5-5"}};
  };
  const repaired = await executeCreativeTask({root, task, runLlmTaskImpl: mockRepair});
  assert.equal(repaired.ok, true);
  assert.equal(repairPrompts.length, 1, "reuse makes zero full-plan calls and exactly one targeted repair call");
  assert.deepEqual(promptBeatIds(repairPrompts[0]), thinIds, "repair input contains only the two conflicting beats");
  assert(repairPrompts[0].includes("evidence-intent-too-thin") && repairPrompts[0].includes("rationale-too-thin"), "repair prompt carries each row's specific conflicts");
  assert(!repairPrompts[0].includes("beat-00"), "repair prompt excludes unaffected beats");
  const merged = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
  assert.deepEqual(merged.beats.map(row => row.scriptBeatId), beats.map(row => row.id), "repaired rows merge by id in canonical order");
  assert.match(merged.authoringContext.creativeReuseIdentity.sha256, /^[a-f0-9]{64}$/, "targeted repair preserves the current shared reuse identity");
  assert.deepEqual(merged.beats[0], original.beats.find(row => row.scriptBeatId === "beat-00"), "unaffected intent rows are preserved");
  assert.equal(merged.beats.find(row => row.scriptBeatId === "beat-49").rationale, validMediaIntentRow("beat-49").rationale, "the thin finale row is replaced by its targeted repair");
}

// One targeted repair that remains below the shared minimums returns typed conflicts.
{
  const root = tempRoot("creative-s09-still-thin-");
  const episode = episodeId(748);
  writeCreativeRouteFixture(root);
  const inputs = writeS09Inputs(root, episode);
  const task = {episode, stage: "S09", workflowStep: "author-media-plan-intent", purpose: "media intent", creativeAuthorTask: "creative-media-plan-intent-draft", model: {adapter: "llm-client", provider: "claude-local", model: "claude-opus-5-5", maxOutputTokens: 16000, maxCalls: 3}, creativeCallBudget: {maxCalls: 3}, allowedArtifacts: ["build/media_plan_creative_intent.json"], optionalInputs: [], artifactContract: {instruction: "Author visual intent."}, inputEvidence: inputs};
  let calls = 0;
  const thin = {...validMediaIntentRow("beat-b"), evidenceIntent: "Reuses sources."};
  const mock = async (_root, _taskName, input) => {
    calls += 1;
    const ids = promptBeatIds(input.userText);
    const rows = ids.map(id => id === "beat-b" ? thin : validMediaIntentRow(id));
    return {text: JSON.stringify({schemaVersion: 1, episode, beats: rows}), finishReason: "stop", authoredBy: {provider: "claude-local", model: "claude-opus-5-5"}, routeProvenance: {routeId: "claude-local/claude-opus-5-5"}};
  };
  const result = await executeCreativeTask({root, task, runLlmTaskImpl: mock});
  assert.equal(calls, 2, "fresh authoring makes one full call and one repair call");
  assert.equal(result.ok, false);
  assert.equal(result.classification, "episode-repairable", JSON.stringify(result));
  assert.match(result.error, /media-plan-intent-unbindable after one targeted repair/);
  assert.match(result.error, /evidence-intent-too-thin/);
  assert.match(result.error, /beat-b/);
}

// An unavailable configured Opus route is a typed defer with no alternate creative provider.
{
  const root = tempRoot("creative-unavailable-");
  const episode = episodeId(745);
  writeCreativeRouteFixture(root);
  const inputs = writeS09Inputs(root, episode);
  const task = {episode, stage: "S09", workflowStep: "author-media-plan-intent", purpose: "media intent", creativeAuthorTask: "creative-media-plan-intent-draft", model: {adapter: "llm-client", provider: "claude-local", model: "claude-opus-5-5", maxOutputTokens: 16000, maxCalls: 1}, creativeCallBudget: {maxCalls: 1}, allowedArtifacts: ["build/media_plan_creative_intent.json"], optionalInputs: [], artifactContract: {instruction: "Author visual intent."}, inputEvidence: inputs};
  let called = 0;
  const result = await executeCreativeTask({root, task, runLlmTaskImpl: async () => { called += 1; return {errorClass: "claude-timeout", retryable: true, reason: "fixture Claude CLI timeout"}; }});
  assert.equal(called, 1, "only the configured Opus route was consulted");
  assert.equal(result.status, "deferred-rate-limit");
  assert.equal(result.classification, "provider-retryable");
  assert.equal(fs.existsSync(path.join(root, "build/media_plan_creative_intent.json")), false, "unavailable author writes no creative artifact");
}

// The routed Claude client preserves bound inputs, releases pre-dispatch reservations, and never
// accepts an artifact when its CLI, subscription auth, or quota is unavailable.
{
  const priorEnv = {NODE_ENV: process.env.NODE_ENV};
  const cases = [
    {name: "cli-missing", expected: "claude-cli-missing", message: "ENOENT: Claude Code CLI was not found"},
    {name: "auth", expected: "claude-auth-required", message: "Not logged in - Please run /login"},
    {name: "quota", expected: "claude-usage-limit", message: "Claude usage limit reached; resets at 2099-01-01T00:00:00Z"},
  ];
  try {
    for (const [index, fixture] of cases.entries()) {
      const root = tempRoot(`creative-claude-${fixture.name}-`), episode = episodeId(760 + index);
      writeCreativeRouteFixture(root);
      const inputs = writeS09Inputs(root, episode);
      const inputHashes = inputs.map(row => digest(fs.readFileSync(path.join(root, row.path))));
      const task = {episode, stage: "S09", workflowStep: "author-media-plan-intent", purpose: "media intent", creativeAuthorTask: "creative-media-plan-intent-draft", model: {adapter: "llm-client", provider: "claude-local", model: "claude-opus-5-5", maxOutputTokens: 16000, maxCalls: 1}, creativeCallBudget: {maxCalls: 1}, allowedArtifacts: ["build/media_plan_creative_intent.json"], optionalInputs: [], artifactContract: {instruction: "Author visual intent."}, inputEvidence: inputs};
      let routedFailure = null;
      process.env.NODE_ENV = "test";
      const result = await executeCreativeTask({root, task, runLlmTaskImpl: async (...args) => {
        const input = args[2];
        const testClaudeLocalClient = async () => {
          const error = new Error(fixture.message);
          error.errorClass = classifyClaudeCliError(error);
          error.code = error.errorClass;
          throw error;
        };
        routedFailure = await runLlmTask(args[0], args[1], {...input, testClaudeLocalClient});
        return routedFailure;
      }});
      assert.equal(routedFailure?.errorClass, fixture.expected, `${fixture.name} remains a typed Claude route failure: ${JSON.stringify(routedFailure)}`);
      assert.equal(routedFailure?.routeProvenance?.requestedProvider, "claude-local", "no alternate model may replace the configured Opus provider");
      assert.equal(result.ok, false, `${fixture.name} cannot produce an accepted creative result`);
      assert.equal(result.route?.requestedModel || routedFailure.routeProvenance?.requestedModel, "claude-opus-5-5");
      assert.equal(fs.existsSync(path.join(root, "build/media_plan_creative_intent.json")), false, `${fixture.name} writes no accepted artifact`);
      assert.deepEqual(inputs.map(row => digest(fs.readFileSync(path.join(root, row.path)))), inputHashes, `${fixture.name} preserves the input checkpoint`);
      assert.equal(creativeCallsUsed(root, {episode, taskName: task.creativeAuthorTask}), 0, `${fixture.name} releases its pre-dispatch creative reservation so a later resume can retry`);
    }
  } finally {
    for (const [key, value] of Object.entries(priorEnv)) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
}

// S06 critique reservations span separate loop invocations and resumes for the same episode.
{
  const root = tempRoot("creative-script-critique-budget-"), episode = episodeId(766);
  fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
  fs.mkdirSync(path.join(root, "production"), {recursive: true});
  fs.copyFileSync(path.join(ROOT, "build/config/llm_routing.json"), path.join(root, "build/config/llm_routing.json"));
  fs.copyFileSync(path.join(ROOT, "production/SUPERVISOR_POLICY.json"), path.join(root, "production/SUPERVISOR_POLICY.json"));
  const priorEnv = {NODE_ENV: process.env.NODE_ENV};
  process.env.NODE_ENV = "test";
  try {
    let draft = 0;
    const options = {root, episode, script: "Initial sourced script with enough words.", narration: "narration", beats: {beats: []}, sources: {sources: []}, maxRounds: 1, callClaude: async () => ({text: JSON.stringify({scriptMarkdown: `Draft ${++draft} sourced script with enough words.`}), authoredBy: {provider: "claude-local", model: "claude-opus-5-5"}})};
    const callCritique = async ({prompt}) => runLlmTask(root, "script-critique", {userText: prompt, jsonMode: true, episode, providerMaxOutputTokens: 12000, creativeCallBudget: {taskName: "script-critique", maxCalls: 2}, testClaudeLocalClient: async () => ({text: JSON.stringify({blockingFindings: [], findings: []}), finishReason: "stop", usage: {available: false, promptTokens: 0, completionTokens: 0}, authoredBy: {provider: "claude-local", model: "claude-opus-5-5"}})});
    await runScriptLoop({...options, callCritique});
    await runScriptLoop({...options, callCritique});
    assert.equal(creativeCallsUsed(root, {episode, taskName: "script-critique"}), 2, "critique use remains recorded across independent loop invocations");
    await assert.rejects(() => runScriptLoop({...options, callCritique}), /script-critique unavailable:.*authorized creative calls/i, "a later retry/resume cannot exceed the per-episode critique ceiling");
    assert.equal(creativeCallsUsed(root, {episode, taskName: "script-critique"}), 2, "rejected critique attempts do not raise the authorized ceiling");
  } finally {
    for (const [key, value] of Object.entries(priorEnv)) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
}

// S09 binds Opus intent into the exact schema plan without editing source evidence or timing.
{
  assert.deepEqual(mediaIntentRowConflicts(validMediaIntentRow("beat-a")), [], "the binder's shared minimum checks accept a complete row");
  assert.deepEqual(mediaIntentRowConflicts({...validMediaIntentRow("beat-query-context"),queryContext:{subject:"bridge",namedEntities:[],placeType:"river canyon",era:"",activity:"construction",action:"concrete pouring"}}), [], "structured sourcing context may leave unsupported era/entity details empty");
  assert.ok(mediaIntentRowConflicts({...validMediaIntentRow("beat-query-context-bad"),queryContext:{subject:42}}).some(row=>row.type==="query-context-shape-invalid"), "malformed per-beat query context is rejected before it reaches sourcing");
  assert.deepEqual(mediaIntentRowConflicts({...validMediaIntentRow("beat-b"), evidenceIntent: "Reuses sources.", rationale: "A calm finale reset."}).map(conflict => conflict.type), ["evidence-intent-too-thin", "rationale-too-thin"], "shared row checks preserve the original typed thinness findings");
  const root = tempRoot("creative-media-plan-bind-");
  const episode = episodeId(745);
  write(root, `scripts/${episode}/beats.json`, {beats: [{id: "beat-a"}, {id: "beat-b"}]});
  const plan = {schemaVersion: 3, episode, durationSec: 10, items: [{name: "a", scriptBeatId: "beat-a", timelineStartSec: 0, timelineEndSec: 5, visualIntent: "Original plan visual intent with enough meaningful detail.", mustShow: ["Original visible detail"], mustAvoid: ["Misleading unrelated scene"]}, {name: "b", scriptBeatId: "beat-b", timelineStartSec: 5, timelineEndSec: 10, visualIntent: "Original plan visual intent with enough meaningful detail.", mustShow: ["Original visible detail"], mustAvoid: ["Misleading unrelated scene"]}]};
  write(root, "build/media_plan.json", plan);
  write(root, "build/media_plan_creative_intent.json", {schemaVersion: 1, episode, beats: [{scriptBeatId: "beat-a", visualIntent: "Show the specific event location and the physical trace described by the narration.", mustShow: ["The named event location visible in the supplied beat context"], mustAvoid: ["Generic images that could imply a different event"], evidenceIntent: "Keep any evidence-bearing claim visually tied to its cited source record.", rationale: "A specific visual helps the viewer track this beat without presenting unrelated imagery."}, {scriptBeatId: "beat-b", visualIntent: "Show the consequence in the exact mechanism described by the following narration.", mustShow: ["The consequence or mechanism described in the canonical script"], mustAvoid: ["An unsupported dramatic reconstruction of the event"], evidenceIntent: "Retain source identity for any factual document or record shown.", rationale: "This moves the sequence from event to consequence while keeping evidence truthful."}]});
  const intentFile = path.join(root, "build/media_plan_creative_intent.json");
  const intentDocument = JSON.parse(fs.readFileSync(intentFile, "utf8"));
  intentDocument.beats[0].queryContext = {subject:"Named bridge",namedEntities:["Riverton"],placeType:"river canyon",era:"nineteen forties",activity:"construction",action:"workers pouring concrete"};
  write(root, "build/media_plan_creative_intent.json", intentDocument);
  const result = bindMediaPlanIntent({root, episode});
  assert.equal(result.boundItems, 2);
  const rebound = JSON.parse(fs.readFileSync(path.join(root, "build/media_plan.json"), "utf8"));
  assert.equal(rebound.items[0].timelineEndSec, 5);
  assert.equal(rebound.items[1].timelineStartSec, 5);
  assert.equal(rebound.items[0].mustShow[0], "The named event location visible in the supplied beat context");
  assert.deepEqual(rebound.items[0].queryContext, intentDocument.beats[0].queryContext, "per-beat query context is bound into the media plan for provider-shaped search");
  assert.equal(rebound.items[1].creativeIntent.evidenceIntent.includes("source identity"), true);

  const terse = JSON.parse(fs.readFileSync(path.join(root, "build/media_plan_creative_intent.json"), "utf8"));
  terse.beats[0] = {scriptBeatId: "beat-a", visualIntent: "Show harbour.", mustShow: ["Harbour"], mustAvoid: ["Fiction"], evidenceIntent: "Evidence.", rationale: "Clear."};
  write(root, "build/media_plan_creative_intent.json", terse);
  assert.throws(() => bindMediaPlanIntent({root, episode}), error => {
    assert.match(error.message, /visual-intent-too-thin/);
    assert.match(error.message, /must-show-invalid/);
    assert.match(error.message, /evidence-intent-too-thin/);
    assert.match(error.message, /rationale-too-thin/);
    return true;
  }, "S09 must reject terse intent before it reaches storyboard and QA");
}

// S27 acceptance is hash-bound, and mutation of any reviewed input prevents an acceptance stamp.
{
  const root = tempRoot("creative-qa-hash-"); const episode = episodeId(746);
  const inputFiles = ["build/semantic_qa_pass.json", `build/semantic_qa/${episode}/review_sheet.json`, "build/final_watchthrough_pass.json", "build/storyboard/final.json", `videos/${episode}/standards_audit.json`];
  for (const [index, relative] of inputFiles.entries()) write(root, relative, {fixture: index});
  const inputBindings = Object.fromEntries(inputFiles.map(relative => [relative, digest(fs.readFileSync(path.join(root, relative)))]));
  write(root, "build/creative_qa_verdict_draft.json", {schemaVersion: 1, episode, verdict: "accept", summary: "The current creative intent is coherent, visible in the bound frames, and supported by current review evidence.", issues: [], inputBindings});
  assert.equal(verifyCreativeQaVerdict({root, episode}).verdict, "accept");
  fs.writeFileSync(path.join(root, inputFiles[2]), "changed after verdict");
  assert.throws(() => verifyCreativeQaVerdict({root, episode}), /stale/);
}

// Reviewer independence remains enforced by a separate S21 package run and storyboard_cycle's
// machine-issued run-id comparison.
{
  const map = JSON.parse(fs.readFileSync(path.join(ROOT, "production/EXECUTION_MAP.json"), "utf8"));
  const s21 = map.stages.find(stage => stage.id === "S21");
  assert.equal(s21.outerSupervisor.workflow.find(step => step.id === "submit-storyboard-revision").kind, "deterministic-validator", "cycle submission conflicts return through the bounded Opus author repair route");
  assert.equal(s21.outerSupervisor.workflow.find(step => step.id === "draft-independent-storyboard-review").packageScript, "storyboard:review:llm");
  assert.equal(s21.outerSupervisor.workflow.find(step => step.id === "draft-independent-storyboard-review").kind, "independent-review-draft");
  const cycle = fs.readFileSync(path.join(ROOT, "build/tools/storyboard_cycle.mjs"), "utf8");
  assert(cycle.includes("reviewerRunId===rev.authorRunId"), "storyboard cycle still refuses author/reviewer run reuse");
}

// The task route table owns each provider/model; the creative allowlist contains only Opus.
{
  const map = JSON.parse(fs.readFileSync(path.join(ROOT, "production/EXECUTION_MAP.json"), "utf8"));
  const policy = JSON.parse(fs.readFileSync(path.join(ROOT, "production/SUPERVISOR_POLICY.json"), "utf8"));
  const routing = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/llm_routing.json"), "utf8"));
  assert.deepEqual(routing.creativeAuthorRouteAllowlist, ["claude-local/claude-opus-5-5"]);
  const routeId = task => `${task?.provider}/${task?.model}`;
  for (const [taskName, maxCalls] of Object.entries(policy.creativeAuthor.maxCallsPerEpisode)) {
    assert(Number.isInteger(maxCalls) && maxCalls > 0, `${taskName} has a positive per-episode creative-call ceiling`);
    assert(routing.creativeAuthorRouteAllowlist.includes(routeId(routing.tasks[taskName])), `${taskName} uses an allowlisted route`);

  }
  for (const stageId of ["S09", "S19", "S20", "S21", "S27"]) {
    const stage = map.stages.find(item => item.id === stageId);
    assert.equal("provider" in stage.creativeAuthor, false, `${stageId} map does not duplicate a provider pin`);
    assert.equal("model" in stage.creativeAuthor, false, `${stageId} map does not duplicate a model pin`);
    const workflow = (stage.outerSupervisor ?? stage.persistentSupervisor).workflow;
    for (const step of workflow.filter(item => item.owner === "creative-author")) assert(step.creativeAuthorTask, `${stageId} author step ${step.id} must declare its task`);
    for (const step of workflow.filter(item => item.creativeAuthorTask)) {
      const task = routing.tasks[step.creativeAuthorTask];
      assert(task, `${stageId} task ${step.creativeAuthorTask} must be routed`);
      assert(routing.creativeAuthorRouteAllowlist.includes(routeId(task)), `${stageId} task ${step.creativeAuthorTask} uses an allowlisted route`);
    }
    assert(workflow.some(item => item.creativeAuthorTask), `${stageId} must declare a routed decision task`);
  }
  const s09Author = map.stages.find(item => item.id === "S09").persistentSupervisor.workflow.find(step => step.id === "author-media-plan-intent");
  // Which allowlisted route S09 uses is the user's call (Astra 2026-09-27 morning, then "just use opus 5.5 as conservatively as possible").
  assert(routing.creativeAuthorRouteAllowlist.includes(routeId(routing.tasks[s09Author.creativeAuthorTask])), "S09 routes its author task to an allowlisted route");
  assert(Number(routing.tasks[s09Author.creativeAuthorTask].maxTokens) >= 16000, "S09 output budget covers 50+ beats");
  assert.deepEqual(s09Author.inputs, ["scripts/EP###/beats.json", "build/config/domain_strategies.json", "build/intelligence/channel_profile.json"], "S09 author binds only compactable beats and channel-strategy sources");
  const s17 = map.stages.find(item => item.id === "S17"), residualAuthor = s17.persistentSupervisor.workflow.find(step => step.id === "author-generated-residual-prompts");
  assert.equal(residualAuthor?.kind, "author-if-terminal-miss", "S17 residual authorship remains conditional on attested misses");
  assert.equal(residualAuthor?.owner, "creative-author", "S17 generated-media prompts are a policy-routed creative decision");
  assert.equal(residualAuthor?.creativeAuthorTask, "image-prompt-draft", "S17 uses the declared image-prompt-draft task");
  assert.equal(policy.creativeAuthor.maxCallsPerEpisode[residualAuthor.creativeAuthorTask], 1, "S17 prompt plan has one bounded Opus call per episode");
  assert.equal(routeId(routing.tasks[residualAuthor.creativeAuthorTask]), "claude-local/claude-opus-5-5", "S17 prompt plan remains on Opus");
  assert.deepEqual(residualAuthor.inputs, ["build/media_plan.json", "assets/history/_review/candidates.json", "assets/history/_review/selections.json", "assets/history/history_manifest.json", "assets/history/_review/review_attestation.json", "assets/history/_review/terminal_miss_attestation.json"], "S17 prompt plan binds current plan and terminal-miss evidence");
  assert.equal(policy.creativeAuthor.implementationAdapter, "llm-client", "creative authorship follows its task-configured provider route");
}

// Both ceiling wordings (pre-W99 "Opus calls", W99 "creative calls") lift once released calls leave headroom.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "creative-ceiling-lift-"));
  roots.push(root);
  writeCreativeRouteFixture(root);
  let routeRevisionCalls = 0;
  for (const word of ["Opus", "creative"]) assert.equal(creativeCeilingLifted(root, {message: `creative-media-plan-intent-draft used 3/3 authorized ${word} calls for ${episodeId(744)}`}, {
    resolveRouteRevision() { routeRevisionCalls += 1; throw new Error("git spawn failed under load"); },
  }), true, `${word} ceiling wording lifts with no calls used`);
  assert.equal(routeRevisionCalls, 0, "empty creative ledger avoids a git-backed engine-tree fingerprint under load");
  assert.equal(creativeCeilingLifted(root, {message: "not a creative-call ceiling"}), false, "unmatched messages remain ordinary non-matches");

  reserveCreativeCall(root, {episode: episodeId(744), taskName: "creative-media-plan-intent-draft", maxCalls: 3});
  assert.throws(() => creativeCeilingLifted(root, {message: `creative-media-plan-intent-draft used 3/3 authorized creative calls for ${episodeId(744)}`}, {
    resolveRouteRevision() { throw new Error("git spawn failed under load"); },
  }), /git spawn failed under load/, "unexpected route-revision failures surface to tests");
}

for (const root of roots) fs.rmSync(root, {recursive: true, force: true});
console.log(`test_creative_routing: PASS (fixture-only; 50-beat S09 prompt ${s09PromptBytes} bytes; provider adapters mocked)`);
