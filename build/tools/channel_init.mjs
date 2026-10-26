#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  git,
  gitBranch,
  gitHead,
  normalizeSlug,
  readRegistry,
  registryPathForEngine,
  resolveBranch,
  writeJsonAtomic,
  writeRegistry,
} from "./lib/channel_projects.mjs";
import {ensureRuntimeIgnored, untrackRuntimeState} from "./lib/channel_runtime_state.mjs";
import {validateChannelIntake} from "./lib/channel_profile_validator.mjs";

const args = process.argv.slice(2);
const value = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : null; };
const moduleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const engineRoot = path.resolve(value("--engine-root") || moduleRoot);
const text = input => String(input ?? "").trim();

function requireValue(flag) {
  const result = text(value(flag));
  if (!result) throw new Error(`missing required ${flag}`);
  return result;
}

function readJson(file, label) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`cannot read ${label}: ${error.message}`); }
}

function writeText(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
}

function inside(root, target) {
  const base = path.resolve(root);
  const resolved = path.resolve(target);
  if (resolved !== base && !resolved.startsWith(`${base}${path.sep}`)) throw new Error(`refusing path outside channel worktree: ${target}`);
  return resolved;
}

function removeRelative(root, relative) {
  const target = inside(root, path.join(root, relative));
  if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
}

function clearDirectory(root, relative, { keep = [] } = {}) {
  const directory = inside(root, path.join(root, relative));
  fs.mkdirSync(directory, { recursive: true });
  const keepSet = new Set(keep);
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (keepSet.has(entry.name)) continue;
    fs.rmSync(path.join(directory, entry.name), { recursive: true, force: true });
  }
}

function clearEpisodeDirectories(root, parent, keep = []) {
  const directory = inside(root, path.join(root, parent));
  if (!fs.existsSync(directory)) return;
  const keepSet = new Set(keep);
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (keepSet.has(entry.name) || !/^EP\d+$/i.test(entry.name)) continue;
    fs.rmSync(path.join(directory, entry.name), { recursive: true, force: true });
  }
}

function canonicalDomain(engineRoot, requested) {
  const config = readJson(path.join(engineRoot, "build", "config", "domain_strategies.json"), "domain strategies");
  const normalized = text(requested).toLowerCase();
  const canonical = String(config.aliases?.[normalized] || normalized).toLowerCase();
  if (!config.strategies?.[canonical]) throw new Error(`unknown domain strategy ${JSON.stringify(requested)}; registered strategies: ${Object.keys(config.strategies || {}).sort().join(", ")}`);
  return { id: canonical, strategy: config.strategies[canonical] };
}

function canonicalFormat(engineRoot, requested) {
  const config = readJson(path.join(engineRoot, "build", "config", "domain_strategies.json"), "domain strategies");
  const normalized = text(requested).toLowerCase();
  if (!normalized) return { id: null, overlay: null };
  const overlay = config.formatOverlays?.[normalized];
  if (!overlay) throw new Error(`unknown format overlay ${JSON.stringify(requested)}; registered overlays: ${Object.keys(config.formatOverlays || {}).sort().join(", ")}`);
  return { id: normalized, overlay };
}

function styleMix(domainId) {
  if (domainId === "space-explainer") return { science_tech: 0.7, documentary: 0.3 };
  if (domainId === "landmark-history") return { documentary: 1 };
  return { documentary: 1 };
}

function channelProfile({ slug, name, domainId, strategy, formatOverlayId = null, presenterMode = "faceless", presentsAsExpert = false }) {
  const look = strategy.lookProfile;
  if (!look || typeof look !== "object") throw new Error(`domain strategy ${domainId} has no complete lookProfile`);
  return {
    channel_id: slug,
    channel_name: name,
    primary_niche: strategy.description || domainId,
    niche_id: domainId,
    domain_strategy: domainId,
    format: `${name}${formatOverlayId ? ` ${formatOverlayId}` : ""} evidence-led explainer`,
    format_id: Object.keys(styleMix(domainId))[0],
    format_overlay: formatOverlayId,
    profile_mix: styleMix(domainId),
    lookProfile: { ...look, brand: name },
    catalogPolicy: { allowCategories: ["*"], avoidCategories: [], avoidItems: [], notes: "The full HyperFrames catalog remains visible for every video. Category choices and reasoned avoids are channel guidance; reassess each beat against topic, evidence, channel standards, and variation history." },
    presenter: {mode: presenterMode, presentsAsExpert},
    audience: { age_range: "to be selected", knowledge_level: "to be selected", region: "to be selected", language: "en-US", reading_speed: "medium", visual_sensitivity: "to be selected" },
    editorial: { authority_level: "to be selected", evidence_burden: "source-transparent", sensationalism: "to be selected", visual_density: "to be selected" },
    confidence: 0,
    evidence: [`channel_init bootstrap for ${name}; replace placeholders with channel evidence before production`],
  };
}

