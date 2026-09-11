import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { resolveQualificationPreflightContext } from "../build1_qualification_campaign.mjs";
import { isSyntheticArtifact, stampSynthetic } from "./fixture_episode.mjs";
import { loadEditorialContract, validateEditorialScenes, hasSubstance } from "./editorial_scenes.mjs";
import { readItemStructure, legacyItemNumbers } from "./item_structure.mjs";
import { build1QualificationFixtureReview } from "./build1_qualification_fixture_media_review.mjs";
import { SEMANTIC_FRAME_EXTRACTION_CONTRACT, semanticFrameExtractionIdentity } from "./semantic_frame_cache.mjs";

const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const norm = value => String(value || "").replaceAll("\\", "/");
const hashObject = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function build1QualificationContextForTask({ root = process.cwd(), env = process.env, task } = {}) {
  const anyIdentity = [
    env.BUILD1_QUALIFICATION_CAMPAIGN_ID,
    env.BUILD1_QUALIFICATION_EPISODE_ID,
    env.BUILD1_QUALIFICATION_CANONICAL_EPISODE,
  ].some(value => String(value || "").trim());
  if (!anyIdentity) return null;
  const context = resolveQualificationPreflightContext({ root, env });
  if (!context) return null;
  if (!task || task.episode !== context.canonicalEpisode || task.stage !== "S06") {
    throw new Error("Build-1 qualification reasoning task is outside the exact S06 fixture identity");
  }
  return context;
}

function fixtureBeats(root, episode) {
  const file = path.join(root, "scripts", episode, "beats.json");
  const doc = readJson(file);
  if (!isSyntheticArtifact(doc) || doc.syntheticEpisode !== episode || !Array.isArray(doc.beats) || !doc.beats.length) {
    throw new Error("Build-1 qualification S06 requires the exact synthetic fixture beat package");
  }
  return doc;
}

function queryProposal({ root, task }) {
  const beats = fixtureBeats(root, task.episode).beats;
  const doc = stampSynthetic({
    schemaVersion: 1,
    episode: task.episode,
    items: beats.map((beat, index) => ({
      id: beat.id,
      entity: "Build-1 qualification fixture",
      subject: String(beat.visualAnchors?.[0] || beat.narration || `fixture beat ${index + 1}`),
      query: String(beat.queryFamilies?.[0] || beat.visualAnchors?.[0] || beat.narration),
      evidenceIntent: "Exercise the canonical S06 research handoff for a synthetic qualification narrative; no real-world factual authority is claimed.",
      preferredSourceTypes: ["synthetic-fixture-scenario"],
      sourceUrls: [],
    })),
  }, {
    episode: task.episode,
    generator: "build1_qualification_fixture_reasoning.mjs",
    note: "deterministic S06 query package for the hermetic Build-1 qualification route; not real research evidence",
  });
  return [{ path: task.allowedArtifacts[0], content: `${JSON.stringify(doc, null, 2)}\n` }];
}

function scriptEvidenceProposal({ root, task }) {
  const original = fixtureBeats(root, task.episode);
  const sources = original.beats.map(beat => ({
    id: `fixture-${beat.id}`,
    url: `fixture://build1-qualification/${task.episode.toLowerCase()}/${encodeURIComponent(beat.id)}`,
    title: `Synthetic qualification scenario evidence for ${beat.id}`,
    accessedAt: new Date(0).toISOString(),
    evidenceAuthority: "synthetic-fixture-scenario-only",
    supports: [beat.id],
  }));
  const beats = stampSynthetic({
    ...original,
    beats: original.beats.map(beat => ({ ...beat, sourceIds: [`fixture-${beat.id}`] })),
  }, {
    episode: task.episode,
    generator: "build1_qualification_fixture_reasoning.mjs",
    note: "fixture-authored S06 beat package; source ids point only to synthetic scenario evidence",
  });
  const sourcesDoc = stampSynthetic({ schemaVersion: 1, episode: task.episode, sources }, {
    episode: task.episode,
    generator: "build1_qualification_fixture_reasoning.mjs",
    note: "synthetic scenario evidence only; fixture:// records are never real-world citations",
  });
  const pronunciations = stampSynthetic({ schemaVersion: 1, episode: task.episode, entries: [] }, {
    episode: task.episode,
    generator: "build1_qualification_fixture_reasoning.mjs",
    note: "deterministic empty pronunciation set for the synthetic qualification narration",
  });
  const docs = new Map([
    [`scripts/${task.episode}/beats.json`, beats],
    [`scripts/${task.episode}/sources.json`, sourcesDoc],
    [`scripts/${task.episode}/pronunciations.json`, pronunciations],
  ]);
  return task.allowedArtifacts.map(rel => {
    const normalized = norm(rel);
    const doc = docs.get(normalized);
    if (!doc) throw new Error(`Build-1 qualification S06 requested undeclared fixture artifact ${normalized}`);
    return { path: normalized, content: `${JSON.stringify(doc, null, 2)}\n` };
  });
}

function qualificationS19ContextForTask({root = process.cwd(), env = process.env, task} = {}) {
  const anyIdentity = [
    env.BUILD1_QUALIFICATION_CAMPAIGN_ID,
    env.BUILD1_QUALIFICATION_EPISODE_ID,
    env.BUILD1_QUALIFICATION_CANONICAL_EPISODE,
  ].some(value => String(value || "").trim());
  if (!anyIdentity) return null;
  const context = resolveQualificationPreflightContext({root, env});
  if (!context) return null;
  if (!task || task.episode !== context.canonicalEpisode || task.stage !== "S19" || task.workflowStep !== "author-music-plan") {
    throw new Error("Build-1 qualification reasoning task is outside the exact S19 fixture identity");
  }
  const censusRel = "build/storyboard/media_census.json";
  const evidence = (task.inputEvidence || []).find(row => norm(row?.path) === censusRel);
  const censusFile = path.join(root, censusRel);
  const currentSha = fs.existsSync(censusFile) && fs.statSync(censusFile).isFile()
    ? crypto.createHash("sha256").update(fs.readFileSync(censusFile)).digest("hex")
    : null;
  if (!evidence || evidence.exists !== true || !/^[a-f0-9]{64}$/i.test(String(evidence.sha256 || "")) || evidence.sha256 !== currentSha) {
    throw new Error("Build-1 qualification S19 requires exact current S18 census input-evidence binding");
  }
  return context;
}

function musicPlanProposal({ root, task }) {
  const censusFile = path.join(root, "build", "storyboard", "media_census.json");
  const census = readJson(censusFile);
  if (census.schemaVersion !== 3 || census.status !== "ready" || census.episode !== task.episode || !(Number(census.durationSec) > 0)) {
    throw new Error("Build-1 qualification S19 requires the exact ready S18 media census");
  }
  const beats = fixtureBeats(root, task.episode).beats;
  const artifacts = Array.isArray(task.allowedArtifacts) ? task.allowedArtifacts.map(norm) : [];
  if (artifacts.length !== 1 || artifacts[0] !== "build/music_plan.json") {
    throw new Error("Build-1 qualification S19 may author only build/music_plan.json");
  }
  const doc = stampSynthetic({
    episode: task.episode,
    skillsInvoked: ["media-use", "premium-video-production"],
    motifBible: {
      primaryMotif: "Intentional silence preserves neutral documentary space for the hermetic qualification.",
      palette: ["intentional silence", "narration-only fixture"],
    },
    cues: [{
      id: "qualification-intentional-silence",
      mode: "silence",
      beatIds: beats.map(beat => beat.id),
      startSec: 0,
      endSec: Number(census.durationSec),
      narrativeFunction: "Exercise the complete S19 music contract without introducing synthetic or external score audio.",
      emotionalArc: "deliberately neutral and unscored throughout the qualification fixture",
      intensity: {start: 0, peak: 0, end: 0},
      motifId: "qualification-silence",
      continuityGroup: "qualification-silence",
      transitionIn: "intentional silence from picture start",
      transitionOut: "intentional silence through picture end",
      narrationDensity: "high",
      reason: "Intentional silence keeps the hermetic Build-1 qualification provider-free while exercising S19 plan, attestation, and apply contracts.",
    }],
  }, {
    episode: task.episode,
    generator: "build1_qualification_fixture_reasoning.mjs",
    note: "deterministic S19 intentional-silence plan for the no-egress Build-1 qualification only",
  });
  return [{ path: artifacts[0], content: `${JSON.stringify(doc, null, 2)}\n` }];
}

function qualificationS20ContextForTask({root = process.cwd(), env = process.env, task} = {}) {
  const anyIdentity = [
    env.BUILD1_QUALIFICATION_CAMPAIGN_ID,
    env.BUILD1_QUALIFICATION_EPISODE_ID,
    env.BUILD1_QUALIFICATION_CANONICAL_EPISODE,
  ].some(value => String(value || "").trim());
  if (!anyIdentity) return null;
  const context = resolveQualificationPreflightContext({root, env});
  if (!context) return null;
  if (!task || task.episode !== context.canonicalEpisode || task.stage !== "S20" || task.workflowStep !== "author-generated-sfx-plan-if-needed") {
    throw new Error("Build-1 qualification reasoning task is outside the exact S20 fixture identity");
  }
  const artifacts = Array.isArray(task.allowedArtifacts) ? task.allowedArtifacts.map(norm) : [];
  if (artifacts.length !== 1 || artifacts[0] !== "build/sfx_generation_plan.json") {
    throw new Error("Build-1 qualification S20 may author only build/sfx_generation_plan.json");
  }
  const expectedInputs = [
    `scripts/${task.episode}/beats.json`,
    `videos/${task.episode}/build/transcript/audio.json`,
    "build/storyboard/media_census.json",
    "assets/history/_review/review_attestation.json",
    "production/OWNED_SFX_LIBRARY.json",
    "build/music_plan.json",
  ];
  const evidence = Array.isArray(task.inputEvidence) ? task.inputEvidence : [];
  if (evidence.length !== expectedInputs.length) {
    throw new Error("Build-1 qualification S20 requires exact current S20 input-evidence binding");
  }
  for (const relative of expectedInputs) {
    const row = evidence.find(item => norm(item?.path) === relative);
    const file = path.join(root, relative);
    const currentSha = fs.existsSync(file) && fs.statSync(file).isFile()
      ? crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")
      : null;
    if (!row || row.exists !== true || !/^[a-f0-9]{64}$/i.test(String(row.sha256 || "")) || row.sha256 !== currentSha) {
      throw new Error("Build-1 qualification S20 requires exact current S20 input-evidence binding");
    }
  }
  return context;
}

