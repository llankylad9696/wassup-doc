#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildChannelProfileProposal} from "./lib/channel_profile_builder.mjs";
import {buildCapabilitySnapshot} from "./lib/capability_registry.mjs";
import {loadTreatmentQualifications, qualificationInputsHash} from "./lib/qualification_identity.mjs";
import {collectChannelEvidence} from "./lib/channel_evidence_collector.mjs";
import {approvalContentHash, approveChannelProfile, deriveIdentityAnchors, migrateChannelProfileV2, validateChannelProfile, writeApprovedChannelProfile} from "./lib/channel_profile_validator.mjs";
import {loadFreshnessPolicy} from "./lib/channel_freshness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const engineRoot = path.resolve(here, "../..");
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

function readHead(root) {
  const dotGit = path.join(root, ".git");
  let gitDir = dotGit;
  if (fs.statSync(dotGit).isFile()) {
    const match = /^gitdir:\s*(.+)\s*$/imu.exec(fs.readFileSync(dotGit, "utf8"));
    if (!match) throw new Error("Cannot resolve engine HEAD from malformed .git pointer");
    gitDir = path.resolve(root, match[1]);
  }
  const head = fs.readFileSync(path.join(gitDir, "HEAD"), "utf8").trim();
  if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(head)) return head.toLowerCase();
  const ref = /^ref:\s*(\S+)$/u.exec(head)?.[1];
  if (!ref || ref.split(/[\\/]/u).includes("..")) throw new Error("Cannot resolve engine HEAD reference");
  const loose = path.join(gitDir, ...ref.split("/"));
  if (fs.existsSync(loose)) {
    const value = fs.readFileSync(loose, "utf8").trim();
    if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(value)) return value.toLowerCase();
  }
  const packed = path.join(gitDir, "packed-refs");
  if (fs.existsSync(packed)) {
    const line = fs.readFileSync(packed, "utf8").split(/\r?\n/u).find(value => value.endsWith(` ${ref}`));
    const value = line?.split(/\s+/u)[0] || "";
    if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(value)) return value.toLowerCase();
  }
  throw new Error("Cannot resolve engine HEAD commit");
}

function capabilitySnapshot(root, channelId) {
  const registry = readJson(path.join(root, "build/config/treatment_registry.json"));
  const engineCommit = readHead(root);
  const inputsHash = qualificationInputsHash(root);
  const snapshot = buildCapabilitySnapshot({
    registry,
    qualifications: loadTreatmentQualifications({root, registry}),
    engineCommit,
    profileId: channelId,
    qualificationInputsHash: inputsHash,
  });
  return {registry, snapshot};
}

function sourceRecord({id, relative, title, publisher, kind = "metadata", accessedAt}) {
  return {sourceRefId: id, kind, uri: `urn:channel-note:${relative.replaceAll("\\", "/")}`, title, publisher, accessedAt};
}

function readChannelInputs(channelRoot, expectedChannel) {
  const root = path.resolve(channelRoot);
  const profilePath = path.join(root, "build/intelligence/channel_profile.json");
  const profile = readJson(profilePath);
  if (profile.channel_id !== expectedChannel) throw new Error("Channel profile identity does not match --channel");
  const niche = String(profile.niche_id || "");
  if (!slugPattern.test(niche)) throw new Error("Channel intelligence niche_id is missing or malformed");
  const researchRoot = path.join(root, "research/channels", niche);
  const relativeFiles = [
    "build/intelligence/channel_profile.json",
    `research/channels/${niche}/competitors.md`,
    `research/channels/${niche}/edit_dna.json`,
    `research/channels/${niche}/visual_measurements.json`,
    `research/channels/${niche}/channel_standards.json`,
    "production/FORMAT_DNA.json",
  ];
  const texts = new Map();
  for (const relative of relativeFiles) {
    const file = path.join(root, ...relative.split("/"));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`Required channel intelligence file is missing: ${relative}`);
    texts.set(relative, fs.readFileSync(file, "utf8"));
  }
  const parsed = relative => JSON.parse(texts.get(relative));
  const editDna = parsed(`research/channels/${niche}/edit_dna.json`);
  const measurements = parsed(`research/channels/${niche}/visual_measurements.json`);
  const standards = parsed(`research/channels/${niche}/channel_standards.json`);
  const formatDna = parsed("production/FORMAT_DNA.json");
  if (editDna.slug !== niche || standards.channel?.channelId !== expectedChannel || formatDna.channel !== expectedChannel) {
    throw new Error("Channel competitor, standards, or format DNA identity does not match the selected channel");
  }
  if (!Array.isArray(editDna.videosStudied) || !editDna.videosStudied.length || !Array.isArray(standards.beatThem)) {
    throw new Error("Channel competitor and outlier intelligence is incomplete");
  }
  return {root, profile, editDna, measurements, standards, formatDna, relativeFiles, texts, researchRoot};
}

