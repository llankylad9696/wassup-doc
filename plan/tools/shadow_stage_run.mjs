#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";
import {computeCurrentEngineTreeHash, computeEngineTreeHash, engineTreeEntries, globPathMatches, loadEngineTreePolicy} from "../../build/tools/lib/engine_tree.mjs";
import {redactSecretText} from "../../build/tools/lib/secret_redaction.mjs";
import {publishMediaFlowGate} from "../../build/tools/publish_media_flow_gate.mjs";

const ENGINE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRATCH_ROOT = path.join(ENGINE_ROOT, ".tmp", "shadow-runs");
// The W103 offline fixture skips source checkouts with .tmp in their ancestry.
const RELEASE_SCRATCH_ROOT = path.join(ENGINE_ROOT, ".shadow-release-checkouts");
const COPY_EXTENSIONS = new Set([".json", ".md", ".txt", ".csv", ".tsv", ".yaml", ".yml", ".xml", ".html", ".css", ".js", ".mjs", ".cjs", ".srt", ".vtt", ".sh", ".cmd", ".ps1"]);
const OMIT_DIRS = new Set([".git", "node_modules", ".tmp", ".codex", ".supervisor-lease", "secrets"]);
const OMIT_FILES = new Set([".env", ".env.local", "credentials.md"]);
const SECRET_ENV = /(API[_-]?KEY|ACCESS[_-]?TOKEN|AUTH|SECRET|PASSWORD|CREDENTIAL|PRIVATE[_-]?KEY|GEMINI|ANTHROPIC|OPENAI|ASSEMBLYAI|ELEVENLABS|PIXABAY|PEXELS)/i;
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");

function git(root, args) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`git ${args[0]} failed: ${String(result.stderr || result.error?.message || result.status).trim()}`);
  return String(result.stdout || "").trim();
}

function safeSourceRoot(value) {
  const root = fs.realpathSync(path.resolve(value));
  if (!fs.statSync(root).isDirectory()) throw new Error("--channel must name a directory");
  const rel = path.relative(ENGINE_ROOT, root);
  if (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel)) throw new Error("--channel must be outside the engine checkout");
  return root;
}

function copyChannelState(sourceRoot, destinationRoot) {
  const stats = {files: 0, bytes: 0, omittedMediaOrBinary: 0, omittedSecrets: 0, omittedLinks: 0};
  const walk = (from, to) => {
    for (const entry of fs.readdirSync(from, {withFileTypes: true})) {
      const source = path.join(from, entry.name), target = path.join(to, entry.name);
      if (entry.isSymbolicLink()) { stats.omittedLinks += 1; continue; }
      if (entry.isDirectory()) {
        if (OMIT_DIRS.has(entry.name.toLowerCase())) { stats.omittedMediaOrBinary += 1; continue; }
        fs.mkdirSync(target, {recursive: true});
        walk(source, target);
        continue;
      }
      if (!entry.isFile()) continue;
      const name = entry.name.toLowerCase(), ext = path.extname(name);
      if (OMIT_FILES.has(name) || (name.startsWith(".env.") && name !== ".env.example") || /(?:secret|credential|api[-_]?key|access[-_]?token|refresh[-_]?token)/i.test(name)) { stats.omittedSecrets += 1; continue; }
      if (!COPY_EXTENSIONS.has(ext)) { stats.omittedMediaOrBinary += 1; continue; }
      const before = fs.statSync(source);
      const bytes = fs.readFileSync(source);
      if (bytes.includes(0)) { stats.omittedMediaOrBinary += 1; continue; }
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, bytes, {flag: "w"});
      const after = fs.statSync(source);
      if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino || sha256(bytes) !== sha256(fs.readFileSync(source))) {
        throw new Error(`channel input changed during the shadow snapshot: ${path.relative(sourceRoot, source)}`);
      }
      stats.files += 1;
      stats.bytes += bytes.length;
    }
  };
  fs.mkdirSync(destinationRoot, {recursive: true});
  walk(sourceRoot, destinationRoot);
  return stats;
}

