import {spawn} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {appendLedgerEntry, readLedger} from "./run_ledger.mjs";
import {resolveResearchPlaceholder} from "./channel_research.mjs";
import {promptRows} from "./shot_bank.mjs";
import {writeJson, sha256File} from "./files.mjs";
import {redactSecretText} from "./secret_redaction.mjs";
import {beginStage} from "./stage_journal.mjs";
import {channelBenchmarkPath} from "./p_stage_runtime.mjs";
import {officialPrimarySource, sourceIndependenceKey} from "./claim_sources.mjs";

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const digest = value => sha256(JSON.stringify(canonical(value)));
const safeIdentity = (value, label) => {
  const normalized = String(value || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(normalized) || normalized === "." || normalized === "..") throw new TypeError(`${label} must be a safe identifier`);
  return normalized;
};
const episodePattern = /^EP\d{3}$/;
const WORKFLOW = "production/AUTHORING_MAP.json";
const RUN_FILE = episode => `research/${episode}/authoring_run.json`;
const WINNER_FILE = episode => `research/${episode}/topic_winner.json`;
const RESEARCH_FILE = episode => `research/${episode}/authoring_research.json`;
const SHOT_PROMPT_FILE = episode => `research/${episode}/shot_bank_prompt.json`;
const SHOT_BANK_FILE = episode => `research/${episode}/shot_bank.json`;
const ARCHIVE_DIR = episode => `build/runtime/evidence/${episode}/archive_pull`;
const AUDIO_FILE = episode => `assets/audio/narration/${episode}.mp3`;
const SCRIPT_FILE = episode => `scripts/${episode}/script.md`;
const NARRATION_FILE = episode => `scripts/${episode}/narration.txt`;
const BEATS_FILE = episode => `scripts/${episode}/beats.json`;
const INBOX = "production/inbox";
const INBOX_PUBLISH = "production/inbox#publish-job";
const PUBLISH_RECEIPT = episode => `research/${episode}/inbox_publish.json`;
const jobIdFor = episode => `authoring-${episode.toLowerCase()}`;

/**
 * A06: publish the authored narration + script as an autopilot inbox job (production/inbox/README.md contract: hidden staging
 * directory, complete files, job.json last, atomic rename). The persistent supervisor claims it and performs the controlled
 * intake that writes build/intake/current_input_binding.json; authoring never writes that binding itself.
 * Re-publishing identical inputs reuses the job; different inputs for an already published job fail closed (publish a revision).
 */
