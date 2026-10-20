import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";

const RESULT_SCHEMA = "ResearchToolResultV1";
const PROVIDER_ERROR_PREFIX = /^\s*(RATE LIMIT EXCEEDED|ERROR\b|Error:)/i;
const inventoryRows = new WeakMap();
const extractedIndexes = new WeakMap();

const slug = value => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "call";

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalValue(value[key])]));
}

export function canonicalInput(input) {
  return JSON.stringify(canonicalValue(input === undefined ? null : input));
}

function researchKey(tool, input) {
  return `${tool}\u0000${canonicalInput(input)}`;
}

function parseTranscript(transcriptText, transcriptName) {
  const calls = new Map();
  const order = [];
  for (const line of String(transcriptText).split(/\r?\n/)) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const content = row?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type === "tool_use" && String(block.name).startsWith("mcp__")) {
        calls.set(block.id, {tool: block.name, input: block.input, at: row.timestamp || null, result: undefined});
        order.push(block.id);
      }
      if (block?.type === "tool_result" && calls.has(block.tool_use_id)) calls.get(block.tool_use_id).result = block.content;
    }
  }
  const rows = [];
  order.forEach((id, index) => {
    const call = calls.get(id);
    if (call.result === undefined) return;
    const text = Array.isArray(call.result)
      ? call.result.map(part => part?.type === "text" ? part.text : JSON.stringify(part)).join("")
      : String(call.result);
    let parsed = null;
    try { parsed = JSON.parse(text); } catch {}
    const row = {
      schemaVersion: RESULT_SCHEMA,
      tool: call.tool,
      input: call.input,
      at: call.at,
      transcript: path.basename(transcriptName),
      result: parsed ?? text,
    };
    extractedIndexes.set(row, index);
    rows.push(row);
  });
  return {rows, calls: order.map(id => calls.get(id))};
}

/** Port of plan/tools/research_extract.mjs: tool results are copied from transcript blocks without model rewriting. */
export function extractToolResults({transcriptText, transcriptName}) {
  if (typeof transcriptText !== "string") throw new TypeError("transcriptText must be a string");
  if (typeof transcriptName !== "string" || !transcriptName) throw new TypeError("transcriptName is required");
  return parseTranscript(transcriptText, transcriptName).rows;
}

/** Write ResearchToolResultV1 envelopes using the director extractor's original filename convention. */
export function writeResults(rows, outDir, {allowedTools} = {}) {
  if (!Array.isArray(rows)) throw new TypeError("research result rows must be an array");
  fs.mkdirSync(outDir, {recursive: true});
  const written = [];
  rows.forEach((call, index) => {
    if (allowedTools && !isToolAllowed(call?.tool, allowedTools)) return;
    if (!call || call.schemaVersion !== RESULT_SCHEMA || typeof call.tool !== "string") throw new TypeError("invalid ResearchToolResultV1 row");
    const short = call.tool.replace(/^mcp__claude_ai_[A-Za-z]+__/, "");
    const input = call.input || {};
    const arg = input?.keyword ?? input?.query ?? input?.channelId ?? input?.q ?? Object.values(input)[0];
    const sourceIndex = extractedIndexes.get(call) ?? index;
    const file = path.join(outDir, `${String(sourceIndex + 1).padStart(3, "0")}_${short}_${slug(arg)}.raw.json`);
    fs.writeFileSync(file, `${JSON.stringify({schemaVersion: call.schemaVersion, tool: call.tool, input: call.input, at: call.at, transcript: call.transcript, result: call.result}, null, 1)}\n`);
    written.push(file);
  });
  return written;
}

function collectJsonFiles(directory, files = []) {
  if (!fs.existsSync(directory)) return files;
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) return files;
  for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
    const target = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) collectJsonFiles(target, files);
    else if (entry.isFile() && entry.name.toLowerCase().endsWith(".json")) files.push(target);
  }
  return files;
}

function timestampValue(value) {
  if (typeof value !== "string" || !value) return null;
  const result = Date.parse(value);
  return Number.isFinite(result) ? result : null;
}