function sfxPlanProposal({ task }) {
  const artifacts = Array.isArray(task.allowedArtifacts) ? task.allowedArtifacts.map(norm) : [];
  if (artifacts.length !== 1 || artifacts[0] !== "build/sfx_generation_plan.json") {
    throw new Error("Build-1 qualification S20 may author only build/sfx_generation_plan.json");
  }
  const doc = stampSynthetic({
    episode: task.episode,
    cues: [],
  }, {
    episode: task.episode,
    generator: "build1_qualification_fixture_reasoning.mjs",
    note: "deterministic S20 zero-generation SFX plan for the no-egress Build-1 qualification only",
  });
  return [{ path: artifacts[0], content: `${JSON.stringify(doc, null, 2)}\n` }];
}

function qualificationS17ContextForTask({root = process.cwd(), env = process.env, task} = {}) {
  const anyIdentity = [
    env.BUILD1_QUALIFICATION_CAMPAIGN_ID,
    env.BUILD1_QUALIFICATION_EPISODE_ID,
    env.BUILD1_QUALIFICATION_CANONICAL_EPISODE,
  ].some(value => String(value || "").trim());
  if (!anyIdentity) return null;
  const context = resolveQualificationPreflightContext({root, env});
  if (!context) return null;
  if (!task || task.episode !== context.canonicalEpisode || task.stage !== "S17" || task.workflowStep !== "author-generated-residual-prompts") {
    throw new Error("Build-1 qualification reasoning task is outside the exact S17 fixture identity");
  }
  const artifacts = Array.isArray(task.allowedArtifacts) ? task.allowedArtifacts.map(norm) : [];
  if (artifacts.length !== 1 || artifacts[0] !== "build/generated_residual_plan.json") {
    throw new Error("Build-1 qualification S17 may author only build/generated_residual_plan.json");
  }
  const expectedInputs = [
    "assets/history/history_manifest.json",
    "assets/history/_review/review_attestation.json",
  ];
  const evidence = Array.isArray(task.inputEvidence) ? task.inputEvidence : [];
  if (evidence.length !== expectedInputs.length) throw new Error("Build-1 qualification S17 requires exact current S17 input-evidence binding");
  for (const relative of expectedInputs) {
    const row = evidence.find(item => norm(item?.path) === relative);
    const file = path.join(root, relative);
    const currentSha = fs.existsSync(file) && fs.statSync(file).isFile() ? sha256File(file) : null;
    if (!row || row.exists !== true || !/^[a-f0-9]{64}$/i.test(String(row.sha256 || "")) || row.sha256 !== currentSha) {
      throw new Error("Build-1 qualification S17 requires exact current S17 input-evidence binding");
    }
  }
  const planFile = path.join(root, "build", "media_plan.json");
  const attestationFile = path.join(root, "assets", "history", "_review", "terminal_miss_attestation.json");
  if (!fs.existsSync(planFile) || !fs.existsSync(attestationFile)) throw new Error("Build-1 qualification S17 requires the current media plan and terminal-miss attestation");
  const plan = readJson(planFile), attestation = readJson(attestationFile);
  if (plan.schemaVersion !== 3 || plan.episode !== task.episode || !Array.isArray(plan.items)) throw new Error("Build-1 qualification S17 media plan is malformed or stale");
  if (attestation.schemaVersion !== 1 || attestation.episode !== task.episode || !Array.isArray(attestation.terminalMisses) || !attestation.terminalMisses.length) throw new Error("Build-1 qualification S17 terminal-miss attestation is malformed or empty");
  const historyFile = path.join(root, "assets", "history", "history_manifest.json"), reviewFile = path.join(root, "assets", "history", "_review", "review_attestation.json");
  if (attestation.planSha256 !== sha256File(planFile) || attestation.bindings?.["assets/history/history_manifest.json"] !== sha256File(historyFile) || attestation.bindings?.["assets/history/_review/review_attestation.json"] !== sha256File(reviewFile)) {
    throw new Error("Build-1 qualification S17 terminal-miss attestation is not bound to the exact current plan and S15 inputs");
  }
  const identity = miss => [miss?.name, miss?.allocationId, miss?.beatId].map(value => String(value || "").trim());
  const misses = attestation.terminalMisses.map(identity);
  if (misses.some(row => row.some(value => !value)) || new Set(misses.map(row => row.join("\u0000"))).size !== misses.length) throw new Error("Build-1 qualification S17 terminal-miss attestation has missing or duplicate identities");
  const generated = plan.items.filter(item => item?.outcome === "generated-selected");
  if (generated.length !== misses.length) throw new Error("Build-1 qualification S17 generated-selected plan rows do not exactly cover terminal misses");
  for (const miss of attestation.terminalMisses) {
    const [name, allocationId, beatId] = identity(miss);
    const row = generated.find(item => item.name === name && item.allocationId === allocationId && item.beatId === beatId);
    if (!row || row.mediaType !== "image" || row.manifestName !== beatId) throw new Error(`Build-1 qualification S17 generated terminal ${name} is not exactly bound to the current illustrative image allocation`);
    if (!Array.isArray(row.mustShow) || !row.mustShow.length) throw new Error(`Build-1 qualification S17 generated terminal ${name} has no declared mustShow contract`);
  }
  return context;
}

function generatedResidualPlanProposal({root, task}) {
  const planFile = path.join(root, "build", "media_plan.json"), attestationFile = path.join(root, "assets", "history", "_review", "terminal_miss_attestation.json");
  const plan = readJson(planFile), attestation = readJson(attestationFile);
  const identity = miss => [String(miss?.name || "").trim(), String(miss?.allocationId || "").trim(), String(miss?.beatId || "").trim()];
  const rowFor = miss => {
    const [name, allocationId, beatId] = identity(miss);
    return plan.items.find(item => item?.outcome === "generated-selected" && item.name === name && item.allocationId === allocationId && item.beatId === beatId);
  };
  const residuals = attestation.terminalMisses.map(miss => {
    const item = rowFor(miss);
    if (!item) throw new Error(`Build-1 qualification S17 cannot materialize a residual outside the exact terminal-miss plan: ${miss.name}`);
    const mustShow = item.mustShow.map(value => String(value).trim()).filter(Boolean);
    const mustAvoid = Array.isArray(item.mustAvoid) ? item.mustAvoid.map(value => String(value).trim()).filter(Boolean) : [];
    const visualIntent = String(item.visualIntent || item.visual_intent || item.intendedUse || item.narrativeContext || "the declared contextual visual").replace(/\s+/g, " ").trim();
    const prompt = `Create a clearly designed explanatory still for the synthetic Build-1 qualification residual ${item.beatId}. Depict only this declared contextual visual intent: ${visualIntent}. Show these declared visual elements as readable labels or simple abstract shapes: ${mustShow.join("; ")}. Keep the composition neutral and fixture-labeled, with no real brand, product, person, place, date, event, archival source, citation, or factual claim. Print an explicit SYNTHETIC QUALIFICATION and NOT REAL-WORLD EVIDENCE boundary on the image.`;
    return {
      episode: task.episode,
      name: item.name,
      allocationId: item.allocationId,
      beatId: item.beatId,
      manifestName: item.manifestName || item.beatId,
      intendedUse: String(item.intendedUse || visualIntent).trim(),
      narrativeContext: String(item.narrativeContext || "synthetic qualification context").trim(),
      visualIntent,
      evidenceIntent: String(item.evidenceIntent || "Illustrative contextual treatment only; no factual source evidence is claimed.").trim(),
      mustShow,
      mustAvoid,
      prompt,
      factualConstraints: [
        "Synthetic Build-1 qualification fixture only; this image is not production evidence.",
        "Do not depict or imply a real brand, product, person, place, date, event, archival source, citation, or factual claim.",
        "The visible qualification boundary must remain explicit and readable at 1080p.",
      ],
      sourceNotes: [
        `Exact terminal-miss attestation: assets/history/_review/terminal_miss_attestation.json (${sha256File(attestationFile)}).`,
        `Exact current media plan: build/media_plan.json (${sha256File(planFile)}), allocation ${item.allocationId}.`,
        "All source evidence is synthetic qualification material; no external provider or live media source is consulted.",
      ],
      priorMissEvidence: [
        `Terminal miss ${item.name} was independently attested after the bounded source/review frontier was exhausted.`,
        `The current plan classifies ${item.name} as generated-selected on its generated-last fallback rung.`,
        `Terminal miss attestation identity is ${item.name} / ${item.allocationId} / ${item.beatId}.`,
      ],
    };
  });
  const doc = stampSynthetic({
    schemaVersion: 1,
    episode: task.episode,
    planSource: "build/media_plan.json",
    planSha256: sha256File(planFile),
    terminalMissAttestation: "assets/history/_review/terminal_miss_attestation.json",
    terminalMissAttestationSha256: sha256File(attestationFile),
    inputBindings: {
      "assets/history/history_manifest.json": sha256File(path.join(root, "assets", "history", "history_manifest.json")),
      "assets/history/_review/review_attestation.json": sha256File(path.join(root, "assets", "history", "_review", "review_attestation.json")),
    },
    preparedBy: "build1-qualification-fixture",
    preparedAt: new Date().toISOString(),
    residuals,
  }, {
    episode: task.episode,
    generator: "build1_qualification_fixture_reasoning.mjs",
    note: "deterministic S17 residual prompt package for the no-egress Build-1 qualification only; it cannot stand in for production editorial judgment",
  });
  return [{path: "build/generated_residual_plan.json", content: `${JSON.stringify(doc, null, 2)}\n`}];
}

