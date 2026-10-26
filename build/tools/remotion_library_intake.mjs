import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";

const DEFAULT_CONFIG = "build/config/remotion_library_intake.json";
const DEFAULT_INDEX = "build/config/remotion_catalog_index.json";
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const safeId = value => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(String(value || ""));
const atomicJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
};

function relativeFile(root, relative) {
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || path.win32.isAbsolute(relative) || relative.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..")) throw new TypeError(`unsafe relative path: ${relative}`);
  const base = path.resolve(root), file = path.resolve(base, relative);
  if (!file.startsWith(`${base}${path.sep}`)) throw new TypeError(`path escapes worktree: ${relative}`);
  return file;
}

function readJson(file, label) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`${label} is missing or malformed (${error.message})`); }
}

function walkSourceFiles(root, {maxFiles = 5000} = {}) {
  const files = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === ".git" || entry.name === "node_modules" || entry.name === "dist" || entry.name === "build" || entry.name === ".next") continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && /\.(?:[cm]?[jt]sx?|json|css|svg)$/i.test(entry.name)) {
        files.push(file);
        if (files.length > maxFiles) throw new Error("Remotion source exceeds the bounded source-file inventory");
      }
    }
  };
  visit(root);
  return files;
}

function packageRoot(root, packageName) {
  return path.join(root, "node_modules", ...packageName.split("/"));
}

function normalizeRepoUrl(value) {
  const raw = String(value || "").replace(/\.git\/?$/i, "").replace(/\/(?:tree|commit)\/.*$/i, "");
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password) throw new TypeError("Remotion sources must use an HTTPS GitHub repository URL");
  return `${url.origin}${url.pathname.replace(/\/$/, "")}`;
}

function pinnedRef(value) {
  const ref = String(value || "");
  if (!ref || ref.length > 160 || /[\s\\]|\.\./.test(ref)) throw new TypeError("Remotion source requires one pinned tag or commit ref");
  return ref;
}