export function writeChannelOwnedFiles(root, { slug, name, domainId, strategy, formatOverlayId, profileId = null, engineRoot, presenterMode = "faceless", presentsAsExpert = false }) {
  const intake = validateChannelIntake({niche: `${domainId} ${strategy.description || ""}`, presenter: {mode: presenterMode}, presentsAsExpert});
  if (!intake.ok) throw Object.assign(new Error(intake.reason), {code: intake.code});
  const profile = channelProfile({ slug, name, domainId, strategy, formatOverlayId, presenterMode, presentsAsExpert });
  const formatDna = readJson(path.join(engineRoot, "production", "FORMAT_DNA.template.json"), "neutral format DNA template");
  if (!Array.isArray(formatDna.graphics?.itemTakeover?.durationSec) || formatDna.graphics.itemTakeover.durationSec.length !== 2) {
    throw new Error("neutral format DNA template must declare graphics.itemTakeover.durationSec as a two-value range");
  }
  Object.assign(formatDna, {
    referenceClass: `${name} evidence-led explainer`,
    channel: slug,
    domainStrategy: domainId,
    formatOverlay: formatOverlayId,
    status: "bootstrap-placeholder",
  });
  writeJsonAtomic(path.join(root, "build", "intelligence", "channel_profile.json"), profile);
  // Profiles are channel-owned. A new channel must not inherit another channel's approved profile registry.
  writeJsonAtomic(path.join(root, "build", "config", "channel_profiles.json"), {schemaVersion: 1, profiles: {}});
  writeJsonAtomic(path.join(root, "build", "config", "narration_profile.json"), {
    schemaVersion: 1, status: "unlocked", voiceId: null, voiceName: null, selectionSource: null, language: "en-GB", pronunciationLexicon: [],
    source: "channel bootstrap", notes: "Select and independently lock the channel voice before production.",
  });
  writeJsonAtomic(path.join(root, "build", "channel_project.json"), {
    schemaVersion: 1, slug, name, ...(typeof profileId === "string" && profileId.trim() ? {profileId: profileId.trim()} : {}), domainStrategy: domainId, formatOverlay: formatOverlayId, engineRoot: path.resolve(engineRoot),
    envFile: path.join(path.resolve(engineRoot), ".env"), envPolicy: "read-through-no-copy",
  });
  writeText(path.join(root, "production", "CHANNEL_PROFILE.md"), `# ${name}\n\n- Name: ${name}\n- Primary audience: to be selected\n- Domain strategy: ${domainId}\n- Bootstrap status: evidence and voice selection required\n`);
  writeText(path.join(root, "production", "BRAND_SYSTEM.md"), `# ${name} brand system\n\nThis channel was bootstrapped from the ${domainId} strategy. Replace this channel-owned brief with approved brand guidance before production.\n\n## Catalog policy (channel-owned)\n\nThe entire HyperFrames catalog remains available for every video. Set catalogPolicy in build/intelligence/channel_profile.json to rank eligible choices and record per-channel exclusions. Storyboards select per beat, explain why an item serves the visual intent, and follow current standards and variation history.\n\n## Transition doctrine\n\nThe renderer never schedules random or automatic transition accents or transitions. A storyboard may author a transition when this channel's catalog policy permits it and the exact adjacent seam carries a concrete editorial reason.\n\n- Brand: ${name}\n- Look source: build/intelligence/channel_profile.json\n- Palette: ${JSON.stringify(profile.lookProfile.palette)}\n- Typography: ${JSON.stringify(profile.lookProfile.typography)}\n`);
  writeText(path.join(root, "production", "AUDIENCE_STYLE.md"), `# ${name} audience and style\n\nAudience, voice and editorial choices are intentionally unlocked by channel_init.\n`);
  writeText(path.join(root, "production", "DESIGN.md"), `# ${name} design brief\n\n- Look: ${profile.lookProfile.brand}\n- Grade: ${profile.lookProfile.grade}\n- Canvas: ${profile.lookProfile.canvas.width}x${profile.lookProfile.canvas.height} @ ${profile.lookProfile.canvas.fps}fps\n- Caption style: ${profile.lookProfile.captionStyle}\n`);
  writeJsonAtomic(path.join(root, "production", "FORMAT_DNA.json"), formatDna);
  writeJsonAtomic(path.join(root, "production", "BACKDROP_LIBRARY.json"), { schemaVersion: 1, channelId: slug, backdrops: [] });
  writeJsonAtomic(path.join(root, "production", "OWNED_SFX_LIBRARY.json"), {
    schemaVersion: 1, channel: name, channelId: slug, channelKits: { [slug]: { channelId: slug, cueNames: [], kinds: [], variants: [], librarySource: "channel bootstrap" } },
    cues: [], roleBindings: { _default: {}, _perProfile: {} }, review: { reviewedCueNames: [] }, unboundRoles: {}, status: "empty-bootstrap-kit",
  });
  writeText(path.join(root, "production", "API_STATUS.md"), `# ${name} API status\n\nProvider capability and credential status is resolved from the shared engine configuration at runtime. Secret values and prior channel records are not copied into this project.\n`);
  writeText(path.join(root, "production", "API_OPTIMIZATION.md"), `# ${name} API routing\n\nUse the registered ${domainId} strategy and the shared provider contracts. Channel-specific sourcing decisions belong in this project's episode evidence.\n`);
  writeText(path.join(root, "production", "KPI_MONITORING.md"), `# ${name} monitoring\n\nChoose channel-specific metrics and thresholds after the audience and format are approved. No prior channel analytics are carried into this project.\n`);
  writeText(path.join(root, "production", "OPERATIONAL_PLAN.md"), `# ${name} operational plan\n\nThis new project is idle until its channel profile, narration voice, SFX kit and first episode inputs are approved.\n`);
  writeText(path.join(root, "production", "NEXT_STEP.md"), `# ${name} next step\n\nComplete the channel-owned profile and voice selection, then declare the first episode through the normal supervisor. No prior episode recovery is valid for this project.\n`);
  writeText(path.join(root, "research", "README.md"), `# ${name} research\n\nResearch is channel- and episode-owned. Add attributable sources and evidence packages for this channel's approved ${domainId} strategy.\n`);
  writeJsonAtomic(path.join(root, "research", "evidence_queries.example.json"), { schemaVersion: 1, episode: "EP###", items: [{ id: "claim-id", query: "concrete subject and primary source", subject: "subject", evidenceIntent: "fact to support", preferredSourceTypes: ["primary source"], sourceUrls: [] }] });
}

