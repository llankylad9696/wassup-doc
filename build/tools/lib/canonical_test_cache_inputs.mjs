// Content identities shared by the preload and cache reader. Keep native handles:
// the preload wraps fs/child_process after this module has loaded.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";

const stat = fs.statSync, read = fs.readFileSync, list = fs.readdirSync, spawn = spawnSync;
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const hashes = new Map();
function fileHash(file, onHash = null) {
  const info = stat(file), key = `${info.size}:${info.mtimeMs}:${info.ctimeMs}:${info.ino}`;
  const previous = hashes.get(file);
  if (previous?.key === key) return previous.hash;
  const digest = hash(read(file)); hashes.set(file, {key, hash: digest}); onHash?.(file); return digest;
}
export const encodeTraceInput = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const decode = value => JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
export const PYTHON_OPENCV_PROBE = "import cv2,numpy,sys,json; sys.stdout.write(json.dumps({'opencv':cv2.__version__,'numpy':numpy.__version__,'saliency':hasattr(cv2,'saliency')}))";
export function isTraceablePythonProbe(query) {
  if (!query || typeof query !== "object" || Array.isArray(query) || Object.keys(query).sort().join(",") !== "args,cwd,tool") return false;
  if (query.cwd !== "." || typeof query.tool !== "string" || !(["python", "python3", "py"].includes(query.tool) || canonicalAbsolutePath(query.tool))) return false;
  const name = path.basename(query.tool).toLowerCase().replace(/\.exe$/, "");
  if (!["python", "python3", "py"].includes(name)) return false;
  const expected = name === "py" ? [["-3.14", "-c", PYTHON_OPENCV_PROBE], ["-3", "-c", PYTHON_OPENCV_PROBE]] : [["-c", PYTHON_OPENCV_PROBE]];
  return expected.some(args => JSON.stringify(query.args) === JSON.stringify(args));
}
export function pythonProbeDigest(root, query, env, result = null) {
  if (!isTraceablePythonProbe(query)) throw Error("invalid traced Python probe");
  const run = result || spawn(query.tool, query.args, {cwd: root, env, shell: false, windowsHide: true, encoding: "utf8", timeout: 15000, maxBuffer: 1024 * 1024});
  return hash(JSON.stringify({status: run.status ?? null, error: run.error?.code || null, signal: run.signal || null, stdout: String(run.stdout || ""), stderr: String(run.stderr || "")}));
}