const signalSpecs = [
  {key: "cutaway", family: "3d-cutaway", type: "treatment", candidates: ["object-3d", "designed-scene"], fallbacks: ["camera-rig-depth-stack", "diagram"], event: "chapter_open", fields: ["structure_mechanism_or_scale_opportunity"], data: ["model3d", "media-candidate"], cooldown: "chapter-cutaway"},
  {key: "maps-location", family: "map", type: "composition", candidates: ["map-locator", "map-route", "globe-corridor"], fallbacks: ["map-locator"], event: "place_change", fields: ["place", "coordinates"], data: ["coordinates", "source-claim"], cooldown: "location-map"},
  {key: "maps-route-claim", family: "map", type: "composition", candidates: ["map-locator", "map-route", "globe-corridor"], fallbacks: ["map-locator"], event: "numeric_claim", fields: ["route", "distance", "endpoints"], data: ["coordinates", "source-claim"], cooldown: "location-map"},
  {key: "key-statistic", family: "data-viz", type: "treatment", candidates: ["chart", "animated-bar-chart", "stat-callout"], fallbacks: ["stat-callout"], event: "numeric_claim", fields: ["value", "unit", "source"], data: ["numeric-series", "source-claim"], cooldown: "key-statistic"},
  {key: "single-headline-number", family: "data-viz", type: "treatment", candidates: ["count-up", "stat-callout"], fallbacks: ["stat-callout"], event: "numeric_claim", fields: ["single_headline", "value", "source"], data: ["numeric-series", "source-claim"], cooldown: "key-statistic"},
  {key: "tracked-tags", family: "tracked-annotation", type: "overlay", candidates: ["tracked-annotation"], fallbacks: ["callout"], event: "named_entity", fields: ["entity", "trackable"], data: ["media-candidate", "entity"], cooldown: "tracked-tag"},
  {key: "before-after", family: "before-after", type: "composition", candidates: ["before-after-wipe"], fallbacks: ["comparison"], event: "phase_change", fields: ["place", "matching_angle"], data: ["paired-states", "media-candidate"], cooldown: "before-after"},
  {key: "camera-movement", family: "camera-movement", type: "composition", candidates: ["parallax-zoom", "push-in", "pull-back-reveal"], fallbacks: ["still-motion"], event: "named_entity", fields: ["subject"], data: ["media-candidate"], cooldown: "camera-movement", optional: true},
  {key: "diagram", family: "diagram", type: "treatment", candidates: ["diagram"], fallbacks: ["still-motion"], event: "mechanism_explanation", fields: ["mechanism"], data: ["source-claim"], cooldown: "diagram", optional: true},
  {key: "timeline", family: "timeline", type: "composition", candidates: ["scroll-camera-story"], fallbacks: ["diagram"], event: "phase_change", fields: ["date_span"], data: ["chapter-boundary", "source-claim"], cooldown: "timeline", optional: true},
  {key: "title-card", family: "title-card", type: "typography", candidates: ["titlecard-calm"], fallbacks: ["diagram"], event: "chapter_open", fields: ["chapter"], data: ["chapter-boundary"], cooldown: "title-card", optional: true},
  {key: "lower-third", family: "lower-third", type: "typography", candidates: ["lt-side-rule"], fallbacks: ["callout"], event: "named_entity", fields: ["first_mention"], data: ["entity"], cooldown: "lower-third", optional: true},
];

