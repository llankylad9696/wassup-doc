// W454A preload, loaded with --import through NODE_OPTIONS by test runners; records which engine-tree paths a test process reads so a PASS can be reused in any tree whose recorded inputs are byte-equal; inactive unless both TQP_TEST_TRACE_ROOT and TQP_TEST_TRACE_DIR are set.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import nodeModule from "node:module";
import childProcess from "node:child_process";
import workerThreads from "node:worker_threads";
import {fileURLToPath} from "node:url";

export const TRACE_ROOT_ENV = "TQP_TEST_TRACE_ROOT";
export const TRACE_DIR_ENV = "TQP_TEST_TRACE_DIR";
export const TRACE_PRELOAD_RELATIVE = "build/tools/lib/test_input_trace.mjs";
// Moved here from affected_tests.mjs so the runner and the tracer share one definition.
export const VOLATILE_RUNTIME_INPUT = /^(?:build\/runtime\/|build\/analytics\/|build\/stage_journal\.json$|build\/episode_cursor\.json$|build\/STAGE_STATUS\.md$|production\/jobs\/|production\/completed\/)/;
export const traceImportFlag = () => `--import=${import.meta.url}`;

if (process.env[TRACE_ROOT_ENV] && process.env[TRACE_DIR_ENV] && !globalThis.__tqpTestInputTrace) install(path.resolve(process.env[TRACE_ROOT_ENV]), path.resolve(process.env[TRACE_DIR_ENV]));

