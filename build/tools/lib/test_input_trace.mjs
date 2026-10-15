// W454A preload, loaded with --import through NODE_OPTIONS by test runners; records which engine-tree paths a test process reads so a PASS can be reused in any tree whose recorded inputs are byte-equal; inactive unless both TQP_TEST_TRACE_ROOT and TQP_TEST_TRACE_DIR are set.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import nodeModule from "node:module";
import childProcess from "node:child_process";
import workerThreads from "node:worker_threads";
import {fileURLToPath} from "node:url";
import {encodeTraceInput, isTraceableGitQuery, resolveTraceTool, testInputDigest} from "./canonical_test_cache_inputs.mjs";

export const TRACE_ROOT_ENV = "TQP_TEST_TRACE_ROOT";
export const TRACE_DIR_ENV = "TQP_TEST_TRACE_DIR";
export const TRACE_PATHS_ONLY_ENV = "TQP_TEST_TRACE_PATHS_ONLY";
export const TRACE_PRELOAD_RELATIVE = "build/tools/lib/test_input_trace.mjs";
// Moved here from affected_tests.mjs so the runner and the tracer share one definition.
export const VOLATILE_RUNTIME_INPUT = /^(?:build\/runtime\/|build\/analytics\/|build\/stage_journal\.json$|build\/episode_cursor\.json$|build\/STAGE_STATUS\.md$|production\/jobs\/|production\/completed\/)/;
export const traceImportFlag = () => `--import=${import.meta.url}`;
export const JOURNAL_SUFFIX = ".journal";
const JOURNAL_SETS = ["reads", "probes", "lists", "trees", "outside", "reasons", "nodeChildren", "workerThreads", "nestedTraceDirs", "commands"];
// Readers can themselves run under the preload. Keep journal housekeeping outside the traced fs wrappers.
const journalFs = {readdirSync: fs.readdirSync, readFileSync: fs.readFileSync, existsSync: fs.existsSync,
  writeFileSync: fs.writeFileSync, renameSync: fs.renameSync, rmSync: fs.rmSync};
const processAlive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; } };
export function materializeTraceJournals(directory) {
  let names;
  try { names = journalFs.readdirSync(directory); } catch { return 0; }
  let written = 0;
  for (const name of names.filter(entry => entry.endsWith(JOURNAL_SUFFIX))) {
    const journalFile = path.join(directory, name), bodyFile = path.join(directory, name.slice(0, -JOURNAL_SUFFIX.length) + ".json");
    let contents;
    try { contents = journalFs.readFileSync(journalFile, "utf8"); } catch { continue; }
    let header = null;
    const sets = Object.fromEntries(JOURNAL_SETS.map(tag => [tag, new Set()])), observedRows = {}, tools = new Map();
    for (const line of contents.split("\n")) {
      if (!line) continue;
      let row; try { row = JSON.parse(line); } catch { continue; }
      if (row && !Array.isArray(row) && row.header === 1) { header = row; continue; }
      if (!Array.isArray(row)) continue;
      const [tag, a, b] = row;
      if (tag === "observed") observedRows[a] = b;
      else if (tag === "tools") tools.set(a, b);
      else if (sets[tag]) sets[tag].add(a);
    }
    if (!header || !Number.isInteger(header.pid) || (!journalFs.existsSync(bodyFile) && processAlive(header.pid))) continue;
    const sorted = set => [...set].sort();
    const body = {schemaVersion: 1, recoveredFromJournal: true, pid: header.pid, ppid: header.ppid, threadId: header.threadId, root: header.root, entry: header.entry,
      reads: sorted(sets.reads), probes: sorted(sets.probes), lists: sorted(sets.lists), trees: sorted(sets.trees), tools: [...tools.values()].sort((x, y) => String(x?.name).localeCompare(String(y?.name))),
      observed: observedRows, outsideCount: sets.outside.size, outside: sorted(sets.outside).slice(0, 20), reasons: sorted(sets.reasons),
      nodeChildren: sorted(sets.nodeChildren), workerThreads: sorted(sets.workerThreads), nestedTraceDirs: sorted(sets.nestedTraceDirs), commands: sorted(sets.commands), generatedDirs: []};
    const parentBodies = Array.isArray(header.parentDirs) ? header.parentDirs.filter(value => typeof value === "string" && path.isAbsolute(value))
      .map(value => path.join(value, path.basename(bodyFile))) : [];
    let bodyText;
    try { bodyText = journalFs.existsSync(bodyFile) ? journalFs.readFileSync(bodyFile, "utf8") : JSON.stringify(body); } catch { continue; }
    let complete = true;
    for (const destination of [bodyFile, ...parentBodies]) {
      if (journalFs.existsSync(destination)) continue;
      const temporary = `${destination}.${process.pid}.tmp`;
      try { journalFs.writeFileSync(temporary, bodyText); journalFs.renameSync(temporary, destination); if (destination === bodyFile) written++; }
      catch { complete = false; try { journalFs.rmSync(temporary, {force: true}); } catch {} }
    }
    if (complete) { try { journalFs.rmSync(journalFile, {force: true}); } catch {} }
  }
  return written;
}
export function equivalentToolEnvironment(candidate, parent = process.env) {
  if (!candidate) return true;
  const omitted = /^(?:TQP_TEST_TRACE_|TQP_QUIET$|NODE_OPTIONS$|NODE_NO_WARNINGS$|CI$|PRODUCTION_AGENT$)/i;
  const comparable = env => Object.fromEntries(Object.entries(env).filter(([key]) => !omitted.test(key)).sort(([a], [b]) => a.localeCompare(b)));
  return JSON.stringify(comparable(candidate)) === JSON.stringify(comparable(parent));
}