function copyGateState(sourceRoot, destinationRoot) {
  const sourceManifest = path.join(sourceRoot, "build/gate_manifest.json"), targetManifest = path.join(destinationRoot, "build/gate_manifest.json");
  const sourceEvidence = path.join(sourceRoot, "build/gate_evidence"), targetEvidence = path.join(destinationRoot, "build/gate_evidence");
  if (!fs.lstatSync(sourceManifest).isFile() || !fs.lstatSync(sourceEvidence).isDirectory()) throw new Error("channel gate manifest or evidence directory is unsafe");
  fs.mkdirSync(path.dirname(targetManifest), {recursive: true});
  fs.copyFileSync(sourceManifest, targetManifest);
  const manifestBytes = fs.readFileSync(sourceManifest);
  if (sha256(manifestBytes) !== sha256(fs.readFileSync(targetManifest))) throw new Error("channel gate manifest changed during the shadow snapshot");
  fs.mkdirSync(targetEvidence, {recursive: true});
  let evidenceCount = 0;
  for (const entry of fs.readdirSync(sourceEvidence, {withFileTypes: true})) {
    if (entry.isSymbolicLink() || !entry.isFile() || !/^[0-9a-f]{64}\.json$/i.test(entry.name)) throw new Error(`channel gate evidence contains an unsafe or malformed entry: ${entry.name}`);
    const source = path.join(sourceEvidence, entry.name), target = path.join(targetEvidence, entry.name);
    const before = fs.statSync(source), bytes = fs.readFileSync(source);
    fs.writeFileSync(target, bytes, {flag: "w"});
    const after = fs.statSync(source);
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino || sha256(bytes) !== sha256(fs.readFileSync(source)) || sha256(bytes) !== sha256(fs.readFileSync(target))) {
      throw new Error(`channel gate evidence changed during the shadow snapshot: ${entry.name}`);
    }
    evidenceCount += 1;
  }
  return {manifestSha256: sha256(fs.readFileSync(targetManifest)), evidenceCount};
}

function releaseIdentity(channelRoot) {
  const adoptionPath = path.join(channelRoot, "build/runtime/engine_release_adoption.json");
  const adoption = JSON.parse(fs.readFileSync(adoptionPath, "utf8"));
  if (adoption.schemaVersion !== 1 || !/^[0-9a-f]{64}$/i.test(adoption.engineTreeHash || "") || !/^[0-9a-f]{40}$/i.test(adoption.sourceCommit || "")) {
    throw new Error("channel engine release adoption record is missing or malformed");
  }
  const hash = adoption.engineTreeHash.toLowerCase(), commit = adoption.sourceCommit.toLowerCase();
  const recordPath = path.join(channelRoot, "build/releases", `${hash}.json`);
  const record = JSON.parse(fs.readFileSync(recordPath, "utf8"));
  if (record.engineTreeHash !== hash || String(record.sourceCommit || record.commit || "").toLowerCase() !== commit || record.status !== "passed") {
    throw new Error("adopted engine release record does not match the channel adoption identity");
  }
  return {hash, commit, recordPath};
}

function checkoutRelease(runRoot, release) {
  const sourceRoot = ENGINE_ROOT, engineCopy = path.join(runRoot, "release-engine");
  fs.mkdirSync(engineCopy, {recursive: true});
  git(engineCopy, ["init", "--quiet"]);
  const objectDir = git(sourceRoot, ["rev-parse", "--path-format=absolute", "--git-path", "objects"]);
  fs.mkdirSync(path.join(engineCopy, ".git", "objects", "info"), {recursive: true});
  fs.writeFileSync(path.join(engineCopy, ".git", "objects", "info", "alternates"), `${objectDir}\n`, "utf8");
  git(sourceRoot, ["cat-file", "-e", `${release.commit}^{commit}`]);
  git(engineCopy, ["update-ref", "refs/heads/shadow-release", release.commit]);
  git(engineCopy, ["checkout", "--quiet", "--detach", release.commit]);
  const tree = computeEngineTreeHash(engineCopy, "HEAD");
  if (tree.hash !== release.hash) throw new Error(`adopted release checkout hash mismatch: expected ${release.hash}, got ${tree.hash}`);
  return engineCopy;
}

