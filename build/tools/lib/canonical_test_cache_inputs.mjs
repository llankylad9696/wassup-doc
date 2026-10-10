// Content identities shared by the preload and cache reader. Keep native handles:
// the preload wraps fs/child_process after this module has loaded.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";

const stat = fs.statSync, read = fs.readFileSync, list = fs.readdirSync, spawn = spawnSync;
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const hashes = new Map();
function fileHash(file) {
  const info = stat(file), key = `${info.size}:${info.mtimeMs}:${info.ctimeMs}:${info.ino}`;
  const previous = hashes.get(file);
  if (previous?.key === key) return previous.hash;
  const digest = hash(read(file)); hashes.set(file, {key, hash: digest}); return digest;
}
export const encodeTraceInput = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const decode = value => JSON.parse(Buffer.from(value, "base64url").toString("utf8"));

// Only read-only queries are replayed. No aliases, -c, config, hooks, external
// diff/textconv, stdin, writes, network, or arbitrary executable from a record.
export function isTraceableGitQuery(args) {
  if (!Array.isArray(args) || args.some(arg => typeof arg !== "string" || /[\r\n\0]/.test(arg))) return false;
  const [verb, ...rest] = args;
  if (verb === "rev-parse") return rest.length > 0 && rest.every(arg => /^(?:--(?:show-toplevel|show-prefix|show-object-format|git-dir|git-common-dir|verify|quiet)|HEAD(?:\^\{(?:commit|tree)\})?|[a-f0-9]{40,64}|refs\/[A-Za-z0-9_./-]+)$/.test(arg));
  if (verb === "ls-files") return rest.every(arg => ["-z", "--cached", "--others", "--exclude-standard", "-c", "-o", "-co"].includes(arg));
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
  const run = result || spawn("git", query.args, {cwd: path.resolve(root, query.cwd), env, shell: false, windowsHide: true, encoding: "utf8", timeout: 10000, maxBuffer: 32 * 1024 * 1024});
  if (run.error || run.signal || !Number.isInteger(run.status)) throw Error("traced git query unavailable");
  const normalized = value => String(value || "").replaceAll(root, "<ROOT>").replaceAll(root.replaceAll("\\", "/"), "<ROOT>");
  return hash(JSON.stringify({status: run.status, stdout: normalized(run.stdout), stderr: normalized(run.stderr)}));
}

export function testInputDigest(root, inputPath, env = process.env) {
  const match = /^@(probe|list|tree|tool|toolpath|external|git)\/(.*)$/.exec(inputPath);
  const kind = match?.[1] || "", rest = match?.[2] ?? inputPath;
  try {
    if (kind === "git") return gitTraceDigest(root, decode(rest), env);
    if (kind === "tool" || kind === "toolpath") {
      const resolved = kind === "tool" ? resolveTraceTool(rest, env, root) : (process.platform === "win32" ? rest : `/${rest}`);
      // Tool bytes, not timestamps: replacing a binary while preserving its
      // size and mtime must invalidate the result too.
      return hash(JSON.stringify(resolved && stat(resolved).isFile() ? {resolved, sha256: fileHash(resolved)} : {absent: true}));
    }
    const absolute = kind === "external" ? decode(rest) : path.resolve(root, rest);
    if (kind === "external" && (typeof absolute !== "string" || !path.isAbsolute(absolute))) throw Error("invalid external input");
    if (kind !== "external" && (path.relative(root, absolute).startsWith(`..${path.sep}`) || path.relative(root, absolute) === "..")) throw Error("input escapes root");
    const info = stat(absolute);
    if (kind === "list") return hash(list(absolute, {withFileTypes: true}).map(entry => `${entry.name}\0${entry.isDirectory() ? "dir" : entry.isFile() ? "file" : "other"}`).sort().join("\n"));
    if (kind === "tree" && info.isDirectory()) {
      const visit = directory => list(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name)).map(entry => {
        const file = path.join(directory, entry.name);
        if (entry.isSymbolicLink()) throw Error("untraced tree symlink");
        return [entry.name, entry.isDirectory() ? visit(file) : fileHash(file)];
      });
      return hash(JSON.stringify(visit(absolute)));
    }
    return info.isFile() ? fileHash(absolute) : hash(info.isDirectory() ? "dir" : "other");
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return hash("absent");
    throw error;
  }
}