export function publishInboxJob({root, episode, audioFile = AUDIO_FILE(episode), scriptFile = SCRIPT_FILE(episode)}) {
  const jobId = jobIdFor(episode);
  const audio = insideRoot(root, audioFile, "narration audio"), script = insideRoot(root, scriptFile, "authored script");
  // W703: the job declares its P pipeline and its authored origin, so the claim reserves the episode A04 already
  // populated and the authored intake (build/tools/lib/authored_intake.mjs) binds it before P00.
  const manifest = {jobId, episode, pipelineId: "p00-p13-v1", origin: {kind: "authored", publishReceipt: PUBLISH_RECEIPT(episode)}, inputs: {audio: "narration.mp3", script: "script.md"}};
  const inbox = path.join(root, INBOX), finalDir = path.join(inbox, jobId);
  const want = {audioSha256: sha256File(audio), scriptSha256: sha256File(script)};
  // The supervisor moves a claimed job out of the inbox, so the receipt (not the inbox folder) is the publication record.
  const receiptFile = path.join(root, PUBLISH_RECEIPT(episode));
  if (fs.existsSync(receiptFile)) {
    const prior = readJson(receiptFile, "inbox publish receipt");
    if (prior.jobId === jobId && prior.audioSha256 === want.audioSha256 && prior.scriptSha256 === want.scriptSha256) return {...prior, reused: true};
    throw new Error(`inbox job ${jobId} was already published with different inputs; publish a revision (build/tools/publish_job_revision.mjs)`);
  }
  for (const rootDir of ["production/inbox", "production/jobs", "production/completed"]) {
    if (fs.existsSync(path.join(root, rootDir, jobId))) throw new Error(`job ${jobId} already exists under ${rootDir} without a publish receipt; refusing to publish over it`);
  }
  fs.mkdirSync(inbox, {recursive: true});
  const staging = path.join(inbox, `.incoming-${jobId}-${crypto.randomBytes(6).toString("hex")}`);
  fs.mkdirSync(staging);
  try {
    fs.copyFileSync(audio, path.join(staging, "narration.mp3"));
    fs.copyFileSync(script, path.join(staging, "script.md"));
    fs.writeFileSync(path.join(staging, "job.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    fs.renameSync(staging, finalDir);
  } catch (error) {
    fs.rmSync(staging, {recursive: true, force: true});
    throw error;
  }
  const receipt = {schemaVersion: 1, jobId, episode, jobDir: path.relative(root, finalDir).replaceAll("\\", "/"), ...want, publishedAt: new Date().toISOString()};
  writeJsonAtomic(receiptFile, receipt);
  return {...receipt, reused: false};
}

function insideRoot(root, value, label, {mustExist = true} = {}) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${label} path is required`);
  const absolute = path.resolve(root, value);
  const relative = path.relative(path.resolve(root), absolute);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error(`${label} must stay inside the project root`);
  if (mustExist && !fs.existsSync(absolute)) throw new Error(`${label} does not exist: ${value}`);
  return absolute;
}

function readJson(file, label) {
  try { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
  catch (error) { throw new Error(`${label} is unreadable or invalid JSON: ${error.message}`); }
}

function writeJsonAtomic(file, value) {
  writeJson(file, value);
}

function listInputFiles(root, value, label) {
  const absolute = insideRoot(root, value, label);
  const stat = fs.statSync(absolute);
  if (stat.isFile()) return [{path: path.relative(root, absolute).replaceAll("\\", "/"), sha256: sha256File(absolute)}];
  if (!stat.isDirectory()) throw new Error(`${label} must be a file or directory`);
  const files = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`${label} contains a symbolic link: ${path.relative(root, file)}`);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) files.push({path: path.relative(root, file).replaceAll("\\", "/"), sha256: sha256File(file)});
    }
  };
  visit(absolute);
  return files;
}

function hashPath(root, value, label) {
  return listInputFiles(root, value, label);
}

function outputSnapshot(root, relative) {
  const absolute = path.resolve(root, relative);
  const rel = path.relative(path.resolve(root), absolute);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error(`authoring output escapes project root: ${relative}`);
  if (!fs.existsSync(absolute)) return null;
  const stat = fs.lstatSync(absolute);
  if (stat.isSymbolicLink()) throw new Error(`authoring output must not be a symbolic link: ${relative}`);
  if (stat.isFile()) return {path: relative, sha256: sha256File(absolute), bytes: stat.size, mtimeMs: stat.mtimeMs};
  if (!stat.isDirectory()) return null;
  const files = [];
  const visit = (directory, prefix) => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(directory, entry.name), child = `${prefix}/${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error(`authoring output contains a symbolic link: ${child}`);
      if (entry.isDirectory()) visit(file, child);
      else if (entry.isFile()) files.push({path: child, sha256: sha256File(file), bytes: fs.statSync(file).size});
    }
  };
  visit(absolute, relative);
  return {path: relative, sha256: digest(files.map(({path: file, sha256: hash}) => ({path: file, sha256: hash}))), bytes: files.reduce((sum, row) => sum + row.bytes, 0), files: files.map(({path: file, sha256: hash}) => ({path: file, sha256: hash}))};
}

function expandPath(relative, episode) {
  return String(relative).replaceAll("{episode}", episode);
}