function overlayEngineTree(engineRoot, shadowRoot) {
  const policy = loadEngineTreePolicy(engineRoot, "HEAD");
  const entries = engineTreeEntries(engineRoot, "HEAD");
  const enginePaths = new Set(entries.map(row => row.path));
  let files = 0;
  for (const entry of entries) {
    const source = path.join(engineRoot, ...entry.path.split("/"));
    const target = path.join(shadowRoot, ...entry.path.split("/"));
    const stat = fs.lstatSync(source);
    if (!stat.isFile()) throw new Error(`release engine contains a non-regular overlay entry: ${entry.path}`);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(source, target);
    files += 1;
  }
  const cleanOldEngineFiles = directory => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      const absolute = path.join(directory, entry.name), relative = path.relative(shadowRoot, absolute).replaceAll("\\", "/");
      if (entry.isDirectory()) { cleanOldEngineFiles(absolute); if (!fs.readdirSync(absolute).length) fs.rmdirSync(absolute); continue; }
      if (policy.channelOwnedPaths.some(pattern => globPathMatches(pattern, relative)) || policy.runtimeStatePaths.some(pattern => globPathMatches(pattern, relative)) || policy.releaseArtifactPaths.some(pattern => globPathMatches(pattern, relative)) || (policy.directorPaths || []).some(pattern => globPathMatches(pattern, relative))) continue;
      if (!enginePaths.has(relative) && COPY_EXTENSIONS.has(path.extname(relative).toLowerCase())) fs.rmSync(absolute, {force: true});
    }
  };
  cleanOldEngineFiles(shadowRoot);
  return {files, engineTreeHash: computeEngineTreeHash(engineRoot, "HEAD").hash};
}

function parsePackageScript(packageDoc, name) {
  const source = packageDoc.scripts?.[name];
  if (typeof source !== "string") throw new Error(`adopted package.json has no script for mapped stage: ${name}`);
  const tokens = [];
  let current = "", quoted = false;
  for (const char of source) {
    if (char === '"') { quoted = !quoted; continue; }
    if (/\s/.test(char) && !quoted) { if (current) tokens.push(current); current = ""; continue; }
    current += char;
  }
  if (quoted) throw new Error(`package script ${name} has an unterminated quote`);
  if (current) tokens.push(current);
  const runnerIndex = tokens.findIndex(value => value.replaceAll("\\", "/") === "build/tools/stage_runner.mjs");
  if (runnerIndex < 0 || !/^(?:node|node\.exe)$/i.test(tokens[0] || "")) throw new Error(`stage ${name} is not routed through the normal Node stage_runner`);
  return tokens;
}

function stageRows(shadowRoot, from, to) {
  const map = JSON.parse(fs.readFileSync(path.join(shadowRoot, "production/EXECUTION_MAP.json"), "utf8"));
  const first = Number(from.slice(1)), last = Number(to.slice(1));
  const rows = map.stages.filter(row => {
    const number = Number(String(row.id).slice(1));
    return number >= first && number <= last;
  });
  if (rows.length !== last - first + 1 || rows[0]?.id !== from || rows.at(-1)?.id !== to) throw new Error("execution map does not define every requested stage consecutively");
  return rows;
}

function readCursorProjection(file) {
  const fd = fs.openSync(file, "r"), buffer = Buffer.alloc(1024 * 1024);
  let count;
  try { count = fs.readSync(fd, buffer, 0, buffer.length, 0); } finally { fs.closeSync(fd); }
  const bytes = buffer.subarray(0, count), marker = bytes.indexOf(Buffer.from('"manifest": {'));
  if (marker < 0) {
    if (fs.statSync(file).size > buffer.length) throw new Error("large episode cursor has no bounded manifest projection");
    return JSON.parse(bytes.toString("utf8"));
  }
  const prefix = bytes.subarray(0, marker).toString("utf8").trimEnd().replace(/,\s*$/, "");
  return JSON.parse(`${prefix},"manifest":null}}}`);
}