function qualificationS21ContextForTask({root = process.cwd(), env = process.env, task} = {}) {
  const anyIdentity = [
    env.BUILD1_QUALIFICATION_CAMPAIGN_ID,
    env.BUILD1_QUALIFICATION_EPISODE_ID,
    env.BUILD1_QUALIFICATION_CANONICAL_EPISODE,
  ].some(value => String(value || "").trim());
  if (!anyIdentity) return null;
  const context = resolveQualificationPreflightContext({root, env});
  if (!context) return null;
  if (!task || task.episode !== context.canonicalEpisode || task.stage !== "S21" || task.workflowStep !== "author-storyboard-revision") {
    throw new Error("Build-1 qualification reasoning task is outside the exact S21 fixture identity");
  }
  const artifacts = Array.isArray(task.allowedArtifacts) ? task.allowedArtifacts.map(norm) : [];
  if (artifacts.length !== 1 || artifacts[0] !== "build/storyboard/outer_supervisor_revision.json") {
    throw new Error("Build-1 qualification S21 may author only build/storyboard/outer_supervisor_revision.json");
  }
  const expectedInputs = [
    "build/storyboard/outer_supervisor_scaffold.json",
    "build/storyboard/outer_supervisor_editorial_scaffold.json",
    "build/storyboard/outer_supervisor_revision.json",
    "build/storyboard/outer_supervisor_review.json",
    "build/storyboard/media_census.json",
    "build/media_plan.json",
    "assets/history/history_manifest.json",
    "assets/audio/music/music_manifest.json",
    "assets/audio/sfx/generated_sfx_manifest.json",
    `scripts/${task.episode}/beats.json`,
    `videos/${task.episode}/build/transcript/audio.json`,
    "build/intelligence/channel_profile.json",
    "production/CHANNEL_PROFILE.md",
    "production/AUDIENCE_STYLE.md",
    "production/BRAND_SYSTEM.md",
    "production/FORMAT_DNA.json",
    "build/config/storyboard_intelligence.json",
  ];
  const evidence = Array.isArray(task.inputEvidence) ? task.inputEvidence : [];
  if (evidence.length !== expectedInputs.length) {
    throw new Error("Build-1 qualification S21 requires exact current S21 input-evidence binding");
  }
  for (const relative of expectedInputs) {
    const row = evidence.find(item => norm(item?.path) === relative);
    const file = path.join(root, relative);
    const exists = fs.existsSync(file);
    const currentSha = exists && fs.statSync(file).isFile()
      ? crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")
      : exists
        ? crypto.createHash("sha256").update(JSON.stringify(fs.readdirSync(file).sort())).digest("hex")
        : null;
    if (!row || row.exists !== exists || (exists && (!/^[a-f0-9]{64}$/i.test(String(row.sha256 || "")) || row.sha256 !== currentSha)) || (!exists && row.sha256 !== null)) {
      throw new Error("Build-1 qualification S21 requires exact current S21 input-evidence binding");
    }
  }
  const priorRevision = path.join(root, "build", "storyboard", "outer_supervisor_revision.json");
  const priorReview = path.join(root, "build", "storyboard", "outer_supervisor_review.json");
  if (fs.existsSync(priorRevision) || fs.existsSync(priorReview)) {
    throw new Error("Build-1 qualification S21 hermetic fixture supports only the first storyboard revision; repair revisions require real reviewed findings");
  }
  return context;
}

