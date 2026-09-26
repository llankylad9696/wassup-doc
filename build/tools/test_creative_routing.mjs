#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {bindMediaPlanIntent} from "./bind_media_plan_intent.mjs";
import {bindStoryboardIntent, executeCreativeTask} from "./creative_author_bridge.mjs";
import {verifyCreativeQaVerdict} from "./creative_qa_verdict.mjs";
import {cacheFile, readCache, reserveCreativeCall} from "./lib/llm_client.mjs";
import {resolveCreativeAuthorModel, validateCreativeAuthorPolicy} from "./lib/autopilot_supervisor.mjs";
import {buildHyperFramesCatalogIndex} from "./lib/hyperframes_catalog.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const roots = [];
const episodeId = number => `EP${String(number).padStart(3, "0")}`;
const tempRoot = prefix => { const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); roots.push(root); return root; };
const write = (root, relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); return file; };
const boundInput = (root, relative) => { const bytes = fs.readFileSync(path.join(root, relative)); return {path: relative, sha256: digest(bytes), exists: true, content: bytes.toString("utf8")}; };

// Route validation is fixture-local: no real client or production settings are loaded.
{
  const root = tempRoot("creative-route-policy-");
  fs.mkdirSync(path.join(root, "production"), {recursive: true});
  fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
  fs.mkdirSync(path.join(root, "build/schemas"), {recursive: true});
  fs.copyFileSync(path.join(ROOT, "build/schemas/creative_author_policy.schema.json"), path.join(root, "build/schemas/creative_author_policy.schema.json"));
  const tasks = Object.fromEntries(["creative-storyboard-intent-draft", "creative-media-plan-intent-draft", "creative-music-plan-draft", "creative-sfx-plan-draft", "creative-final-qa-verdict", "image-prompt-draft"].map(task => [task, {provider: "claude-local", model: "claude-opus-5-5", maxTokens: 4000}]));
  write(root, "build/config/llm_routing.json", {tasks});
  const policy = {schemaVersion: 1, provider: "claude-local", model: "claude-opus-5-5", adapter: "llm-client", implementationAdapter: "codex-router", maxCallsPerEpisode: Object.fromEntries(Object.keys(tasks).map(task => [task, 2])), failClosed: true, cacheByInputHash: true};
  assert.equal(validateCreativeAuthorPolicy({creativeAuthor: policy}, root), true);
  const resolved = resolveCreativeAuthorModel(root, {creativeAuthor: policy, costPolicy: "build/config/llm_routing.json"}, {creativeAuthorTask: "creative-storyboard-intent-draft"});
  assert.equal(resolved.adapter, "llm-client");
  assert.equal(resolved.provider, "claude-local");
  assert.equal(resolved.model, "claude-opus-5-5");
  assert.equal(resolved.maxCalls, 2);
  assert.throws(() => resolveCreativeAuthorModel(root, {creativeAuthor: policy, costPolicy: "build/config/llm_routing.json"}, {creativeAuthorTask: "unknown-creative-task"}), /no configured call ceiling/);
  assert.throws(() => validateCreativeAuthorPolicy({creativeAuthor: {...policy, fallback: "codex"}}, root), /schema\.json/);
}

// Census handoff refuses an unknown candidate, then accepts Opus's bounded correction while
// preserving exact media/file/type/timing bindings in the emitted revision envelope.
{
  const root = tempRoot("creative-storyboard-handoff-");
  const episode = episodeId(742);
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
    "plan/orders/W37/W37-ADAPT.report.md",
    "plan/orders/W48/W48-SPOKEN.report.md",
  ];
  for (const relative of fixtureInputs) {
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(path.join(ROOT, relative), target);
  }
  const adoptedCatalog = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/hyperframes_catalog_adopted.json"), "utf8"));
  write(root, "build/runtime/maintenance/hyperframes_catalog_index.json", buildHyperFramesCatalogIndex({registryItems: [], inventoryRecords: [], adopted: adoptedCatalog, pinnedVersion: "0.8.67", now: new Date("2026-09-25T00:00:00.000Z")}));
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