function networkPreload(runRoot, mode) {
  const file = path.join(runRoot, "network_guard.cjs");
  const body = `const net=require("node:net"),http=require("node:http"),https=require("node:https");\nconst mode=${JSON.stringify(mode)};\nconst deny=()=>{const e=new Error(mode==="stub"?"W244 shadow network stub: outbound network disabled":"W244 shadow read-only network: only HTTP GET/HEAD are permitted");e.code="W244_EGRESS_BLOCKED";return e};\nif(mode==="stub"){const blocked=()=>{const s=new net.Socket();process.nextTick(()=>s.destroy(deny()));return s};net.connect=blocked;net.createConnection=blocked;net.Socket.prototype.connect=function(){process.nextTick(()=>this.destroy(deny()));return this;};}\nelse{for(const mod of [http,https])for(const key of ["request","get"]){const original=mod[key];mod[key]=function(...args){const opts=args.find(v=>v&&typeof v==="object")||{};const method=String(opts.method||"GET").toUpperCase();if(!["GET","HEAD"].includes(method))throw deny();return original.apply(this,args);};}const originalFetch=globalThis.fetch;if(originalFetch)globalThis.fetch=function(input,init={}){const method=String(init.method||(input&&input.method)||"GET").toUpperCase();if(!["GET","HEAD"].includes(method))return Promise.reject(deny());return originalFetch.call(this,input,init)};try{const undici=require("undici");if(undici.request){const original=undici.request;undici.request=function(...args){const opts=args.find(v=>v&&typeof v==="object")||{};if(!["GET","HEAD"].includes(String(opts.method||"GET").toUpperCase()))throw deny();return original.apply(this,args)}}}catch{}}\n`;
  fs.writeFileSync(file, body, "utf8");
  return file;
}

function filteredEnv(shadowRoot, mode, preload, flowGateEngineRoot = null) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !(mode === "stub" && SECRET_ENV.test(key)) && !["NODE_OPTIONS", "npm_lifecycle_event", "STAGE_RUN_ID", "PIPELINE_INTERNAL_TOKEN", "ENGINE_GATE_MODE", "W181_SHADOW_ONLY", "W194_REAL_COMMAND_DRYRUN_SMOKE", "W194_REAL_COMMAND_DRYRUN_SMOKE_CHILD", "W190_SHADOW_ENGINE_ROOT", "W190_SHADOW_MEDIA_FLOW_CONFIG", "W174_SHADOW_ARTIFACT_MAP"].includes(key)));
  env.NODE_OPTIONS = `--require "${preload.replaceAll("\\", "/")}"`;
  env.npm_config_offline = mode === "stub" ? "true" : "false";
  env.PRODUCTION_AGENT = "agent";
  env.EPISODE_ID = JSON.parse(fs.readFileSync(path.join(shadowRoot, "build/production_mode.json"), "utf8")).episode;
  env.W244_SHADOW_RUN = "1";
  env.W244_SHADOW_NETWORK = mode;
  if (flowGateEngineRoot) env.W190_SHADOW_ENGINE_ROOT = flowGateEngineRoot;
  env.HTTP_PROXY = "http://127.0.0.1:9";
  env.HTTPS_PROXY = "http://127.0.0.1:9";
  env.ALL_PROXY = "http://127.0.0.1:9";
  env.NO_PROXY = "localhost,127.0.0.1,::1";
  return env;
}

function runStage(shadowRoot, stage, env) {
  const packageDoc = JSON.parse(fs.readFileSync(path.join(shadowRoot, "package.json"), "utf8"));
  const tokens = parsePackageScript(packageDoc, stage.script);
  const started = Date.now();
  const result = spawnSync(process.execPath, tokens.slice(1), {
    cwd: shadowRoot,
    env: {...env, npm_lifecycle_event: stage.script},
    encoding: "utf8", windowsHide: true, shell: false, timeout: 60 * 60 * 1000, maxBuffer: 64 * 1024 * 1024,
  });
  const output = redactSecretText(`${result.stdout || ""}\n${result.stderr || ""}`, {root: shadowRoot, env});
  const outputLines = output.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const errors = outputLines.filter(line => /(?:ERROR|Error|FAIL|REFUS|BLOCK|GATE INTEGRITY|STAGE CONTEXT|ERR_[A-Z_]+|invalid|missing|stale|mismatch)/i.test(line));
  const failed = Boolean(result.error) || result.status !== 0;
  return {id: stage.id, name: stage.name, script: stage.script, status: !failed ? "pass" : "fail", exitCode: result.status ?? 1,
    firstError: failed ? (errors[0] || outputLines.at(-1) || (result.error ? redactSecretText(result.error.message, {root: shadowRoot, env}) : "stage exited unsuccessfully without diagnostic output")) : null,
    wallTimeMs: Date.now() - started};
}