export function qualificationFixtureGlobalPlacements({duration, beats = [], scriptBeats = [], slotSpecs = [], itemCount = null} = {}) {
  const total = Number(duration);
  if (!Number.isFinite(total) || total <= 0) throw new Error("Build-1 qualification S21 global placement requires a positive episode duration");
  const specs = Array.isArray(slotSpecs) ? slotSpecs : [];
  if (!specs.length) return [];

  // Qualification storyboard media can truthfully cover the entire narration with no gaps.  That
  // does not make every global card illegal: gen.mjs owns the renderer's lane/overlay decisions,
  // while S21 owns only editorial copy and WHEN each semantic card belongs.  The qualification
  // fixture therefore schedules against the three script-owned semantic phases that every reserved
  // campaign row carries (hook, recap, outro), rather than inventing a second rendering model here.
  // In particular, recap beats are evidence/carry narration, not an item-rendering lane, and the
  // outro evidence renderer explicitly yields to SPECIAL.summary.  This keeps the existing render
  // overlap gate authoritative: if the real generator still produces an illegal overlap, S23/S24
  // will fail instead of this fixture pre-emptively declaring every media second globally occupied.
  const scriptRoleById = new Map((Array.isArray(scriptBeats) ? scriptBeats : []).map(beat => [
    String(beat?.id || "").trim(),
    String(beat?.role || "").trim(),
  ]).filter(([id]) => id));
  const rows = (Array.isArray(beats) ? beats : []).map(beat => {
    const scriptBeatId = String(beat?.scriptBeatId || "").trim();
    return {
      id: String(beat?.id || ""),
      scriptBeatId,
      scriptRole: scriptRoleById.get(scriptBeatId) || "",
      start: Number(beat?.timelineStartSec),
      end: Number(beat?.timelineEndSec),
    };
  }).filter(row => Number.isFinite(row.start) && Number.isFinite(row.end) && row.end > row.start && row.start >= 0 && row.end <= total + 1e-6);
  const phase = (scriptBeatId, label) => {
    const matches = rows.filter(row => row.scriptBeatId === scriptBeatId).sort((a, b) => a.start - b.start || a.end - b.end);
    if (!matches.length) throw new Error(`Build-1 qualification S21 semantic ${label} phase is missing from the exact scaffold`);
    for (let index = 1; index < matches.length; index += 1) {
      if (Math.abs(matches[index].start - matches[index - 1].end) > 1e-6) {
        throw new Error(`Build-1 qualification S21 semantic ${label} phase is not contiguous in the exact scaffold`);
      }
    }
    return {start: matches[0].start, end: matches.at(-1).end};
  };
  const hook = phase("hook", "hook"), recap = phase("recap", "recap"), close = phase("outro", "outro");
  if (!(hook.start < hook.end && hook.end <= recap.start && recap.start < recap.end && recap.end <= close.start && close.start < close.end && close.end <= total + 1e-6)) {
    throw new Error("Build-1 qualification S21 semantic hook/recap/outro phase order is invalid for deterministic global placement");
  }
  const postHookRows = rows
    .filter(row => row.start >= hook.end - 1e-6 && row.end <= recap.start + 1e-6 && row.scriptBeatId && !["hook", "recap", "outro"].includes(row.scriptBeatId))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const postHookPhaseIds = [...new Set(postHookRows.map(row => row.scriptBeatId))];
  const postHookPhases = postHookPhaseIds.map(scriptBeatId => ({
    scriptBeatId,
    scriptRole: scriptRoleById.get(scriptBeatId) || "",
    ...phase(scriptBeatId, `post-hook ${scriptBeatId}`),
  }));
  const firstPostHook = postHookPhases[0] || null;

  const specBySlot = new Map();
  for (const [index, spec] of specs.entries()) {
    const slot = String(spec?.slot || "").trim();
    if (!slot || specBySlot.has(slot)) throw new Error(`Build-1 qualification S21 global slot identity is missing or duplicated at index ${index}`);
    const placementKeys = Array.isArray(spec?.placement) ? spec.placement : [];
    if (!placementKeys.includes("start") || (!placementKeys.includes("end") && !placementKeys.includes("dur"))) {
      throw new Error(`Build-1 qualification S21 cannot safely fixture global slot ${slot}: placement must contain start plus end or dur`);
    }
    specBySlot.set(slot, spec);
  }
  const requiredSlots = ["title", "hookStat", "promises", "commentQ", "midLikeCTA", "summary", "disclaimer", "prescription", "poll2", "outro", "recapWindow"];
  const unknownSlots = [...specBySlot.keys()].filter(slot => !requiredSlots.includes(slot));
  if (unknownSlots.length) {
    throw new Error(`Build-1 qualification S21 cannot safely fixture unknown required global slot(s): ${unknownSlots.join(", ")}`);
  }

  const MAX_WINDOW_SEC = 0.25;
  // gen.mjs quantizes authored timing to 25fps.  Keep a gap wider than one 40ms frame so two
  // distinct same-lane qualification cards cannot become overlapping after independent rounding.
  const GAP_SEC = 0.05;
  const MIN_WINDOW_SEC = 0.12;
  const placements = new Map();
  const round = value => Number(value.toFixed(3));
  const putWindow = (slot, start, end) => {
    const boundedStart = round(start), boundedEnd = round(end);
    if (!Number.isFinite(boundedStart) || !Number.isFinite(boundedEnd) || boundedStart < 0 || boundedEnd > total + 1e-6 || boundedEnd <= boundedStart) {
      throw new Error(`Build-1 qualification S21 semantic placement for ${slot} is outside the exact episode timeline`);
    }
    placements.set(slot, {start: boundedStart, end: boundedEnd});
  };
  const pack = (phaseBounds, slots, {reserveStart = 0, windowSecBySlot = {}} = {}) => {
    if (!slots.length) return;
    const first = phaseBounds.start + reserveStart;
    const gapBudget = Math.max(0, slots.length - 1) * GAP_SEC;
    const fixedWindowBudget = slots.reduce((sum, slot) => sum + (Number(windowSecBySlot?.[slot]) || 0), 0);
    const flexibleSlots = slots.filter(slot => !(Number(windowSecBySlot?.[slot]) > 0));
    const availableForFlexibleWindows = phaseBounds.end - first - gapBudget - fixedWindowBudget;
    const flexibleWindowSec = flexibleSlots.length
      ? Math.min(MAX_WINDOW_SEC, availableForFlexibleWindows / flexibleSlots.length)
      : 0;
    if (flexibleSlots.length && (!Number.isFinite(flexibleWindowSec) || flexibleWindowSec < MIN_WINDOW_SEC)) {
      throw new Error(`Build-1 qualification S21 semantic phase has insufficient deterministic space for ${slots.join(", ")}`);
    }
    let cursor = first;
    for (const slot of slots) {
      const windowSec = Number(windowSecBySlot?.[slot]) > 0 ? Number(windowSecBySlot[slot]) : flexibleWindowSec;
      if (!Number.isFinite(windowSec) || windowSec < MIN_WINDOW_SEC || cursor + windowSec > phaseBounds.end + 1e-6) {
        throw new Error(`Build-1 qualification S21 semantic placement for ${slot} cannot satisfy its required deterministic window inside the semantic phase`);
      }
      putWindow(slot, cursor, cursor + windowSec);
      cursor += windowSec + GAP_SEC;
    }
  };

  // The hook carries the three opening global cards.  The middle recap narration is the first
  // semantic interval after all structural item beats, so it owns the two interlude cards that
  // would otherwise collide with item takeovers.  Closing cards begin only after a positive slice
  // of real outro evidence has been left visible.
  // gen.mjs quantizes these authored starts to 25fps, and audit_layout.mjs reserves the first
  // 0.40s of every chapter for the head brand wash.  The title is a full-frame opening card, but
  // hookStat is not exempt from that keep-out.  Reserving 0.10s here moves the second packed
  // window from authored 0.30s -> 0.40s (and therefore 0.32s -> 0.40s after 25fps quantization)
  // without changing the renderer, the keep-out threshold, or any production placement policy.
  const HEAD_BRAND_WASH_RESERVE_SEC = 0.10;
  // gen.mjs gives the title host a 0.5s fade-in and a 0.5s fade-out. A shorter authored
  // window makes those lifecycle tweens overlap; audit_visual then samples the midpoint while
  // the entire full-frame title card is still partially transparent. Keep the qualification
  // fixture's title window at least one full fade-in+fade-out span so the midpoint represents
  // the declared title background rather than the underlying hook media. This is qualification
  // placement only; renderer timing and visual-QA thresholds remain unchanged.
  const TITLE_OPAQUE_MIDPOINT_WINDOW_SEC = 1.00;
  // The fixture's source-authored hookStat copy is 56 visible characters. audit_readability.mjs
  // therefore requires 5.9s, with its existing 0.5s quantization tolerance allowing a 5.4s
  // rendered window. Keep this qualification-only duration explicit and regression-bound; do not
  // alter the readability constants or production timing policy to make the fixture pass.
  const HOOKSTAT_READABLE_WINDOW_SEC = 5.40;
  // promises/open loops are also readable. The exact qualification copy requires 6.8s, so the
  // unchanged readability tolerance requires at least a 6.3s rendered window. Use 6.32s authored
  // so gen.mjs 25fps quantization cannot round the boundary down to 6.28s. Two readable cards cannot
  // both fit inside the real 7.65s hook phase. In the reserved qualification script contract an
  // `item` phase begins the branded item takeover, while its following `item-detail` phase carries
  // the same item's evidence after that takeover. Prefer the earliest item-detail phase with enough
  // semantic capacity so the authored promises card cannot overlap the takeover. If script-role
  // authority is absent, retain the earlier first-post-hook fallback for generic unit scaffolds.
  const PROMISES_READABLE_WINDOW_SEC = 6.32;
  const firstReadableItemDetail = postHookPhases.find(row => row.scriptRole === "item-detail" &&
    row.end - row.start >= PROMISES_READABLE_WINDOW_SEC - 1e-6) || null;
  const hasItemDetailRoleAuthority = [...scriptRoleById.values()].some(role => role === "item-detail");
  if (specBySlot.has("promises") && hasItemDetailRoleAuthority && !firstReadableItemDetail) {
    throw new Error("Build-1 qualification S21 authoritative item-detail phases have insufficient readable capacity for promises");
  }
  const promisesPhase = firstReadableItemDetail || (!hasItemDetailRoleAuthority ? firstPostHook : null);
  const promisesCanUsePostHook = specBySlot.has("promises") && promisesPhase &&
    promisesPhase.start >= hook.end - 1e-6 && promisesPhase.end <= recap.start + 1e-6 &&
    promisesPhase.end - promisesPhase.start >= PROMISES_READABLE_WINDOW_SEC - 1e-6;
  const hookSlots = ["title", "hookStat", ...(promisesCanUsePostHook ? [] : ["promises"])].filter(slot => specBySlot.has(slot));
  const hookGapBudget = Math.max(0, hookSlots.length - 1) * GAP_SEC;
  const titleWindowBudget = hookSlots.includes("title") ? TITLE_OPAQUE_MIDPOINT_WINDOW_SEC : 0;
  const otherHookSlots = hookSlots.filter(slot => slot !== "hookStat" && slot !== "title").length;
  const hookReadableWindowFits = hookSlots.includes("hookStat") &&
    hook.end - (hook.start + HEAD_BRAND_WASH_RESERVE_SEC) - hookGapBudget >=
      HOOKSTAT_READABLE_WINDOW_SEC + titleWindowBudget + otherHookSlots * MIN_WINDOW_SEC;
  pack(hook, hookSlots, {
    reserveStart: HEAD_BRAND_WASH_RESERVE_SEC,
    windowSecBySlot: {
      ...(hookSlots.includes("title") ? {title: TITLE_OPAQUE_MIDPOINT_WINDOW_SEC} : {}),
      ...(hookReadableWindowFits ? {hookStat: HOOKSTAT_READABLE_WINDOW_SEC} : {}),
    },
  });
  if (promisesCanUsePostHook) {
    putWindow("promises", promisesPhase.start, promisesPhase.start + PROMISES_READABLE_WINDOW_SEC);
  }
  const recapInterludeSlots = ["commentQ", "midLikeCTA"].filter(slot => specBySlot.has(slot));
  // Preserve the flexible placement as the preferred authored position, then lengthen only the
  // qualification hosts whose unchanged renderer lifecycles need an opaque visual-QA midpoint.
  // midLikeCTA uses life(0.4,0.4); 0.92s leaves a 0.12s (three 25fps frames) fully-opaque plateau.
  // When a compact synthetic recap cannot retain the preferred CTA start plus both required hosts,
  // move that CTA earlier inside the same recap phase rather than widening the phase or a gate.
  const MIDLIKECTA_OPAQUE_MIDPOINT_WINDOW_SEC = 0.92;
  const COMMENTQ_OPAQUE_MIDPOINT_WINDOW_SEC = 1.00;
  pack(recap, recapInterludeSlots);
  if (specBySlot.has("midLikeCTA")) {
    const preferredMidLikeCTA = placements.get("midLikeCTA");
    const trailingCommentBudget = specBySlot.has("commentQ") ? GAP_SEC + COMMENTQ_OPAQUE_MIDPOINT_WINDOW_SEC : 0;
    const latestMidLikeCTAStart = recap.end - MIDLIKECTA_OPAQUE_MIDPOINT_WINDOW_SEC - trailingCommentBudget;
    const midLikeCTAStart = preferredMidLikeCTA.start <= latestMidLikeCTAStart + 1e-6 ? preferredMidLikeCTA.start : recap.start;
    const midLikeCTAEnd = midLikeCTAStart + MIDLIKECTA_OPAQUE_MIDPOINT_WINDOW_SEC;
    if (midLikeCTAEnd + trailingCommentBudget > recap.end + 1e-6) {
      throw new Error("Build-1 qualification S21 semantic recap phase has insufficient deterministic space for midLikeCTA lifecycle fit");
    }
    putWindow("midLikeCTA", midLikeCTAStart, midLikeCTAEnd);
  }
  if (specBySlot.has("commentQ")) {
    const preservedMidLikeCTA = placements.get("midLikeCTA") || null;
    const commentQStart = preservedMidLikeCTA ? preservedMidLikeCTA.end + GAP_SEC : recap.start;
    const commentQEnd = commentQStart + COMMENTQ_OPAQUE_MIDPOINT_WINDOW_SEC;
    if (commentQEnd > recap.end + 1e-6) {
      throw new Error("Build-1 qualification S21 semantic recap phase has insufficient deterministic space for commentQ lifecycle fit");
    }
    putWindow("commentQ", commentQStart, commentQEnd);
  }
  const OUTRO_EVIDENCE_RESERVE_SEC = 0.25;
  const closeLeadSlots = ["summary", "disclaimer", "prescription"].filter(slot => specBySlot.has(slot));
  pack(close, closeLeadSlots, {reserveStart: OUTRO_EVIDENCE_RESERVE_SEC});

  // recapWindow is not an independent renderer card.  Its authored interval is the exact source of
  // RECAP[].t in render_input_producer.mjs.  The ownership contract declares the exact interval as
  // prescription.end -> poll2.start, while gen.mjs deliberately stops the visible recap host 0.15s
  // before poll2.  Reserve one additional 25fps frame per derived recap row so the final RECAP[].t
  // remains inside the visible host rather than landing in that buffered tail.
  const prescription = placements.get("prescription");
  const needsClosingTail = ["recapWindow", "poll2", "outro"].some(slot => specBySlot.has(slot));
  if (needsClosingTail) {
    if (!prescription || !specBySlot.has("recapWindow") || !specBySlot.has("poll2") || !specBySlot.has("outro")) {
      throw new Error("Build-1 qualification S21 semantic closing phase requires prescription, recapWindow, poll2, and outro together");
    }
    const count = Number(itemCount);
    if (!Number.isInteger(count) || count <= 0) throw new Error("Build-1 qualification S21 semantic recap window requires the exact positive item count");
    const RECAP_RENDER_TAIL_SEC = 0.15, FRAME_SEC = 1 / 25;
    const recapSpan = round(count * (RECAP_RENDER_TAIL_SEC + FRAME_SEC));
    const recapStart = prescription.end, pollStart = round(recapStart + recapSpan);
    putWindow("recapWindow", recapStart, pollStart);
    const postRecapAvailable = close.end - pollStart;
    const tailWindowSec = Math.min(MAX_WINDOW_SEC, (postRecapAvailable - GAP_SEC) / 2);
    if (!Number.isFinite(tailWindowSec) || tailWindowSec < MIN_WINDOW_SEC) {
      throw new Error("Build-1 qualification S21 semantic outro phase has insufficient deterministic space after the authored recap window");
    }
    putWindow("poll2", pollStart, pollStart + tailWindowSec);
    putWindow("outro", pollStart + tailWindowSec + GAP_SEC, pollStart + (2 * tailWindowSec) + GAP_SEC);
  }

  const ordered = [...placements.entries()].map(([slot, window]) => ({slot, ...window})).sort((a, b) => a.start - b.start || a.end - b.end);
  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index].start < ordered[index - 1].end - 1e-9) {
      throw new Error(`Build-1 qualification S21 semantic global placements overlap: ${ordered[index - 1].slot} and ${ordered[index].slot}`);
    }
  }

  return specs.map((spec, index) => {
    const placementKeys = Array.isArray(spec?.placement) ? spec.placement : [];
    const {start, end} = placements.get(spec.slot) || {};
    return Object.fromEntries(placementKeys.map(key => {
      if (key === "start") return [key, start];
      if (key === "end") return [key, end];
      if (key === "dur") return [key, Number((end - start).toFixed(3))];
      throw new Error(`Build-1 qualification S21 cannot safely fixture unsupported placement key ${key} for global slot ${spec?.slot || index}`);
    }));
  });
}
function qualificationFixtureStoryboard({root, scaffold, policy}) {
  const storyboard = JSON.parse(JSON.stringify(scaffold));
  const editorialFile = path.join(root, "build", "storyboard", "outer_supervisor_editorial_scaffold.json"), editorial = readJson(editorialFile);
  if (editorial?.kind !== "editorial-authoring-scaffold" || !Array.isArray(editorial.globalSlots) || !Array.isArray(editorial?.itemScenes?.itemNumbers)) {
    throw new Error("Build-1 qualification S21 requires the exact deterministic editorial authoring scaffold");
  }
  const styleId = String(storyboard.styleProfile || "").trim();
  const styleFile = path.join(root, "build", "style_profiles", `${styleId}.json`);
  if (!styleId || !fs.existsSync(styleFile) || !fs.statSync(styleFile).isFile()) throw new Error("Build-1 qualification S21 requires the scaffold's exact active style profile");
  const boundStyle = editorial.styleProfile;
  const currentStyleSha256 = crypto.createHash("sha256").update(fs.readFileSync(styleFile)).digest("hex");
  if (!boundStyle || boundStyle.id !== styleId || !/^[a-f0-9]{64}$/i.test(String(boundStyle.sha256 || "")) || String(boundStyle.sha256).toLowerCase() !== currentStyleSha256) {
    throw new Error("Build-1 qualification S21 style profile bytes drifted from the exact S21 scaffold binding");
  }
  const contractRel = norm(policy?.editorialScenes?.contractFile);
  const contractFile = contractRel ? path.resolve(root, contractRel) : null;
  const rootAbs = path.resolve(root);
  if (!contractRel || editorial.generatedFrom !== contractRel || !contractFile || (contractFile !== rootAbs && !contractFile.startsWith(`${rootAbs}${path.sep}`)) || !fs.existsSync(contractFile) || !fs.statSync(contractFile).isFile()) {
    throw new Error("Build-1 qualification S21 editorial contract binding is missing or foreign");
  }
  const currentContractSha256 = crypto.createHash("sha256").update(fs.readFileSync(contractFile)).digest("hex");
  if (!/^[a-f0-9]{64}$/i.test(String(editorial.generatedFromSha256 || "")) || String(editorial.generatedFromSha256).toLowerCase() !== currentContractSha256) {
    throw new Error("Build-1 qualification S21 editorial contract bytes drifted from the exact S21 scaffold binding");
  }
  const editorialContract = loadEditorialContract(root, contractRel);
  const scriptRel = `scripts/${storyboard.episode}/beats.json`;
  const scriptDoc = readJson(path.join(root, scriptRel));
  const scriptBeats = Array.isArray(scriptDoc) ? scriptDoc : scriptDoc.beats;
  const itemNumbers = legacyItemNumbers(readItemStructure({
    beats: scriptBeats,
    source: scriptRel,
  })).sort((a, b) => b - a);
  if (!itemNumbers.length) {
    throw new Error("Build-1 qualification S21 requires a real non-empty item set from the exact current script structure");
  }
  const scaffoldItemNumbers = editorial.itemScenes.itemNumbers;
  if (scaffoldItemNumbers.length !== itemNumbers.length || scaffoldItemNumbers.some((value, index) => value !== itemNumbers[index])) {
    throw new Error("Build-1 qualification S21 editorial item set does not match the exact current script structure");
  }
  const style = readJson(styleFile), allowed = Array.isArray(style?.motionGrammar?.treatments) ? style.motionGrammar.treatments : [];
  if (style?.id !== styleId) throw new Error("Build-1 qualification S21 style profile identity does not match the storyboard scaffold");
  const safeTreatment = ["detail-push", "lateral-drift", "crop-reveal"].find(value => allowed.includes(value));
  if (!safeTreatment) throw new Error("Build-1 qualification S21 active style profile has no deterministic non-special still treatment");
  const qualificationDesignedSceneCopyByRole = Object.freeze({
    hook: {cardHeadline: "Start with what is visible", cardClaim: "The opening view is a visual check, not a claim beyond the scene."},
    item: {cardHeadline: "Check the visible evidence", cardClaim: "Use only the details that the scene itself can support."},
    "item-detail": {cardHeadline: "Inspect the context closely", cardClaim: "Keep the interpretation tied to details that are actually visible."},
    recap: {cardHeadline: "Review the evidence together", cardClaim: "Compare only the details that were shown before drawing a conclusion."},
    outro: {cardHeadline: "Keep the conclusion bounded", cardClaim: "End with the evidence still limited to what the viewer could verify."},
  });
  const scriptBeatById = new Map((Array.isArray(scriptBeats) ? scriptBeats : []).map(beat => [String(beat?.id || ""), beat]));
  const viewerText = value => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
  const completeDesignedSceneCopy = (media, beat) => {
    if (!media || typeof media !== "object" || media.sourceType !== "designed-scene") return;
    const forbidden = new Set([viewerText(beat?.cue), viewerText(beat?.visual_intent)].filter(Boolean));
    const role = String(scriptBeatById.get(String(beat?.scriptBeatId || ""))?.role || "").trim();
    const authored = qualificationDesignedSceneCopyByRole[role];
    if (!authored) throw new Error(`Build-1 qualification S21 has no source-authored designed-scene copy for script role ${role || "(missing)"}`);
    if (!hasSubstance(media.cardHeadline) || forbidden.has(viewerText(media.cardHeadline))) media.cardHeadline = authored.cardHeadline;
    if (!hasSubstance(media.cardClaim) || forbidden.has(viewerText(media.cardClaim))) media.cardClaim = authored.cardClaim;
  };
  const normalizeMedia = media => {
    if (!media || typeof media !== "object") return;
    const isImage = media.mediaType === "image" || /\.(?:png|jpe?g|webp|gif|svg)$/i.test(String(media.file || ""));
    if (!isImage || allowed.includes(media.motionTreatment)) return;
    media.motionTreatment = safeTreatment;
    media.motionRationale = `Synthetic Build-1 qualification fixture uses ${safeTreatment}, an allowed treatment in style profile ${styleId}; production creative judgment is not inferred.`;
  };
  for (const beat of storyboard.beats || []) {
    completeDesignedSceneCopy(beat?.media, beat);
    normalizeMedia(beat?.media);
    for (const segment of beat?.segments || []) {
      completeDesignedSceneCopy(segment?.media, beat);
      normalizeMedia(segment?.media);
    }
  }
  const duration = Number(storyboard.durationSec);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Build-1 qualification S21 requires a positive storyboard duration before editorial fixture authoring");
  const requiredGlobalSlots = editorial.globalSlots.filter(spec => spec?.required === true);
  const globalPlacements = qualificationFixtureGlobalPlacements({duration, beats: storyboard.beats, scriptBeats, slotSpecs: requiredGlobalSlots, itemCount: itemNumbers.length});
  const qualificationGlobalCopyBySlot = Object.freeze({
    title: {title: "Evidence overview", title2: "What scene shows", sub: "Workflow evidence"},
    hookStat: {org: "Visual evidence", line: "Only visible facts", note: "No claim beyond scene"},
    promises: {title: "Three key checks", foot: "Follow evidence", rows: [{k: "First check step", label: "Observe the scene"}]},
    commentQ: {q: "What did you see?", foot: "Use visible details"},
    midLikeCTA: {line: "Keep checking facts", foot: "Stay with the scene"},
    summary: {kicker: "Evidence review", title: "What we verified", chips: ["Visible scene facts"]},
    disclaimer: {line: "Workflow test only"},
    prescription: {kicker: "Next evidence step", title: "Verify before claim", chips: ["Observe carefully"], foot: "Keep claims to evidence"},
    poll2: {q: "Which detail matters?", foot: "Choose what was shown"},
    outro: {line: "Verification done", wordmark: "Evidence review"},
    recapWindow: {},
  });
  const exactKeys = value => Object.keys(value || {}).sort();
  const copyFor = (slot, spec) => {
    const authored = qualificationGlobalCopyBySlot[slot];
    if (!authored) throw new Error(`Build-1 qualification S21 has no source-authored global viewer copy for slot ${slot}`);
    const expectedKeys = [...(spec.copy || [])].sort();
    if (JSON.stringify(exactKeys(authored)) !== JSON.stringify(expectedKeys)) {
      throw new Error(`Build-1 qualification S21 source-authored global viewer copy shape drifted for slot ${slot}`);
    }
    for (const key of expectedKeys) {
      const value = authored[key];
      if ((spec.arrayCopy || []).includes(key)) {
        if (!Array.isArray(value) || !value.length) throw new Error(`Build-1 qualification S21 source-authored global viewer array is empty for ${slot}.${key}`);
        if (Array.isArray(spec.rowCopy) && spec.rowCopy.length) {
          for (const row of value) {
            if (!row || typeof row !== "object" || JSON.stringify(exactKeys(row)) !== JSON.stringify([...spec.rowCopy].sort()) ||
                spec.rowCopy.some(rowKey => !hasSubstance(row[rowKey]))) {
              throw new Error(`Build-1 qualification S21 source-authored global viewer row shape drifted for ${slot}.${key}`);
            }
          }
        } else if (value.some(row => !hasSubstance(row))) {
          throw new Error(`Build-1 qualification S21 source-authored global viewer array lacks substantive copy for ${slot}.${key}`);
        }
      } else if (!hasSubstance(value)) {
        throw new Error(`Build-1 qualification S21 source-authored global viewer copy is missing for ${slot}.${key}`);
      }
    }
    return JSON.parse(JSON.stringify(authored));
  };
  const scenes = requiredGlobalSlots.map((spec, index) => ({
    kind: "global", slot: spec.slot, copy: copyFor(spec.slot, spec), placement: globalPlacements[index],
  }));
  scenes.push({kind: "chapter", id: "ch0_fixture", memberItemNumbers: itemNumbers});
  const fields = Array.isArray(editorial.itemScenes.authorableFields) ? editorial.itemScenes.authorableFields : [];
  for (const itemNumber of itemNumbers) {
    const copy = {};
    for (const field of fields.filter(row => row?.required === true)) {
      if (field.shape === "number") {
        const range = field?.mustFallWithin?.range;
        copy[field.key] = Array.isArray(range) && range.length === 2 ? (Number(range[0]) + Number(range[1])) / 2 : 1;
      } else if (field.shape === "boolean") copy[field.key] = false;
      else if (field.shape === "text") copy[field.key] = `Synthetic qualification ${field.key}`;
      else throw new Error(`Build-1 qualification S21 cannot safely fixture required editorial field ${field.key} with shape ${field.shape}`);
    }
    if (!Object.keys(copy).length) {
      const text = fields.find(row => row?.shape === "text");
      if (!text) throw new Error(`Build-1 qualification S21 item ${itemNumber} has no safely fixtureable editorial field`);
      copy[text.key] = `Synthetic qualification ${text.key}`;
    }
    scenes.push({kind: "item", itemNumber, copy});
  }
  storyboard.editorialScenes = scenes;
  const editorialErrors = validateEditorialScenes({
    doc: storyboard,
    stage: "final",
    policy: policy?.editorialScenes,
    contract: editorialContract,
    durationSec: duration,
    continuity: Number(policy?.timeline?.continuityToleranceSec || 0.05),
    hasSubstance,
    expectedItemNumbers: itemNumbers,
  });
  if (editorialErrors.length) {
    throw new Error(`Build-1 qualification S21 final editorial fixture validation failed: ${editorialErrors.join(" | ")}`);
  }
  return storyboard;
}