// Cache identity and call reservations exercise the same per-task ceiling without dispatching a
// provider. A mocked bridge run is replayed from its input-keyed cache and consumes no second slot.
{
  const root = tempRoot("creative-cache-budget-");
  const episode = episodeId(743);
  write(root, "build/intelligence/channel_profile.json", {channel: "fixture"});
  const task = {episode, stage: "S09", workflowStep: "author-media-plan-intent", purpose: "media intent", creativeAuthorTask: "creative-media-plan-intent-draft", model: {adapter: "llm-client", provider: "claude-local", model: "claude-opus-5-5", maxOutputTokens: 4000, maxCalls: 1}, creativeCallBudget: {maxCalls: 1}, allowedArtifacts: ["build/media_plan_creative_intent.json"], optionalInputs: [], artifactContract: {instruction: "Author visual intent."}, inputEvidence: [boundInput(root, "build/intelligence/channel_profile.json")]};
  const entries = new Map(); let mockProviderCalls = 0;
  const mockCachedClaude = async (_root, taskName, input) => {
    const key = cacheFile(root, taskName, "claude-opus-5-5", `\n---\n${input.userText}`, 1, 4000, true, "", {type: "json_object"});
    if (entries.has(key)) return entries.get(key);
    const reservation = reserveCreativeCall(root, {episode: input.episode, taskName, maxCalls: input.creativeCallBudget.maxCalls});
    if (!reservation.ok) return {errorClass: reservation.errorClass, reason: reservation.reason};
    mockProviderCalls += 1;
    const result = {text: JSON.stringify({schemaVersion: 1, episode, beats: []}), finishReason: "end_turn", authoredBy: {provider: "claude-local", model: "claude-opus-5-5"}, routeProvenance: {routeId: "claude-local/claude-opus-5-5"}};
    entries.set(key, result);
    return result;
  };
  assert.equal((await executeCreativeTask({root, task, runLlmTaskImpl: mockCachedClaude})).ok, true);
  assert.equal((await executeCreativeTask({root, task, runLlmTaskImpl: mockCachedClaude})).ok, true);
  assert.equal(mockProviderCalls, 1, "same creative input hash reuses its mock cache result");
  assert.notEqual(cacheFile(root, "creative-media-plan-intent-draft", "claude-opus-5-5", "prompt-A", 1, 4000, true), cacheFile(root, "creative-media-plan-intent-draft", "claude-opus-5-5", "prompt-B", 1, 4000, true), "changed input prompt gets a separate cache identity");
  const staleCache = cacheFile(root, "creative-media-plan-intent-draft", "claude-opus-5-5", "old durable prompt", 1, 4000, true);
  fs.mkdirSync(path.dirname(staleCache), {recursive: true});
  fs.writeFileSync(staleCache, JSON.stringify({schemaVersion: 1, result: {text: "cached creative response"}}));
  fs.utimesSync(staleCache, new Date(Date.now() - 31 * 24 * 60 * 60 * 1000), new Date(Date.now() - 31 * 24 * 60 * 60 * 1000));
  assert.equal(readCache(staleCache)?.text, undefined, "ordinary response cache keeps its configured expiry");
  assert.equal(readCache(staleCache, {persistent: true})?.text, "cached creative response", "hash-bound creative decisions remain resumable after the generic cache TTL");
  assert.equal(reserveCreativeCall(root, {episode, taskName: "creative-media-plan-intent-draft", maxCalls: 1}).errorClass, "creative-call-ceiling");
}

