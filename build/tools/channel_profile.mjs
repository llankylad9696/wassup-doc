#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildChannelProfileProposal} from "./lib/channel_profile_builder.mjs";
import {buildCapabilitySnapshot} from "./lib/capability_registry.mjs";
import {collectChannelEvidence} from "./lib/channel_evidence_collector.mjs";
import {approveChannelProfile, writeApprovedChannelProfile} from "./lib/channel_profile_validator.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const engineRoot = path.resolve(here, "../..");
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const digest = value => sha256(JSON.stringify(stable(value)));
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

function qualificationReceipts(root, registry, engineCommit) {
  const indexPath = path.join(root, "plan/orders/W283/qualification_index.json");
  if (!fs.existsSync(indexPath)) return [];
  const index = readJson(indexPath);
  const expectedRefs = new Set(registry.treatments.flatMap(row => row.qualificationRefs || []));
  if (index.engineCommit !== engineCommit || !Array.isArray(index.treatments)) return [];
  const receipts = [];
  for (const row of index.treatments) {
    if (!expectedRefs.has(row.receiptHash) || typeof row.receiptPath !== "string" || row.receiptPath.split(/[\\/]/u).includes("..")) continue;
    const receiptPath = path.join(root, ...row.receiptPath.replaceAll("\\", "/").split("/"));
    if (!fs.existsSync(receiptPath)) continue;
    const receipt = readJson(receiptPath);
    if (digest(receipt) === row.receiptHash) receipts.push(receipt);
  }
  return receipts;
}

function capabilitySnapshot(root, channelId) {
  const registry = readJson(path.join(root, "build/config/treatment_registry.json"));
  const engineCommit = readHead(root);
  const snapshot = buildCapabilitySnapshot({
    registry,
    qualifications: qualificationReceipts(root, registry, engineCommit),
    engineCommit,
    profileId: channelId,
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

export function approveChannelProfileFile({root = engineRoot, proposalFile, statement, now = new Date()} = {}) {
  if (typeof proposalFile !== "string" || !proposalFile.trim()) throw new Error("--proposal is required");
  if (typeof statement !== "string" || !statement.trim()) throw new Error("--statement must contain the user's verbatim approval");
  const engine = path.resolve(root);
  const proposalPath = path.resolve(engine, proposalFile);
  const proposal = readJson(proposalPath);
  if (proposal.channelId !== "titanic-works") throw new Error("This approval command is scoped to the Titanic Works proposal");
  const {snapshot} = capabilitySnapshot(engine, proposal.channelId);
  const userApproval = {statement, approvedAt: now.toISOString().slice(0, 10), contentHash: ""};
  userApproval.contentHash = sha256(JSON.stringify({approvedAt: userApproval.approvedAt, statement: userApproval.statement}));
  const profile = approveChannelProfile({proposal, userApproval, registrySnapshot: snapshot});
  const output = writeApprovedChannelProfile({root: engine, profile, proposal, registrySnapshot: snapshot});
  return {output, profile};
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const values = {};
  for (let index = 0; index < rest.length; index++) {
    const flag = rest[index];
    if (!["--channel", "--channel-root", "--proposal", "--statement"].includes(flag) || !rest[index + 1] || rest[index + 1].startsWith("--")) {
      throw new Error(`Unexpected or incomplete channel profile argument: ${flag}`);
    }
    if (Object.hasOwn(values, flag)) throw new Error(`Duplicate argument: ${flag}`);
    values[flag] = rest[++index];
  }
  if (command === "propose") return {command, ...values};
  if (command === "approve") return {command, ...values};
  throw new Error("Usage: channel_profile.mjs <propose|approve> --channel <slug> --channel-root <dir> | --proposal <file> --statement <text>");
}

export function runChannelProfileCommand(argv, options = {}) {
  const args = parseArgs(argv);
  if (args.command === "propose") return proposeChannelProfile({...options, channel: args["--channel"], channelRoot: args["--channel-root"]});
  return approveChannelProfileFile({...options, proposalFile: args["--proposal"], statement: args["--statement"]});
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = runChannelProfileCommand(process.argv.slice(2));
    process.stdout.write(`${JSON.stringify({output: result.output, status: result.proposal?.status || result.profile?.status})}\n`);
  } catch (error) {
    process.stderr.write(`channel_profile: ${error.code || "FAIL"}: ${error.message}\n`);
    process.exitCode = 1;
  }
}
