#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runLlmTask} from "./lib/llm_client.mjs";

const ROOT = process.cwd();
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const norm = value => String(value || "").replaceAll("\\", "/");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const inside = (root, relative) => {
  const resolved = path.resolve(root, relative);
  if (resolved === root || !resolved.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error(`unsafe creative input path: ${relative}`);
  return resolved;
};

function readBoundInputs(root, task) {
  return (task.inputEvidence || []).map(evidence => {
    const relative = norm(evidence.path);
    const file = inside(root, relative);
    if (!evidence.exists || !fs.existsSync(file)) {
      if ((task.optionalInputs || []).includes(relative)) return null;
      throw new Error(`creative input missing: ${relative}`);
    }
    const bytes = fs.readFileSync(file);
    if (sha(bytes) !== evidence.sha256) throw new Error(`creative input changed after supervisor binding: ${relative}`);
    const content = evidence.content ?? bytes.toString("utf8");
    return {path: relative, sha256: evidence.sha256, content};
  }).filter(Boolean);
}

function chunkInputs(inputs, {beatChunk, allBeats, census, includeEditorial = false} = {}) {
  const activeIds = new Set(beatChunk.map(beat => beat.scriptBeatId).filter(Boolean));
  const activeAllocations = new Set(beatChunk.map(beat => beat.media?.allocationId).filter(Boolean));
  const outline = allBeats.map(beat => ({beatId: beat.id, scriptBeatId: beat.scriptBeatId, cue: beat.cue, sectionName: beat.sectionName, startSec: beat.timelineStartSec, endSec: beat.timelineEndSec, mediaType: beat.media?.mediaType, visualIntent: beat.visual_intent}));
  const output = [{path: "creative://episode-outline", sha256: sha(JSON.stringify(outline)), content: JSON.stringify(outline)}];
  for (const row of inputs) {
    let content = row.content;
    if (row.path === "build/storyboard/outer_supervisor_scaffold.json") {
      const doc = JSON.parse(content); const chosen = new Set(beatChunk.map(beat => beat.id));
      doc.beats = beatChunk;
      if (Array.isArray(doc.pacingPlan?.beatDecisions)) doc.pacingPlan.beatDecisions = doc.pacingPlan.beatDecisions.filter(item => chosen.has(item.beatId));
      content = JSON.stringify(doc);
    } else if (row.path === "build/storyboard/media_census.json") {
      content = JSON.stringify({...census, allocations: (census.allocations || []).filter(item => activeAllocations.has(item.allocationId))});
    } else if (row.path === "scripts/EP###/beats.json" || /scripts\/EP\d{3}\/beats\.json$/.test(row.path)) {
      const doc = JSON.parse(content), source = Array.isArray(doc) ? doc : doc.beats || [];
      content = JSON.stringify({beats: source.filter(beat => activeIds.has(beat.id))});
    } else if (row.path === "build/media_plan.json") {
      const doc = JSON.parse(content); content = JSON.stringify({...doc, items: (doc.items || []).filter(item => activeIds.has(item.scriptBeatId))});
    } else if (row.path === "build/storyboard/outer_supervisor_editorial_scaffold.json" && !includeEditorial) {
      continue;
    } else if (/videos\/EP\d{3}\/build\/transcript\/audio\.json$/.test(row.path)) {
      // Exact transcript identity was hash-checked before dispatch; beat cue text and locked timing
      // are already present in the scaffold and full-episode outline.
      continue;
    } else if (row.path === "assets/history/history_manifest.json") {
      // The scaffold already carries the census-bound selection and its rationale. The full history
      // library can be large; avoid paying to repeat unrelated project media in every chunk.
      continue;
    }
    output.push({...row, content});
  }
  return output;
}

function storyboardConflict(intent, scaffold, census, root, priorReview) {
  const conflicts = [];
  if (priorReview?.verdict === "pass") conflicts.push({type: "previous-review-already-clean", instruction: "lock the cycle; do not author another revision"});
  if (intent?.schemaVersion !== 1 || String(intent?.episode || "").toUpperCase() !== String(scaffold?.episode || census?.episode || "").toUpperCase()) conflicts.push({type: "intent-identity-mismatch"});
  if (typeof intent?.summary !== "string" || intent.summary.trim().length < 30) conflicts.push({type: "summary-too-thin"});
  const beats = scaffold?.beats;
  if (!Array.isArray(beats) || !beats.length) return [{type: "scaffold-invalid", reason: "deterministic storyboard scaffold has no beats[]"}];
  const intended = Array.isArray(intent?.beats) ? intent.beats : [];
  const byId = new Map(intended.map(row => [String(row?.beatId || ""), row]));
  for (const beat of beats) if (!byId.has(beat.id)) conflicts.push({type: "intent-beat-missing", beatId: beat.id});
  for (const row of intended) if (!beats.some(beat => beat.id === row.beatId)) conflicts.push({type: "intent-beat-unknown", beatId: row.beatId});
  const allocations = new Map((census?.allocations || []).map(row => [row.allocationId, row]));
  for (const beat of beats) {
    const row = byId.get(beat.id);
    if (!row) continue;
    if (typeof row.intent !== "string" || row.intent.trim().length < 24) conflicts.push({type: "intent-too-thin", beatId: beat.id});
    if (typeof row.rationale !== "string" || row.rationale.trim().length < 24) conflicts.push({type: "rationale-too-thin", beatId: beat.id});
    if (typeof row.timingNote !== "string" || row.timingNote.trim().length < 12) conflicts.push({type: "timing-note-too-thin", beatId: beat.id});
    if (typeof row.beatThemTreatment !== "string" || row.beatThemTreatment.trim().length < 12) conflicts.push({type: "beat-them-treatment-too-thin", beatId: beat.id});
    if (typeof row.variationNote !== "string" || row.variationNote.trim().length < 12) conflicts.push({type: "variation-note-too-thin", beatId: beat.id});
    const media = beat.media || {};
    const preferences = Array.isArray(row.mediaPreference) ? row.mediaPreference : [];
    if (!preferences.length || !preferences.some(preference => (typeof preference === "string" ? preference : String(preference?.allocationId || preference?.candidateId || "")) === media.allocationId)) conflicts.push({type: "current-census-preference-missing", beatId: beat.id, boundAllocationId: media.allocationId});
    for (const preference of preferences) {
      const allocationId = typeof preference === "string" ? preference : String(preference?.allocationId || preference?.candidateId || "");
      const allocation = allocations.get(allocationId);
      if (!allocation) conflicts.push({type: "census-candidate-unknown", beatId: beat.id, candidateId: allocationId});
      else if (allocation.beatId !== beat.id || allocation.allocationId !== media.allocationId) conflicts.push({type: "census-candidate-conflict", beatId: beat.id, candidateId: allocationId, boundAllocationId: media.allocationId, boundBeatId: allocation.beatId});
    }
    if (media.mediaType === "image" && !row.treatment?.motionTreatment) conflicts.push({type: "image-treatment-missing", beatId: beat.id});
    if (row.treatment?.motionTreatment && media.mediaType !== "image") conflicts.push({type: "treatment-media-type-conflict", beatId: beat.id, mediaType: media.mediaType, motionTreatment: row.treatment.motionTreatment});
    if (row.heroMoment !== undefined && typeof row.heroMoment !== "boolean") conflicts.push({type: "hero-moment-invalid", beatId: beat.id});
  }
  const stylePath = inside(root, path.join("build/style_profiles", `${scaffold.styleProfile}.json`));
  let allowedTreatments = [];
  try { allowedTreatments = readJson(stylePath).motionGrammar?.treatments || []; } catch {}
  for (const beat of beats) {
    const treatment = byId.get(beat.id)?.treatment?.motionTreatment;
    if (treatment && !allowedTreatments.includes(treatment)) conflicts.push({type: "treatment-not-channel-approved", beatId: beat.id, treatment, allowedTreatments});
  }
  const findings = Array.isArray(priorReview?.findings) ? priorReview.findings : [];
  const resolves = new Set(Array.isArray(intent?.resolvesFindingIds) ? intent.resolvesFindingIds : []);
  for (const finding of findings) if (!resolves.has(finding.id)) conflicts.push({type: "review-finding-unresolved", findingId: finding.id, beatId: finding.beatId, requiredChange: finding.requiredChange});
  return conflicts;
}

export function bindStoryboardIntent({intent, scaffold, census, editorialScaffold, priorReview, root = ROOT} = {}) {
  const conflicts = storyboardConflict(intent, scaffold, census, root, priorReview);
  if (conflicts.length) return {ok: false, errorClass: "creative-binding-conflict", conflicts};
  const storyboard = structuredClone(scaffold);
  const byId = new Map(intent.beats.map(row => [row.beatId, row]));
  for (const beat of storyboard.beats) {
    const row = byId.get(beat.id);
    beat.visual_intent = row.intent;
    beat.creativeIntent = {treatment: row.treatment || null, mediaPreference: row.mediaPreference || [], timingNote: row.timingNote, beatThemTreatment: row.beatThemTreatment, variationNote: row.variationNote, rationale: row.rationale};
    if (row.treatment?.motionTreatment) {
      beat.media.motionTreatment = row.treatment.motionTreatment;
      beat.media.motionRationale = `${row.rationale} ${row.timingNote}`.trim();
    }
    if (row.heroMoment) {
      beat.heroMoment = {type: beat.media?.sourceType === "designed-scene" ? "full-takeover" : "evidence-reveal", rationale: row.rationale};
    } else beat.heroMoment = false;
  }
  for (const decision of storyboard.pacingPlan?.beatDecisions || []) {
    const row = byId.get(decision.beatId);
    if (row) decision.rationale = `${row.timingNote} ${row.rationale}`.trim();
  }
  if (intent.editorialScenes !== undefined) storyboard.editorialScenes = intent.editorialScenes;
  const revisionSummary = String(intent.summary || "Creative storyboard intent bound to the exact deterministic media census.").trim();
  if (revisionSummary.length < 30) return {ok: false, errorClass: "creative-binding-conflict", conflicts: [{type: "revision-summary-too-thin"}]};
  const editorialRequired = Array.isArray(editorialScaffold?.globalSlots) && editorialScaffold.globalSlots.some(row => row.required)
    || Array.isArray(editorialScaffold?.items) && editorialScaffold.items.some(row => row.required);
  if (editorialRequired && !Array.isArray(storyboard.editorialScenes)) return {ok: false, errorClass: "creative-binding-conflict", conflicts: [{type: "editorial-scaffold-unbound"}]};
  return {ok: true, revision: {revisionSummary, resolvesFindingIds: intent.resolvesFindingIds || [], skillsInvoked: ["hyperframes-core", "hyperframes-creative"], storyboard}, intent};
}

function promptFor(task, inputs, repairFeedback = null) {
  const documents = inputs.map(row => `--- INPUT ${row.path} sha256=${row.sha256} ---\n${row.content}\n--- END INPUT ---`).join("\n\n");
  const common = `You are Claude Opus 5.5 acting only as the creative author for stage ${task.stage}, episode ${task.episode}. Luna/Codex or deterministic code will implement your decisions. Do not edit source files or invent evidence.\n\nWORK ORDER: ${task.purpose}\n${task.artifactContract?.instruction || ""}\n\nCONSTRAINTS:\n${(task.artifactContract?.constraints || []).join("\n") || "Use only supplied inputs; keep exact source, rights, timing, and media identity bindings."}\n\nBOUND INPUTS:\n${documents}`;
  const tailored = task.creativeAuthorTask === "creative-storyboard-intent-draft"
    ? `\n\nSTORYBOARD INTENT FORMAT: return only JSON {"schemaVersion":1,"episode":"${task.episode}","summary":"...","resolvesFindingIds":[],"beats":[{"beatId":"exact scaffold beat id","intent":"...","treatment":{"family":"...","motionTreatment":"profile-approved exact value or null"},"mediaPreference":["exact current census allocationId"],"timingNote":"pacing/hold rationale; never propose changed time boundaries","beatThemTreatment":"...","variationNote":"...","rationale":"...","heroMoment":true}],"editorialScenes":[]}. Cover every beat in this chunk exactly once. ${task.editorialAuthoring ? "Complete editorialScenes against every required field in the supplied editorial scaffold; keep its item ids/slot ids exact and support claims only from script/transcript evidence." : "Return editorialScenes as an empty array; the first chunk owns that separate editorial layer."} Select treatments that earn hero moments, beat-them turns, and visible variation while respecting the current channel standards and style profile; do not force identical beats into one treatment. Media preference is restricted to current census allocation IDs and may only name the allocation already bound to that beat. Preserve narration-locked times and every media binding. For prior findings resolve every id with a concrete change; if the clean review already passed, refuse to author another revision.`
    : task.creativeAuthorTask === "creative-media-plan-intent-draft"
      ? `\n\nMEDIA INTENT FORMAT: return only JSON {"schemaVersion":1,"episode":"${task.episode}","beats":[{"scriptBeatId":"exact canonical id","visualIntent":"...","mustShow":["..."],"mustAvoid":["..."],"evidenceIntent":"...","rationale":"..."}]}. Cover each canonical script beat exactly once. Do not invent source records, search results, providers, selection IDs, or timestamps.`
      : task.creativeAuthorTask === "creative-music-plan-draft"
        ? `\n\nMUSIC PLAN: return only a complete JSON plan accepted by build/tools/validate_music_plan.mjs, including schemaVersion, episode, skillsInvoked ["media-use","premium-video-production"], motifBible, sectionEmotionPlan, and cues[]. Honor the exact script/transcript section order and boundaries. Make sparse restrained choices; intentional silence is valid. Never invent source evidence or alter timeline boundaries.`
        : task.creativeAuthorTask === "creative-sfx-plan-draft"
          ? `\n\nSFX PLAN: return only a complete JSON plan accepted by build/tools/validate_sfx_plan.mjs with schemaVersion, episode, and cues[]. Prefer cues:[] unless the supplied evidence establishes an eligible exact cue. Never invent owned-library assets, rights, provider-miss evidence, timing, or volume.`
          : task.creativeAuthorTask === "creative-final-qa-verdict"
            ? `\n\nFINAL CREATIVE QA: return only JSON {"schemaVersion":1,"episode":"${task.episode}","verdict":"accept"|"reject","summary":"...","issues":[]}. Gemini frame QA is the pixel reviewer; judge whether the locked creative intent is coherently realized from its current bound evidence. Reject if the Gemini evidence is failed, stale, or incomplete. Do not rewrite storyboard.`
            : "\n\nReturn one JSON object only that satisfies the declared artifact contract.";
  const typedFeedback = repairFeedback || task.repairContext || null;
  const feedback = typedFeedback ? `\n\nTYPED BINDING/VALIDATION CONFLICT FEEDBACK (decide explicitly; do not ignore or silently replace intent):\n${JSON.stringify(typedFeedback)}` : "";
  return `${common}${tailored}${feedback}\n\nReturn strict JSON only. No markdown or prose outside JSON.`;
}

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, content, {flag: "wx"});
  fs.renameSync(temporary, file);
}