export function parseShadowRunArgs(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!["--channel", "--from", "--to", "--network"].includes(argv[i])) throw new Error(`unknown argument: ${argv[i]}`);
    const key = argv[i].slice(2), value = argv[++i];
    if (!value || value.startsWith("--")) throw new Error(`missing value for --${key}`);
    if (values[key]) throw new Error(`duplicate --${key}`);
    values[key] = value;
  }
  if (!values.channel || !/^S(?:0[1-9]|[12]\d|30)$/.test(values.from || "") || !/^S(?:0[1-9]|[12]\d|30)$/.test(values.to || "")) throw new Error("usage: shadow_run.mjs --channel <dir> --from S13 --to S16 [--network stub|live-readonly]");
  values.network ||= "stub";
  if (!["stub", "live-readonly"].includes(values.network)) throw new Error("--network must be stub or live-readonly");
  if (Number(values.from.slice(1)) > Number(values.to.slice(1))) throw new Error("--from must be at or before --to");
  return values;
}

export async function shadowStageRun({channel, from, to, network = "stub", executionMapOverride = null, packageScriptsOverride = null} = {}) {
  const sourceRoot = safeSourceRoot(channel);
  fs.mkdirSync(SCRATCH_ROOT, {recursive: true});
  const scratchParent = fs.realpathSync(path.dirname(SCRATCH_ROOT));
  const scratchRelative = path.relative(scratchParent, fs.realpathSync(SCRATCH_ROOT));
  if (!scratchRelative || scratchRelative.startsWith(`..${path.sep}`) || scratchRelative === ".." || path.isAbsolute(scratchRelative)) throw new Error("shadow scratch root escaped the engine temp area");
  const runRoot = fs.mkdtempSync(path.join(SCRATCH_ROOT, "run-"));
  // W190 only redirects copied-channel gate checks below a literal shadow path component.
  const shadowRoot = path.join(runRoot, "shadow", "channel");
  let releaseRunRoot = null;
  const report = {channel: path.basename(sourceRoot), from, to, network, status: "failed", stages: [], copied: null, release: null};
  try {
    const release = releaseIdentity(sourceRoot);
    report.release = {engineTreeHash: release.hash, sourceCommit: release.commit};
    report.copied = copyChannelState(sourceRoot, shadowRoot);
    fs.mkdirSync(RELEASE_SCRATCH_ROOT, {recursive: true});
    const engineRoot = fs.realpathSync(ENGINE_ROOT), releaseScratchRoot = fs.realpathSync(RELEASE_SCRATCH_ROOT);
    const releaseScratchRelative = path.relative(engineRoot, releaseScratchRoot);
    if (!releaseScratchRelative || releaseScratchRelative.startsWith(`..${path.sep}`) || releaseScratchRelative === ".." || path.isAbsolute(releaseScratchRelative)) throw new Error("release checkout escaped the engine workspace");
    releaseRunRoot = fs.mkdtempSync(path.join(releaseScratchRoot, "run-"));
    const releaseRoot = checkoutRelease(releaseRunRoot, release);
    report.overlay = overlayEngineTree(releaseRoot, shadowRoot);
    if (report.overlay.engineTreeHash !== release.hash) throw new Error("shadow engine overlay did not match the adopted release hash");
    const strategySource = path.join(releaseRoot, "build/config/domain_strategies.json");
    const strategyTarget = path.join(shadowRoot, "build/config/domain_strategies.json");
    const strategyHash = sha256(fs.readFileSync(strategySource));
    fs.mkdirSync(path.dirname(strategyTarget), {recursive: true});
    fs.copyFileSync(strategySource, strategyTarget);
    if (!strategyTarget.startsWith(`${path.resolve(shadowRoot)}${path.sep}`) || sha256(fs.readFileSync(strategyTarget)) !== strategyHash)
      throw new Error("shadow stage domain strategy config copy failed identity or containment validation");
    report.domainStrategiesCopy = {path: "build/config/domain_strategies.json", sha256: strategyHash};
    fs.cpSync(path.join(releaseRoot, ".git"), path.join(shadowRoot, ".git"), {recursive: true, force: true, errorOnExist: false});
    report.gateState = copyGateState(sourceRoot, shadowRoot);
    for (const required of ["build/production_mode.json", "build/gate_manifest.json", "build/gate_evidence", "build/stage_journal.json", "build/episode_cursor.json", "production/EXECUTION_MAP.json", "package.json"]) {
      if (!fs.existsSync(path.join(shadowRoot, required))) throw new Error(`shadow copy is missing required channel state: ${required}`);
    }
    const cursor = readCursorProjection(path.join(shadowRoot, "build/episode_cursor.json"));
    const mode = JSON.parse(fs.readFileSync(path.join(shadowRoot, "build/production_mode.json"), "utf8"));
    const priorStage = Number(from.slice(1)) > 1 ? `S${String(Number(from.slice(1)) - 1).padStart(2, "0")}` : null;
    if (cursor.schemaVersion !== 2 || !/^EP\d{3}$/i.test(String(cursor.episode || "")) || String(mode.episode || "").toUpperCase() !== String(cursor.episode).toUpperCase()) throw new Error("copied channel cursor and production mode do not identify the same current episode");
    if (cursor.stage?.id !== from || (cursor.recovery?.lastValidCompleted?.id ?? null) !== priorStage) throw new Error(`copied channel cursor is not at ${from} after ${priorStage || "the initial state"}`);
    report.episode = String(cursor.episode).toUpperCase();
    const firstStage = Number(from.slice(1)), lastStage = Number(to.slice(1));
    let flowGateEngineRoot = null;
    if (firstStage <= 18 && lastStage >= 9) {
      const publication = publishMediaFlowGate({root: releaseRoot, outputRoot: shadowRoot});
      const validatedEngineTreeHash = computeCurrentEngineTreeHash(releaseRoot).hash;
      if (publication.engineTreeSha256 !== validatedEngineTreeHash) throw new Error("shadow W103 publication no longer matches the adopted release engine tree");
      report.w103Publication = {...publication, validatedEngineTreeHash};
      flowGateEngineRoot = releaseRoot;
    }
    if (executionMapOverride) {
      fs.writeFileSync(path.join(shadowRoot, "production/EXECUTION_MAP.json"), `${JSON.stringify(executionMapOverride, null, 2)}\n`);
    }
    if (packageScriptsOverride) {
      const packageFile = path.join(shadowRoot, "package.json"), packageDoc = JSON.parse(fs.readFileSync(packageFile, "utf8"));
      packageDoc.scripts = {...packageDoc.scripts, ...packageScriptsOverride};
      fs.writeFileSync(packageFile, `${JSON.stringify(packageDoc, null, 2)}\n`);
    }
    const preload = networkPreload(runRoot, network), env = filteredEnv(shadowRoot, network, preload, flowGateEngineRoot);
    const rows = stageRows(shadowRoot, from, to);
    for (const stage of rows) {
      const result = runStage(shadowRoot, stage, env);
      report.stages.push(result);
      process.stdout.write(`${result.id} ${result.status.toUpperCase()} ${result.wallTimeMs}ms${result.firstError ? ` — ${result.firstError}` : ""}\n`);
      if (result.status !== "pass") break;
    }
    report.status = report.stages.length === rows.length && report.stages.every(row => row.status === "pass") ? "passed" : "failed";
  } catch (error) {
    report.error = redactSecretText(error.message, {root: shadowRoot, env: process.env});
  } finally {
    const resolved = path.resolve(runRoot), scratch = path.resolve(SCRATCH_ROOT);
    if (!resolved.startsWith(`${scratch}${path.sep}`)) throw new Error("refusing to remove a shadow run outside scratch");
    fs.rmSync(runRoot, {recursive: true, force: true});
    if (releaseRunRoot) {
      const resolvedRelease = path.resolve(releaseRunRoot), releaseScratch = fs.realpathSync(RELEASE_SCRATCH_ROOT);
      if (!resolvedRelease.startsWith(`${releaseScratch}${path.sep}`)) throw new Error("refusing to remove a release checkout outside scratch");
      fs.rmSync(releaseRunRoot, {recursive: true, force: true});
      if (fs.existsSync(RELEASE_SCRATCH_ROOT) && fs.readdirSync(RELEASE_SCRATCH_ROOT).length === 0) fs.rmdirSync(RELEASE_SCRATCH_ROOT);
    }
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const args = parseShadowRunArgs(process.argv.slice(2));
    const result = await shadowStageRun(args);
    if (result.error) process.stderr.write(`${result.error}\n`);
    process.stdout.write(`shadow-run ${result.status}\n`);
    if (result.status !== "passed") process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