// Unavailable Opus is a typed defer/block with no Codex call path.
{
  const root = tempRoot("creative-unavailable-");
  const episode = episodeId(744);
  write(root, "build/intelligence/channel_profile.json", {channel: "fixture"});
  const task = {episode, stage: "S09", workflowStep: "author-media-plan-intent", purpose: "media intent", creativeAuthorTask: "creative-media-plan-intent-draft", model: {adapter: "llm-client", provider: "claude-local", model: "claude-opus-5-5", maxOutputTokens: 4000, maxCalls: 1}, creativeCallBudget: {maxCalls: 1}, allowedArtifacts: ["build/media_plan_creative_intent.json"], optionalInputs: [], artifactContract: {instruction: "Author visual intent."}, inputEvidence: [boundInput(root, "build/intelligence/channel_profile.json")]};
  let called = 0;
  const result = await executeCreativeTask({root, task, runLlmTaskImpl: async () => { called += 1; return {errorClass: "provider-unavailable", retryable: true, reason: "fixture outage"}; }});
  assert.equal(called, 1, "only the mocked claude-local adapter was consulted");
  assert.equal(result.status, "deferred-rate-limit");
  assert.equal(result.classification, "provider-retryable");
  assert.equal(fs.existsSync(path.join(root, "build/media_plan_creative_intent.json")), false, "unavailable author writes no creative artifact");
}

// S09 binds Opus intent into the exact schema plan without editing source evidence or timing.
{
  const root = tempRoot("creative-media-plan-bind-");
  const episode = episodeId(745);
  write(root, `scripts/${episode}/beats.json`, {beats: [{id: "beat-a"}, {id: "beat-b"}]});
  const plan = {schemaVersion: 3, episode, durationSec: 10, items: [{name: "a", scriptBeatId: "beat-a", timelineStartSec: 0, timelineEndSec: 5, visualIntent: "Original plan visual intent with enough meaningful detail.", mustShow: ["Original visible detail"], mustAvoid: ["Misleading unrelated scene"]}, {name: "b", scriptBeatId: "beat-b", timelineStartSec: 5, timelineEndSec: 10, visualIntent: "Original plan visual intent with enough meaningful detail.", mustShow: ["Original visible detail"], mustAvoid: ["Misleading unrelated scene"]}]};
  write(root, "build/media_plan.json", plan);
  write(root, "build/media_plan_creative_intent.json", {schemaVersion: 1, episode, beats: [{scriptBeatId: "beat-a", visualIntent: "Show the specific event location and the physical trace described by the narration.", mustShow: ["The named event location visible in the supplied beat context"], mustAvoid: ["Generic images that could imply a different event"], evidenceIntent: "Keep any evidence-bearing claim visually tied to its cited source record.", rationale: "A specific visual helps the viewer track this beat without presenting unrelated imagery."}, {scriptBeatId: "beat-b", visualIntent: "Show the consequence in the exact mechanism described by the following narration.", mustShow: ["The consequence or mechanism described in the canonical script"], mustAvoid: ["An unsupported dramatic reconstruction of the event"], evidenceIntent: "Retain source identity for any factual document or record shown.", rationale: "This moves the sequence from event to consequence while keeping evidence truthful."}]});
  const result = bindMediaPlanIntent({root, episode});
  assert.equal(result.boundItems, 2);
  const rebound = JSON.parse(fs.readFileSync(path.join(root, "build/media_plan.json"), "utf8"));
  assert.equal(rebound.items[0].timelineEndSec, 5);
  assert.equal(rebound.items[1].timelineStartSec, 5);
  assert.equal(rebound.items[0].mustShow[0], "The named event location visible in the supplied beat context");
  assert.equal(rebound.items[1].creativeIntent.evidenceIntent.includes("source identity"), true);
}

