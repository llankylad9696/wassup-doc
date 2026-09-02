import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { executeOpenCodeWorker } from "./opencode_worker_executor.mjs";
import { loadModelCatalog, normalizeModelMetadata } from "./model_worker_pool.mjs";
import { requireActiveBuildDelegation } from "./build_delegation.mjs";
import { GATE_FILES_HARDCODED } from "./gate_integrity.mjs";

export const OX_PRIMARY_MODEL = "opencode-go/ox-alpha-free";
const OX_PROPOSAL_RESPONSE_FORMAT = Object.freeze({
  type: "json_schema",
  json_schema: {
    name: "ox_engineering_repair",
    strict: true,
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["rationale", "edits"],
      properties: {
        rationale: {type: "string", minLength: 1},
        edits: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["path", "content"],
            properties: {path: {type: "string", minLength: 1}, content: {type: "string"}},
          },
        },
      },
    },
  },
});
const FORBIDDEN = /(?:^|\/)(?:runtime|jobs|reservations|inbox|completed|node_modules|\.git)(?:\/|$)|(?:^|\/)(?:\.env|.*\.key|.*\.pem)$/i;
const NEVER_WRITE = new Set(["build/tools/lib/gate_integrity.mjs","build/tools/lib/build_delegation.mjs","build/tools/production_mode.mjs","build/gate_manifest.json"]);
const RUNTIME_STATE = /^build\/(?:episode_cursor|stage_journal|STAGE_STATUS|production_mode|media_plan|preflight(?:_|\.)|project_close|delivery_complete|RUN_SUMMARY|briefing_ack|tool_invocation_log|analytics(?:\/|$)|intake(?:\/|$)|recovery_failures(?:\/|$)|repair_briefs(?:\/|$)|runtime(?:\/|$)|.*\.tmp$)/i;
const ALLOWED_ROOTS = ["build/", "production/", "scripts/"];
const norm = value => String(value || "").replaceAll("\\", "/");
const hashBytes = value => crypto.createHash("sha256").update(value).digest("hex");
const hashFile = file => fs.existsSync(file) && fs.statSync(file).isFile() ? hashBytes(fs.readFileSync(file)) : null;

function safeRelative(value) {
  const rel = norm(value).replace(/^\.\//, "");
  if (!rel || path.posix.isAbsolute(rel) || rel.split("/").includes("..") || FORBIDDEN.test(rel) || RUNTIME_STATE.test(rel) || NEVER_WRITE.has(rel) || !ALLOWED_ROOTS.some(prefix => rel.startsWith(prefix)))
    throw new Error("Ox writer rejected unsafe source path " + (rel || "<empty>"));
  return rel;
}

function git(root, args) {
  const result = spawnSync("git", ["-c", "safe.directory=" + path.resolve(root), ...args], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (result.status !== 0) throw new Error("git " + args.join(" ") + " failed: " + String(result.stderr || result.stdout || result.error?.message || "unknown git error").trim());
  return String(result.stdout || "").trim();
}

function snapshotTree(root, relativeRoots = ["build/runtime", "production/jobs", "production/reservations"]) {
  const out = new Map();
  const visit = file => {
    if (!fs.existsSync(file)) return;
    const stat = fs.statSync(file);
    if (stat.isDirectory()) for (const entry of fs.readdirSync(file)) visit(path.join(file, entry));
    else if (stat.isFile()) out.set(norm(path.relative(root, file)), hashFile(file));
  };
  relativeRoots.forEach(rel => visit(path.join(root, rel)));
  return out;
}

function sameSnapshot(a, b) {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) if (b.get(key) !== value) return false;
  return true;
}

export const OX_WRITER_LEASE_TIMEOUT_MS = 30 * 60 * 1000;
const OX_WRITER_HOST_BOOT_ID = `boot-${Math.round((Date.now() - os.uptime() * 1000) / 60_000)}`;
export function oxWriterLeasePath(root) {
  const resolved = path.resolve(root), canonical = process.platform === "win32" ? resolved.toLowerCase() : resolved;
  const identity = crypto.createHash("sha256").update(canonical).digest("hex");
  return path.join(os.tmpdir(), "wassupdoc-engineering-writer", `${identity}.lease`);
}
function writerProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error?.code !== "ESRCH"; }
}
function writeWriterOwner(file, value) {
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(temp, file);
}
function acquireWriterLock(root, {now = Date.now, isProcessAlive = writerProcessAlive} = {}) {
  const lock = oxWriterLeasePath(root), ownerFile = path.join(lock, "owner.json");
  fs.mkdirSync(path.dirname(lock), {recursive: true});
  const establish = () => {
    fs.mkdirSync(lock);
    const owner = {schemaVersion: 1, instanceId: crypto.randomUUID(), pid: process.pid, hostBootId: OX_WRITER_HOST_BOOT_ID, root: path.resolve(root), acquiredAt: new Date(now()).toISOString(), heartbeatAt: new Date(now()).toISOString()};
    try { writeWriterOwner(ownerFile, owner); }
    catch (error) { try { fs.rmSync(lock, {recursive: true, force: true}); } catch {} throw error; }
    const interval = setInterval(() => {
      try {
        const current = JSON.parse(fs.readFileSync(ownerFile, "utf8"));
        if (current.instanceId !== owner.instanceId || current.pid !== owner.pid) return;
        writeWriterOwner(ownerFile, {...current, heartbeatAt: new Date(now()).toISOString()});
      } catch {}
    }, 15_000);
    interval.unref?.();
    return () => {
      clearInterval(interval);
      try {
        const current = JSON.parse(fs.readFileSync(ownerFile, "utf8"));
        if (current.instanceId !== owner.instanceId || current.pid !== owner.pid) return;
        fs.rmSync(lock, {recursive: true, force: true});
      } catch {}
    };
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return establish(); }
    catch (error) {
      if (error?.code !== "EEXIST") throw error;
      let owner = null;
      try { owner = JSON.parse(fs.readFileSync(ownerFile, "utf8")); } catch {}
      const heartbeat = Date.parse(owner?.heartbeatAt || owner?.acquiredAt || "");
      const stale = !Number.isFinite(heartbeat) || now() - heartbeat > OX_WRITER_LEASE_TIMEOUT_MS;
      const alive = isProcessAlive(Number(owner?.pid)), ownerBootId = String(owner?.hostBootId || "");
      if (alive && ownerBootId && ownerBootId === OX_WRITER_HOST_BOOT_ID) throw new Error("Ox canonical writer is already active");
      if (alive && !ownerBootId && !stale) throw new Error("Ox canonical writer is already active");
      const archive = `${lock}.stale.${crypto.randomUUID()}`;
      try { fs.renameSync(lock, archive); }
      catch { continue; }
      try { fs.rmSync(archive, {recursive: true, force: true}); } catch {}
    }
  }
  throw new Error("Ox canonical writer lease could not be acquired safely");
}