export function clearCopiedState(root) {
  // Secrets are account/engine-owned, never channel-owned. A normal ignored .env is not present
  // in a worktree, but remove it defensively if a fixture or legacy checkout tracked one.
  removeRelative(root, ".env");
  for (const relative of [
    "build/episode_cursor.json", "build/stage_journal.json", "build/STAGE_STATUS.md", "build/production_mode.json", "build/tool_invocation_log.json", "build/tool_invocation_log.segments",
    "build/preflight_pass.json", "build/preflight_result.json", "build/media_preflight_pass.json", "build/briefing_ack.json", "build/creative_contract.json",
    "build/media_plan.json", "build/music_plan.json", "build/sfx_generation_plan.json", "build/slice_manifest.json", "build/data.mjs", "build/render_plan.json",
    "build/storyboard", "build/semantic_qa", "build/audit_pass.json", "build/visual_qa_pass.json", "build/final_media_pass.json", "build/youtube_meta_pass.json",
    "build/intake", "build/drafts", "build/analytics", "build/task_cache", "build/_archive", "build/repair_briefs", "build/analysis",
    "assets/history", "assets/generated", "assets/openmedia", "assets/audio", "assets/TH_Converted.mp3", "research/competitors", "research/reference_videos", "research/niche_evidence",
    "research/COMPETITOR_AUDIT.md", "research/VIDIQ_SNAPSHOT.md", "research/evidence_queries.example.json",
  ]) removeRelative(root, relative);
  // A channel starts without copied engine/provider/delegation runtime state.
  removeRelative(root, "build/runtime");
  clearDirectory(root, "production/inbox", { keep: ["README.md"] });
  clearDirectory(root, "production/jobs");
  clearDirectory(root, "production/reservations");
  clearDirectory(root, "production/completed");
  clearDirectory(root, "videos", { keep: ["CLAUDE.md"] });
  clearDirectory(root, "assets/sfx");
  clearDirectory(root, "assets/bgm");
  clearDirectory(root, "assets/cutouts");
  clearDirectory(root, "scripts", { keep: ["CLAUDE.md", "EPISODE_TEMPLATE"] });
  clearEpisodeDirectories(root, "scripts");
  clearEpisodeDirectories(root, "research");
  clearDirectory(root, "build/intelligence", { keep: ["channel_profile.json.template"] });
  writeText(path.join(root, "assets", "sfx", ".gitkeep"), "");
  writeText(path.join(root, "assets", "bgm", ".gitkeep"), "");
  writeText(path.join(root, "assets", "cutouts", ".gitkeep"), "");
  writeJsonAtomic(path.join(root, "build", "stage_journal.json"), { schemaVersion: 1, project: path.basename(root), episode: null, updatedAt: new Date().toISOString(), lastCompleted: null, active: {}, terminalIndex: {}, history: [] });
  writeText(path.join(root, "build", "STAGE_STATUS.md"), `# STAGE STATUS — ${path.basename(root)}\n\nUpdated: ${new Date().toISOString()}\n\n## Last completed\n- none\n\n## Active or interrupted work\n- none\n\n## Next\n- declare a new episode through the persistent supervisor\n`);
  writeText(path.join(root, "PIPELINE_STATE.md"), `# PIPELINE_STATE — ${path.basename(root)}\n\nLast updated: ${new Date().toISOString()}\n\n## Episode in flight\n- idle — awaiting the first channel episode\n\nNo prior episode state is carried by this bootstrap.\n`);
  writeJsonAtomic(path.join(root, "build", "episode_cursor.json"), { schemaVersion: 2, generatedAt: new Date().toISOString(), episode: null, stage: { id: null, name: null, status: "IDLE", exactCommand: null, nextStageId: null }, recovery: { lastValidCompleted: null, firstRequired: null, episodeEvidenceValid: false, engineGateReady: null }, activeStages: [], itemCursor: { completedItems: 0, totalItems: 0, remainingItems: 0, lastCompletedItem: null, failuresSoFar: 0, remainingAllocationIds: [] }, acquisitionBudget: { planIsGapFree: false, autonomousRecovery: {} }, contextFiles: { startup: [], requiredNow: [] }, nextAction: "awaiting first episode intake" });
}