function storyboardRevisionProposal({ root, task }) {
  const scaffoldFile = path.join(root, "build", "storyboard", "outer_supervisor_scaffold.json");
  const scaffold = readJson(scaffoldFile);
  if (scaffold.episode !== task.episode || !Array.isArray(scaffold.beats) || !scaffold.beats.length) {
    throw new Error("Build-1 qualification S21 requires the exact deterministic storyboard scaffold for the current episode");
  }
  const policy = readJson(path.join(root, "build", "config", "storyboard_intelligence.json"));
  const requiredSkills = policy?.workflow?.requiredRevisionSkills;
  if (!Array.isArray(requiredSkills) || !requiredSkills.length || requiredSkills.some(skill => typeof skill !== "string" || !skill.trim())) {
    throw new Error("Build-1 qualification S21 requires explicit storyboard revision skills from policy");
  }
  const storyboard = qualificationFixtureStoryboard({root, scaffold, policy});
  const doc = {
    revisionSummary: "Submit the deterministic storyboard scaffold with only qualification-fixture editorial completion and style-valid still treatment normalization; preserve census-bound media, timing, and lineage.",
    resolvesFindingIds: [],
    skillsInvoked: [...requiredSkills],
    storyboard,
  };
  return [{ path: "build/storyboard/outer_supervisor_revision.json", content: `${JSON.stringify(doc, null, 2)}\n` }];
}