function loadAuthoringMap(root) {
  const map = readJson(path.join(root, WORKFLOW), "AUTHORING_MAP.json");
  if (map.schemaVersion !== "AuthoringMapV1" || map.entry !== "A01" || !Array.isArray(map.stages) || map.stages.map(row => row.id).join(",") !== "A01,A02,A03,A04,A05,A06") {
    throw new Error("AUTHORING_MAP.json must define ordered A01 through A06 stages");
  }
  return map;
}

function normalizeInputs(root, inputs = {}) {
  const research = Array.isArray(inputs.research) ? inputs.research : typeof inputs.research === "string" ? inputs.research.split(",") : [];
  const researchDirs = research.map(value => String(value).trim()).filter(Boolean);
  if (!researchDirs.length) throw new TypeError("inputs.research must name one or more research directories");
  for (const directory of researchDirs) {
    const absolute = insideRoot(root, directory, "research directory");
    if (!fs.statSync(absolute).isDirectory()) throw new TypeError(`research input must be a directory: ${directory}`);
  }
  const competitors = Array.isArray(inputs.competitors) ? inputs.competitors.map(String) : String(inputs.competitors || "").split(",").map(value => value.trim()).filter(Boolean);
  return {
    candidates: inputs.candidates == null || inputs.candidates === "" ? null : String(inputs.candidates),
    slate: inputs.slate == null || inputs.slate === "" ? null : String(inputs.slate),
    research: researchDirs,
    terms: String(inputs.terms || ""),
    benchmark: inputs.benchmark == null || inputs.benchmark === "" ? null : String(inputs.benchmark),
    competitors,
  };
}

function researchLedgerPaths(root, episode) {
  const profileFile = path.join(root, "build", "intelligence", "channel_profile.json");
  const profile = readJson(profileFile, "channel profile");
  const claims = resolveResearchPlaceholder(root, "{channelProfile.research.claimsFile}", episode, profile);
  const sources = resolveResearchPlaceholder(root, "{channelProfile.research.sourcesFile}", episode, profile);
  if (!claims || !sources) throw new Error("channel profile must configure research.claimsFile and research.sourcesFile for A04");
  return {profile, claims, sources};
}

function materializeWinner(root, episode) {
  const decision = readJson(path.join(root, "research", episode, "topic_decision.json"), "TopicDecisionV1");
  if (decision.schemaVersion !== "TopicDecisionV1" || !decision.winner || typeof decision.winner !== "object") throw new Error("topic_decision.json has no TopicDecisionV1 winner");
  const file = path.join(root, WINNER_FILE(episode));
  writeJsonAtomic(file, decision.winner);
  return file;
}

// The channel claim ledger cites its sources as support[].source_id; A04 and the P01 package bind claim.sourceIds.
// This is the one declared conversion between the two shapes (W703: the fixtures used sourceIds, so the real ledger
// would have failed every beat with "no source IDs" at the end of A04). An explicit sourceIds list wins.
function claimCitable(sources) {
  const keys = new Set();
  for (const source of sources) { try { keys.add(sourceIndependenceKey(source)); } catch { return false; } }
  return keys.size >= 2 || (sources.length > 0 && sources.every(officialPrimarySource));
}

export function ledgerClaimSourceIds(claim) {
  if (Array.isArray(claim?.sourceIds)) return [...new Set(claim.sourceIds.map(String).filter(Boolean))];
  const support = Array.isArray(claim?.support) ? claim.support : [];
  return [...new Set(support.map(row => String(row?.source_id ?? row?.sourceId ?? "")).filter(Boolean))];
}