/** Index the newest result by tool and canonical input; retain all call timestamps for quota accounting. */
export function inventory({dirs}) {
  if (!Array.isArray(dirs)) throw new TypeError("research directories must be an array");
  const files = [...new Set(dirs.flatMap(directory => collectJsonFiles(path.resolve(directory))))].sort((a, b) => a.localeCompare(b));
  const latest = new Map();
  const all = [];
  for (const file of files) {
    let envelope;
    try { envelope = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
    catch (error) { throw new Error(`invalid research JSON ${file}: ${error.message}`); }
    if (envelope?.schemaVersion !== RESULT_SCHEMA || typeof envelope.tool !== "string") continue;
    const row = {tool: envelope.tool, input: envelope.input, path: file, at: envelope.at ?? null};
    all.push(row);
    const key = researchKey(row.tool, row.input);
    const current = latest.get(key);
    const candidateTime = timestampValue(row.at);
    const currentTime = timestampValue(current?.at);
    if (!current || (candidateTime !== null && (currentTime === null || candidateTime > currentTime))) latest.set(key, {path: file, at: row.at});
  }
  inventoryRows.set(latest, all);
  return latest;
}

function isToolAllowed(tool, allowedTools) {
  if (typeof tool !== "string") return false;
  return allowedTools.some(allowed => tool === allowed || (allowed === "mcp__claude_ai_Nexlev" && tool.startsWith(`${allowed}__`)));
}

function isProviderError(file) {
  try {
    const envelope = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    return typeof envelope.result === "string" && PROVIDER_ERROR_PREFIX.test(envelope.result);
  } catch { return true; }
}

function currentTimeValue(now) {
  const time = now instanceof Date ? now.getTime() : typeof now === "number" ? now : Date.parse(now);
  if (!Number.isFinite(time)) throw new TypeError("now must be a valid date or timestamp");
  return time;
}

/** Separate fresh reusable rows, eligible pulls, and requests denied by a provider's rolling quota. */
export function refreshPlan({wanted, inventory: available, now = new Date(), policy}) {
  if (!Array.isArray(wanted)) throw new TypeError("wanted must be an array");
  if (!(available instanceof Map)) throw new TypeError("inventory must be a Map");
  if (!policy || !Array.isArray(policy.readOnlyTools)) throw new TypeError("research policy is invalid");
  const nowMs = currentTimeValue(now);
  const reuseMs = Number(policy.reuseDays) * 24 * 60 * 60 * 1000;
  if (!Number.isFinite(reuseMs) || reuseMs < 0) throw new TypeError("policy reuseDays is invalid");
  const reuse = [], pull = [], blockedByQuota = [];
  const records = inventoryRows.get(available) || [...available.entries()].map(([key, row]) => ({tool: key.split("\u0000", 1)[0], at: row?.at, path: row?.path}));
  const quotaCounts = new Map();
  const uniqueRecords = new Set();
  for (const row of records) {
    const id = `${row.path}\u0000${row.tool}\u0000${row.at}`;
    if (uniqueRecords.has(id)) continue;
    uniqueRecords.add(id);
    const quota = policy.quotas?.[row.tool];
    const atMs = timestampValue(row.at);
    if (!quota || atMs === null || atMs > nowMs) continue;
    const windowMs = Number(quota.windowHours) * 60 * 60 * 1000;
    if (Number.isFinite(windowMs) && windowMs >= 0 && nowMs - atMs < windowMs) quotaCounts.set(row.tool, (quotaCounts.get(row.tool) || 0) + 1);
  }
  for (const item of wanted) {
    if (!item || typeof item.tool !== "string" || !policy.readOnlyTools.some(tool => isToolAllowed(item.tool, [tool]))) throw new Error(`requested research tool is not in readOnlyTools: ${item?.tool ?? "(missing)"}`);
    const key = researchKey(item.tool, item.input);
    const newest = available.get(key);
    const newestMs = timestampValue(newest?.at);
    if (newest && newestMs !== null && newestMs <= nowMs && nowMs - newestMs < reuseMs && !isProviderError(newest.path)) {
      reuse.push({tool: item.tool, input: item.input, path: newest.path, at: newest.at});
      continue;
    }
    const quota = policy.quotas?.[item.tool];
    if (quota) {
      const calls = quotaCounts.get(item.tool) || 0;
      const limit = Number(quota.calls);
      if (!Number.isFinite(limit) || limit < 0) throw new TypeError(`invalid quota for ${item.tool}`);
      if (calls >= limit) {
        blockedByQuota.push({tool: item.tool, input: item.input, calls, limit, windowHours: quota.windowHours});
        continue;
      }
      quotaCounts.set(item.tool, calls + 1);
    }
    pull.push({tool: item.tool, input: item.input});
  }
  return {reuse, pull, blockedByQuota};
}

function callKind(tool) {
  if (/(?:outliers|outliers_videos)$/.test(tool)) return "outliers";
  if (tool.endsWith("keyword_research")) return "keyword_research";
  throw new Error(`no brief call line exists for tool ${tool}`);
}

/** Render a data-pull brief containing only the supplied planned pulls. */
export function buildBrief({channelName, niche, wanted, policy}) {
  if (typeof channelName !== "string" || !channelName.trim() || typeof niche !== "string" || !niche.trim()) throw new TypeError("channelName and niche are required");
  if (!Array.isArray(wanted)) throw new TypeError("wanted must be an array");
  const template = policy?.briefTemplate;
  if (typeof template?.preamble !== "string" || !template.callLines || typeof template.callLines !== "object") throw new TypeError("research brief template is invalid");
  const preamble = template.preamble.replaceAll("{channelName}", channelName).replaceAll("{niche}", niche);
  const lines = wanted.map(item => {
    if (!item || typeof item.tool !== "string" || !isToolAllowed(item.tool, policy.readOnlyTools || [])) throw new Error(`requested research tool is not in readOnlyTools: ${item?.tool ?? "(missing)"}`);
    const line = template.callLines[callKind(item.tool)];
    if (typeof line !== "string") throw new Error(`no brief call line exists for tool kind ${callKind(item.tool)}`);
    return `- ${line.replaceAll("{tool}", item.tool).replaceAll("{input}", JSON.stringify(item.input ?? null))}`;
  });
  return lines.length ? `${preamble}\n\nCalls to make:\n${lines.join("\n")}` : preamble;
}

function runSpawn(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {...options, shell: false, stdio: "ignore"});
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({code, signal}));
  });
}

