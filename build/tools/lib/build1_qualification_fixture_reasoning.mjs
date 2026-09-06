import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { resolveQualificationPreflightContext } from "../build1_qualification_campaign.mjs";
import { isSyntheticArtifact, stampSynthetic } from "./fixture_episode.mjs";
import { loadEditorialContract, validateEditorialScenes, hasSubstance } from "./editorial_scenes.mjs";
import { readItemStructure, legacyItemNumbers } from "./item_structure.mjs";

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
  const itemNumbers = legacyItemNumbers(readItemStructure({
    beats: Array.isArray(scriptDoc) ? scriptDoc : scriptDoc.beats,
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
  const normalizeMedia = media => {
    if (!media || typeof media !== "object") return;
    const isImage = media.mediaType === "image" || /\.(?:png|jpe?g|webp|gif|svg)$/i.test(String(media.file || ""));
    if (!isImage || allowed.includes(media.motionTreatment)) return;
    media.motionTreatment = safeTreatment;
    media.motionRationale = `Synthetic Build-1 qualification fixture uses ${safeTreatment}, an allowed treatment in style profile ${styleId}; production creative judgment is not inferred.`;
  };
  for (const beat of storyboard.beats || []) {
    normalizeMedia(beat?.media);
    for (const segment of beat?.segments || []) normalizeMedia(segment?.media);
  }
  const duration = Number(storyboard.durationSec);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("Build-1 qualification S21 requires a positive storyboard duration before editorial fixture authoring");
  const placementFor = keys => {
    const span = Math.min(1, duration);
    return Object.fromEntries((keys || []).map(key => [key, key === "start" ? 0 : span]));
  };
  const copyFor = (slot, spec) => Object.fromEntries((spec.copy || []).map(key => {
    if ((spec.arrayCopy || []).includes(key)) {
      const value = spec.rowCopy
        ? [Object.fromEntries(spec.rowCopy.map(rowKey => [rowKey, `Synthetic qualification ${slot} ${rowKey}`]))]
        : [`Synthetic qualification ${slot} ${key}`];
      return [key, value];
    }
    return [key, `Synthetic qualification ${slot} ${key}`];
  }));
  const scenes = editorial.globalSlots.filter(spec => spec?.required === true).map(spec => ({
    kind: "global", slot: spec.slot, copy: copyFor(spec.slot, spec), placement: placementFor(spec.placement),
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
      : expectedStage === "S21"
        ? qualificationS21ContextForTask({root, env, task})
        : build1QualificationContextForTask({root, env, task});
  if (!context) return null;
  let artifacts;
  if (task.workflowStep === "author-grocery-research-queries") artifacts = queryProposal({ root, task });
  else if (task.workflowStep === "author-script-evidence") artifacts = scriptEvidenceProposal({ root, task });
  else if (task.workflowStep === "author-music-plan") artifacts = musicPlanProposal({ root, task });
  else if (task.workflowStep === "author-generated-sfx-plan-if-needed") artifacts = sfxPlanProposal({ task });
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