export async function executeCreativeTask({root = ROOT, task, runLlmTaskImpl = runLlmTask} = {}) {
  if (task?.model?.adapter !== "llm-client" || task?.model?.provider !== "claude-local" || task?.model?.model !== "claude-opus-5-5" || !task.creativeAuthorTask) {
    return {ok: false, classification: "routing-policy-violation", error: "creative authorship requires policy-pinned claude-local/claude-opus-5-5"};
  }
  const inputs = readBoundInputs(root, task);
  const creativeCallBudget = {taskName: task.creativeAuthorTask, maxCalls: task.creativeCallBudget?.maxCalls || task.model.maxCalls};
  const invoke = async (feedback, callTask = task, callInputs = inputs) => {
    const prompt = promptFor(callTask, callInputs, feedback);
    const response = await runLlmTaskImpl(root, callTask.creativeAuthorTask, {
      userText: prompt,
      jsonMode: true,
      episode: task.episode,
      requestedOutputTokens: task.model.maxOutputTokens,
      providerMaxOutputTokens: Math.ceil(Number(task.model.maxOutputTokens) * 1.5),
      creativeCallBudget,
    });
    if (!response?.text || response.authoredBy?.provider !== "claude-local" || response.authoredBy?.model !== "claude-opus-5-5") {
      const errorClass = response?.errorClass || "creative-author-unavailable";
      const retryable = response?.retryable === true || /network|provider|rate-limit|quota|timeout/i.test(errorClass);
      const classification = /credential|auth/i.test(errorClass) ? "credential-blocked" : retryable ? "provider-retryable" : errorClass === "creative-call-ceiling" ? "creative-call-ceiling" : /cli-missing|engine-not-ready/i.test(errorClass) ? "engine-not-ready" : "episode-repairable";
      return {ok: false, ...(retryable ? {status: "deferred-rate-limit", nextEligibleAt: response?.retryAfterAt || null, provider: "claude-local"} : {}), classification, error: response?.reason || `required creative route returned ${errorClass}; no fallback is permitted`, route: response?.routeProvenance || null};
    }
    try { return {ok: true, value: JSON.parse(response.text), response}; }
    catch (error) { return {ok: false, classification: "episode-repairable", error: `Opus creative response is not strict JSON: ${error.message}`}; }
  };

  let authored;
  if (task.creativeAuthorTask === "creative-storyboard-intent-draft") {
    const byPath = new Map(inputs.map(row => [row.path, row.content]));
    const scaffold = JSON.parse(byPath.get("build/storyboard/outer_supervisor_scaffold.json"));
    const census = JSON.parse(byPath.get("build/storyboard/media_census.json"));
    const editorialText = byPath.get("build/storyboard/outer_supervisor_editorial_scaffold.json");
    const priorReviewText = byPath.get("build/storyboard/outer_supervisor_review.json");
    const editorialScaffold = editorialText ? JSON.parse(editorialText) : null;
    const priorReview = priorReviewText ? JSON.parse(priorReviewText) : null;
    const beatChunks = [];
    for (let start = 0; start < scaffold.beats.length; start += 25) beatChunks.push(scaffold.beats.slice(start, start + 25));
    const chunkCalls = new Map();
    for (const [index, beatChunk] of beatChunks.entries()) {
      const response = await invoke(null, {...task, editorialAuthoring: index === 0}, chunkInputs(inputs, {beatChunk, allBeats: scaffold.beats, census, includeEditorial: index === 0}));
      if (!response.ok) return response;
      if (String(response.value.episode || "").toUpperCase() !== String(task.episode).toUpperCase() || !Array.isArray(response.value.beats)) return {ok: false, classification: "episode-repairable", error: `Opus storyboard chunk ${index + 1} has invalid episode/beats identity`};
      chunkCalls.set(index, {value: response.value, response: response.response});
    }
    const combine = () => {
      const rows = [...chunkCalls.values()];
      return {
        schemaVersion: 1,
        episode: task.episode,
        summary: rows.map(row => String(row.value.summary || "").trim()).filter(Boolean).join(" ").slice(0, 1800),
        resolvesFindingIds: [...new Set(rows.flatMap(row => Array.isArray(row.value.resolvesFindingIds) ? row.value.resolvesFindingIds : []))],
        beats: rows.flatMap(row => row.value.beats || []),
        editorialScenes: rows[0]?.value.editorialScenes || [],
      };
    };
    authored = combine();
    for (let round = 0; round < 2; round += 1) {
      const bound = bindStoryboardIntent({intent: authored, scaffold, census, editorialScaffold, priorReview, root});
      if (bound.ok) {
        authored.authoredBy = [...chunkCalls.values()].map(row => row.response.authoredBy);
        authored.authoringRoute = [...chunkCalls.values()].map(row => row.response.routeProvenance);
        authored.inputBindings = Object.fromEntries(inputs.map(row => [row.path, row.sha256]));
        const intentPath = inside(root, "build/storyboard/outer_supervisor_creative_intent.json");
        const revisionPath = inside(root, "build/storyboard/outer_supervisor_revision.json");
        writeAtomic(intentPath, `${JSON.stringify(authored, null, 2)}\n`);
        writeAtomic(revisionPath, `${JSON.stringify(bound.revision, null, 2)}\n`);
        return {ok: true, model: "claude-opus-5-5", selectedModels: authored.authoredBy, changedFiles: ["build/storyboard/outer_supervisor_creative_intent.json", "build/storyboard/outer_supervisor_revision.json"]};
      }
      if (round === 1) return {ok: false, classification: "episode-repairable", error: `typed creative binding conflicts remain after 2 bounded repair rounds: ${JSON.stringify(bound.conflicts)}`};
      const targeted = new Map();
      for (const conflict of bound.conflicts) {
        let index = conflict.beatId ? beatChunks.findIndex(chunk => chunk.some(beat => beat.id === conflict.beatId)) : -1;
        if (index < 0) index = 0;
        const rows = targeted.get(index) || [];
        rows.push(conflict);
        targeted.set(index, rows);
      }
      for (const [index, conflicts] of targeted) {
        const prior = chunkCalls.get(index), beatChunk = beatChunks[index];
        const response = await invoke({type: "creative-binding-conflict", conflicts, instruction: "Return corrected decisions for the named beats only; preserve valid decisions in other beats and never change their census media identity."}, {...task, editorialAuthoring: index === 0}, chunkInputs(inputs, {beatChunk, allBeats: scaffold.beats, census, index, includeEditorial: index === 0}));
        if (!response.ok) return response;
        const replacements = new Map((response.value.beats || []).map(row => [row.beatId, row]));
        prior.value.beats = (prior.value.beats || []).map(row => replacements.get(row.beatId) || row);
        if (index === 0 && Array.isArray(response.value.editorialScenes)) prior.value.editorialScenes = response.value.editorialScenes;
        prior.value.summary = response.value.summary || prior.value.summary;
        prior.value.resolvesFindingIds = response.value.resolvesFindingIds || prior.value.resolvesFindingIds;
        prior.response = response.response;
      }
      authored = combine();
    }
    return {ok: false, classification: "episode-repairable", error: "storyboard intent did not reach a bound state"};
  }

  const response = await invoke(null);
  if (!response.ok) return response;
  authored = response.value;
  if (String(authored.episode || "").toUpperCase() !== String(task.episode).toUpperCase()) return {ok: false, classification: "episode-repairable", error: "creative artifact episode identity mismatch"};
  authored.authoredBy = response.response.authoredBy;
  authored.authoringRoute = response.response.routeProvenance;
  authored.inputBindings = Object.fromEntries(inputs.map(row => [row.path, row.sha256]));
  if (task.allowedArtifacts.length !== 1) return {ok: false, classification: "engineering-repair-required", error: "generic creative bridge requires one declared artifact"};
  const artifact = inside(root, task.allowedArtifacts[0]);
  writeAtomic(artifact, `${JSON.stringify(authored, null, 2)}\n`);
  return {ok: true, model: response.response.authoredBy, selectedModels: [response.response.authoredBy], changedFiles: [norm(task.allowedArtifacts[0])]};
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2), value = flag => { const i = args.indexOf(flag); return i < 0 ? "" : args[i + 1]; };
  const taskFile = value("--task"), resultFile = value("--output");
  if (!taskFile || !resultFile) throw new Error("usage: creative_author_bridge.mjs --task <file> --output <file>");
  const task = readJson(taskFile);
  executeCreativeTask({root: ROOT, task}).then(result => writeAtomic(path.resolve(resultFile), `${JSON.stringify(result, null, 2)}\n`)).catch(error => {
    writeAtomic(path.resolve(resultFile), `${JSON.stringify({ok: false, classification: "engine-not-ready", error: error.message}, null, 2)}\n`);
  });
}