function transcriptSlug(directory) {
  return path.resolve(directory).replace(/[:\\/ ]/g, "-");
}

async function locateLatestTranscript({outDir}) {
  const transcriptDir = path.join(os.homedir(), ".claude", "projects", transcriptSlug(outDir));
  let entries;
  try { entries = await fs.promises.readdir(transcriptDir, {withFileTypes: true}); }
  catch { return null; }
  const files = await Promise.all(entries.filter(entry => entry.isFile() && entry.name.endsWith(".jsonl")).map(async entry => {
    const file = path.join(transcriptDir, entry.name);
    const stat = await fs.promises.stat(file);
    return {file, mtimeMs: stat.mtimeMs};
  }));
  files.sort((a, b) => b.mtimeMs - a.mtimeMs || a.file.localeCompare(b.file));
  return files[0]?.file ?? null;
}

function cliArguments({brief, outDir, policy}) {
  return ["-p", brief, "--model", policy.worker.model, "--max-turns", String(policy.worker.maxTurns), "--allowedTools", ...policy.readOnlyTools, "--disallowedTools", ...policy.deniedTools, "--add-dir", outDir];
}

/** Plan and run at most one read-only CLI pull, then persist allowlisted results from its transcript. */
export async function runRefresh({root = process.cwd(), outDir, wanted, policy, channelName, niche, researchDirs = [], runCli = runSpawn, locateTranscript = locateLatestTranscript, now = new Date()}) {
  if (typeof outDir !== "string" || !outDir) throw new TypeError("outDir is required");
  const absoluteRoot = path.resolve(root);
  const absoluteOut = path.resolve(absoluteRoot, outDir);
  const dirs = [...researchDirs.map(directory => path.resolve(absoluteRoot, directory)), absoluteOut];
  const plan = refreshPlan({wanted, inventory: inventory({dirs}), now, policy});
  const reused = plan.reuse;
  const pulled = [];
  const errors = [];
  if (plan.pull.length === 0) return {reused, pulled, blockedByQuota: plan.blockedByQuota, errors};
  fs.mkdirSync(absoluteOut, {recursive: true});
  const brief = buildBrief({channelName, niche, wanted: plan.pull, policy});
  let execution;
  try {
    execution = await runCli("claude", cliArguments({brief, outDir: absoluteOut, policy}), {cwd: absoluteOut, shell: false});
  } catch {
    errors.push({type: "cli-start", message: "research CLI could not be started"});
    return {reused, pulled, blockedByQuota: plan.blockedByQuota, errors};
  }
  if (execution && execution.code !== 0) errors.push({type: "cli-exit", code: execution.code, signal: execution.signal ?? null});
  let transcript;
  try { transcript = await locateTranscript({root: absoluteRoot, outDir: absoluteOut}); }
  catch { transcript = null; }
  if (typeof transcript !== "string" || !transcript || !fs.existsSync(transcript)) {
    errors.push({type: "transcript-missing", message: "research transcript was not found"});
    return {reused, pulled, blockedByQuota: plan.blockedByQuota, errors};
  }
  const transcriptText = fs.readFileSync(transcript, "utf8");
  const parsed = parseTranscript(transcriptText, transcript);
  for (const call of parsed.calls) {
    if (!isToolAllowed(call.tool, policy.readOnlyTools)) errors.push({type: "tool-not-allowlisted", tool: call.tool, input: call.input});
  }
  const allowedRows = parsed.rows.filter(row => isToolAllowed(row.tool, policy.readOnlyTools));
  for (const row of allowedRows) {
    if (typeof row.result === "string" && PROVIDER_ERROR_PREFIX.test(row.result)) {
      errors.push({type: "provider-error", tool: row.tool, message: row.result.trim().split(/\r?\n/)[0].slice(0, 200)});
    }
  }
  if (allowedRows.length) pulled.push(...writeResults(allowedRows, path.join(absoluteOut, "verbatim"), {allowedTools: policy.readOnlyTools}));
  return {reused, pulled, blockedByQuota: plan.blockedByQuota, errors};
}