// S27 acceptance is hash-bound, and mutation of any reviewed input prevents an acceptance stamp.
{
  const root = tempRoot("creative-qa-hash-"); const episode = episodeId(746);
  const inputFiles = ["build/semantic_qa_pass.json", `build/semantic_qa/${episode}/review_sheet.json`, "build/storyboard/final.json", `videos/${episode}/standards_audit.json`];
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

// The stage declarations, policy, and LLM task table must agree on every creative author route.
{
  const map = JSON.parse(fs.readFileSync(path.join(ROOT, "production/EXECUTION_MAP.json"), "utf8"));
  const policy = JSON.parse(fs.readFileSync(path.join(ROOT, "production/SUPERVISOR_POLICY.json"), "utf8"));
  const routing = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/llm_routing.json"), "utf8"));
  for (const [taskName, maxCalls] of Object.entries(policy.creativeAuthor.maxCallsPerEpisode)) {
    assert(Number.isInteger(maxCalls) && maxCalls > 0, `${taskName} has a positive per-episode Opus ceiling`);
    assert.equal(routing.tasks[taskName]?.provider, "claude-local", `${taskName} budget matches the local Claude route`);
    assert.equal(routing.tasks[taskName]?.model, "claude-opus-5-5", `${taskName} budget matches Opus 5.5`);
  }
  for (const stageId of ["S09", "S19", "S20", "S21", "S27"]) {
    const stage = map.stages.find(item => item.id === stageId);
    assert.equal(stage.creativeAuthor.provider, "claude-local", `${stageId} author provider`);
    assert.equal(stage.creativeAuthor.model, "claude-opus-5-5", `${stageId} author model`);
    const workflow = (stage.outerSupervisor ?? stage.persistentSupervisor).workflow;
    for (const step of workflow.filter(item => item.owner === "creative-author")) assert(step.creativeAuthorTask, `${stageId} creative author step ${step.id} must fail closed without a task route`);
    for (const step of workflow.filter(item => item.creativeAuthorTask)) {
      const task = routing.tasks[step.creativeAuthorTask];
      assert(task, `${stageId} task ${step.creativeAuthorTask} must be routed`);
      assert.equal(task.provider, policy.creativeAuthor.provider);
      assert.equal(task.model, policy.creativeAuthor.model);
    }
    assert(workflow.some(item => item.creativeAuthorTask), `${stageId} must declare a routed decision task`);
  }
  const s17 = map.stages.find(item => item.id === "S17"), residualAuthor = s17.persistentSupervisor.workflow.find(step => step.id === "author-generated-residual-prompts");
  assert.equal(residualAuthor?.kind, "author-if-terminal-miss", "S17 residual authorship remains conditional on attested misses");
  assert.equal(residualAuthor?.owner, "creative-author", "S17 generated-media prompts are a policy-routed creative decision");
  assert.equal(residualAuthor?.creativeAuthorTask, "image-prompt-draft", "S17 must use the declared image-prompt-draft Opus route");
  assert.equal(policy.creativeAuthor.maxCallsPerEpisode[residualAuthor.creativeAuthorTask], 1, "S17 prompt plan has one bounded Opus call per episode");
  assert.equal(routing.tasks[residualAuthor.creativeAuthorTask]?.provider, "claude-local", "S17 prompt plan uses the authenticated local Claude route");
  assert.equal(routing.tasks[residualAuthor.creativeAuthorTask]?.model, "claude-opus-5-5", "S17 prompt plan uses policy-pinned Opus 5.5");
  assert.deepEqual(residualAuthor.inputs, ["build/media_plan.json", "assets/history/_review/candidates.json", "assets/history/_review/selections.json", "assets/history/history_manifest.json", "assets/history/_review/review_attestation.json", "assets/history/_review/terminal_miss_attestation.json"], "S17 creative prompt plan binds the current plan, candidates, selections, apply, review, and terminal-miss evidence");
  assert.equal(policy.creativeAuthor.implementationAdapter, "codex-router", "implementation adapter remains Codex");
}

for (const root of roots) fs.rmSync(root, {recursive: true, force: true});
console.log("test_creative_routing: PASS (fixture-only; all LLM adapters mocked)");
