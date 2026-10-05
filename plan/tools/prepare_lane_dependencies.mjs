import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

export const REQUIRED_MODULES = Object.freeze(["acorn", "ffmpeg-static", "ffprobe-static", "maplibre-gl", "sharp", "puppeteer-core", "smol-toml"]);
const refuse = message => { throw Object.assign(new Error(message), {code:"LANE_DEPENDENCY_PREPARATION_BLOCKED"}); };
const contained = (base, candidate) => { const relative = path.relative(base, candidate); return relative !== "" && !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`); };
function inspectEntry(file, allowMissing = false) {
  let stat;
  try { stat = fs.lstatSync(file); } catch (error) { if (allowMissing && error.code === "ENOENT") return null; throw error; }
  if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) refuse("dependency entry is a link or unsupported filesystem object");
  return stat;
}
function scan(directory) {
  const stat = inspectEntry(directory);
  if (!stat.isDirectory()) refuse("dependency root is not a real directory");
  for (const entry of fs.readdirSync(directory, {withFileTypes:true})) {
    const full = path.join(directory, entry.name), info = inspectEntry(full);
    if (info.isDirectory()) scan(full);
  }
}
function copyTree(source, destination) {
  if (!inspectEntry(source).isDirectory()) refuse("source directory changed");
  const existing = inspectEntry(destination, true);
  if (existing && !existing.isDirectory()) refuse("destination directory conflicts with a file");
  if (!existing) fs.mkdirSync(destination);
  for (const name of fs.readdirSync(source)) {
    if (name === ".main-junction") continue;
    const from = path.join(source, name), to = path.join(destination, name);
    const sourceStat = inspectEntry(from), targetStat = inspectEntry(to, true);
    if (sourceStat.isDirectory()) {
      if (targetStat && !targetStat.isDirectory()) refuse("destination type conflicts with source");
      copyTree(from, to);
    } else {
      if (targetStat && !targetStat.isFile()) refuse("destination type conflicts with source");
      fs.copyFileSync(from, to);
    }
  }
}
function resolveDependencyEntries(base) {
  const script = 'process.stdout.write(JSON.stringify(process.argv.slice(1).map(name => ({name, url:import.meta.resolve(name)}))))';
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", script, ...REQUIRED_MODULES], {
    cwd:base, shell:false, windowsHide:true, encoding:"utf8", timeout:30000, maxBuffer:65536,
    env:{...process.env, NODE_OPTIONS:"", NODE_PATH:""}
  });
  if (child.error || child.status !== 0 || child.signal) refuse("native import resolution failed for required dependencies");
  let rows;
  try { rows = JSON.parse(child.stdout); } catch { refuse("native import resolver returned malformed evidence"); }
  if (!Array.isArray(rows) || rows.length !== REQUIRED_MODULES.length) refuse("native import resolver returned incomplete evidence");
  return rows.map((row, index) => {
    if (row?.name !== REQUIRED_MODULES[index] || typeof row.url !== "string") refuse("native import resolver identity mismatch");
    let url;
    try { url = new URL(row.url); } catch { refuse("native import resolver returned an invalid URL"); }
    if (url.protocol !== "file:") refuse("required dependency is not a local file");
    return {name:row.name, resolved:fileURLToPath(url)};
  });
}
export function prepareLaneDependencies({root, worktree}) {
  if (!root || !worktree) refuse("root and worktree are required");
  const engine = fs.realpathSync(root), requested = path.resolve(worktree);
  const worktrees = path.join(engine, ".worktrees");
  if (!inspectEntry(worktrees).isDirectory() || path.dirname(requested) !== worktrees || !/^W[0-9]+[A-Za-z0-9_-]*$/.test(path.basename(requested))) refuse("worktree is not a direct named checkout under the engine");
  if (!inspectEntry(requested).isDirectory()) refuse("worktree is not a real directory");
  const actual = fs.realpathSync(requested);
  if (actual !== requested || !contained(engine, actual)) refuse("worktree resolves outside its named location");
  const source = path.join(engine, "node_modules"), destination = path.join(actual, "node_modules");
  if (!contained(engine, source) || !contained(actual, destination) || source === destination || contained(source, destination) || contained(destination, source)) refuse("dependency source and destination overlap");
  scan(source);
  const destinationStat = inspectEntry(destination, true);
  if (destinationStat) scan(destination);
  const expected = resolveDependencyEntries(engine).map(({name, resolved}) => {
    if (!contained(source, fs.realpathSync(resolved))) refuse("required source module resolves outside engine dependencies");
    return {name, relative:path.relative(source, resolved)};
  });
  copyTree(source, destination);
  const targets = resolveDependencyEntries(actual);
  for (let index = 0; index < expected.length; index++) {
    const {name, relative} = expected[index];
    const target = targets[index];
    if (target.name !== name || !contained(destination, fs.realpathSync(target.resolved)) || path.relative(destination, target.resolved) !== relative) refuse("copied module does not resolve from the worktree");
  }
  return {ok:true, mode:"real-copy", requiredModules:[...REQUIRED_MODULES]};
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.stdout.write(`${JSON.stringify(prepareLaneDependencies({root:process.argv[2], worktree:process.argv[3]}))}\n`); }
  catch (error) { process.stderr.write(`${JSON.stringify({ok:false, code:error.code || "LANE_DEPENDENCY_PREPARATION_BLOCKED", reason:"real dependency preparation failed; inspect directory containment, links and required modules"})}\n`); process.exitCode = 2; }
}