const storyboardRevisionHashPayload = doc => ({
  schemaVersion: doc.schemaVersion,
  episode: doc.episode,
  censusHash: doc.censusHash,
  parentRevisionHash: doc.parentRevisionHash,
  sceneGraphHash: doc.sceneGraphHash,
  authorAgent: doc.authorAgent,
  authorRunId: doc.authorRunId,
  revisionSummary: doc.revisionSummary,
  resolvesFindingIds: doc.resolvesFindingIds,
  skillsInvoked: doc.skillsInvoked,
  storyboard: doc.storyboard,
});

export function build1QualificationFixtureStoryboardReviewDraft({ root = process.cwd(), env = process.env } = {}) {
  const anyIdentity = [
    env.BUILD1_QUALIFICATION_CAMPAIGN_ID,
    env.BUILD1_QUALIFICATION_EPISODE_ID,
    env.BUILD1_QUALIFICATION_CANONICAL_EPISODE,
  ].some(value => String(value || "").trim());
  if (!anyIdentity) return null;
  const context = resolveQualificationPreflightContext({root, env});
  if (!context) return null;

  const storyboardDir = path.join(root, "build", "storyboard"),
    revisionDir = path.join(storyboardDir, "revisions"),
    reviewDir = path.join(storyboardDir, "reviews"),
    censusFile = path.join(storyboardDir, "media_census.json"),
    policyFile = path.join(root, "build", "config", "storyboard_intelligence.json"),
    numbered = dir => fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => /^\d{3}\.json$/.test(name)).sort() : [],
    revisionFiles = numbered(revisionDir),
    reviewFiles = numbered(reviewDir);

  if (revisionFiles.length !== 1) {
    throw new Error("Build-1 qualification S21 review fixture requires exactly the first submitted storyboard revision");
  }
  if (reviewFiles.length) {
    throw new Error("Build-1 qualification S21 revision already has an independent review; fixture replay is refused");
  }
  if (!fs.existsSync(censusFile) || !fs.existsSync(policyFile)) {
    throw new Error("Build-1 qualification S21 review fixture requires the current census and storyboard policy");
  }

  const revision = readJson(path.join(revisionDir, revisionFiles[0])), census = readJson(censusFile), policy = readJson(policyFile);
  if (census.schemaVersion !== 3 || census.status !== "ready" || census.episode !== context.canonicalEpisode || !(Number(census.durationSec) > 0) || !/^[a-f0-9]{64}$/i.test(String(census.censusHash || ""))) {
    throw new Error("Build-1 qualification S21 review fixture requires the exact ready current-episode census");
  }
  if (revision.episode !== context.canonicalEpisode || revision.storyboard?.episode !== context.canonicalEpisode || revision.censusHash !== census.censusHash || revision.parentRevisionHash !== null) {
    throw new Error("Build-1 qualification S21 review fixture revision/census identity mismatch");
  }
  if (!/^[a-f0-9]{64}$/i.test(String(revision.revisionHash || "")) || revision.revisionHash !== hashObject(storyboardRevisionHashPayload(revision))) {
    throw new Error("Build-1 qualification S21 review fixture revision hash is stale or invalid");
  }

  const fixtureIds = new Set(fixtureBeats(root, context.canonicalEpisode).beats.map(beat => beat.id));
  const beats = Array.isArray(revision.storyboard?.beats) ? revision.storyboard.beats : [];
  const seen = new Set();
  if (!beats.length) throw new Error("Build-1 qualification S21 review fixture refuses an empty storyboard");
  for (const beat of beats) {
    const id = String(beat?.id || "").trim(), scriptBeatId = String(beat?.scriptBeatId || "").trim(), start = Number(beat?.timelineStartSec), end = Number(beat?.timelineEndSec);
    if (!id || seen.has(id) || !scriptBeatId || !fixtureIds.has(scriptBeatId) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      throw new Error("Build-1 qualification S21 review fixture requires unique, lineage-bound beats with positive finite timing windows");
    }
    seen.add(id);
  }

  const requiredSkills = policy?.workflow?.requiredReviewSkills;
  if (!Array.isArray(requiredSkills) || !requiredSkills.length || requiredSkills.some(skill => typeof skill !== "string" || !skill.trim())) {
    throw new Error("Build-1 qualification S21 review fixture requires explicit storyboard review skills from policy");
  }

  return {
    revisionHash: revision.revisionHash,
    reviewerRole: "independent-storyboard-critic",
    skillsInvoked: [...requiredSkills],
    verdict: "pass",
    beatVerdicts: beats.map(beat => ({
      beatId: beat.id,
      status: "pass",
      notes: "Synthetic qualification fixture confirms this beat remains lineage-bound with a positive census-timed storyboard window; this is workflow evidence, not production editorial evidence.",
    })),
    sequenceVerdict: "Synthetic qualification fixture confirms the submitted revision preserves a complete deterministic beat sequence for S21 workflow validation; this is not production editorial evidence.",
    coverageVerdict: "Synthetic qualification fixture confirms every submitted fixture beat is represented in the reviewed storyboard revision for S21 workflow validation; this is not production editorial evidence.",
    pacingVerdict: "Synthetic qualification fixture confirms every reviewed beat carries a positive finite census-timed window for S21 workflow validation; this is not production editorial evidence.",
    findings: [],
    authoredBy: {
      source: "build1-qualification-fixture",
      syntheticQualification: true,
      qualificationEvidenceReplay: false,
      provider: null,
      model: null,
      providerCalls: 0,
      networkRequests: 0,
    },
    chunked: false,
    chunkCount: 1,
  };
}