function main() {
  const slug = normalizeSlug(requireValue("--channel"));
  const name = requireValue("--name");
  const requestedDomain = requireValue("--domain");
  const domain = canonicalDomain(engineRoot, requestedDomain);
  const format = canonicalFormat(engineRoot, value("--format"));
  const presenterMode = text(value("--presenter-mode") || "faceless").toLowerCase();
  const presentsAsExpert = args.includes("--presents-as-expert");
  if (!["faceless", "human", "ai", "ai-persona", "synthetic-persona", "avatar"].includes(presenterMode)) throw new Error("--presenter-mode must be faceless, human, or a registered AI persona mode");
  const sourceBranch = text(value("--from-branch")) || "codex/astra";
  const sourceHead = resolveBranch(engineRoot, sourceBranch);
  const parent = path.dirname(engineRoot);
  const target = path.resolve(value("--dir") || path.join(parent, "channels", slug));
  const branch = `channel/${slug}`;
  if (fs.existsSync(target)) throw new Error(`channel directory already exists: ${target}`);
  const registry = readRegistry(engineRoot);
  if (registry.channels[slug]) throw new Error(`channel ${slug} is already registered`);
  if (git(engineRoot, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { allowFailure: true }).status === 0) throw new Error(`branch already exists: ${branch}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  git(engineRoot, ["worktree", "add", "-b", branch, target, sourceBranch]);
  try {
    ensureRuntimeIgnored(target);
    clearCopiedState(target);
    writeChannelOwnedFiles(target, { slug, name, domainId: domain.id, strategy: domain.strategy, formatOverlayId: format.id, profileId: value("--profile-id"), engineRoot, presenterMode, presentsAsExpert });
    const runtimePathsUntracked = untrackRuntimeState(target);
    const record = {
      slug, name, branch, root: target, engineBranch: sourceBranch, domainStrategy: domain.id, formatOverlay: format.id, engineRoot: path.resolve(engineRoot), sourceHead,
      channelHead: gitHead(target), registeredAt: new Date().toISOString(), bootstrapStatus: "awaiting-channel-commit", envPolicy: "read-through-no-copy", runtimePathsUntracked: runtimePathsUntracked.length,
    };
    const next = { ...registry, engine: { root: path.resolve(engineRoot), branch: gitBranch(engineRoot), head: gitHead(engineRoot) }, channels: { ...registry.channels, [slug]: record } };
    writeRegistry(engineRoot, next);
    console.log(JSON.stringify({ schemaVersion: 1, status: "created", ...record, registry: registryPathForEngine(engineRoot), next: "review and commit channel-owned bootstrap files and runtime index removals before syncing a tagged release" }, null, 2));
  } catch (error) {
    git(engineRoot, ["worktree", "remove", "--force", target], { allowFailure: true });
    throw error;
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  try { main(); }
  catch (error) { console.error(`channel_init: ${error.message}`); process.exitCode = 1; }
}