export function materializeResearchInput(root, episode) {
  const {claims, sources} = researchLedgerPaths(root, episode);
  const claimDoc = readJson(insideRoot(root, claims, "claim ledger"), "claim ledger");
  const sourceDoc = readJson(insideRoot(root, sources, "source ledger"), "source ledger");
  if (!Array.isArray(claimDoc.claims) || !Array.isArray(sourceDoc.sources)) throw new Error("A02 claim and source ledgers must contain claims[] and sources[]");
  const sourceIds = new Set(sourceDoc.sources.map(source => String(source?.id ?? "")));
  const sourceById = new Map(sourceDoc.sources.map(source => [String(source?.id ?? ""), source]));
  const normalized = claimDoc.claims.map(claim => {
    const ids = ledgerClaimSourceIds(claim);
    if (claim?.status === "verified" && !ids.length) throw new Error(`verified ledger claim ${claim?.id} cites no source`);
    const unknown = ids.filter(id => !sourceIds.has(id));
    if (unknown.length) throw new Error(`ledger claim ${claim?.id} cites sources missing from the source ledger: ${unknown.join(", ")}`);
    // A verified claim the package rule cannot accept (one secondary publisher) is withheld from drafting, so A04 never
    // writes a script that fails validation at its last step (W703; user 2026-10-21: no spoken source attribution).
    if (claim?.status === "verified" && !claimCitable(ids.map(id => sourceById.get(id)))) return {...claim, sourceIds: ids, status: "uncitable", statusReason: "rests on a single non-official publisher"};
    return {...claim, sourceIds: ids};
  });
  const output = path.join(root, RESEARCH_FILE(episode));
  // The ledger records the access date as source.accessed (or the ledger-level access_date); the package binds accessedAt.
  const packagedSources = sourceDoc.sources.map(source => source?.accessedAt ? source : {...source, accessedAt: source?.accessed || sourceDoc.access_date || claimDoc.access_date || null});
  for (const source of packagedSources) if (!source.accessedAt) throw new Error(`ledger source ${source?.id} has no access date`);
  writeJsonAtomic(output, {schemaVersion: "ClaimLedgerV1", claims: normalized, sources: packagedSources});
  return output;
}

function materializeShotPrompt(root, episode) {
  const bank = readJson(path.join(root, SHOT_BANK_FILE(episode)), "ShotBankV1");
  const output = path.join(root, SHOT_PROMPT_FILE(episode));
  writeJsonAtomic(output, {schemaVersion: "ShotBankPromptV1", items: promptRows(bank)});
  return output;
}

function benchmarkInput(root, inputs) {
  const benchmark = inputs.benchmark || channelBenchmarkPath(root);
  if (!benchmark) throw new Error("an explicit --benchmark input is required because build/channel_project.json has no domainStrategy");
  return benchmark;
}

function competitorIds(root, input) {
  if (input.competitors.length) return input.competitors;
  const benchmark = benchmarkInput(root, input);
  const value = readJson(insideRoot(root, benchmark, "benchmark"), "BenchmarkV1");
  return (value.videos || []).filter(row => row?.status === "ok" && typeof row.videoId === "string").slice(0, 2).map(row => row.videoId);
}

export function stageCommands({root, episode, channel, inputs, stageId}) {
  const topicWinner = WINNER_FILE(episode), researchInput = RESEARCH_FILE(episode), shotPrompt = SHOT_PROMPT_FILE(episode);
  if (stageId === "A01") {
    if (!inputs.candidates && inputs.slate) {
      const candidates = `research/${episode}/topic_candidates.json`;
      return [
        {executable: "build/tools/topic_candidates.mjs", args: ["--episode", episode, "--research", inputs.research.join(","), "--slate", inputs.slate]},
        {executable: "build/tools/topic_select.mjs", args: ["--candidates", candidates, "--research", inputs.research.join(","), "--episode", episode]},
      ];
    }
    if (!inputs.candidates) return [];
    return [{executable: "build/tools/topic_select.mjs", args: ["--candidates", inputs.candidates, "--research", inputs.research.join(","), "--episode", episode]}];
  }
  if (stageId === "A02") return [{executable: "build/tools/research_retrieve.mjs", args: ["--episode", episode, "--topic", topicWinner]}];
  if (stageId === "A03") return [
    {executable: "build/tools/archive_pull_probe.mjs", args: ["--terms", inputs.terms, "--out", ARCHIVE_DIR(episode)]},
    {executable: "build/tools/build_shot_bank.mjs", args: ["--episode", episode, "--pull", `${ARCHIVE_DIR(episode)}/archive_pull.json`]},
  ];
  if (stageId === "A04") {
    const benchmark = benchmarkInput(root, inputs);
    const ids = competitorIds(root, inputs);
    if (ids.length !== 2 || new Set(ids).size !== 2) throw new Error("A04 requires exactly two distinct competitor IDs from --competitors or the benchmark");
    return [{executable: "build/tools/author_script.mjs", args: ["--episode", episode, "--topic", topicWinner, "--research", researchInput, "--shot-bank", shotPrompt, "--shot-bank-items", SHOT_BANK_FILE(episode), "--benchmark", benchmark, "--competitors", ids.join(",")]}];
  }
  if (stageId === "A05") return [{executable: "build/tools/tts_ai33.mjs", args: ["--episode", episode, "--script", NARRATION_FILE(episode), "--beats", BEATS_FILE(episode), "--out", AUDIO_FILE(episode)]}];
  if (stageId === "A06") return [{executable: INBOX_PUBLISH, args: ["--episode", episode]}];
  throw new Error(`unknown authoring stage ${stageId}`);
}