export function build1QualificationFixtureReasoningResult({ root = process.cwd(), env = process.env, task } = {}) {
  const stageByWorkflow = new Map([
    ["author-grocery-research-queries", "S06"],
    ["author-script-evidence", "S06"],
    ["author-music-plan", "S19"],
    ["author-generated-sfx-plan-if-needed", "S20"],
    ["author-generated-residual-prompts", "S17"],
    ["author-storyboard-revision", "S21"],
  ]);
  const expectedStage = stageByWorkflow.get(task?.workflowStep);
  if (!expectedStage) {
    const anyIdentity = [env.BUILD1_QUALIFICATION_CAMPAIGN_ID, env.BUILD1_QUALIFICATION_EPISODE_ID, env.BUILD1_QUALIFICATION_CANONICAL_EPISODE].some(value => String(value || "").trim());
    if (!anyIdentity || !resolveQualificationPreflightContext({root, env})) return null;
    throw new Error("Build-1 qualification reasoning workflow has no explicit hermetic fixture implementation");
  }
  const context = expectedStage === "S19"
    ? qualificationS19ContextForTask({root, env, task})
    : expectedStage === "S20"
      ? qualificationS20ContextForTask({root, env, task})
      : expectedStage === "S17"
        ? qualificationS17ContextForTask({root, env, task})
      : expectedStage === "S21"
        ? qualificationS21ContextForTask({root, env, task})
        : build1QualificationContextForTask({root, env, task});
  if (!context) return null;
  let artifacts;
  if (task.workflowStep === "author-grocery-research-queries") artifacts = queryProposal({ root, task });
  else if (task.workflowStep === "author-script-evidence") artifacts = scriptEvidenceProposal({ root, task });
  else if (task.workflowStep === "author-music-plan") artifacts = musicPlanProposal({ root, task });
  else if (task.workflowStep === "author-generated-sfx-plan-if-needed") artifacts = sfxPlanProposal({ task });
  else if (task.workflowStep === "author-generated-residual-prompts") artifacts = generatedResidualPlanProposal({ root, task });
  else if (task.workflowStep === "author-storyboard-revision") artifacts = storyboardRevisionProposal({ root, task });
  else return null;
  return {
    ok: true,
    classification: null,
    runId: task.runId,
    launcher: "build1-qualification-fixture",
    model: "deterministic-synthetic-fixture",
    selectedModels: ["deterministic-synthetic-fixture"],
    proposal: {
      runId: task.runId,
      episode: task.episode,
      stage: task.stage,
      workflowStep: task.workflowStep,
      inputEvidence: task.inputEvidence || [],
      artifacts,
    },
    infrastructureWrites: [],
  };
}


const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const exactFile = (root, relative, label) => {
  const normalized = norm(relative);
  const absolute = path.resolve(root, ...normalized.split("/"));
  const rootPrefix = `${path.resolve(root)}${path.sep}`;
  if (!normalized || !absolute.startsWith(rootPrefix) || !fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
    throw new Error(`Build-1 qualification S27 ${label} is missing or outside the seeded root`);
  }
  return absolute;
};
const activeSemanticMedia = (beat, frame) => {
  const midpoint = Number(frame?.midpoint);
  const segments = Array.isArray(beat?.segments) ? beat.segments : [];
  const segmentMedia = segments.map(segment => segment?.media).filter(media => {
    const start = Number(media?.timelineStartSec), end = Number(media?.timelineEndSec);
    return media && Number.isFinite(midpoint) && Number.isFinite(start) && Number.isFinite(end) && midpoint >= start && midpoint < end;
  });
  if (segmentMedia.length > 1) throw new Error(`Build-1 qualification S27 frame ${frame?.beat || "unknown"} maps to multiple active segment media rows`);
  if (segmentMedia.length === 1) return segmentMedia[0];
  const media = beat?.media;
  const start = Number(media?.timelineStartSec), end = Number(media?.timelineEndSec);
  if (!media || !Number.isFinite(midpoint) || !Number.isFinite(start) || !Number.isFinite(end) || midpoint < start || midpoint >= end) {
    throw new Error(`Build-1 qualification S27 frame ${frame?.beat || "unknown"} has no exact active storyboard media binding`);
  }
  return media;
};
const semanticIntentText = intent => {
  const mustShow = Array.isArray(intent?.must_show) ? intent.must_show.filter(Boolean).join("; ") : String(intent?.must_show || "").trim();
  return [String(intent?.viewer_takeaway || "").trim(), mustShow, String(intent?.visual_intent || "").trim()].filter(Boolean).join(" / ") || "the exact bound semantic frame intent";
};

/**
 * Qualification-only S27 reviewer. It never judges pixels itself and never opens transport.
 * It projects only independently committed exact S15 review evidence for the current selected
 * fixture candidate onto the current hash-bound rendered-frame integration checkpoint. Missing,
 * stale, synthetic, replayed, or self-authored source evidence is refused by the existing frozen
 * Build-1 fixture review authority; there is deliberately no deterministic semantic fallback here.
 */