// Release manifests distinguish repository file paths from the trace namespace.
// Keep the original trace keys in closure hashes so existing W464 results reuse.
export function isCanonicalRepoInputPath(value) {
  return typeof value === "string" && !/^[\/\\@]|[:\\\x00-\x1f]/.test(value) &&
    value.split("/").every(part => part && part !== "." && part !== "..");
}
function canonicalAbsolutePath(value) {
  return typeof value === "string" && !/[\x00-\x1f]/.test(value) &&
    (path.posix.isAbsolute(value) || path.win32.isAbsolute(value)) &&
    !value.split(/[\\/]/).some(part => part === "." || part === "..");
}
export function canonicalTraceInputKind(input) {
  const match = typeof input === "string" && /^@(probe|list|tree|tool|toolpath|external|external-list|external-tree|git|python-probe)\/(.+)$/.exec(input);
  if (!match) throw new Error("canonical test plan external input key is malformed");
  const [, kind, payload] = match;
  let valid = false;
  if (["probe", "list", "tree"].includes(kind)) valid = payload === "." || isCanonicalRepoInputPath(payload);
  if (kind === "tool") valid = isCanonicalRepoInputPath(payload) && !payload.includes("/");
  // Absolute tool paths are slash-normalized and stripped of leading slashes by
  // the tracer (POSIX), or retain their drive prefix (Windows).
  if (kind === "toolpath") valid = isCanonicalRepoInputPath(payload.replace(/^[A-Za-z]:\//, ""));
  if (["external", "external-list", "external-tree", "git"].includes(kind)) {
    try {
      const decoded = decode(payload);
      if (!/^[A-Za-z0-9_-]+$/.test(payload) || encodeTraceInput(decoded) !== payload) throw Error("noncanonical encoding");
      valid = kind.startsWith("external") ? canonicalAbsolutePath(decoded) :
        decoded && typeof decoded === "object" && !Array.isArray(decoded) &&
        Object.keys(decoded).sort().join(",") === "args,cwd" &&
        (decoded.cwd === "." || isCanonicalRepoInputPath(decoded.cwd)) && isTraceableGitQuery(decoded.args);
    } catch { valid = false; }
  }
  if (kind === "python-probe") {
    try { const decoded = decode(payload); valid = /^[A-Za-z0-9_-]+$/.test(payload) && encodeTraceInput(decoded) === payload && isTraceablePythonProbe(decoded); }
    catch { valid = false; }
  }
  if (!valid) throw new Error(`canonical test plan external input payload is malformed: ${String(input).slice(0, 160)}`);
  return kind;
}

export function canonicalTestInputManifest(fileHashes) {
  const inputs = [], externalInputs = [];
  for (const row of fileHashes) {
    if (typeof row?.path === "string" && row.path.startsWith("@")) externalInputs.push({...row, kind: canonicalTraceInputKind(row.path)});
    else inputs.push(row);
  }
  validateCanonicalTestInputManifest({inputs, externalInputs});
  return {inputs, externalInputs};
}

export function validateCanonicalTestInputManifest(plan) {
  if (!Array.isArray(plan.inputs) || (plan.schemaVersion === 2 && !Array.isArray(plan.externalInputs)) ||
      (Object.hasOwn(plan, "externalInputs") && !Array.isArray(plan.externalInputs))) {
    throw new Error("canonical test plan input manifest is malformed");
  }
  const byPath = new Map();
  const add = row => {
    if (!row || typeof row.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(row.sha256) || byPath.has(row.path)) {
      throw new Error("canonical test plan input manifest is malformed");
    }
    byPath.set(row.path, row.sha256);
  };
  for (const row of plan.inputs) {
    // Already-published v1 plans mixed trace keys into inputs. Read those only
    // under their original lexical restriction; never admit @probe/. via v1.
    const legacyTrace = plan.schemaVersion === 1 && !Object.hasOwn(plan, "externalInputs") &&
      typeof row?.path === "string" && row.path.startsWith("@") &&
      row.path.split("/").every(part => part && part !== "." && part !== "..");
    if (legacyTrace) canonicalTraceInputKind(row.path);
    else if (!isCanonicalRepoInputPath(row?.path)) throw new Error("canonical test plan input manifest is malformed");
    add(row);
  }
  for (const row of plan.externalInputs || []) {
    if (!row || row.kind !== canonicalTraceInputKind(row.path)) throw new Error("canonical test plan external input kind is malformed");
    add(row);
  }
  return byPath;
}

// Only read-only queries are replayed. No aliases, -c, config, hooks, external
// diff/textconv, stdin, writes, network, or arbitrary executable from a record.
export function isTraceableGitQuery(args) {
  if (!Array.isArray(args) || args.some(arg => typeof arg !== "string" || /[\r\n\0]/.test(arg))) return false;
  const [verb, ...rest] = args;
  if (verb === "rev-parse") return rest.length > 0 && (rest.length === 2 && rest[0] === "--git-path" && /^[A-Za-z0-9_./-]+$/.test(rest[1]) && !rest[1].split("/").includes("..") || rest.every(arg => /^(?:--(?:show-toplevel|show-prefix|show-cdup|show-object-format|is-inside-work-tree|git-dir|git-common-dir|verify|quiet|path-format=absolute)|HEAD(?:\^\{(?:commit|tree)\})?|[a-f0-9]{40,64}|refs\/[A-Za-z0-9_./-]+)$/.test(arg)));
  if (verb === "rev-list") return rest.length === 2 && rest[0] === "--objects" && rest[1] === "--all";
  if (verb === "show-ref") return rest.length === 0 || rest.length === 1 && rest[0] === "--heads";
  if (verb === "config") return rest.length === 3 && rest[0] === "--list" && rest[1] === "--show-origin" && rest[2] === "--null" || rest.length === 2 && rest[0] === "--get" && /^[A-Za-z0-9_.-]+$/.test(rest[1]);
  const safePath = arg => /^(?!-)(?!\/)(?![A-Za-z]:)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9_./-]+$/.test(arg);
  if (verb === "ls-files") return rest.every(arg => ["-z", "--stage", "--cached", "--others", "--exclude-standard", "--error-unmatch", "-c", "-o", "-co", "--"].includes(arg) || safePath(arg));
  if (verb === "status") return rest.length > 0 && rest.every(arg => ["--porcelain", "--porcelain=v1", "--short", "-s", "--untracked-files=all", "--untracked-files=normal", "--untracked-files=no", "-z"].includes(arg));
  if (verb === "diff") return (rest.includes("--name-only") || rest.includes("--quiet")) && rest.every(arg => ["--name-only", "--quiet", "--cached", "--staged", "--no-renames", "--diff-filter=DR", "-z", "HEAD", "--"].includes(arg) || safePath(arg));
  if (verb === "log") return rest.length > 0 && rest.every(arg => ["-1", "--oneline", "--format=%H", "--format=%s", "HEAD"].includes(arg));
  if (verb === "show") return rest.length === 1 && /^HEAD:[^:\\]+$/.test(rest[0]) && !rest[0].split(":")[1].split("/").includes("..");
  if (verb === "cat-file") return rest.length === 2 && ["-p", "-s", "-t", "--batch-check"].includes(rest[0]) && /^(?:HEAD(?::[^:\\]+)?|[a-f0-9]{40,64})$/.test(rest[1]);
  if (verb === "merge-base") return rest.length === 3 && rest[0] === "--is-ancestor" && rest.slice(1).every(arg => arg === "HEAD" || /^[a-f0-9]{40,64}$/.test(arg));
  if (verb === "ls-tree") return rest.length >= 2 && rest.every(arg => ["-r", "-t", "-z", "--full-tree", "--name-only", "HEAD"].includes(arg) || /^[a-f0-9]{40,64}$/.test(arg) || safePath(arg));
  return false;
}

export function resolveTraceTool(name, env, cwd = process.cwd()) {
  const entry = key => Object.entries(env).find(([k]) => k.toUpperCase() === key)?.[1] || "";
  const exts = process.platform === "win32" ? ["", ...String(entry("PATHEXT") || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)] : [""];
  const directories = [...(process.platform === "win32" && !Object.keys(env).some(key => key.toUpperCase() === "NODEFAULTCURRENTDIRECTORYINEXEPATH") ? [cwd] : []), ...String(entry("PATH")).split(path.delimiter).filter(Boolean)];
  for (const directory of directories) for (const ext of exts) {
    const candidate = path.resolve(cwd, directory, name + ext);
    try { if (stat(candidate).isFile()) return candidate; } catch {}
  }
  return null;
}

export function gitTraceDigest(root, query, env, result = null) {
  if (!isTraceableGitQuery(query.args) || typeof query.cwd !== "string" || query.cwd.split(/[\\/]/).includes("..") || path.isAbsolute(query.cwd)) throw Error("invalid traced git query");
  const run = result || spawn("git", query.args, {cwd: path.resolve(root, query.cwd), env, shell: false, windowsHide: true, encoding: null, timeout: 10000, maxBuffer: 32 * 1024 * 1024});
  if (run.error || run.signal || !Number.isInteger(run.status)) throw Error("traced git query unavailable");
  const bytes = value => Buffer.isBuffer(value) ? value : Buffer.from(String(value || ""));
  const normalized = value => bytes(value).toString("utf8").replaceAll(root, "<ROOT>").replaceAll(root.replaceAll("\\", "/"), "<ROOT>");
  // `show` and `cat-file -p` may contain arbitrary binary blobs. UTF-8
  // replacement characters can collapse distinct inputs into one identity.
  const binary = query.args[0] === "show" || query.args[0] === "cat-file" && query.args[1] === "-p" || query.args.includes("-z") || query.args.includes("--null");
  return hash(JSON.stringify({status: run.status, stdout: binary ? hash(bytes(run.stdout)) : normalized(run.stdout), stderr: normalized(run.stderr)}));
}

// The hidden lockfile binds installed dependencies by their set (package path -> version), not its bytes: npm writes
// node_modules/.package-lock.json only on some installs, so identical installs (preship's `npm ci` vs the main checkout
// that channels and adoption replays link to) never matched and every adoption re-ran its whole critical suite
// (2026-10-11: 282 identical packages, file present in one tree and absent in the other).
const installedSets = new Map();
export function installedDependencyDigest(root) {
  const key = path.resolve(root);
  if (installedSets.has(key)) return installedSets.get(key);
  const modules = path.join(key, "node_modules"), installed = {};
  try {
    const hidden = JSON.parse(read(path.join(modules, ".package-lock.json"), "utf8"));
    for (const [name, row] of Object.entries(hidden.packages || {})) if (name.startsWith("node_modules/") && !row?.link) installed[name] = row?.version ?? null;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    const visit = (directory, prefix) => {
      let entries; try { entries = list(directory, {withFileTypes: true}); } catch { return; }
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        if (entry.name.startsWith("@")) { visit(path.join(directory, entry.name), `${prefix}${entry.name}/`); continue; }
        const name = `${prefix}${entry.name}`, packageDir = path.join(directory, entry.name);
        let manifest; try { manifest = JSON.parse(read(path.join(packageDir, "package.json"), "utf8")); } catch { continue; }
        installed[name] = manifest.version ?? null;
        visit(path.join(packageDir, "node_modules"), `${name}/node_modules/`);
      }
    };
    visit(modules, "node_modules/");
  }
  const digest = hash(JSON.stringify(Object.keys(installed).sort().map(name => [name, installed[name]])));
  installedSets.set(key, digest);
  return digest;
}