function actualCompetitors(root, input) {
  if (input.competitors.length) return input.competitors;
  return competitorIds(root, input);
}

const STAGE_HEARTBEAT_MS = 30_000;

export async function executeCommand({root, episode, channel, command, stageId}) {
  if (command.executable === INBOX_PUBLISH) {
    try { return {exitCode: 0, result: publishInboxJob({root, episode})}; }
    catch (error) { return {exitCode: 1, error}; }
  }
  // Guarded tools (research_retrieve -> verifyGateIntegrity, merge_research_evidence) require a live stage-journal capability:
  // each A-stage command runs under its own journal entry, heartbeat and one-time token, like the P-stage wrapper.
  const token = crypto.randomBytes(32).toString("hex");
  // Authoring precedes the episode job (A06 publishes it), so the journal entry binds no episode authority; the episode travels
  // in details and EPISODE_ID.
  const tracker = beginStage(stageId, {root, episode: "", command: ["node", command.executable, ...command.args],
    details: {internalTokenHash: sha256(token), approvedScript: command.executable, declaredStage: stageId, authoringEpisode: episode, allowDescendants: true}});
  const heartbeat = setInterval(() => { try { tracker.heartbeat(`${stageId} ${command.executable}`); } catch {} }, STAGE_HEARTBEAT_MS);
  try {
    const result = await new Promise(resolve => {
      const child = spawn(process.execPath, [path.join(root, command.executable), ...command.args], {
        cwd: root,
        env: {...process.env, EPISODE_ID: episode, STAGE_RUN_ID: tracker.runId, PIPELINE_INTERNAL_TOKEN: token, PIPELINE_STAGE_OWNER_PID: String(process.pid)},
        stdio: ["ignore", "inherit", "inherit"],
        shell: false,
        windowsHide: true,
      });
      child.on("error", error => resolve({exitCode: 1, error}));
      child.on("close", code => resolve({exitCode: Number.isInteger(code) ? code : 1, error: null}));
    });
    if (result.exitCode === 0) tracker.complete({summary: `${stageId} ${command.executable} exited 0`});
    else tracker.fail(result.error || new Error(`${command.executable} exited ${result.exitCode}`));
    return result;
  } finally {
    clearInterval(heartbeat);
  }
}

function stageOutputPaths(root, mapRow, episode, stageId) {
  const outputs = mapRow.outputs.map(value => expandPath(value, episode));
  if (stageId === "A02") {
    try {
      const {claims, sources} = researchLedgerPaths(root, episode);
      outputs.push(claims, sources);
    } catch { /* Required A02 configuration is reported by the stage execution path. */ }
  }
  return [...new Set(outputs)];
}