export function build1QualificationFixtureSemanticFrameReviewDraft({
  root = process.cwd(), env = process.env, episode = "", sheet = null, reviewerRunId = "",
} = {}) {
  const anyIdentity = [env.BUILD1_QUALIFICATION_CAMPAIGN_ID, env.BUILD1_QUALIFICATION_EPISODE_ID, env.BUILD1_QUALIFICATION_CANONICAL_EPISODE]
    .some(value => String(value || "").trim());
  if (!anyIdentity) return null;
  const context = resolveQualificationPreflightContext({root, env});
  if (!context) return null;
  const ep = String(episode || "").toUpperCase();
  if (!ep || ep !== context.canonicalEpisode || sheet?.episode !== ep || sheet?.schemaVersion !== 3 ||
      sheet?.extractionContract !== SEMANTIC_FRAME_EXTRACTION_CONTRACT || !Array.isArray(sheet?.frames) || !sheet.frames.length) {
    throw new Error("Build-1 qualification S27 requires the exact current schema-v3 semantic review sheet for the seeded episode");
  }
  const producerRunId = String(sheet.producerRunId || "").trim(), replayRunId = String(reviewerRunId || "").trim();
  if (!producerRunId || !replayRunId || producerRunId === replayRunId) {
    throw new Error("Build-1 qualification S27 independent replay must run separately from semantic-frame extraction");
  }

  const candidatesRel = "assets/history/_review/candidates.json", selectionsRel = "assets/history/_review/selections.json",
    attestationRel = "assets/history/_review/review_attestation.json", storyboardRel = "build/storyboard/final.json",
    censusRel = "build/storyboard/media_census.json", historyRel = "assets/history/history_manifest.json";
  const candidatesFile = exactFile(root, candidatesRel, "candidate sheet"), selectionsFile = exactFile(root, selectionsRel, "selection sheet"),
    attestationFile = exactFile(root, attestationRel, "independent S15 attestation"), storyboardFile = exactFile(root, storyboardRel, "final storyboard"),
    censusFile = exactFile(root, censusRel, "storyboard media census"), historyFile = exactFile(root, historyRel, "applied history manifest");
  const candidates = readJson(candidatesFile), selections = readJson(selectionsFile), attestation = readJson(attestationFile), storyboard = readJson(storyboardFile),
    census = readJson(censusFile), history = readJson(historyFile);
  if (candidates.episode !== ep || selections.batchHash !== candidates.batchHash || selections.reviewerRole !== "independent-media-critic" ||
      !selections.reviewerRunId || !selections.candidateProducerRunId || selections.reviewerRunId === selections.candidateProducerRunId ||
      selections.candidateProducerRunId !== candidates.producerRunId) {
    throw new Error("Build-1 qualification S27 current S15 selection evidence lacks an independent exact-batch reviewer boundary");
  }
  if (attestation.batchHash !== candidates.batchHash || norm(attestation.candidateFile) !== candidatesRel || norm(attestation.selectionFile) !== selectionsRel ||
      attestation.candidateFileSha256 !== sha256File(candidatesFile) || attestation.selectionFileSha256 !== sha256File(selectionsFile) ||
      attestation.candidateProducerRunId !== candidates.producerRunId || attestation.draftReviewerRunId !== selections.reviewerRunId ||
      !attestation.reviewerRunId || attestation.reviewerRunId === selections.reviewerRunId || attestation.reviewerRunId === candidates.producerRunId ||
      !["COMPLETE", "COMPLETE_WITH_TERMINAL_MISSES"].includes(attestation.completionState)) {
    throw new Error("Build-1 qualification S27 S15 attestation is stale, incomplete, or not independent of the current candidate/selection bytes");
  }
  if (storyboard.episode !== ep || !Array.isArray(storyboard.beats) || !storyboard.beats.length || census.episode !== ep || !Array.isArray(census.allocations) || !census.allocations.length) {
    throw new Error("Build-1 qualification S27 final storyboard/media census is missing or belongs to another episode");
  }
  const historyRows = Array.isArray(history) ? history : Array.isArray(history.assets) ? history.assets : null;
  if (!historyRows) throw new Error("Build-1 qualification S27 applied history manifest has an unsupported shape");
  for (const [relative, expected] of Object.entries(sheet.sourceHashes || {})) {
    const sourceFile = exactFile(root, relative, `semantic source ${relative}`);
    if (!/^[a-f0-9]{64}$/.test(String(expected || "").toLowerCase()) || sha256File(sourceFile) !== String(expected).toLowerCase()) {
      throw new Error(`Build-1 qualification S27 semantic source drifted after frame extraction: ${relative}`);
    }
  }
  const storyboardByBeat = new Map(storyboard.beats.map(beat => [String(beat?.id || ""), beat]).filter(([id]) => id));
  const verdicts = [];
  for (const frame of sheet.frames) {
    const frameFile = exactFile(root, frame?.frame, `extracted frame for ${frame?.beat || "unknown"}`);
    const renderRel = `videos/${ep}/chapters/${String(frame?.chapter || "")}/render.mp4`;
    const renderFile = exactFile(root, renderRel, `chapter render for ${frame?.beat || "unknown"}`);
    const frameHash = sha256File(frameFile), renderHash = sha256File(renderFile);
    if (frameHash !== String(frame?.frameSha256 || "").toLowerCase() || renderHash !== String(frame?.chapterRenderSha256 || "").toLowerCase()) {
      throw new Error(`Build-1 qualification S27 frame ${frame?.beat || "unknown"} render/extracted bytes are stale`);
    }
    let extractionIdentity;
    try {
      extractionIdentity = semanticFrameExtractionIdentity({
        beat: frame.beat, frame: frame.frame, chapter: frame.chapter, chapterRenderSha256: renderHash,
        window: frame.window, midpoint: frame.midpoint, localTimestamp: frame.localTimestamp, intent: frame.intent,
      });
    } catch {
      throw new Error(`Build-1 qualification S27 frame ${frame?.beat || "unknown"} extraction identity is malformed`);
    }
    if (extractionIdentity !== String(frame?.extractionInputSha256 || "").toLowerCase()) {
      throw new Error(`Build-1 qualification S27 frame ${frame?.beat || "unknown"} extraction identity drifted`);
    }
    const beat = storyboardByBeat.get(String(frame?.beat || ""));
    if (!beat || !String(frame?.scriptBeatId || "") || String(beat.scriptBeatId || "") !== String(frame.scriptBeatId)) {
      throw new Error(`Build-1 qualification S27 frame ${frame?.beat || "unknown"} is not bound to the current storyboard/script lineage`);
    }
    const media = activeSemanticMedia(beat, frame), allocationId = String(media?.allocationId || "");
    if (!allocationId || !String(media?.file || "").trim()) throw new Error(`Build-1 qualification S27 frame ${frame.beat} lacks an exact storyboard allocation/file binding`);
    const censusMatches = census.allocations.filter(row => String(row?.allocationId || "") === allocationId);
    if (censusMatches.length !== 1 || censusMatches[0].status !== "ready" ||
        String(censusMatches[0].selectedFile || "").replaceAll("\\","/") !== String(media.file).replaceAll("\\","/") ||
        String(censusMatches[0].selectedMediaType || "") !== String(media.mediaType || "")) {
      throw new Error(`Build-1 qualification S27 frame ${frame.beat} storyboard media is stale or ambiguous against the current media census`);
    }
    const terminalName = String(censusMatches[0].terminalItem || ""), record = candidates.items?.[terminalName], selection = selections.items?.[terminalName],
      candidateId = String(selection?.pick || ""), candidate = (record?.candidates || []).find(row => row?.id === candidateId);
    if (!terminalName || !record || record.outcome !== "selected" || !selection || !candidate) {
      throw new Error(`Build-1 qualification S27 frame ${frame.beat} does not map to the exact current independently verified S15 selection`);
    }
    const artifactHash = String(candidate.reviewEvidence?.artifactSha256 || "").toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(artifactHash)) throw new Error(`Build-1 qualification S27 frame ${frame.beat} current S15 artifact identity is malformed`);
    if (media.selectedCandidateId && String(media.selectedCandidateId) !== candidateId) throw new Error(`Build-1 qualification S27 frame ${frame.beat} storyboard candidate identity drifted from current S15 evidence`);
    if (media.artifactHash && String(media.artifactHash).toLowerCase() !== artifactHash) throw new Error(`Build-1 qualification S27 frame ${frame.beat} storyboard artifact identity drifted from current S15 evidence`);
    const artifactRel = candidate.mediaType === "video" ? candidate.localStrip : candidate.mediaType === "audio" ? candidate.localWaveform : candidate.localPreview;
    const historyMatches = historyRows.filter(row => row?.name === terminalName && row?.candidateId === candidateId);
    const historyRow = historyMatches.length === 1 ? historyMatches[0] : null, mediaRel = String(media.file).replaceAll("\\","/");
    const mediaFile = exactFile(root, mediaRel, `applied selected media for ${frame.beat}`), attestationSha256 = sha256File(attestationFile), selectionsSha256 = sha256File(selectionsFile);
    if (!historyRow || String(historyRow.file || "").replaceAll("\\","/") !== mediaRel || historyRow.fileSha256 !== sha256File(mediaFile) ||
        historyRow.candidateBatchHash !== candidates.batchHash || String(historyRow.selectionFile || "").replaceAll("\\","/") !== selectionsRel ||
        historyRow.selectionFileSha256 !== selectionsSha256 || String(historyRow.reviewAttestationFile || "").replaceAll("\\","/") !== attestationRel ||
        historyRow.reviewAttestationSha256 !== attestationSha256 || historyRow.candidateProducerRunId !== candidates.producerRunId ||
        historyRow.reviewerRunId !== attestation.reviewerRunId || String(historyRow.reviewArtifact || "").replaceAll("\\","/") !== String(artifactRel || "").replaceAll("\\","/") ||
        historyRow.reviewArtifactSha256 !== artifactHash) {
      throw new Error(`Build-1 qualification S27 frame ${frame.beat} applied media/history provenance is stale or not bound to the current independent review`);
    }
    const artifactFile = exactFile(root, artifactRel, `review artifact for ${frame.beat}`);
    if (sha256File(artifactFile) !== artifactHash) throw new Error(`Build-1 qualification S27 frame ${frame.beat} review artifact bytes are stale`);
    const carried = build1QualificationFixtureReview({
      root, env, episode: ep, sheetEpisode: candidates.episode, record, candidate,
      resolvedArtifact: artifactFile, contentSha256: artifactHash,
    });
    if (!carried?.ok || carried.result?.cacheHit !== "qualification-committed-review-evidence" ||
        !carried.result?.authoredBy?.provider || !carried.result?.authoredBy?.model || carried.result.authoredBy.qualificationEvidenceReplay !== true) {
      throw new Error(`Build-1 qualification S27 frame ${frame.beat} has no exact independently committed review evidence; provider-free qualification refuses synthetic fallback`);
    }
    const visible = String(carried.parsed?.verifiedContent || "").trim();
    if (visible.length < 20) throw new Error(`Build-1 qualification S27 frame ${frame.beat} committed evidence lacks substantive observed content`);
    verdicts.push({
      beat: frame.beat,
      frame: frame.frame,
      frameSha256: frame.frameSha256,
      verdict: "PASS",
      note: `shows: ${visible} | intent: ${semanticIntentText(frame.intent)} | verdict because: exact independently committed source review evidence is replayed only for this hash-bound synthetic qualification render; this is integration evidence, not production visual truth.`,
      authoredBy: {
        ...carried.result.authoredBy,
        providerCalls: 0,
        networkRequests: 0,
        qualificationStage: "S27",
      },
    });
  }
  return {
    episode: ep,
    reviewerRunId: replayRunId,
    verdicts,
    providerCalls: 0,
    networkRequests: 0,
    transmissionOpened: false,
    source: "qualification-committed-review-evidence",
  };
}

export function validateBuild1QualificationFixtureSemanticFrameReplay({root = process.cwd(), env = process.env, episode = "", sheet = null, pass = null} = {}) {
  if (!pass || !Array.isArray(pass.verdicts) || !pass.reviewerRunId) return false;
  let expected;
  try { expected = build1QualificationFixtureSemanticFrameReviewDraft({root, env, episode, sheet, reviewerRunId: pass.reviewerRunId}); }
  catch { return false; }
  if (!expected) return false;
  const byBeat = new Map(expected.verdicts.map(row => [row.beat, row]));
  if (byBeat.size !== pass.verdicts.length || pass.verdicts.length !== expected.verdicts.length) return false;
  for (const actual of pass.verdicts) {
    const target = byBeat.get(actual?.beat);
    if (!target) return false;
    const stripped = {...actual}; delete stripped.reviewInputSha256; delete stripped.reusedFromReviewerRunId;
    if (JSON.stringify(stripped) !== JSON.stringify(target)) return false;
  }
  return pass.qualificationReplay?.source === expected.source && pass.qualificationReplay?.providerCalls === 0 &&
    pass.qualificationReplay?.networkRequests === 0 && pass.qualificationReplay?.transmissionOpened === false;
}

export function isAuthorizedBuild1QualificationSyntheticSources({ root = process.cwd(), env = process.env, episode, sources } = {}) {
  try {
    const context = resolveQualificationPreflightContext({ root, env });
    return context?.canonicalEpisode === episode && isSyntheticArtifact(sources) && sources.syntheticEpisode === episode &&
      Array.isArray(sources.sources) && sources.sources.length > 0 && sources.sources.every(source =>
        source?.evidenceAuthority === "synthetic-fixture-scenario-only" &&
        String(source?.url || "").startsWith(`fixture://build1-qualification/${episode.toLowerCase()}/`));
  } catch {
    return false;
  }
}