function install(root, dir) {
  globalThis.__tqpTestInputTrace = true;
  const original = {statSync: fs.statSync, existsSync: fs.existsSync, realpathSync: fs.realpathSync, mkdirSync: fs.mkdirSync, writeFileSync: fs.writeFileSync};
  const win = process.platform === "win32";
  const key = value => (win ? value.toLowerCase() : value);
  const real = value => { try { return original.realpathSync.native(value); } catch { return value; } };
  const under = (candidate, base) => candidate === base || candidate.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
  const rootKeys = [...new Set([key(root), key(real(root))])];
  const ignoreKeys = [...new Set([os.tmpdir(), real(os.tmpdir()), dir, path.dirname(process.execPath)].map(value => key(path.resolve(value))))];
  const state = {reads: new Set(), probes: new Set(), lists: new Set(), trees: new Set(), tools: new Map(), outside: new Set(), reasons: new Set(), nodeChildren: new Set()};
  const toPath = value => value instanceof URL ? (value.protocol === "file:" ? fileURLToPath(value) : null) : Buffer.isBuffer(value) ? value.toString("utf8") : typeof value === "string" && value ? value : null;
  function classify(value) {
    const raw = toPath(value);
    if (raw == null) return {kind: "ignore"};
    const absolute = path.resolve(raw), candidate = key(absolute);
    for (const base of rootKeys) if (under(candidate, base)) return {kind: "root", rel: absolute.slice(base.length).replace(/^[\\/]+/, "").replaceAll("\\", "/")};
    if (ignoreKeys.some(base => under(candidate, base))) return {kind: "ignore"};
    return {kind: "outside", absolute};
  }
  let flushed = false;
  const file = path.join(dir, `${process.pid}-${crypto.randomUUID()}.json`);
  function flush() {
    try {
      original.mkdirSync(dir, {recursive: true});
      const sorted = set => [...set].sort();
      original.writeFileSync(file, JSON.stringify({schemaVersion: 1, pid: process.pid, ppid: process.ppid, root, entry: typeof process.argv[1] === "string" ? process.argv[1] : null, reads: sorted(state.reads), probes: sorted(state.probes),
        lists: sorted(state.lists), trees: sorted(state.trees), tools: [...state.tools.values()].sort((a, b) => a.name.localeCompare(b.name)),
        outsideCount: state.outside.size, outside: sorted(state.outside).slice(0, 20), reasons: sorted(state.reasons), nodeChildren: sorted(state.nodeChildren)}));
    } catch {}
  }
  function note(kind, value) {
    const found = classify(value);
    if (found.kind === "ignore") return;
    if (found.kind === "outside") state.outside.add(found.absolute);
    else if (found.rel === "") { if (kind !== "probe") state.reasons.add(kind === "list" ? "root-listing" : "root-wide-read"); }
    else if (found.rel === "node_modules" || found.rel.startsWith("node_modules/")) return;
    else if (found.rel === ".git" || found.rel.startsWith(".git/")) state.reasons.add("git-metadata-read");
    else if (VOLATILE_RUNTIME_INPUT.test(found.rel)) state.reasons.add("runtime-state-read");
    else ({read: state.reads, probe: state.probes, list: state.lists, tree: state.trees})[kind].add(found.rel);
    if (flushed) flush();
  }
  const copyProps = (target, source) => { for (const name of [...Object.keys(source), ...Object.getOwnPropertySymbols(source)]) { try { target[name] = source[name]; } catch {} } return target; };
  const wrap = (object, name, record) => {
    const fn = object?.[name];
    if (typeof fn !== "function") return;
    object[name] = copyProps(function traced(...args) { try { record(args); } catch {} return fn.apply(this, args); }, fn);
  };
  const readOpen = flags => flags == null || (typeof flags === "string" && /^(?:r|rs|sr)$/.test(flags)) || (typeof flags === "number" && (flags & 3) === 0);
  for (const target of [fs, fs.promises]) {
    for (const name of ["readFileSync", "readFile", "createReadStream", "copyFileSync", "copyFile"]) wrap(target, name, args => note("read", args[0]));
    for (const name of ["openSync", "open"]) wrap(target, name, args => { if (readOpen(typeof args[1] === "function" ? undefined : args[1])) note("read", args[0]); });
    for (const name of ["existsSync", "exists", "statSync", "stat", "lstatSync", "lstat", "accessSync", "access", "realpathSync", "realpath", "readlinkSync", "readlink"]) wrap(target, name, args => note("probe", args[0]));
    for (const name of ["readdirSync", "readdir", "opendirSync", "opendir"]) wrap(target, name, args => note(args[1]?.recursive ? "tree" : "list", args[0]));
    for (const name of ["cpSync", "cp"]) wrap(target, name, args => note("tree", args[0]));
    for (const name of ["globSync", "glob"]) wrap(target, name, () => state.reasons.add("fs-glob"));
  }
  if (typeof nodeModule.registerHooks === "function") nodeModule.registerHooks({resolve(specifier, context, next) { const result = next(specifier, context); try { if (String(result?.url || "").startsWith("file:")) note("read", new URL(result.url)); } catch {} return result; }});
  else state.reasons.add("module-hooks-unavailable");
  const flag = traceImportFlag();
  const isNode = command => { const text = String(command); const base = path.basename(text).toLowerCase(); return text === process.execPath || base === "node" || base === "node.exe"; };
  function childEnv(env) {
    const source = env || process.env;
    if (source[TRACE_DIR_ENV] && path.resolve(source[TRACE_DIR_ENV]) !== dir) { state.reasons.add("nested-trace"); return {env: source, traced: false}; }
    const options = String(source.NODE_OPTIONS || "");
    return {env: {...source, [TRACE_ROOT_ENV]: root, [TRACE_DIR_ENV]: dir, NODE_OPTIONS: options.includes(flag) ? options : `${options} ${flag}`.trim()}, traced: true};
  }
  function resolveTool(command, env, cwd) {
    const text = String(command);
    const isFile = value => { try { return original.statSync(value).isFile(); } catch { return false; } };
    if (path.isAbsolute(text) || /[\\/]/.test(text)) { const absolute = path.resolve(cwd, text); return isFile(absolute) ? {resolved: absolute, via: "absolute"} : null; }
    const source = env || process.env, entry = name => Object.entries(source).find(([k]) => k.toUpperCase() === name)?.[1] || "";
    const exts = win ? ["", ...String(entry("PATHEXT") || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)] : [""];
    for (const directory of String(entry("PATH")).split(path.delimiter).filter(Boolean)) for (const ext of exts) { const candidate = path.join(directory, text + ext); if (isFile(candidate)) return {resolved: candidate, via: "path"}; }
    return null;
  }
  function prepare(command, args, options, {shell = false, fork = false} = {}) {
    const opts = options && typeof options === "object" ? {...options} : {};
    if (shell || opts.shell) { state.reasons.add("shell-spawn"); return {opts, node: false}; }
    const cwd = path.resolve(toPath(opts.cwd) || process.cwd());
    if (fork || isNode(command)) {
      if (fork) note("read", command);
      for (const arg of args) if (typeof arg === "string" && !arg.startsWith("-")) { const absolute = path.resolve(cwd, arg); try { if (original.statSync(absolute).isFile()) note("read", absolute); } catch {} }
      const prepared = childEnv(opts.env); opts.env = prepared.env;
      return {opts, node: prepared.traced};
    }
    const name = path.basename(String(command)).toLowerCase().replace(/\.(?:exe|cmd|bat|com)$/, "");
    const tool = resolveTool(command, opts.env, cwd);
    if (!tool) { state.reasons.add(`unresolved-tool:${name}`); return {opts, node: false}; }
    const where = classify(tool.resolved);
    if (where.kind === "root") { if (!where.rel.startsWith("node_modules/")) note("read", tool.resolved); }
    else { const stat = original.statSync(tool.resolved); state.tools.set(`${tool.via}:${name}:${tool.resolved}`, {name, via: tool.via, resolved: tool.resolved, size: stat.size, mtimeMs: Math.trunc(stat.mtimeMs)}); }
    if (classify(cwd).kind === "root") state.reasons.add(`tool-cwd-in-root:${name}`);
    for (const arg of args) {
      if (typeof arg !== "string" || !arg || arg.startsWith("-")) continue;
      const absolute = path.resolve(cwd, arg), found = classify(absolute);
      if (found.kind === "root" && found.rel === "") state.reasons.add(`tool-root-arg:${name}`);
      else if (found.kind === "root" && original.existsSync(absolute)) note("tree", absolute);
      else if (found.kind === "outside" && original.existsSync(absolute)) state.reasons.add(`tool-outside-arg:${name}`);
    }
    opts.env = childEnv(opts.env).env;
    return {opts, node: false};
  }
  const split = (args, options) => Array.isArray(args) ? [args, options] : [[], args];
  const track = (child, node) => { if (node && Number.isInteger(child?.pid)) state.nodeChildren.add(child.pid); return child; };
  for (const name of ["spawn", "spawnSync", "execFile", "execFileSync"]) {
    const fn = childProcess[name];
    childProcess[name] = copyProps(function tracedSpawn(command, maybeArgs, maybeOptions, ...rest) {
      const [args, options] = split(maybeArgs, maybeOptions);
      const callback = typeof options === "function" ? options : null;
      const {opts, node} = prepare(command, args, callback ? undefined : options);
      return track(fn.call(this, command, args, opts, ...(callback ? [callback] : rest)), node);
    }, fn);
  }
  { const fn = childProcess.fork; childProcess.fork = copyProps(function tracedFork(modulePath, maybeArgs, maybeOptions) { const [args, options] = split(maybeArgs, maybeOptions); const {opts, node} = prepare(modulePath, args, options, {fork: true}); return track(fn.call(this, modulePath, args, opts), node); }, fn); }
  for (const name of ["exec", "execSync"]) wrap(childProcess, name, () => state.reasons.add("shell-exec"));
  { const Worker = workerThreads.Worker; workerThreads.Worker = class TracedWorker extends Worker { constructor(...args) { state.reasons.add("worker-thread"); super(...args); } }; }
  nodeModule.syncBuiltinESMExports();
  process.on("exit", () => { flushed = true; flush(); });
}