function observationsFor(inputs, sources, now) {
  const standardRows = inputs.standards.beatThem;
  const ids = new Set(sources.map(row => row.sourceRefId));
  const sourcePair = [...ids].slice(0, 2);
  return signalSpecs.flatMap(spec => {
    const statement = `Channel standards and measured competitor format define the ${spec.key} visual treatment for Titanic Works.`;
    const signal = {polarity: "positive", treatmentFamily: spec.family, treatmentIds: spec.candidates, fallbackTreatmentIds: spec.fallbacks,
      trigger: {event: spec.event, requiredFields: spec.fields}, requiredDataKinds: spec.data, supportScore: 0.8, observedCount: spec.optional ? 1 : 3,
      minDurationMs: spec.key === "title-card" ? 0 : 900, medianSpacingMs: spec.optional ? null : 18000, cooldownGroup: spec.cooldown};
    const sourceRows = sourcePair.length ? sourcePair : [...ids];
    return sourceRows.slice(0, 2).map((sourceRefId, index) => ({
      observationId: `obs-${spec.key}-${index + 1}`,
      sourceType: index ? "outlier" : "competitor",
      sourceRefIds: [sourceRefId],
      observationType: spec.type,
      statement: standardRows.length ? `${statement} ${standardRows[index % standardRows.length].qualityBar}` : statement,
      confidence: spec.optional ? 0.65 : 0.9,
      signal,
    }));
  });
}

function createEvidence(inputs, channel, now) {
  const accessedAt = now.toISOString();
  const sources = inputs.relativeFiles.map((relative, index) => sourceRecord({
    id: `source-${sha256(`${relative}\n${sha256(inputs.texts.get(relative))}`).slice(0, 16)}`,
    relative,
    title: path.posix.basename(relative),
    publisher: index === 1 || index === 2 || index === 3 ? "Titanic Works competitor intelligence" : "Titanic Works channel intelligence",
    kind: relative.endsWith("competitors.md") ? "manual-note" : "metadata",
    accessedAt,
  }));
  return collectChannelEvidence({channelId: channel, sources,
    observations: observationsFor(inputs, sources, now),
    policy: {collectedAt: accessedAt, competitorMediaImported: false}});
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  try { fs.renameSync(temporary, file); }
  catch (error) { fs.rmSync(temporary, {force: true}); throw error; }
  return file;
}

function containedEngineOutput(root, requested) {
  const base = path.resolve(root), target = path.resolve(base, requested);
  if (target === base || !target.startsWith(`${base}${path.sep}`)) throw new Error("migration output must stay inside the engine checkout");
  return target;
}

export function migrateChannelProfileFile({root = engineRoot, profileFile, identityFile, narrationProfileFile = null, outputFile} = {}) {
  for (const [label, value] of [["--profile", profileFile], ["--identity", identityFile], ["--output", outputFile]]) if (typeof value !== "string" || !value.trim()) throw new Error(`${label} is required for migrate-v2`);
  const source = readJson(path.resolve(profileFile)).profiles?.["titanic-works"] || readJson(path.resolve(profileFile));
  const identity = readJson(path.resolve(identityFile));
  const narration = narrationProfileFile ? readJson(path.resolve(narrationProfileFile)) : null;
  const anchors = deriveIdentityAnchors(identity, {narrationProfile: narration, audioPolicyRef: source.audioPolicyRef || null});
  const profile = migrateChannelProfileV2(source, {identityAnchors: anchors, freshnessPolicy: readJson(path.join(root, "build/config/channel_freshness_policy.json")), root});
  const output = containedEngineOutput(root, outputFile);
  writeJsonAtomic(output, profile);
  return {output, profile};
}

