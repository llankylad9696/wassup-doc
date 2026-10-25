import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CONFIG_ROOT = path.join(ROOT, "build", "config");
const ALLOWLIST_PATH = path.join(CONFIG_ROOT, "wiring_census_allowlist.json");
const PACKAGE_PATH = path.join(ROOT, "package.json");
const TARGET_ROOTS = [path.join(ROOT, "build", "tools"), path.join(ROOT, "build", "treatments")];
// Derived inventories cite module paths as evidence; citing a module is not wiring it into runtime.
const DATA_MAP_CONFIGS = new Set(["ecosystem_capability_map.json", "hyperframes_catalog_index.json"].map(name => path.join(CONFIG_ROOT, name)));

const relative = file => path.relative(ROOT, file).split(path.sep).join("/");
const isTestModule = file => /(?:^|\/)(?:test_[^/]*|[^/]*\.test|[^/]*\.spec)\.mjs$/i.test(relative(file));
const isInside = (file, dir) => file === dir || file.startsWith(`${dir}${path.sep}`);

// Iterative and source-only: the main checkout holds lane worktrees, runtime state and archives (recursive spread overflowed
// the stack there, 2026-10-25); links are never followed.
const SKIP_DIRS = new Set(["node_modules", ".git", ".worktrees", ".tmp", "archive", "runtime"]);
function walk(directory) {
  if (!fs.existsSync(directory)) return [];
  const result = [], stack = [directory];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      if (SKIP_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(fullPath);
      else if (entry.isFile()) result.push(fullPath);
    }
  }
  return result.sort();
}

const targetModules = TARGET_ROOTS.flatMap(walk).filter(file => file.endsWith(".mjs"));
const targetSet = new Set(targetModules.map(file => path.resolve(file)));
const allProjectModules = walk(ROOT).filter(file => file.endsWith(".mjs") && !isInside(file, path.join(ROOT, "node_modules")));

function globRegex(pattern) {
  let source = "^";
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        index += 1;
        source += ".*";
      } else source += "[^/]*";
    } else if (char === "?") source += "[^/]";
    else source += char.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
  }
  return new RegExp(`${source}$`);
}