function stageInputFiles(root, episode, inputs, stageId) {
  if (stageId === "A01") {
    if (!inputs.candidates && inputs.slate) {
      return [...inputs.research.flatMap(directory => hashPath(root, directory, "research directory")),
        ...hashPath(root, inputs.slate, "topic slate"),
        ...hashPath(root, "build/config/platform_compliance_policy.json", "platform compliance policy")];
    }
    if (!inputs.candidates) return hashPath(root, `research/${episode}/topic_decision.json`, "existing topic decision");
    const rows = [...hashPath(root, inputs.candidates, "topic candidates"), ...inputs.research.flatMap(directory => hashPath(root, directory, "research directory")), ...hashPath(root, "build/config/platform_compliance_policy.json", "platform compliance policy")];
    try {
      const candidateRows = readJson(insideRoot(root, inputs.candidates, "topic candidates"), "topic candidates");
      for (const row of Array.isArray(candidateRows) ? candidateRows : []) if (typeof row.pull === "string") rows.push(...hashPath(root, row.pull, "topic archive pull"));
    } catch { /* The CLI reports malformed candidate data with its exact input error. */ }
    return rows;
  }
  if (stageId === "A02") return hashPath(root, WINNER_FILE(episode), "topic winner");
  if (stageId === "A03") return hashPath(root, inputs.terms, "archive pull terms");
  if (stageId === "A04") {
    const benchmark = benchmarkInput(root, inputs);
    return [...hashPath(root, RESEARCH_FILE(episode), "A02 authoring research"), ...hashPath(root, SHOT_PROMPT_FILE(episode), "A03 prompt shot bank"), ...hashPath(root, benchmark, "benchmark"), ...hashPath(root, "build/intelligence/channel_profile.json", "channel profile"), ...hashPath(root, "build/config/llm_routing.json", "LLM routing"), ...hashPath(root, "production/SUPERVISOR_POLICY.json", "supervisor policy"), {competitors: actualCompetitors(root, inputs)}];
  }
  if (stageId === "A05") return [...hashPath(root, NARRATION_FILE(episode), "authored narration"), ...hashPath(root, BEATS_FILE(episode), "authored beats"), ...hashPath(root, "build/config/narration_profile.json", "AI33 narration profile"), ...hashPath(root, "build/creative_contract.json", "creative contract"), ...hashPath(root, "build/intelligence/channel_profile.json", "channel profile")];
  if (stageId === "A06") return [...hashPath(root, AUDIO_FILE(episode), "narration audio"), ...hashPath(root, SCRIPT_FILE(episode), "authored script"), {channel: inputs.channel}];
  throw new Error(`unknown authoring stage ${stageId}`);
}

export function stageInputHash(root, episode, inputs, stageId, upstreamHashes) {
  return digest({stageId, inputs: stageInputFiles(root, episode, inputs, stageId), upstreamOutputHashes: upstreamHashes});
}

function validRecordedOutputs(root, outputs) {
  return outputs.every(relative => outputSnapshot(root, relative) !== null);
}

function outputHashes(root, outputs) {
  return outputs.map(relative => {
    const snapshot = outputSnapshot(root, relative);
    return {path: relative, sha256: snapshot?.sha256 || null};
  });
}

function nowIso(now) {
  const value = typeof now === "function" ? now() : now || new Date();
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new TypeError("now must provide a valid date");
  return date.toISOString();
}

function currentRun(root, episode) {
  const file = path.join(root, RUN_FILE(episode));
  if (!fs.existsSync(file)) return {schemaVersion: "AuthoringRunV1", episodeId: episode, stages: {}};
  const run = readJson(file, "authoring_run.json");
  if (run.schemaVersion !== "AuthoringRunV1" || run.episodeId !== episode || !run.stages || typeof run.stages !== "object") throw new Error("authoring_run.json has an invalid identity or shape");
  return run;
}

function attemptCount(root, episode, runId, stageId) {
  return readLedger({root, episodeId: episode, runId}).filter(row => row.stageId === stageId).length + 1;
}