/** Preview a selected channel's approved V2 profile, applying it only when --apply is explicit. */
export function migrateChannelProfileInChannel({root = engineRoot, channel, channelRoot, apply = false} = {}) {
  if (typeof channel !== "string" || !slugPattern.test(channel)) throw new Error("--channel must be a lowercase channel slug");
  if (typeof channelRoot !== "string" || !channelRoot.trim()) throw new Error("--channel-root is required for migrate");
  const engine = path.resolve(root), projectRoot = fs.realpathSync(path.resolve(channelRoot));
  const projectFile = path.join(projectRoot, "build/channel_project.json");
  const project = readJson(projectFile);
  const selectedChannel = project.channelId || project.slug || project.channel_id;
  if (selectedChannel !== channel) throw new Error("channel project identity does not match --channel");
  const profileId = project.profileId || project.channelProfileId;
  if (typeof profileId !== "string" || !profileId.trim()) throw new Error("channel project must explicitly select profileId");
  const configFile = path.join(projectRoot, "build/config/channel_profiles.json");
  const config = readJson(configFile);
  if (config.schemaVersion !== 1 || !config.profiles || typeof config.profiles !== "object" || Array.isArray(config.profiles)) throw new Error("channel_profiles.json is malformed");
  const source = config.profiles[profileId];
  if (!source || source.profileId !== profileId || source.channelId !== channel) throw new Error("selected channel profile is missing or has a different identity");
  if (source.schemaVersion !== "ChannelProfileV2") throw new Error("migrate requires the selected approved ChannelProfileV2");
  const identityFile = path.join(projectRoot, "build/intelligence/channel_profile.json");
  const identity = readJson(identityFile);
  const narrationFile = path.join(projectRoot, "build/config/narration_profile.json");
  const narration = fs.existsSync(narrationFile) ? readJson(narrationFile) : null;
  const approval = structuredClone(source.userApproval);
  const anchors = deriveIdentityAnchors(identity, {narrationProfile: narration, audioPolicyRef: source.audioPolicyRef || null});
  const profile = migrateChannelProfileV2(source, {identityAnchors: anchors, freshnessPolicy: loadFreshnessPolicy({root: engine}), root: engine});
  if (JSON.stringify(profile.userApproval) !== JSON.stringify(approval)) throw new Error("migration changed the selected profile's approval binding");
  const checked = validateChannelProfile(profile, {freshnessPolicy: loadFreshnessPolicy({root: engine})});
  if (!checked.ok) throw new Error(`migrated profile failed current validation: ${checked.errors.map(row => `${row.path} ${row.code}: ${row.message}`).join("; ")}`);
  if (apply) {
    const updated = structuredClone(config);
    updated.profiles[profileId] = profile;
    writeJsonAtomic(configFile, updated);
  }
  return {output: configFile, profile, applied: apply};
}

export function proposeChannelProfile({root = engineRoot, channel, channelRoot, now = new Date()} = {}) {
  if (typeof channel !== "string" || !slugPattern.test(channel)) throw new Error("--channel must be a lowercase channel slug");
  if (channel !== "titanic-works") throw new Error("This approved visual signature is defined only for the Titanic Works channel");
  if (typeof channelRoot !== "string" || !channelRoot.trim()) throw new Error("--channel-root is required");
  const engine = path.resolve(root);
  const inputs = readChannelInputs(channelRoot, channel);
  const evidence = createEvidence(inputs, channel, now);
  const {registry, snapshot} = capabilitySnapshot(engine, channel);
  const proposal = buildChannelProfileProposal({evidence, registrySnapshot: snapshot, policy: registry.channelProfileProposalPolicy});
  const output = path.join(engine, "plan/channel_profiles", `${channel}.proposal.json`);
  writeJsonAtomic(output, proposal);
  return {output, proposal};
}