function gitSourceRoot({root, source, cacheRoot, offlineFixture, fixtureRoot}) {
  if (offlineFixture) {
    if (!fixtureRoot) throw new TypeError("offline fixture mode requires --fixture-root");
    const fixture = path.join(fixtureRoot, source.id);
    return fs.existsSync(fixture) ? fixture : null;
  }
  const repoUrl = normalizeRepoUrl(source.repoUrl), ref = pinnedRef(source.pinnedRef);
  const cacheKey = sha256(`${repoUrl}\n${ref}`), destination = path.join(root, ...cacheRoot.split("/"), cacheKey);
  if (fs.existsSync(path.join(destination, ".git"))) {
    const checked = spawnSync("git", ["-C", destination, "rev-parse", "HEAD"], {encoding: "utf8", windowsHide: true, shell: false});
    if (checked.status === 0 && String(checked.stdout || "").trim().toLowerCase() === ref.toLowerCase()) return destination;
    const isCommit = /^[a-f0-9]{40}$/i.test(ref);
    if (!isCommit && checked.status === 0) return destination;
  }
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  const temp = `${destination}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const clone = spawnSync("git", ["clone", "--filter=blob:none", "--no-checkout", repoUrl, temp], {encoding: "utf8", windowsHide: true, shell: false, timeout: 600000});
  if (clone.status !== 0) throw Object.assign(new Error(`pinned Remotion source clone failed for ${source.id}`), {code: "REMOTION_SOURCE_FETCH_FAILED"});
  const fetch = spawnSync("git", ["-C", temp, "fetch", "--depth=1", "origin", ref], {encoding: "utf8", windowsHide: true, shell: false, timeout: 600000});
  if (fetch.status !== 0) {
    fs.rmSync(temp, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
    throw Object.assign(new Error(`pinned Remotion ref fetch failed for ${source.id}`), {code: "REMOTION_SOURCE_REF_UNAVAILABLE"});
  }
  const checkout = spawnSync("git", ["-C", temp, "checkout", "--detach", "FETCH_HEAD"], {encoding: "utf8", windowsHide: true, shell: false, timeout: 600000});
  if (checkout.status !== 0) {
    fs.rmSync(temp, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
    throw Object.assign(new Error(`pinned Remotion source checkout failed for ${source.id}`), {code: "REMOTION_SOURCE_CHECKOUT_FAILED"});
  }
  const actualRef = String(spawnSync("git", ["-C", temp, "rev-parse", "HEAD"], {encoding: "utf8", windowsHide: true, shell: false}).stdout || "").trim();
  if (/^[a-f0-9]{40}$/i.test(ref) && actualRef.toLowerCase() !== ref.toLowerCase()) {
    fs.rmSync(temp, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
    throw Object.assign(new Error(`Remotion source resolved a different commit for ${source.id}`), {code: "REMOTION_SOURCE_REF_MISMATCH"});
  }
  if (fs.existsSync(destination)) fs.rmSync(destination, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
  fs.renameSync(temp, destination);
  return destination;
}

function licenseGrant(root, id) {
  let config;
  try { config = readJson(path.join(root, "build/config/licence_grants.json"), "licence grant registry"); }
  catch { return null; }
  return (config.grants || []).find(row => row.id === id) || null;
}

function observedLicense(sourceRoot) {
  let pkg = {};
  const pkgFile = path.join(sourceRoot, "package.json");
  if (fs.existsSync(pkgFile)) {
    try { pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8")); } catch { return null; }
  }
  const raw = String(pkg.license || "").trim();
  if (/^MIT-?0$/i.test(raw)) return raw.toUpperCase().replace("MIT0", "MIT-0");
  if (/^MIT$/i.test(raw)) return "MIT";
  for (const candidate of ["LICENSE", "LICENSE.md", "LICENSE.txt", "LICENCE", "LICENCE.md"]) {
    const file = path.join(sourceRoot, candidate);
    if (!fs.existsSync(file)) continue;
    const head = fs.readFileSync(file, "utf8").slice(0, 2500);
    if (/\bMIT No Attribution\b|SPDX-License-Identifier:\s*MIT-0/i.test(head)) return "MIT-0";
    if (/\bMIT License\b|SPDX-License-Identifier:\s*MIT\b/i.test(head)) return "MIT";
  }
  return raw || null;
}

function verifyLicense(root, source, sourceRoot) {
  if (source.licenseGrantId) {
    const grant = licenseGrant(root, source.licenseGrantId);
    const evidence = source.licenseEvidencePath && relativeFile(root, source.licenseEvidencePath);
    const official = source.kind === "official-package" || source.kind === "official-resource";
    if (official && grant && fs.existsSync(evidence) && /official Remotion packages/.test(grant.scope || "")) {
      return {verified: true, license: source.declaredLicense, basis: grant.id, evidencePath: source.licenseEvidencePath};
    }
    return {verified: false, reason: "official-remotion-grant-or-evidence-missing"};
  }
  const evidence = source.licenseEvidencePath && relativeFile(root, source.licenseEvidencePath);
  const actual = sourceRoot ? observedLicense(sourceRoot) : null;
  const declared = String(source.declaredLicense || "").toUpperCase();
  const allowed = declared === "MIT" || declared === "MIT-0";
  if (!allowed) return {verified: false, reason: "declared-license-not-allow-listed"};
  if (!actual || actual.toUpperCase() !== declared) return {verified: false, reason: "pinned-source-license-does-not-match-declaration", actualLicense: actual};
  if (!evidence || !fs.existsSync(evidence) || !String(source.licenseEvidenceUrl || "").startsWith("https://")) return {verified: false, reason: "license-evidence-path-or-url-missing"};
  return {verified: true, license: declared, basis: "verified-pinned-repository-license", evidencePath: source.licenseEvidencePath, evidenceUrl: source.licenseEvidenceUrl};
}

function hashSourceFiles(sourceRoot, files) {
  const base = path.resolve(sourceRoot);
  return files.map(file => ({path: path.relative(base, file).replaceAll("\\", "/"), sha256: sha256(fs.readFileSync(file))}));
}

export function parseZodFields(source) {
  const body = source.match(/(?:schema|propsSchema)\s*=\s*z\.object\(\s*\{([\s\S]*?)\}\s*\)/)?.[1];
  if (!body) return null;
  const properties = {}, required = [];
  const pattern = /([A-Za-z_$][\w$]*)\s*:\s*(z\.(?:string|number|boolean|array|object|enum|Color|Textarea)\s*\([^\n]*?\)|z(?:Color|Textarea|Matrix)\s*\(\s*\))(?:\.([A-Za-z]+)\(([^)]*)\))?/g;
  for (const match of body.matchAll(pattern)) {
    const [, name, call, modifier, rawValue] = match;
    const method = call.match(/z\.([A-Za-z]+)/)?.[1];
    const remotionType = call.match(/\bz(Color|Textarea|Matrix)\s*\(/)?.[1];
    const type = remotionType === "Matrix" ? "array" : remotionType ? "string"
      : method === "number" ? "number" : method === "boolean" ? "boolean" : method === "array" ? "array" : method === "object" ? "object" : "string";
    const row = {type, "x-role": /(?:text|label|title|value|series|points|data|caption|location|name)/i.test(name) ? "content" : "decorative"};
    if (modifier === "default") {
      try { row.default = JSON.parse(rawValue.trim()); } catch { row.default = rawValue.trim().replace(/^['"]|['"]$/g, ""); }
    } else required.push(name);
    properties[name] = row;
  }
  return Object.keys(properties).length ? {type: "object", required, additionalProperties: false, properties} : null;
}

function sourceManifest(sourceRoot) {
  for (const name of [".remotion-catalog.json", "remotion-catalog.json"]) {
    const file = path.join(sourceRoot, name);
    if (fs.existsSync(file)) {
      const manifest = readJson(file, "Remotion composition manifest");
      if (!Array.isArray(manifest.compositions)) throw new Error("Remotion composition manifest must contain a compositions array");
      return manifest.compositions.map(row => ({...row, entryPoint: row.entryPoint || "src/index.tsx"}));
    }
  }
  const candidates = walkSourceFiles(sourceRoot).filter(file => /\.[jt]sx?$/i.test(file));
  const compositions = [];
  for (const file of candidates) {
    const text = fs.readFileSync(file, "utf8");
    if (!/<Composition\b/.test(text)) continue;
    const ids = [...text.matchAll(/<Composition\b[^>]*\bid\s*=\s*["']([^"']+)["'][^>]*>/g)];
    for (const match of ids) {
      const propsSchema = parseZodFields(text);
      if (!propsSchema) continue;
      compositions.push({id: match[1], title: match[1], entryPoint: path.relative(sourceRoot, file).replaceAll("\\", "/"), propsSchema, defaultProps: Object.fromEntries(Object.entries(propsSchema.properties).filter(([, row]) => Object.hasOwn(row, "default")).map(([key, row]) => [key, row.default]))});
    }
  }
  return compositions;
}

function safeDefaults(schema, defaults) {
  const properties = schema?.properties;
  if (!object(properties) || !object(defaults)) throw new TypeError("composition props schema and defaultProps must be objects");
  for (const [key, value] of Object.entries(defaults)) {
    if (!Object.hasOwn(properties, key)) throw new TypeError(`default prop ${key} is absent from its schema`);
    const type = properties[key]?.type;
    const ok = type === "string" ? typeof value === "string" : type === "number" ? Number.isFinite(value) : type === "boolean" ? typeof value === "boolean" : type === "array" ? Array.isArray(value) : type === "object" ? object(value) : false;
    if (!ok) throw new TypeError(`default prop ${key} does not match its schema type`);
  }
  return structuredClone(defaults);
}

function compositionItem({source, composition, sourceRoot, root, sourceFiles, observed, fixtureMode}) {
  const id = String(composition.id || "");
  if (!safeId(id) || !object(composition.propsSchema) || !object(composition.propsSchema.properties)) throw new TypeError(`composition from ${source.id} requires a safe id and props schema`);
  const defaultProps = safeDefaults(composition.propsSchema, composition.defaultProps || {});
  const entryPoint = composition.componentPackage ? "generated" : String(composition.entryPoint || "");
  if (!entryPoint) throw new TypeError(`composition ${id} has no entryPoint or official component adapter`);
  if (entryPoint !== "generated") relativeFile(sourceRoot, entryPoint);
  const license = verifyLicense(root, source, sourceRoot);
  if (!license.verified) return {excluded: {id, sourceId: source.id, title: composition.title || id, reason: license.reason, license: observed || source.declaredLicense || "NONE"}};
  const fileHashes = hashSourceFiles(sourceRoot, sourceFiles);
  const identityPayload = {
    kind: "remotion-sidecar", id, sourceId: source.id, sourceType: source.kind,
    repoUrl: source.repoUrl || null, pinnedRef: source.pinnedRef || source.version || null,
    packageName: source.packageName || null, packageVersion: source.version || null,
    sourceRootRelative: path.relative(root, sourceRoot).replaceAll("\\", "/"),
    license: license.license, licenseBasis: license.basis, licenseVerified: license.verified,
    licenseEvidencePath: license.evidencePath, ...(license.evidenceUrl ? {licenseEvidenceUrl: license.evidenceUrl} : {}),
    ...(Array.isArray(composition.assetClasses) ? {assetClasses: composition.assetClasses} : {}),
    entryPoint, componentPackage: composition.componentPackage || null, componentExport: composition.componentExport || null,
    compositionId: composition.compositionId || id, title: composition.title || id, description: composition.description || "",
    propsSchema: composition.propsSchema, defaultProps, role: composition.role || (Object.keys(composition.propsSchema.properties).some(name => /text|title|label|value|data|series|caption/i.test(name)) ? "data-carrier" : "decorative"),
    families: Array.isArray(composition.families) ? composition.families : ["remotion"],
    durationInFrames: Number.isInteger(composition.durationInFrames) && composition.durationInFrames > 0 ? composition.durationInFrames : 48,
    fps: Number.isInteger(composition.fps) && composition.fps > 0 ? composition.fps : 24,
    width: Number.isInteger(composition.width) && composition.width > 0 ? composition.width : 1920,
    height: Number.isInteger(composition.height) && composition.height > 0 ? composition.height : 1080,
    fileHashes,
  };
  identityPayload.dataRole = identityPayload.role === "decorative" ? "decorative" : "data-carrier";
  identityPayload.itemHash = sha256(JSON.stringify(identityPayload));
  return {item: identityPayload};
}

function officialSourceFiles(root, source) {
  const pkgRoot = packageRoot(root, source.packageName);
  const pkgFile = path.join(pkgRoot, "package.json");
  if (!fs.existsSync(pkgFile)) return {sourceRoot: null, files: []};
  const pkg = readJson(pkgFile, `${source.packageName} package.json`);
  if (pkg.version !== source.version) throw new Error(`${source.packageName} version ${pkg.version} does not match pinned ${source.version}`);
  const candidates = [pkgFile, path.join(pkgRoot, "dist/esm/index.mjs"), path.join(pkgRoot, "dist/index.d.ts")].filter(file => fs.existsSync(file));
  return {sourceRoot: pkgRoot, files: candidates};
}

export async function intakeRemotionLibrary({
  root = process.cwd(), configPath = DEFAULT_CONFIG, fixtureMode = false, fixtureRoot = null, only = [], now = () => new Date(),
} = {}) {
  const configFile = path.isAbsolute(configPath) ? configPath : path.join(root, configPath);
  const config = readJson(configFile, "Remotion library intake config");
  if (config.kind !== "remotion-library-intake-config" || !Array.isArray(config.sources)) throw new TypeError("Remotion intake config is malformed");
  const cacheRoot = String(config.cacheRoot || "build/cache/remotion_library");
  relativeFile(root, cacheRoot);
  const selected = new Set(only.map(value => String(value).toLowerCase()));
  const sources = selected.size ? config.sources.filter(source => selected.has(String(source.id).toLowerCase()) || (source.compositions || []).some(row => selected.has(String(row.id).toLowerCase()))) : config.sources;
  if (selected.size && !sources.length) throw new Error(`no configured Remotion source matched ${[...selected].join(", ")}`);
  const items = [], excluded = [];
  for (const source of sources) {
    if (!safeId(source.id)) throw new TypeError("Remotion source id must be a safe identifier");
    if (source.excludedReason) {
      excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: source.excludedReason, license: source.declaredLicense || "NONE", repoUrl: source.repoUrl || null});
      continue;
    }
    if (source.kind === "website-listing" || !source.repoUrl || !source.pinnedRef) {
      excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: source.excludedReason || "source-repository-or-pinned-ref-missing", license: source.declaredLicense || "NONE", repoUrl: source.repoUrl || null});
      continue;
    }
    let sourceRoot, sourceFiles;
    if (source.kind === "official-package") {
      if (fixtureMode) {
        sourceRoot = path.join(fixtureRoot || "", source.id);
        if (!fixtureRoot || !fs.existsSync(sourceRoot)) {
          excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: "offline-fixture-source-missing", license: source.declaredLicense || "NONE"});
          continue;
        }
        sourceFiles = walkSourceFiles(sourceRoot);
      } else ({sourceRoot, files: sourceFiles} = officialSourceFiles(root, source));
    } else if (source.kind === "git-repository") {
      sourceRoot = gitSourceRoot({root, source, cacheRoot, offlineFixture: fixtureMode, fixtureRoot});
      if (!sourceRoot) {
        excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: "offline-fixture-source-missing", license: source.declaredLicense || "NONE"});
        continue;
      }
      sourceFiles = walkSourceFiles(sourceRoot);
    } else if (source.kind === "official-resource") {
      sourceRoot = path.join(root, "plan/orders/W759/docs/remotion");
      sourceFiles = [path.join(sourceRoot, "docs-license.md")].filter(file => fs.existsSync(file));
    } else {
      excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: "unsupported-source-kind", license: source.declaredLicense || "NONE"});
      continue;
    }
    if (!sourceRoot || !fs.existsSync(sourceRoot)) {
      excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: "pinned-source-not-installed-or-fetched", license: source.declaredLicense || "NONE"});
      continue;
    }
    const observed = source.kind === "official-package" ? source.declaredLicense : observedLicense(sourceRoot);
    const compositions = Array.isArray(source.compositions) ? source.compositions : sourceManifest(sourceRoot);
    if (!compositions.length) {
      excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: "no-composition-with-extractable-id-props-schema-and-defaults", license: observed || source.declaredLicense || "NONE"});
      continue;
    }
    for (const composition of compositions) {
      try {
        const result = compositionItem({source, composition, sourceRoot, root, sourceFiles, observed, fixtureMode});
        if (result.item) items.push(result.item);
        else excluded.push({...result.excluded, repoUrl: source.repoUrl || null, pinnedRef: source.pinnedRef || null});
      } catch (error) {
        excluded.push({id: String(composition.id || source.id), sourceId: source.id, title: composition.title || composition.id || source.id,
          reason: String(error?.message || error).slice(0, 320), license: observed || source.declaredLicense || "NONE"});
      }
    }
  }
  const unique = new Set();
  for (const item of items) {
    if (unique.has(item.id.toLowerCase())) throw new Error(`duplicate Remotion composition id ${item.id}`);
    unique.add(item.id.toLowerCase());
  }
  const configRelative = path.isAbsolute(configPath) ? path.relative(root, configFile).replaceAll("\\", "/") : String(configPath).replaceAll("\\", "/");
  const index = {
    schemaVersion: 1,
    kind: "remotion-catalog-index",
    generatedAt: now().toISOString(),
    sourceConfig: configRelative,
    sourceConfigSha256: sha256(fs.readFileSync(configFile)),
    items: items.sort((a, b) => a.id.localeCompare(b.id)),
    excluded: excluded.sort((a, b) => String(a.id).localeCompare(String(b.id))),
    counts: {indexed: items.length, excluded: excluded.length},
  };
  const output = relativeFile(root, String(config.output || DEFAULT_INDEX));
  atomicJson(output, index);
  return {status: "built", output: String(config.output || DEFAULT_INDEX), indexHash: sha256(fs.readFileSync(output)), items: index.items, excluded: index.excluded};
}

function discovery(config) {
  const changes = [];
  const excluded = [];
  for (const source of config.sources || []) {
    if (source.excludedReason || source.kind === "website-listing" || !source.repoUrl || !source.pinnedRef) {
      excluded.push({id: source.id, reason: source.excludedReason || "source-repository-or-pinned-ref-missing", license: source.declaredLicense || "NONE"});
      continue;
    }
    changes.push({id: source.id, name: source.id, license: source.declaredLicense || "NONE", repoUrl: source.repoUrl, ref: source.pinnedRef});
  }
  return {status: "current", changes, excluded};
}

function parseArgs(argv) {
  const options = {only: []};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--config") options.configPath = argv[++index];
    else if (arg === "--fixture-root") options.fixtureRoot = argv[++index];
    else if (arg === "--offline-fixture") options.fixtureMode = true;
    else if (arg === "--items" || arg === "--only") options.only.push(...String(argv[++index] || "").split(/[\s,]+/).filter(Boolean));
    else if (arg === "--discover") options.discover = true;
    else if (arg === "--intake") options.intake = true;
    else if (arg === "--kind") options.kind = argv[++index];
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write("Usage: node build/tools/remotion_library_intake.mjs [--discover|--intake] [--offline-fixture --fixture-root <dir>] [--items <id,...>] [--json]\n");
    return;
  }
  if (options.kind && options.kind !== "remotion-sidecar") throw new Error("--kind must be remotion-sidecar");
  const configFile = options.configPath ? path.resolve(options.configPath) : path.resolve(DEFAULT_CONFIG);
  const config = readJson(configFile, "Remotion library intake config");
  if (options.discover) {
    const result = discovery(config);
    process.stdout.write(options.json ? `${JSON.stringify(result)}\n` : `REMOTION_DISCOVERY sources=${result.changes.length} excluded=${result.excluded.length}\n`);
    return;
  }
  if (!options.intake && !options.fixtureMode) throw new Error("choose --discover, --intake, or --offline-fixture");
  const result = await intakeRemotionLibrary({configPath: configFile, fixtureMode: options.fixtureMode, fixtureRoot: options.fixtureRoot, only: options.only});
  const summary = {status: result.status, output: result.output, indexHash: result.indexHash,
    changes: result.items.map(item => ({id: item.id, name: item.id, license: item.license})), excluded: result.excluded};
  process.stdout.write(options.json ? `${JSON.stringify(summary)}\n` : `REMOTION_INTAKE indexed=${result.items.length} excluded=${result.excluded.length} indexHash=${result.indexHash}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { process.stderr.write(`${String(error?.message || error).replace(/[\r\n]+/g, " ")}\n`); process.exitCode = 1; });
}