export function testInputDigest(root, inputPath, env = process.env, {onHash = null} = {}) {
  const match = /^@(probe|list|tree|tool|toolpath|external|external-list|external-tree|git|python-probe)\/(.*)$/.exec(inputPath);
  const kind = match?.[1] || "", rest = match?.[2] ?? inputPath;
  if (!kind && rest === "node_modules/.package-lock.json") return installedDependencyDigest(root);
  try {
    if (kind === "git") return gitTraceDigest(root, decode(rest), env);
    if (kind === "python-probe") return pythonProbeDigest(root, decode(rest), env);
    if (kind === "tool" || kind === "toolpath") {
      const resolved = kind === "tool" ? resolveTraceTool(rest, env, root) : (process.platform === "win32" ? rest : `/${rest}`);
      // Tool bytes, not timestamps: replacing a binary while preserving its
      // size and mtime must invalidate the result too.
      return hash(JSON.stringify(resolved && stat(resolved).isFile() ? {resolved, sha256: fileHash(resolved, onHash)} : {absent: true}));
    }
    const external = kind.startsWith("external");
    const absolute = external ? decode(rest) : path.resolve(root, rest);
    if (external && (typeof absolute !== "string" || !path.isAbsolute(absolute))) throw Error("invalid external input");
    if (!external && (path.relative(root, absolute).startsWith(`..${path.sep}`) || path.relative(root, absolute) === "..")) throw Error("input escapes root");
    const info = stat(absolute);
    if (kind === "list" || kind === "external-list") return hash(list(absolute, {withFileTypes: true}).map(entry => `${entry.name}\0${entry.isDirectory() ? "dir" : entry.isFile() ? "file" : "other"}`).sort().join("\n"));
    if ((kind === "tree" || kind === "external-tree") && info.isDirectory()) {
      const visit = directory => list(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name)).map(entry => {
        const file = path.join(directory, entry.name);
        if (entry.isSymbolicLink()) throw Error("untraced tree symlink");
        return [entry.name, entry.isDirectory() ? visit(file) : fileHash(file, onHash)];
      });
      return hash(JSON.stringify(visit(absolute)));
    }
    return info.isFile() ? fileHash(absolute, onHash) : hash(info.isDirectory() ? "dir" : "other");
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return hash("absent");
    throw error;
  }
}