function planStages({root, episode, input, map, runRecord, from}) {
  let upstream = [];
  const plan = [];
  for (const row of map.stages) {
    const outputs = stageOutputPaths(root, row, episode, row.id);
    let inputSha256 = null, inputError = null;
    try { inputSha256 = stageInputHash(root, episode, {...input, channel: input.channel}, row.id, upstream); }
    catch (error) { inputError = error.message; }
    const prior = runRecord.stages[row.id];
    const outputsExist = validRecordedOutputs(root, outputs);
    const reused = Boolean(prior && ["success", "reused"].includes(prior.status) && prior.inputSha256 === inputSha256 && outputsExist);
    const existingDecision = row.id === "A01" && !input.candidates && fs.existsSync(path.join(root, "research", episode, "topic_decision.json"));
    const status = reused || existingDecision ? "reuse" : "run";
    plan.push({id: row.id, executable: row.executable, inputSha256, status, reason: inputError || (existingDecision && !reused ? "A01 candidates omitted; use existing TopicDecisionV1" : reused ? "input sha256 and outputs match" : "input or output identity changed"), outputs});
    upstream = [...upstream, ...outputHashes(root, outputs)];
  }
  if (from) {
    const fromIndex = map.stages.findIndex(row => row.id === from);
    for (let index = 0; index < fromIndex; index++) {
      if (plan[index].status !== "reuse") plan[index].status = "blocked-prerequisite";
    }
  }
  return plan;
}