function validateDeclaredFiles(root, files, runGit = git) {
  for (const rel of files) {
    const file = path.join(root, rel);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error("Ox writer requires an existing declared source file: " + rel);
    if (String(runGit(root, ["status", "--porcelain=v1", "--", rel]) || "").trim()) throw new Error("Ox writer refuses a pre-existing dirty declared source file: " + rel);
  }
}

function parseProposal(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  const fence = String.fromCharCode(96);
  const text = String(raw || "").trim().replace(new RegExp("^" + fence + fence + fence + "(?:json)?\\s*", "i"), "").replace(new RegExp("\\s*" + fence + fence + fence + "$"), "");
  let value;
  try { value = JSON.parse(text); } catch { throw new Error("Ox writer returned invalid JSON"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Ox writer response must be an object");
  return value;
}

export function parseOxWriterProposal(raw, allowedFiles = []) {
  const proposal = parseProposal(raw);
  if (proposal.refusal) throw new Error("Ox writer refused the bounded repair: " + String(proposal.refusal).slice(0, 500));
  if (!Array.isArray(proposal.edits) || typeof proposal.rationale !== "string" || !proposal.rationale.trim()) throw new Error("Ox writer response requires edits[] and rationale");
  const allowed = new Set(allowedFiles.map(safeRelative));
  const seen = new Set();
  const edits = proposal.edits.map(edit => {
    if (edit?.path != null && edit?.file != null && norm(edit.path) !== norm(edit.file)) throw new Error("Ox writer returned conflicting path and file fields");
    const rel = safeRelative(edit?.path ?? edit?.file);
    if (!allowed.has(rel)) throw new Error("Ox writer attempted an undeclared source edit: " + rel);
    if (seen.has(rel)) throw new Error("Ox writer returned duplicate edit: " + rel);
    seen.add(rel);
    if (typeof edit?.content !== "string") throw new Error("Ox writer edit content is not text: " + rel);
    return {path: rel, content: edit.content};
  });
  return {schemaVersion: 1, rationale: proposal.rationale.trim(), edits};
}

function defaultPrompt({files, source, diagnosis}) {
  return "You are Ox Alpha Free, the primary integrating engineering writer. Diagnose and implement the smallest justified repair in the declared source files below. Return ONLY JSON: {\"rationale\":\"...\",\"edits\":[{\"path\":\"exact declared path\",\"content\":\"complete replacement file content\"}]}. Return an empty edits array only when no source change is justified. Never edit runtime evidence, jobs, leases, reservations, credentials, .env files, gates by weakening them, or any undeclared path. Preserve production-recovery, provider-transmission, evidence, and protected-gate boundaries. A separate canonical validator and commit path will review your complete-file edits.\n\nDIAGNOSIS:\n" + JSON.stringify(diagnosis || null) + "\n\nDECLARED FILES:\n" + files.map(rel => "FILE: " + rel + "\n" + source[rel]).join("\n\n");
}

async function defaultPropose({root, files, source, diagnosis}) {
  const catalog = loadModelCatalog(root);
  const metadata = (catalog.modelMetadata || []).find(row => row.id === OX_PRIMARY_MODEL) || normalizeModelMetadata(OX_PRIMARY_MODEL);
  if (!metadata?.apiStyle) throw new Error("Ox Alpha Free is not currently qualified with a validated API style");
  const response = await executeOpenCodeWorker({root, model: OX_PRIMARY_MODEL, metadata, prompt: defaultPrompt({files, source, diagnosis}), maxTokens: 12000, responseFormat: OX_PROPOSAL_RESPONSE_FORMAT});
  return parseOxWriterProposal(response.value, files);
}

export async function validateOxSource({root, files}) {
  for (const rel of files) {
    const file = path.join(root, rel);
    if (/\.m?js$/i.test(rel)) {
      const result = spawnSync(process.execPath, ["--check", file], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
      if (result.status !== 0) return {ok: false, reason: "syntax validation failed for " + rel + ": " + String(result.stderr || result.stdout || "").trim()};
    } else if (/\.json$/i.test(rel)) {
      try { JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) { return {ok: false, reason: "JSON validation failed for " + rel + ": " + error.message}; }
    }
  }
  return {ok: true};
}

export async function runOxCanonicalRepair({
  root = process.cwd(),
  files = [],
  diagnosis = null,
  actor = process.env.PRODUCTION_AGENT || "",
  authorityCheck = ({root: base, actor: acting}) => requireActiveBuildDelegation(base, acting, {capability: "protected-engineering-repair"}),
  propose = defaultPropose,
  validate = validateOxSource,
  commit,
  runGit = git,
} = {}) {
  const declared = [...new Set(files.map(safeRelative))];
  if (!declared.length) throw new Error("Ox canonical repair requires declared source files");
  if (typeof commit !== "function") throw new Error("Ox canonical repair requires the canonical commit callback");
  authorityCheck({root, actor, files: declared});
  validateDeclaredFiles(root, declared, runGit);
  const beforeRuntime = snapshotTree(root), source = Object.fromEntries(declared.map(rel => [rel, fs.readFileSync(path.join(root, rel), "utf8")]));
  const release = acquireWriterLock(root);
  const backup = new Map(declared.map(rel => [rel, source[rel]]));
  let applied = [];
  try {
    const proposed = parseOxWriterProposal(await propose({root, files: declared, source, diagnosis, model: OX_PRIMARY_MODEL}), declared);
    applied = proposed.edits.filter(edit => edit.content !== source[edit.path]).map(edit => edit.path);
    if (!applied.length) return {ok: true, status: "no-source-change", model: OX_PRIMARY_MODEL, changed: [], hardcoded: [], proposal: proposed};
    for (const edit of proposed.edits) {
      if (!applied.includes(edit.path)) continue;
      const target = path.join(root, edit.path);
      const temp = path.join(os.tmpdir(), "ox-writer-" + process.pid + "-" + crypto.randomUUID() + ".tmp");
      fs.writeFileSync(temp, edit.content, "utf8");
      const backupFile = target + "." + process.pid + "." + crypto.randomUUID() + ".ox-backup";
      fs.copyFileSync(target, backupFile);
      fs.rmSync(target, {force: true});
      fs.renameSync(temp, target);
      fs.rmSync(backupFile, {force: true});
    }
    if (!sameSnapshot(beforeRuntime, snapshotTree(root))) throw new Error("Ox writer changed protected runtime state");
    const check = String(runGit(root, ["diff", "--check"]) || "");
    if (check.trim()) throw new Error("Ox writer produced whitespace errors: " + check.trim());
    const verdict = await validate({root, files: applied, proposed});
    if (!verdict?.ok) throw new Error(verdict?.reason || "Ox canonical repair failed deterministic validation");
    if (!sameSnapshot(beforeRuntime, snapshotTree(root))) throw new Error("Ox writer changed runtime state during validation");
    const hardcoded = applied.filter(rel => GATE_FILES_HARDCODED.includes(rel));
    let committed;
    try { committed = await commit({files: applied, proposed, verdict, hardcoded, model: OX_PRIMARY_MODEL}); }
    catch (error) { if (!error?.committedRepair) for (const [rel, content] of backup) fs.writeFileSync(path.join(root, rel), content, "utf8"); throw error; }
    if (!committed?.commit || committed.clean !== true) throw new Error("Ox canonical repair did not return a clean canonical commit");
    return {ok: true, status: "accepted-engineering-repair", model: OX_PRIMARY_MODEL, changed: applied, hardcoded, committed, proposal: {schemaVersion: proposed.schemaVersion, rationale: proposed.rationale}};
  } catch (error) {
    if (!error?.committedRepair) for (const [rel, content] of backup) if (applied.includes(rel)) fs.writeFileSync(path.join(root, rel), content, "utf8");
    throw error;
  } finally { release(); }
}