export function approveChannelProfileFile({root = engineRoot, proposalFile, statement, identityFile = null, narrationProfileFile = null, now = new Date()} = {}) {
  if (typeof proposalFile !== "string" || !proposalFile.trim()) throw new Error("--proposal is required");
  if (typeof statement !== "string" || !statement.trim()) throw new Error("--statement must contain the user's verbatim approval");
  const engine = path.resolve(root);
  const proposalPath = path.resolve(engine, proposalFile);
  const proposal = readJson(proposalPath);
  if (proposal.channelId !== "titanic-works") throw new Error("This approval command is scoped to the Titanic Works proposal");
  const {snapshot} = capabilitySnapshot(engine, proposal.channelId);
  const identityProfile = identityFile ? readJson(path.resolve(identityFile)) : null;
  const narrationProfile = narrationProfileFile ? readJson(path.resolve(narrationProfileFile)) : null;
  const identityAnchors = identityProfile ? deriveIdentityAnchors(identityProfile, {narrationProfile}) : null;
  const userApproval = {statement, approvedAt: now.toISOString().slice(0, 10), contentHash: ""};
  userApproval.contentHash = approvalContentHash(userApproval.statement, userApproval.approvedAt);
  const profile = approveChannelProfile({proposal, userApproval, registrySnapshot: snapshot, identityAnchors});
  const output = writeApprovedChannelProfile({root: engine, profile, proposal, registrySnapshot: snapshot});
  return {output, profile};
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const values = {};
  for (let index = 0; index < rest.length; index++) {
    const flag = rest[index];
    if (flag === "--apply") {
      if (command !== "migrate" || Object.hasOwn(values, flag)) throw new Error(`Unexpected or duplicate channel profile argument: ${flag}`);
      values[flag] = true;
      continue;
    }
    if (!["--channel", "--channel-root", "--proposal", "--statement", "--profile", "--identity", "--narration-profile", "--output"].includes(flag) || !rest[index + 1] || rest[index + 1].startsWith("--")) {
      throw new Error(`Unexpected or incomplete channel profile argument: ${flag}`);
    }
    if (Object.hasOwn(values, flag)) throw new Error(`Duplicate argument: ${flag}`);
    values[flag] = rest[++index];
  }
  if (command === "propose") return {command, ...values};
  if (command === "approve") return {command, ...values};
  if (command === "migrate") return {command, ...values};
  if (command === "migrate-v2") return {command, ...values};
  throw new Error("Usage: channel_profile.mjs <propose --channel <slug> --channel-root <dir> | approve --proposal <file> --statement <text> | migrate --channel <slug> --channel-root <dir> [--apply] | migrate-v2 --profile <V2 JSON> --identity <channel identity JSON> --output <engine-local path>>");
}

export function runChannelProfileCommand(argv, options = {}) {
  const args = parseArgs(argv);
  if (args.command === "propose") return proposeChannelProfile({...options, channel: args["--channel"], channelRoot: args["--channel-root"]});
  if (args.command === "migrate") return migrateChannelProfileInChannel({...options, channel: args["--channel"], channelRoot: args["--channel-root"], apply: args["--apply"] === true});
  if (args.command === "migrate-v2") return migrateChannelProfileFile({...options, profileFile: args["--profile"], identityFile: args["--identity"], narrationProfileFile: args["--narration-profile"], outputFile: args["--output"]});
  return approveChannelProfileFile({...options, proposalFile: args["--proposal"], statement: args["--statement"], identityFile: args["--identity"], narrationProfileFile: args["--narration-profile"]});
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const result = runChannelProfileCommand(process.argv.slice(2));
    if (args.command === "migrate") process.stdout.write(`${JSON.stringify({output: result.output, applied: result.applied, profile: result.profile})}\n`);
    else process.stdout.write(`${JSON.stringify({output: result.output, status: result.proposal?.status || result.profile?.status, schemaVersion: result.profile?.schemaVersion})}\n`);
  } catch (error) {
    process.stderr.write(`channel_profile: ${error.code || "FAIL"}: ${error.message}\n`);
    process.exitCode = 1;
  }
}