if (process.env[TRACE_ROOT_ENV] && process.env[TRACE_DIR_ENV] && !globalThis.__tqpTestInputTrace) install(path.resolve(process.env[TRACE_ROOT_ENV]), path.resolve(process.env[TRACE_DIR_ENV]));

function install(root, dir) {
  globalThis.__tqpTestInputTrace = true;
  const pathsOnly = process.env[TRACE_PATHS_ONLY_ENV] === "1";
  const original = {statSync: fs.statSync, existsSync: fs.existsSync, realpathSync: fs.realpathSync, mkdirSync: fs.mkdirSync, writeFileSync: fs.writeFileSync,
    openSync: fs.openSync, writeSync: fs.writeSync, closeSync: fs.closeSync, rmSync: fs.rmSync};
  const win = process.platform === "win32";
  const key = value => (win ? value.toLowerCase() : value);
  const real = value => { try { return original.realpathSync.native(value); } catch { return value; } };
  const under = (candidate, base) => candidate === base || candidate.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
  const rootKeys = [...new Set([key(root), key(real(root))])];
  const ignoreKeys = [...new Set([dir, path.dirname(process.execPath)].map(value => key(path.resolve(value))))];
  // An inherited scratch dir that contains the traced root is the parent test's temp, not this run's scratch:
  // keeping it would ignore every read of a nested fixture (W474B moved test temp into the repo, 2026-10-11).
  const generatedKeys = new Set(JSON.parse(process.env.TQP_TEST_TRACE_GENERATED_DIRS || "[]").map(value => key(path.resolve(value)))
    .filter(base => !rootKeys.some(rootKey => under(rootKey, base))));
  const generated = value => {
    const absolute = key(path.resolve(Buffer.isBuffer(value) ? value.toString("utf8") : value));
    if (![...generatedKeys].some(base => under(absolute, base))) generatedKeys.add(absolute);
    process.env.TQP_TEST_TRACE_GENERATED_DIRS = JSON.stringify([...generatedKeys]);
    // Persist at creation time: a timeout kill does not run process exit hooks.
    try { original.mkdirSync(dir, {recursive: true}); original.writeFileSync(path.join(dir, `.generated-${process.pid}.json`), JSON.stringify([...generatedKeys])); } catch {}
  };
  let journalFd = null;
  const journal = entry => { if (journalFd !== null) { try { original.writeSync(journalFd, `${JSON.stringify(entry)}\n`); } catch {} } };
  class JournalSet extends Set { constructor(tag) { super(); this.tag = tag; } add(value) { if (!this.has(value)) { super.add(value); journal([this.tag, value]); } return this; } }
  class JournalMap extends Map { constructor(tag) { super(); this.tag = tag; } set(name, value) { if (!this.has(name) || this.get(name) !== value) journal([this.tag, name, value]); return super.set(name, value); } }
  const observed = pathsOnly ? new Map() : new JournalMap("observed");
  const seenPathOnly = new Set();
  const newSet = tag => pathsOnly ? new Set() : new JournalSet(tag);
  const state = {reads: newSet("reads"), probes: newSet("probes"), lists: newSet("lists"), trees: newSet("trees"), tools: pathsOnly ? new Map() : new JournalMap("tools"), outside: newSet("outside"), reasons: newSet("reasons"), nodeChildren: newSet("nodeChildren"), workerThreads: newSet("workerThreads"), nestedTraceDirs: newSet("nestedTraceDirs"), commands: newSet("commands")};
  const toPath = value => value instanceof URL ? (value.protocol === "file:" ? fileURLToPath(value) : null) : Buffer.isBuffer(value) ? value.toString("utf8") : typeof value === "string" && value ? value : null;
  function classify(value) {
    const raw = toPath(value);
    if (raw == null) return {kind: "ignore"};
    const absolute = path.resolve(raw), candidate = key(absolute);
    if ([...generatedKeys].some(base => under(candidate, base))) return {kind: "ignore"};
    for (const base of rootKeys) if (under(candidate, base)) return {kind: "root", rel: absolute.slice(base.length).replace(/^[\\/]+/, "").replaceAll("\\", "/")};
    if (ignoreKeys.some(base => under(candidate, base))) return {kind: "ignore"};
    return {kind: "outside", absolute};
  }
  let flushed = false;
  const traceName = `${process.pid}-${crypto.randomUUID()}.json`;
  const parentDirs = JSON.parse(process.env.TQP_TEST_TRACE_PARENT_DIRS || "[]");
  // Only the owning trace directory carries the journal. Parent trace directories receive final bodies on normal exit;
  // journaling there causes fixture traces to acquire extra bodies when an outer runner materializes them.
  const journalName = traceName.replace(/\.json$/, JOURNAL_SUFFIX);
  if (!pathsOnly) {
    try {
      original.mkdirSync(dir, {recursive: true});
      journalFd = original.openSync(path.join(dir, journalName), "a");
      journal({header: 1, pid: process.pid, ppid: process.ppid, threadId: workerThreads.threadId, root,
        entry: typeof process.argv[1] === "string" ? process.argv[1] : null, parentDirs});
    } catch { journalFd = null; }
  }
  function flush() {
    try {
      original.mkdirSync(dir, {recursive: true});
      const sorted = set => [...set].sort();
      const body = JSON.stringify({schemaVersion: 1, pid: process.pid, ppid: process.ppid, threadId: workerThreads.threadId, root, entry: typeof process.argv[1] === "string" ? process.argv[1] : null, reads: sorted(state.reads), probes: sorted(state.probes),
        lists: sorted(state.lists), trees: sorted(state.trees), tools: [...state.tools.values()].sort((a, b) => a.name.localeCompare(b.name)),
        observed: Object.fromEntries(observed), outsideCount: state.outside.size, outside: sorted(state.outside).slice(0, 20), reasons: sorted(state.reasons), nodeChildren: sorted(state.nodeChildren), workerThreads: sorted(state.workerThreads), nestedTraceDirs: sorted(state.nestedTraceDirs), commands: sorted(state.commands), generatedDirs: sorted(generatedKeys)});
      for (const destination of [dir, ...parentDirs]) { original.mkdirSync(destination, {recursive: true}); original.writeFileSync(path.join(destination, traceName), body); }
    } catch {}
  }
  let observing = false;
  function observe(input, digest = null) {
    // Paths-only (P-stage code identity) never reads `observed`. Spawn-side digests (tool binary, @git query) made production
    // EP001 P00 spend ~34% of 568 s hashing git per release-verification spawn (2026-10-15, ship 133).
    if (observing || pathsOnly) return;
    observing = true;
    try {
      const current = digest ?? testInputDigest(root, input);
      if (observed.has(input) && observed.get(input) !== current) { state.reasons.add("input-changed-during-test"); state.reasons.add(`input-changed-during-test:${input}`); }
      observed.set(input, current);
    } catch { state.reasons.add("input-unreadable"); }
    finally { observing = false; }
  }
  function note(kind, value) {
    if (observing) return;
    // P-stage rebind identity excludes transient checkpoint and page-cache bytes. Avoid classifying
    // and allocating trace entries for their high-volume read/probe traffic.
    if (pathsOnly) {
      const raw = toPath(value);
      if (raw) {
        const absolute = key(path.resolve(raw));
        const identity = `${kind}\0${absolute}`;
        if (seenPathOnly.has(identity)) return;
        seenPathOnly.add(identity);
        const base = key(root + path.sep + "build" + path.sep + "runtime" + path.sep);
        if (absolute.startsWith(base + "checkpoints" + path.sep) || absolute.startsWith(base + "provider_pages" + path.sep)) return;
      }
    }
    const found = classify(value);
    if (found.kind === "ignore") return;
    if (found.kind === "outside") {
      // Bind outside reads and directory enumerations to their actual bytes.
      // A changed system tool or fixed external fixture must invalidate reuse.
      if (!pathsOnly) observe(`@${kind === "list" ? "external-list" : kind === "tree" ? "external-tree" : "external"}/${encodeTraceInput(found.absolute)}`);
      else state.outside.add(found.absolute);
    } else if (found.rel === "node_modules" || found.rel.startsWith("node_modules/")) return;
    else if (found.rel === ".git" || found.rel.startsWith(".git/")) state.reasons.add("git-metadata-read");
    else if (found.rel === "" && kind === "tree") state.reasons.add("root-wide-read");
    else {
      const relative = found.rel || ".";
      ({read: state.reads, probe: state.probes, list: state.lists, tree: state.trees})[kind].add(relative);
      // P-stage code identity (lib/p_engine_rebind.mjs) uses only the path sets. Hashing every read/stat made a production
      // P04 spend ~29% of its CPU here across tens of thousands of checkpoint and page files (2026-10-13).
      if (!pathsOnly) observe(kind === "read" ? relative : `@${kind === "probe" ? "probe" : kind}/${relative}`);
    }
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
  // Only directories actually created by this run are fixture scratch. A
  // pre-existing file in the OS temp directory is a real external input.
  { const fn = fs.mkdtempSync; fs.mkdtempSync = function(...args) { const result = fn.apply(this, args); generated(result); return result; }; }
  { const fn = fs.promises.mkdtemp; fs.promises.mkdtemp = async function(...args) { const result = await fn.apply(this, args); generated(result); return result; }; }
  { const fn = fs.mkdtemp; fs.mkdtemp = function(...args) { const callback = args.pop(); return fn.call(this, ...args, (error, result) => { if (!error) generated(result); callback(error, result); }); }; }
  if (typeof nodeModule.registerHooks === "function") nodeModule.registerHooks({resolve(specifier, context, next) { const result = next(specifier, context); try { if (String(result?.url || "").startsWith("file:")) note("read", new URL(result.url)); } catch {} return result; }});
  else state.reasons.add("module-hooks-unavailable");
  const flag = traceImportFlag();
  const isNode = command => { const text = String(command); const base = path.basename(text).toLowerCase(); return text === process.execPath || base === "node" || base === "node.exe"; };
  function childEnv(env) {
    const source = env || process.env;
    // P-stage code identity (paths-only) treats nested tracing as unsafe (p_engine_rebind UNSAFE_TRACE_REASONS); keep that guard there.
    if (source[TRACE_DIR_ENV] && path.resolve(source[TRACE_DIR_ENV]) !== dir && pathsOnly) { state.reasons.add("nested-trace"); return {env: source, traced: false}; }
    if (source[TRACE_DIR_ENV] && path.resolve(source[TRACE_DIR_ENV]) !== dir) {
      state.nestedTraceDirs.add(path.resolve(source[TRACE_DIR_ENV]));
      const requestedParents = JSON.parse(source.TQP_TEST_TRACE_PARENT_DIRS || "[]");
      const options = String(source.NODE_OPTIONS || "");
      return {env: {...source, TQP_TEST_TRACE_PARENT_DIRS: JSON.stringify([...new Set([dir, ...parentDirs, ...requestedParents])]),
        NODE_OPTIONS: options.includes(flag) ? options : `${options} ${flag}`.trim()}, traced: true};
    }
    const options = String(source.NODE_OPTIONS || "");
    return {env: {...source, [TRACE_ROOT_ENV]: root, [TRACE_DIR_ENV]: dir, TQP_TEST_TRACE_GENERATED_DIRS: JSON.stringify([...generatedKeys]), NODE_OPTIONS: options.includes(flag) ? options : `${options} ${flag}`.trim()}, traced: true};
  }
  function resolveTool(command, env, cwd) {
    const text = String(command);
    const isFile = value => { try { return original.statSync(value).isFile(); } catch { return false; } };
    if (path.isAbsolute(text) || /[\\/]/.test(text)) { const absolute = path.resolve(cwd, text); return isFile(absolute) ? {resolved: absolute, via: "absolute"} : null; }
    const resolved = resolveTraceTool(text, env || process.env, cwd);
    return resolved ? {resolved, via: "path"} : null;
  }
  function localToolInput(raw, cwd, name) {
    if (typeof raw !== "string" || !raw || /^(?:[a-z][a-z0-9+.-]*:)(?![\\/])/i.test(raw)) { state.reasons.add(`tool-unresolved-input:${name}`); return; }
    let value = raw;
    if (value.startsWith("file://")) { try { value = fileURLToPath(value); } catch { state.reasons.add(`tool-unresolved-input:${name}`); return; } }
    const absolute = path.resolve(cwd, value), found = classify(absolute);
    if (found.kind === "ignore") {
      if ([...generatedKeys].some(base => under(key(absolute), base))) return;
      state.reasons.add(`tool-unresolved-input:${name}`); return;
    }
    if (found.kind === "root" && !found.rel) { state.reasons.add(`tool-unresolved-input:${name}`); return; }
    try {
      const info = original.statSync(absolute);
      if (info.isDirectory()) note("tree", absolute);
      else if (info.isFile()) note("read", absolute);
      else state.reasons.add(`tool-unresolved-input:${name}`);
    } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") note("probe", absolute);
      else state.reasons.add(`tool-unresolved-input:${name}`);
    }
  }
  function filterInputs(value, cwd, name) {
    const refs = [...value.matchAll(/(?:^|[,;:])(?:movie|amovie|subtitles|ass|lut3d|lut|fontfile|textfile|filename|file)=(?:'([^']+)'|"([^"]+)"|([^,;:]+))/g)];
    for (const ref of refs) {
      const raw = ref[1] || ref[2] || ref[3];
      const nested = /^(?:file|filename)=(.+)$/.exec(raw);
      if (raw.includes("=") && !nested) { state.reasons.add("tool-unresolved-filter-reference"); continue; }
      localToolInput(nested ? nested[1] : raw, cwd, name);
    }
    if (/\b(?:movie|amovie|subtitles|ass|lut3d|lut|fontfile|textfile|filename|file)=/.test(value) && !refs.length) state.reasons.add("tool-unresolved-filter-reference");
    // Only these built-in filters are known to operate on the supplied streams without opening implicit files.
    const safe = new Set(["sine", "anullsrc", "aevalsrc", "color", "nullsrc", "testsrc", "testsrc2", "smptebars", "scale", "crop", "trim", "atrim", "setpts", "asetpts", "format", "fps", "pad", "concat", "overlay", "amix", "volume", "aresample", "null", "anull", "movie", "amovie", "subtitles", "ass", "lut3d", "lut", "drawtext"]);
    for (const part of value.split(/[,;]/)) {
      const filter = part.replace(/^\[[^\]]+\]/, "").split(/[=:]/)[0];
      if (filter && !safe.has(filter)) state.reasons.add(`tool-unresolved-filter:${filter}`);
    }
    if (/\b(?:textfile|fontfile|filename|file|movie|amovie|subtitles|ass|lut3d|lut)=/.test(value) && refs.length === 0) state.reasons.add("tool-unresolved-filter-reference");
  }
  function mediaInputs(name, args, cwd) {
    const valueFlags = new Set(["-i", "-f", "-v", "-loglevel", "-of", "-print_format", "-show_entries", "-select_streams", "-map", "-c", "-c:v", "-c:a", "-codec", "-codec:v", "-codec:a", "-pix_fmt", "-s", "-r", "-ss", "-t", "-to", "-frames:v", "-frames:a", "-vf", "-af", "-filter_complex", "-filter_complex_script", "-filter_script:v", "-filter_script:a", "-metadata", "-safe", "-protocol_whitelist", "-out_time_ms", "-loop", "-stream_loop", "-threads", "-preset", "-crf", "-b:v", "-b:a", "-ac", "-ar", "-movflags", "-profile:v", "-level", "-q:v", "-q:a", "-framerate", "-sample_fmt", "-channel_layout", "-filter_threads", "-filter_complex_threads"]);
    const switches = new Set(["-hide_banner", "-nostdin", "-y", "-n", "-show_format", "-show_streams", "-show_packets", "-show_frames", "-show_error", "-show_chapters", "-count_frames", "-count_packets", "-vn", "-an", "-sn", "-dn", "-shortest", "-copyts", "-accurate_seek", "-bitexact"]);
    let format = "", inputs = 0;
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (arg === "-i") {
        const source = args[++i]; if (!source) { state.reasons.add(`tool-unresolved-input:${name}`); break; }
        inputs++;
        // -f lavfi: the "input" is a generator filtergraph (sine=..., anullsrc), not a file; it reads only what its filters
        // reference. Ship 104 recorded "sine=frequency=440:duration=1" as a file probe and the evidence step rejected it.
        if (format === "lavfi") { filterInputs(source, cwd, name); format = ""; continue; }
        localToolInput(source, cwd, name);
        if (format === "concat") {
          try {
            const listPath = path.resolve(cwd, source), body = fs.readFileSync(listPath, "utf8");
            for (const line of body.split(/\r?\n/)) {
              const trimmed = line.trim(); if (!trimmed || trimmed.startsWith("#")) continue;
              const match = /^file\s+(['"]?)(.*?)\1$/.exec(trimmed);
              if (!match || !match[2]) { if (!/^(?:duration|inpoint|outpoint)\s+/.test(trimmed)) state.reasons.add("tool-unresolved-concat-reference"); continue; }
              localToolInput(path.resolve(path.dirname(listPath), match[2]), cwd, name);
            }
          } catch { state.reasons.add("tool-unresolved-concat-reference"); }
        }
        continue;
      }
      if (switches.has(arg)) continue;
      if (valueFlags.has(arg)) {
        const value = args[++i]; if (value == null) { state.reasons.add(`tool-unresolved-input:${name}`); break; }
        if (arg === "-f") format = value;
        if (/^-?(?:vf|af|filter_complex|filter_complex_script|filter_script:)/.test(arg)) {
          if (arg.includes("script")) {
            localToolInput(value, cwd, name);
            try { filterInputs(fs.readFileSync(path.resolve(cwd, value), "utf8"), cwd, name); }
            catch { state.reasons.add("tool-unresolved-filter-reference"); }
          }
          else {
            filterInputs(value, cwd, name);
          }
        }
        continue;
      }
      if (arg.startsWith("-")) { state.reasons.add(`tool-unrecognized-option:${name}`); continue; }
      if (name === "ffprobe") { localToolInput(arg, cwd, name); inputs++; }
      // ffmpeg positional arguments are outputs; their prior existence can affect an interactive overwrite refusal.
      if (name === "ffmpeg" && !args.includes("-y")) note("probe", path.resolve(cwd, arg));
    }
    if (!inputs && name === "ffprobe") state.reasons.add(`tool-unresolved-input:${name}`);
  }
  function prepare(command, args, options, {shell = false, fork = false} = {}) {
    const opts = options && typeof options === "object" ? {...options} : {};
    if (shell || opts.shell) { state.reasons.add("shell-spawn"); return {opts, node: false}; }
    const cwd = path.resolve(toPath(opts.cwd) || process.cwd());
    const envPath = env => Object.entries(env || process.env).find(([key]) => key.toUpperCase() === "PATH")?.[1];
    if (opts.env && envPath(opts.env) !== envPath(process.env)) state.reasons.add("tool-custom-search-path");
    if (fork || isNode(command)) {
      const nodeCommand = fork ? process.execPath : String(command);
      if (path.isAbsolute(nodeCommand)) {
        const where = classify(nodeCommand);
        observe(where.kind === "root" ? where.rel : `@toolpath/${nodeCommand.replaceAll("\\", "/").replace(/^\/+/, "")}`);
      } else observe(`@tool/${nodeCommand}`);
      if (fork) note("read", command);
      for (const arg of args) if (typeof arg === "string" && !arg.startsWith("-")) { const absolute = path.resolve(cwd, arg); try { if (original.statSync(absolute).isFile()) note("read", absolute); } catch {} }
      const prepared = childEnv(opts.env); opts.env = prepared.env;
      return {opts, node: prepared.traced};
    }
    const name = path.basename(String(command)).toLowerCase().replace(/\.(?:exe|cmd|bat|com)$/, "");
    if (name === "git") state.commands.add(JSON.stringify({command: "git", args: isTraceableGitQuery(args) ? args : ["<unsupported>"], cwd: classify(cwd).kind === "root" ? classify(cwd).rel || "." : "<outside>"}));
    const tool = resolveTool(command, opts.env, cwd);
    if (!tool) {
      if (path.isAbsolute(String(command)) || /[\\/]/.test(String(command))) {
        const absolute = path.resolve(cwd, String(command)), missing = classify(absolute);
        if (missing.kind === "root") observe(missing.rel);
        else if (missing.kind === "outside") observe(`@toolpath/${absolute.replaceAll("\\", "/").replace(/^\/+/, "")}`);
      }
      else observe(`@tool/${String(command)}`);
      return {opts, node: false};
    }
    const where = classify(tool.resolved);
    if (where.kind === "root") { if (!where.rel.startsWith("node_modules/")) note("read", tool.resolved); }
    else { const stat = original.statSync(tool.resolved); state.tools.set(`${tool.via}:${name}:${tool.resolved}`, {name: tool.via === "path" ? String(command) : name, via: tool.via, resolved: tool.resolved, size: stat.size, mtimeMs: Math.trunc(stat.mtimeMs)}); }
    const versionOnly = ["git", "ffmpeg", "ffprobe", "python", "python3", "py"].includes(name) && args.length === 1 && ["--version", "-version"].includes(args[0]);
    const cwdClass = classify(cwd);
    // A copied child environment is common in tests. It is equivalent for Git
    // only when every Git-visible value is unchanged; trace/runner bookkeeping
    // is the sole exception and cannot change a read-only Git query.
    const sameGitEnvironment = equivalentToolEnvironment(opts.env);
    const gitQuery = name === "git" && cwdClass.kind === "root" && isTraceableGitQuery(args) && !opts.input && sameGitEnvironment
      ? {cwd: cwdClass.rel || ".", args} : null;
    const media = ["ffmpeg", "ffprobe"].includes(name) && cwdClass.kind === "root" && !opts.input && sameGitEnvironment;
    const python = ["python", "python3", "py"].includes(name) && cwdClass.kind === "root" && !opts.input && !opts.env &&
      args.length > 0 && typeof args[0] === "string" && !args[0].startsWith("-") && /\.py$/i.test(args[0]);
    const chrome = name === "chrome-headless-shell" && cwdClass.kind === "root" && !opts.input && !opts.env;
    // P-stage code identity consumes path sets, not @git/@tool observations.
    // Keep its historical conservative guard until that consumer binds query digests.
    if (cwdClass.kind === "root" && !versionOnly && (pathsOnly || (!gitQuery && !media && !python && !chrome))) state.reasons.add(`tool-cwd-in-root:${name}`);
    if (cwdClass.kind === "outside" && !versionOnly) state.reasons.add(`tool-cwd-outside:${name}`);
    if (gitQuery) observe(`@git/${encodeTraceInput(gitQuery)}`);
    if (media) mediaInputs(name, args, cwd);
    if (python) {
      const script = path.resolve(cwd, args[0]), found = classify(script);
      if (found.kind === "root" && found.rel && original.existsSync(script)) {
        note("read", script);
        note("tree", path.dirname(script));
      } else state.reasons.add(`tool-unresolved-input:${name}`);
      // Python can open paths that do not appear in argv. A script/package tree
      // alone does not prove those runtime reads; retain the guard until audited.
      state.reasons.add("tool-python-untraced-reads");
    }
    if (chrome) {
      for (const arg of args) {
        if (/^file:\/\//.test(arg)) { localToolInput(arg, cwd, name); state.reasons.add("tool-unresolved-chrome-content"); }
        else if (/^(?:https?:|chrome:)/.test(arg)) state.reasons.add("tool-unresolved-chrome-url");
        else if (!arg.startsWith("-") && !/^(?:about:blank|data:)/.test(arg)) { localToolInput(arg, cwd, name); state.reasons.add("tool-unresolved-chrome-content"); }
        else if (/^--(?:user-data-dir|load-extension|proxy-pac-url|host-resolver-rules)=/.test(arg)) state.reasons.add("tool-unresolved-chrome-option");
      }
    }
    if (where.kind === "root") observe(where.rel);
    else observe(tool.via === "path" ? `@tool/${String(command)}` : `@toolpath/${tool.resolved.replaceAll("\\", "/").replace(/^\/+/, "")}`);
    for (const arg of (media || chrome ? [] : args)) {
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
  { const Worker = workerThreads.Worker; workerThreads.Worker = class TracedWorker extends Worker { constructor(...args) { super(...args); if (pathsOnly) state.reasons.add("worker-thread"); else if (Number.isInteger(this.threadId) && this.threadId > 0) state.workerThreads.add(this.threadId); else state.reasons.add("worker-thread-unidentified"); } }; }
  nodeModule.syncBuiltinESMExports();
  process.on("exit", () => {
    flushed = true; flush();
    if (journalFd !== null) { try { original.closeSync(journalFd); } catch {} journalFd = null; }
    try { if (original.existsSync(path.join(dir, traceName))) original.rmSync(path.join(dir, journalName), {force: true}); } catch {}
  });
}