/** Execute the ordered, hash-reusable A01-A06 authoring front end. */
export async function runAuthoring({root = process.cwd(), episode, channel, inputs = {}, run = null, now = () => new Date(), from = null, dryRun = false} = {}) {
  const base = path.resolve(root), episodeId = String(episode || "").toUpperCase();
  if (!episodePattern.test(episodeId)) throw new TypeError("runAuthoring requires episode EP###");
  const channelId = safeIdentity(channel, "channel");
  const normalized = normalizeInputs(base, inputs);
  normalized.channel = channelId;
  if (!normalized.terms) throw new TypeError("inputs.terms is required");
  insideRoot(base, normalized.terms, "archive pull terms");
  if (normalized.benchmark) insideRoot(base, normalized.benchmark, "benchmark");
  if (normalized.candidates) insideRoot(base, normalized.candidates, "topic candidates");
  if (normalized.slate) insideRoot(base, normalized.slate, "topic slate");
  const startStage = from == null ? "A01" : String(from).toUpperCase();
  if (!/^A0[1-6]$/.test(startStage)) throw new TypeError("from must be A01 through A06");
  const map = loadAuthoringMap(base), runId = `authoring-${episodeId}`;
  const runRecord = currentRun(base, episodeId);
  const plan = planStages({root: base, episode: episodeId, input: normalized, map, runRecord, from: startStage});
  if (dryRun) return {status: "dry-run", episodeId, channel: channelId, plan};

  const ledgerRows = readLedger({root: base, episodeId, runId});
  const startIndex = map.stages.findIndex(row => row.id === startStage);
  let completedOutputs = [];
  for (let index = 0; index < map.stages.length; index++) {
    const mapRow = map.stages[index], stageId = mapRow.id;
    const outputs = stageOutputPaths(base, mapRow, episodeId, stageId);
    if (index < startIndex) {
      const priorPlan = plan[index];
      if (priorPlan.status !== "reuse") throw new Error(`--from ${startStage} requires current reusable outputs from ${stageId}`);
    }
    const inputSha256 = stageInputHash(base, episodeId, normalized, stageId, completedOutputs);
    const prior = runRecord.stages[stageId];
    const canReuse = prior && ["success", "reused"].includes(prior.status) && prior.inputSha256 === inputSha256 && validRecordedOutputs(base, outputs);
    const existingDecisionOnly = stageId === "A01" && !normalized.candidates && fs.existsSync(path.join(base, "research", episodeId, "topic_decision.json"));
    const beforeSnapshots = new Map(outputs.map(relative => [relative, outputSnapshot(base, relative)]));
    const startedAt = nowIso(now), startedClock = process.hrtime.bigint();
    let exitCode = 0, status = "success", reused = false, errorMessage = null;
    if (index < startIndex || canReuse || existingDecisionOnly) {
      reused = true; status = "reused";
      if (existingDecisionOnly && stageId === "A01" && !fs.existsSync(path.join(base, WINNER_FILE(episodeId)))) materializeWinner(base, episodeId);
    } else {
      try {
        const commands = stageCommands({root: base, episode: episodeId, channel: channelId, inputs: normalized, stageId});
        if (typeof run === "function") {
          const result = await run({root: base, episode: episodeId, channel: channelId, stageId, executable: mapRow.executable, commands, outputs});
          exitCode = typeof result === "number" ? result : Number(result?.exitCode ?? result?.status ?? 0);
          if (!Number.isInteger(exitCode)) exitCode = 1;
        } else {
          for (const command of commands) {
            const result = await executeCommand({root: base, episode: episodeId, channel: channelId, command, stageId});
            if (result.exitCode !== 0) { exitCode = result.exitCode; break; }
          }
        }
        if (exitCode === 0) {
          if (stageId === "A01") materializeWinner(base, episodeId);
          if (stageId === "A02") materializeResearchInput(base, episodeId);
          if (stageId === "A03") materializeShotPrompt(base, episodeId);
          if (!validRecordedOutputs(base, outputs)) {
            exitCode = 1;
            errorMessage = `stage ${stageId} exited successfully but did not produce every declared output`;
          }
        }
      } catch (error) {
        exitCode = Number.isInteger(error?.exitCode) ? error.exitCode : 1;
        errorMessage = redactSecretText(String(error?.message || `stage ${stageId} failed`), {root: base}).replace(/[\r\n]+/g, " ").slice(0, 500);
      }
      if (exitCode !== 0) status = "failed";
    }
    const endedAt = nowIso(now), wallClockMs = Number((process.hrtime.bigint() - startedClock) / 1000000n);
    const snapshots = outputs.map(relative => [relative, outputSnapshot(base, relative)]).filter(([, snapshot]) => snapshot);
    const bytesWritten = reused ? 0 : snapshots.reduce((sum, [relative, after]) => {
      const before = beforeSnapshots.get(relative);
      return sum + (!before || before.sha256 !== after.sha256 || before.mtimeMs !== after.mtimeMs ? after.bytes : 0);
    }, 0);
    const attempt = ledgerRows.filter(row => row.stageId === stageId).length + 1;
    appendLedgerEntry({root: base, episodeId, runId, stageId, attempt, startedAt, endedAt, wallClockMs, modelCalls: [], providerCalls: {}, bytesWritten, bytesDeleted: 0, status});
    ledgerRows.push({stageId});
    runRecord.stages[stageId] = {
      inputSha256,
      upstreamOutputHashes: completedOutputs,
      outputs: outputHashes(base, outputs),
      status,
      exitCode,
      reused,
      attempt,
      startedAt,
      endedAt,
      wallClockMs,
      bytesWritten,
      ...(errorMessage ? {error: errorMessage} : {}),
    };
    runRecord.updatedAt = endedAt;
    writeJsonAtomic(path.join(base, RUN_FILE(episodeId)), runRecord);
    if (exitCode !== 0) {
      const error = new Error(errorMessage || `authoring stage ${stageId} failed with exit code ${exitCode}`);
      error.exitCode = exitCode;
      error.stageId = stageId;
      throw error;
    }
    completedOutputs = [...completedOutputs, ...outputHashes(base, outputs)];
  }
  return {status: "completed", episodeId, runId, stages: structuredClone(runRecord.stages)};
}

export function printAuthoringPlan(plan, stream = process.stdout) {
  stream.write(`${JSON.stringify(plan, null, 2)}\n`);
}