function packageScriptRoots() {
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_PATH, "utf8"));
  const roots = new Set();
  const scriptPathPattern = /(?:^|[\s"'=])((?:\.\/)?(?:build\/tools|build\/treatments|engine|engine-tests)\/[\w./*-]+\.mjs)(?=$|[\s"';&|])/g;
  for (const [name, command] of Object.entries(pkg.scripts || {})) {
    if (typeof command !== "string") continue;
    for (const match of command.matchAll(scriptPathPattern)) {
      const value = match[1].replace(/^\.\//, "");
      if (value.includes("*") || value.includes("?")) {
        const pattern = globRegex(value);
        for (const file of allProjectModules) if (pattern.test(relative(file))) roots.add(path.resolve(file));
      } else {
        const file = path.resolve(ROOT, value);
        if (fs.existsSync(file) && file.endsWith(".mjs")) roots.add(file);
      }
    }
  }
  return roots;
}

function configModuleRoots() {
  const roots = new Set();
  for (const file of walk(CONFIG_ROOT).filter(file => file.endsWith(".json") && path.resolve(file) !== ALLOWLIST_PATH && !DATA_MAP_CONFIGS.has(path.resolve(file)))) {
    let config;
    try { config = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch { continue; }
    const visit = value => {
      if (typeof value === "string" && value.endsWith(".mjs")) {
        const normalized = value.replaceAll("\\", "/").replace(/^\.\//, "");
        const target = path.resolve(ROOT, normalized);
        if (fs.existsSync(target) && targetSet.has(target) && !isTestModule(target)) roots.add(target);
        else if (!normalized.includes("/")) {
          for (const candidate of targetModules) if (path.basename(candidate) === normalized && !isTestModule(candidate)) roots.add(path.resolve(candidate));
        }
      } else if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === "object") Object.values(value).forEach(visit);
    };
    visit(config);
  }
  return roots;
}

function moduleCandidates(specifier, importer) {
  if (typeof specifier !== "string" || (!specifier.startsWith(".") && !path.isAbsolute(specifier))) return [];
  const base = path.resolve(path.dirname(importer), specifier);
  const candidates = [base, `${base}.mjs`, `${base}.js`, `${base}.cjs`, path.join(base, "index.mjs")];
  return candidates.filter(file => fs.existsSync(file) && fs.statSync(file).isFile());
}

function expandDynamicConcatenation(source, importer) {
  const found = [];
  const pattern = /\bimport\s*\(\s*["']([^"']*?)["']\s*\+\s*[^+()]+\s*\+\s*["']([^"']*?)["']\s*\)/g;
  for (const match of source.matchAll(pattern)) {
    const prefix = match[1];
    const suffix = match[2];
    const directory = path.resolve(path.dirname(importer), prefix);
    for (const file of allProjectModules) {
      if (path.dirname(file) === path.dirname(directory) && path.basename(file).startsWith(path.basename(directory)) && path.basename(file).endsWith(suffix)) found.push(path.resolve(file));
      if (isInside(file, directory) && path.basename(file).endsWith(suffix)) found.push(path.resolve(file));
    }
  }
  return found;
}

function importedModules(importer) {
  const source = fs.readFileSync(importer, "utf8");
  const found = [];
  const staticImport = /\b(?:import|export)\s+(?:[^'";]*?\s+from\s*)?(["'])([^"']+)\1/g;
  const dynamicImport = /\bimport\s*\(\s*(["'])([^"']+)\1\s*\)/g;
  const commonJsImport = /\brequire\s*\(\s*(["'])([^"']+)\1\s*\)/g;
  for (const pattern of [staticImport, dynamicImport, commonJsImport]) {
    for (const match of source.matchAll(pattern)) found.push(...moduleCandidates(match[2], importer));
  }
  const launchedModule = /\b(?:exec(?:File)?Sync|spawn(?:Sync)?|runChecked)\s*\([\s\S]{0,500}?["'`](build\/(?:tools|treatments)\/[^"'`]+\.mjs)["'`]/g;
  for (const match of source.matchAll(launchedModule)) {
    const resolved = path.resolve(ROOT, match[1]);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) found.push(resolved);
  }
  found.push(...expandDynamicConcatenation(source, importer));
  return [...new Set(found)];
}

function computeReachability(roots) {
  const reached = new Set();
  const parent = new Map();
  const queue = [...roots];
  while (queue.length) {
    const file = path.resolve(queue.shift());
    if (reached.has(file) || !fs.existsSync(file) || !file.endsWith(".mjs")) continue;
    reached.add(file);
    // Tests exercise code but do not count as wiring an application module into runtime.
    if (isTestModule(file)) continue;
    for (const imported of importedModules(file)) if (!reached.has(imported)) {
      if (!parent.has(imported)) parent.set(imported, file);
      queue.push(imported);
    }
  }
  return {reached, parent};
}

function disabledConfigErrors() {
  const errors = [];
  const inspect = (value, file, trail = "$", ancestors = new Set()) => {
    if (!value || typeof value !== "object" || ancestors.has(value)) return;
    const nextAncestors = new Set(ancestors).add(value);
    if (!Array.isArray(value) && value.enabled === false) {
      const reason = typeof value.disabledReason === "string" ? value.disabledReason : value.reason;
      if (typeof reason !== "string" || !reason.trim()) errors.push(`${relative(file)} ${trail}: enabled:false needs a non-empty disabledReason or reason`);
    }
    if (Array.isArray(value)) value.forEach((item, index) => inspect(item, file, `${trail}[${index}]`, nextAncestors));
    else for (const [key, child] of Object.entries(value)) inspect(child, file, `${trail}.${key}`, nextAncestors);
  };
  for (const file of walk(CONFIG_ROOT).filter(file => file.endsWith(".json"))) {
    try { inspect(JSON.parse(fs.readFileSync(file, "utf8")), file); }
    catch (error) { errors.push(`${relative(file)}: malformed JSON: ${error.message}`); }
  }
  return errors;
}

function readAllowlist() {
  const value = JSON.parse(fs.readFileSync(ALLOWLIST_PATH, "utf8"));
  const entries = Array.isArray(value) ? value : value.entries;
  if (!Array.isArray(entries)) throw new Error("allowlist must contain an entries array");
  const errors = [];
  const seen = new Set();
  for (const [index, row] of entries.entries()) {
    const keys = row && typeof row === "object" && !Array.isArray(row) ? Object.keys(row).sort() : [];
    if (keys.join(",") !== "owner,path,reason" || [row?.path, row?.reason, row?.owner].some(value => typeof value !== "string" || !value.trim())) {
      errors.push(`allowlist row ${index + 1} must contain exactly non-empty path, reason, and owner strings`);
      continue;
    }
    const normalized = row.path.replaceAll("\\", "/");
    if (normalized !== row.path || !targetModules.some(file => relative(file) === normalized) || isTestModule(path.resolve(ROOT, normalized))) errors.push(`allowlist row ${index + 1} has unknown or test path ${row.path}`);
    if (seen.has(normalized)) errors.push(`allowlist duplicates ${normalized}`);
    seen.add(normalized);
  }
  return {entries, errors};
}

const packageRoots = packageScriptRoots();
const configRoots = configModuleRoots();
const roots = new Set([...packageRoots, ...configRoots]);
const {reached, parent} = computeReachability(roots);
const {entries: allowlist, errors: allowlistErrors} = readAllowlist();
const allowlisted = new Set(allowlist.map(row => path.resolve(ROOT, row.path)));
const productionModules = targetModules.filter(file => !isTestModule(file));
const reachableProductionModules = productionModules.filter(file => reached.has(path.resolve(file)));
const unreached = productionModules.filter(file => !reached.has(path.resolve(file)));
if (process.argv.includes("--list-unreached")) {
  console.log(JSON.stringify(unreached.map(relative), null, 2));
  process.exit(0);
}
const missingAllowlist = unreached.filter(file => !allowlisted.has(path.resolve(file)));
const staleAllowlist = allowlist.filter(row => !unreached.some(file => relative(file) === row.path));
const errors = [
  ...allowlistErrors,
  ...disabledConfigErrors(),
  ...missingAllowlist.map(file => `${relative(file)} is unreached and missing from wiring_census_allowlist.json`),
  ...staleAllowlist.map(row => `${row.path} is allowlisted but now reached or is a test module; remove the stale row`),
];

if (errors.length) {
  console.error(`W753c wiring census failed (${productionModules.length} production modules; ${reachableProductionModules.length} reachable; ${unreached.length} unreached; ${packageRoots.size} package-script roots; ${configRoots.size} config roots)`);
  for (const error of errors) console.error(` - ${error}`);
  if (process.argv.includes("--trace")) {
    const tracePaths = new Set(String(process.env.W753C_TRACE_PATHS || "").split(",").map(value => value.trim()).filter(Boolean));
    for (const file of targetModules.filter(module => reached.has(path.resolve(module)) && tracePaths.has(relative(module)))) {
      const chain = [path.resolve(file)];
      while (parent.has(chain[0])) chain.unshift(parent.get(chain[0]));
      const rootType = packageRoots.has(chain[0]) ? "package.json script" : configRoots.has(chain[0]) ? "build/config module string" : "imported module";
      console.error(` TRACE ${chain.map(relative).join(" -> ")} [${rootType}]`);
    }
  }
  process.exitCode = 1;
} else {
  console.log(`W753c wiring census passed (${productionModules.length} production modules; ${reachableProductionModules.length} reachable; ${allowlist.length} documented exceptions; enabled:false config rows carry reasons)`);
}
