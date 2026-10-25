import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { resolveDomainStrategy } from "./domain_strategy.mjs";
import { readCatalogTreatmentInputs, catalogPolicyForRoot, catalogPolicyAllowsTreatment } from "./catalog_treatments.mjs";

export const TREATMENT_REGISTRY_REL = "build/config/treatment_registry.json";

function readJson(file, label) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`treatment_registry: cannot read ${label} (${error.message})`); }
}
const text = value => String(value ?? "").trim();
const list = value => Array.isArray(value) ? value : [];
const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : null;
const normalized = value => text(value).toLowerCase();
const htmlAttr = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const parameterHash = value => crypto.createHash("sha256").update(JSON.stringify(value && typeof value === "object" ? value : {})).digest("hex");
const MODULE_SPECIFIER = /^(build\/[a-z0-9_./-]+\.mjs)(?:#([A-Za-z0-9_$-]+))?$/;
const sha256Buffer = value => crypto.createHash("sha256").update(value).digest("hex");
const slash = value => String(value ?? "").replaceAll("\\", "/");

const TREATMENT_VENDOR_GROUPS = Object.freeze([
  Object.freeze({
    id: "maplibre-gl",
    files: Object.freeze([
      ["node_modules/maplibre-gl/dist/maplibre-gl.mjs", "maplibre-gl.mjs"],
      ["node_modules/maplibre-gl/dist/maplibre-gl-shared.mjs", "maplibre-gl-shared.mjs"],
      ["node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", "maplibre-gl-worker.mjs"],
      ["node_modules/maplibre-gl/dist/maplibre-gl.css", "maplibre-gl.css"],
    ]),
  }),
  Object.freeze({ id: "pmtiles", files: Object.freeze([["node_modules/pmtiles/dist/pmtiles.js", "pmtiles.js"]]) }),
  Object.freeze({
    id: "three",
    files: Object.freeze([
      ["node_modules/three/build/three.module.js", "three.module.js"],
      ["node_modules/three/build/three.core.js", "three.core.js"],
      ["node_modules/three/examples/jsm/loaders/GLTFLoader.js", "addons/loaders/GLTFLoader.js"],
      ["node_modules/three/examples/jsm/loaders/RGBELoader.js", "addons/loaders/RGBELoader.js"],
      ["node_modules/three/examples/jsm/loaders/HDRLoader.js", "addons/loaders/HDRLoader.js"],
      ["node_modules/three/examples/jsm/utils/BufferGeometryUtils.js", "addons/utils/BufferGeometryUtils.js"],
      ["node_modules/three/examples/jsm/utils/SkeletonUtils.js", "addons/utils/SkeletonUtils.js"],
    ]),
  }),
  Object.freeze({ id: "d3", files: Object.freeze([["node_modules/d3/dist/d3.min.js", "d3.min.js"]]) }),
]);

function resolveInside(base, relative, label) {
  const normalized = slash(relative);
  if (!normalized || path.isAbsolute(normalized) || normalized.split("/").includes("..")) {
    throw new Error(`treatment_registry: ${label} must be a safe relative path`);
  }
  const resolvedBase = path.resolve(base);
  const target = path.resolve(resolvedBase, ...normalized.split("/"));
  if (target === resolvedBase || !target.startsWith(`${resolvedBase}${path.sep}`)) {
    throw new Error(`treatment_registry: ${label} escapes its root`);
  }
  return target;
}

function copyVerified(source, destination, expectedSha256) {
  const bytes = fs.readFileSync(source);
  const observed = sha256Buffer(bytes);
  if (expectedSha256 && observed !== expectedSha256) throw new Error(`treatment_registry: source changed while staging ${source}`);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  if (fs.existsSync(destination)) {
    const existing = sha256Buffer(fs.readFileSync(destination));
    if (existing !== observed) throw new Error(`treatment_registry: staged asset collision at ${destination}`);
    return { sha256: observed, bytes: bytes.length, copied: false };
  }
  fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
  if (sha256Buffer(fs.readFileSync(destination)) !== observed) throw new Error(`treatment_registry: staged copy hash mismatch at ${destination}`);
  return { sha256: observed, bytes: bytes.length, copied: true };
}

/**
 * Copy the exact browser builds used by module-backed treatments into a composition-local,
 * content-addressed directory. MapLibre's main/shared/worker files and Three's addon imports keep
 * their package-relative layout, while the group directory itself carries the aggregate hash.
 */
export function stageTreatmentVendors(root, compositionDir) {
  const rows = [];
  const urls = {};
  for (const group of TREATMENT_VENDOR_GROUPS) {
    const sources = group.files.map(([relative, destination]) => {
      const source = resolveInside(root, relative, `${group.id} vendor source`);
      if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error(`treatment_registry: missing treatment vendor ${relative}`);
      const bytes = fs.readFileSync(source);
      return { relative, destination, source, sha256: sha256Buffer(bytes), bytes: bytes.length };
    });
    const groupHash = sha256Buffer(Buffer.from(sources.map(row => `${row.relative}:${row.sha256}`).join("\n"))).slice(0, 16);
    const groupRelative = `assets/vendor/${group.id}-${groupHash}`;
    for (const source of sources) {
      const relative = `${groupRelative}/${slash(source.destination)}`;
      const destination = resolveInside(compositionDir, relative, `${group.id} vendor destination`);
      const copied = copyVerified(source.source, destination, source.sha256);
      rows.push({ id: group.id, source: source.relative, file: relative, sha256: copied.sha256, bytes: copied.bytes, copied: copied.copied });
    }
    if (group.id === "maplibre-gl") {
      urls.maplibre = `./${groupRelative}/maplibre-gl.mjs`;
      urls.maplibreCss = `./${groupRelative}/maplibre-gl.css`;
      urls.maplibreWorker = `./${groupRelative}/maplibre-gl-worker.mjs`;
    } else if (group.id === "pmtiles") urls.pmtiles = `./${groupRelative}/pmtiles.js`;
    else if (group.id === "three") {
      urls.three = `./${groupRelative}/three.module.js`;
      urls.threeAddons = `./${groupRelative}/addons/`;
    } else if (group.id === "d3") urls.d3 = `./${groupRelative}/d3.min.js`;
  }
  const manifest = { schemaVersion: 1, urls, assets: rows.map(({ copied: _copied, ...row }) => row) };
  const manifestFile = resolveInside(compositionDir, "assets/vendor/manifest.json", "vendor manifest");
  fs.mkdirSync(path.dirname(manifestFile), { recursive: true });
  const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
  if (fs.existsSync(manifestFile) && fs.readFileSync(manifestFile, "utf8") !== serialized) {
    throw new Error("treatment_registry: composition vendor manifest conflicts with staged vendors");
  }
  if (!fs.existsSync(manifestFile)) fs.writeFileSync(manifestFile, serialized, { flag: "wx" });
  return { ...manifest, manifestFile: "assets/vendor/manifest.json" };
}

export function treatmentVendorHead(staged) {
  const urls = staged?.urls || {};
  for (const key of ["maplibre", "maplibreCss", "maplibreWorker", "pmtiles", "three", "threeAddons"]) {
    if (!text(urls[key])) throw new Error(`treatment_registry: staged vendor URL ${key} is missing`);
  }
  const browserUrls = JSON.stringify({ maplibre: urls.maplibre, maplibreWorker: urls.maplibreWorker, three: urls.three });
  const importMap = JSON.stringify({ imports: { three: urls.three, "three/addons/": urls.threeAddons } });
  return `<link rel="stylesheet" href="${htmlAttr(urls.maplibreCss)}" data-treatment-vendor="maplibre-gl">\n` +
    `<script>window.__WD_TREATMENT_VENDOR_URLS=${browserUrls};</script>\n` +
    `<script src="${htmlAttr(urls.pmtiles)}" data-treatment-vendor="pmtiles"></script>\n` +
    `<script type="importmap" data-treatment-vendor="three">${importMap}</script>`;
}

function stagedLeaf(asset, used) {
  const role = normalized(asset.role).replace(/[^a-z0-9_-]+/g, "-") || "asset";
  const original = path.posix.basename(slash(asset.file));
  const extension = path.posix.extname(original);
  let leaf = original.replace(/[^A-Za-z0-9._-]+/g, "-") || `${role}${extension}`;
  if (role === "pmtiles") leaf = "basemap.pmtiles";
  else if (role === "style") leaf = "style.json";
  else if (role === "sprite-json") leaf = "sprite.json";
  else if (role === "sprite-image") leaf = "sprite.png";
  else if (role === "glyph-font") leaf = "glyphs/LabelFont.woff2";
  else if (role === "regions-geojson") leaf = "regions.geojson";
  if (!used.has(leaf)) { used.add(leaf); return leaf; }
  const stem = extension ? leaf.slice(0, -extension.length) : leaf;
  const alternate = `${stem}-${String(asset.sha256).slice(0, 10)}${extension}`;
  used.add(alternate);
  return alternate;
}

// Rewrite every emitted asset reference in ONE pass. Sequential split/join re-scanned already rewritten output, so a
// bare filename (or `../name`) matched again inside its own staged path and produced
// assets/treatments/<id>/<hash>/assets/treatments/<id>/<hash>/<name>, a missing image (catalog qualification 2026-10-03).
function replaceAssetReferences(source, replacements) {
  const map = new Map();
  for (const [original, replacement] of replacements) {
    const normalizedOriginal = slash(original).replace(/^\.\//, "");
    for (const candidate of [`../../../../${normalizedOriginal}`, `../../../${normalizedOriginal}`, `../../${normalizedOriginal}`, `../${normalizedOriginal}`, normalizedOriginal, original]) {
      if (candidate && !map.has(candidate)) map.set(candidate, replacement);
    }
  }
  if (!map.size) return String(source ?? "");
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp([...map.keys()].sort((a, b) => b.length - a.length).map(escape).join("|"), "g");
  return String(source ?? "").replace(pattern, match => map.get(match));
}

/** Stage hash-verified fragment assets and rewrite every emitted reference to local URLs. */
export function stageTreatmentFragmentAssets(root, compositionDir, treatmentId, fragment) {
  if (!object(fragment) || !Array.isArray(fragment.assets)) throw new Error("treatment_registry: fragment assets are required for staging");
  if (!fragment.assets.length) return { ...fragment, assets: [] };
  const verified = fragment.assets.map(asset => {
    const relative = slash(asset.file);
    const source = resolveInside(root, relative, `${treatmentId} treatment asset`);
    if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error(`treatment_registry: missing treatment asset ${relative}`);
    const bytes = fs.readFileSync(source);
    const observed = sha256Buffer(bytes);
    if (asset.sha256 && (!/^[a-f0-9]{64}$/i.test(asset.sha256) || observed !== asset.sha256.toLowerCase())) {
      throw new Error(`treatment_registry: treatment asset hash mismatch ${relative}`);
    }
    return { ...asset, file: relative, sha256: observed, bytes: bytes.length, source };
  });
  const bundleHash = sha256Buffer(Buffer.from(verified.map(asset => `${asset.file}:${asset.sha256}`).sort().join("\n"))).slice(0, 16);
  const safeId = normalized(treatmentId).replace(/[^a-z0-9_-]+/g, "-") || "treatment";
  const base = `assets/treatments/${safeId}/${bundleHash}`;
  const used = new Set();
  const replacements = [];
  const assets = verified.map(asset => {
    const relative = `${base}/${stagedLeaf(asset, used)}`;
    const destination = resolveInside(compositionDir, relative, `${treatmentId} staged asset`);
    copyVerified(asset.source, destination, asset.sha256);
    replacements.push([asset.file, relative]);
    return { role: asset.role, file: relative, sha256: asset.sha256 };
  });
  const rewritten = { ...fragment, assets };
  for (const field of ["html", "css", "timeline"]) rewritten[field] = replaceAssetReferences(rewritten[field], replacements);
  return rewritten;
}

function validateParamsSchema(schema, label, errors) {
  if (!object(schema)) { errors.push(`${label} must be an object`); return; }
  if (schema.type !== "object") errors.push(`${label}.type must be object`);
  if (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.some(value => !text(value)))) {
    errors.push(`${label}.required must contain non-empty strings`);
  }
  if (schema.properties !== undefined && !object(schema.properties)) errors.push(`${label}.properties must be an object`);
}

export function validateTreatmentRegistry(registry) {
  const errors = [];
  if (!object(registry) || registry.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  if (!Array.isArray(registry?.treatments) || !registry.treatments.length) errors.push("treatments must be a non-empty array");
  const ids = new Set();
  for (const [index, treatment] of list(registry?.treatments).entries()) {
    const label = `treatments[${index}]`;
    if (!object(treatment)) { errors.push(`${label} must be an object`); continue; }
    const id = normalized(treatment.id);
    if (!id || id !== treatment.id) errors.push(`${label}.id must be normalized and non-empty`);
    if (ids.has(id)) errors.push(`${label}.id ${id} is duplicated`);
    ids.add(id);
    for (const key of ["serves", "assetClasses"]) if (!list(treatment[key]).length || list(treatment[key]).some(value => !text(value))) errors.push(`${label}.${key} must contain non-empty strings`);
    validateParamsSchema(treatment.paramsSchema, `${label}.paramsSchema`, errors);
    if (!text(treatment.rightsPolicy) || !text(treatment.qaProfile) || !text(treatment.costClass) || !text(treatment.hardwareClass)) errors.push(`${label} requires rightsPolicy, qaProfile, costClass and hardwareClass`);
    if (treatment.family !== undefined && !/^[a-z][a-z0-9-]*$/.test(treatment.family)) errors.push(`${label}.family must be a normalized family id`);
    if (treatment.variationCaps !== undefined) {
      const caps = treatment.variationCaps;
      if (!object(caps) || !Number.isInteger(caps.maxConsecutive) || caps.maxConsecutive < 1 || !Number.isFinite(caps.minSpacingSec) || caps.minSpacingSec < 0 || !Number.isInteger(caps.maxPerSection) || caps.maxPerSection < 1 || !Number.isFinite(caps.maxEpisodeShare) || caps.maxEpisodeShare <= 0 || caps.maxEpisodeShare > 1) errors.push(`${label}.variationCaps must declare positive frequency caps`);
    }
    if (!object(treatment.renderer) || !["inline", "subcomposition"].includes(treatment.renderer.kind) || !text(treatment.renderer.module)) errors.push(`${label}.renderer must declare kind inline|subcomposition and module`);
    else if (!MODULE_SPECIFIER.test(treatment.renderer.module)) errors.push(`${label}.renderer.module must be a project-relative .mjs path with an optional #export`);
    else {
      if (treatment.renderer.legacyRenderer !== undefined && !MODULE_SPECIFIER.test(text(treatment.renderer.legacyRenderer))) errors.push(`${label}.renderer.legacyRenderer must be a project-relative .mjs path with an optional #export`);
      if (treatment.renderer.active !== undefined && !["module", "legacy"].includes(treatment.renderer.active)) errors.push(`${label}.renderer.active must be module|legacy`);
    }
    if (typeof treatment.enabledByDefault !== "boolean") errors.push(`${label}.enabledByDefault must be boolean`);
  }
  if (registry?.aliases !== undefined && !object(registry.aliases)) errors.push("aliases must be an object");
  for (const [alias, target] of Object.entries(object(registry?.aliases) || {})) {
    if (normalized(alias) !== alias || !alias) errors.push(`alias ${JSON.stringify(alias)} must be normalized and non-empty`);
    if (ids.has(alias)) errors.push(`alias ${alias} conflicts with a treatment id`);
    if (!ids.has(normalized(target))) errors.push(`alias ${alias} references unknown treatment ${target}`);
  }
  if (registry?.defaultTreatment && !ids.has(normalized(registry.defaultTreatment))) errors.push("defaultTreatment must reference a registered treatment");
  return errors;
}

export function loadTreatmentRegistry(root = process.cwd()) {
  const file = path.join(root, ...TREATMENT_REGISTRY_REL.split("/"));
  const engineBytes = fs.readFileSync(file);
  const registry = readJson(file, TREATMENT_REGISTRY_REL);
  const catalog = readCatalogTreatmentInputs(root, {existingIds: list(registry?.treatments).map(item => item?.id).filter(Boolean)});
  registry.treatments = [...list(registry.treatments), ...catalog.rows];
  const errors = validateTreatmentRegistry(registry);
  if (errors.length) throw new Error(`treatment_registry: invalid registry: ${errors.join("; ")}`);
  const registryInputs = {
    engineRegistrySha256: sha256Buffer(engineBytes),
    catalogIndexSha256: catalog.indexBytes ? sha256Buffer(catalog.indexBytes) : null,
    passQualifications: catalog.passRecords.map(row => ({name: row.name, sha256: sha256Buffer(row.bytes)})),
  };
  const metadata={file,sha256:crypto.createHash("sha256").update(JSON.stringify(registryInputs)).digest("hex"),inputs:registryInputs};
  Object.defineProperties(registry,{file:{value:file,enumerable:false},sha256:{value:metadata.sha256,enumerable:false},metadata:{value:metadata,enumerable:false},registry:{value:registry,enumerable:false}});
  return registry;
}

function strategySelection(root, channel) {
  if (channel && typeof channel === "object") return channel;
  if (typeof channel === "string" && channel.trim()) {
    const config = readJson(path.join(root, "build", "config", "domain_strategies.json"), "domain strategies");
    const requested = normalized(channel);
    const id = normalized(config.aliases?.[requested] || requested);
    if (config.strategies?.[id]) return { id, ...config.strategies[id] };
    const profile = readJson(path.join(root, "build", "intelligence", "channel_profile.json"), "channel profile");
    if (profile.channel_id === channel || profile.domain_strategy === channel || profile.niche_id === channel) return resolveDomainStrategy(root);
  }
  return resolveDomainStrategy(root);
}

function enabledIds(registry, strategy) {
  const configured = strategy?.treatments?.enabledTreatments || strategy?.treatments?.enabled || strategy?.treatmentIds;
  if (configured !== undefined && (!Array.isArray(configured) || configured.some(value => !text(value)))) {
    throw new Error("treatment_registry: domain strategy treatments.enabledTreatments must be an array of ids");
  }
  const registered = new Set(registry.treatments.map(item => item.id));
  const canonical = value => normalized(registry.aliases?.[normalized(value)] || value);
  const ids = configured ? new Set(configured.map(canonical)) : new Set(registry.treatments.filter(item => item.enabledByDefault).map(item => item.id));
  const unknown = [...ids].filter(id => !registered.has(id));
  if (unknown.length) throw new Error(`treatment_registry: channel ${strategy?.id || "unknown"} enables unknown treatments: ${unknown.join(", ")}`);
  const disabled = new Set((strategy?.treatments?.disabledTreatments || []).map(normalized));
  const disabledUnknown = [...disabled].filter(id => !registered.has(id));
  if (disabledUnknown.length) throw new Error(`treatment_registry: channel ${strategy?.id || "unknown"} disables unknown treatments: ${disabledUnknown.join(", ")}`);
  return new Set([...ids].filter(id => !disabled.has(id)));
}

export function resolveEnabledTreatments(root = process.cwd(), channel) {
  const registry = loadTreatmentRegistry(root);
  const strategy = strategySelection(root, channel);
  const enabled = enabledIds(registry, strategy);
  const catalogPolicy = catalogPolicyForRoot({root, channelProfile: channel && typeof channel === "object" ? channel : null, profile: strategy});
  const disabledCatalogIds = new Set(list(strategy?.treatments?.disabledTreatments).map(normalized));
  const treatments = registry.treatments.filter(item => item.kind === "catalog-generic"
    ? !disabledCatalogIds.has(normalized(item.id)) && !disabledCatalogIds.has(normalized(item.catalogItemId)) && catalogPolicyAllowsTreatment(item, catalogPolicy).allowed
    : enabled.has(item.id));
  if (!treatments.length) throw new Error(`treatment_registry: channel ${strategy?.id || "unknown"} enables no treatments`);
  return { channel: strategy?.id || null, treatments, ids: treatments.map(item => item.id), registrySha256: registry.sha256 };
}

function matchIntent(value, treatment) {
  const haystack = normalized(value);
  if (!haystack) return 0;
  return list(treatment.serves).reduce((score, token) => haystack.includes(normalized(token)) ? score + (haystack === normalized(token) ? 4 : 2) : score, 0);
}

export function pickTreatmentCandidates(root = process.cwd(), beat = {}, options = {}) {
  const resolved = resolveEnabledTreatments(root, options.channel);
  const intent = beat.intent ?? beat.visualIntent ?? beat.beatIntent ?? "";
  const productionClass = normalized(beat.productionClass);
  const assetClass = normalized(beat.assetClass || beat.mediaType);
  return resolved.treatments.filter(treatment => !["blocked", "deprecated"].includes(treatment.status)).map((treatment, index) => ({
    treatment,
    score: matchIntent(intent, treatment) + matchIntent(productionClass, treatment) + matchIntent(assetClass, treatment),
    index,
  })).filter(row => row.score > 0 || !intent).sort((a, b) => b.score - a.score || a.index - b.index).map(row => row.treatment);
}

export function resolveTreatment(root = process.cwd(), id, beat = {}) {
  const registry = loadTreatmentRegistry(root);
  const requestedId = normalized(id);
  const normalizedId = normalized(registry.aliases?.[requestedId] || requestedId);
  const enabled = resolveEnabledTreatments(root, beat.channel);
  // An explicit id is an authored decision. It must resolve against the channel's enabled set,
  // not against the intent scorer: a valid chart/card may intentionally serve a less literal beat.
  const exact = enabled.treatments.find(item => item.id === normalizedId);
  if (exact && ["blocked", "deprecated"].includes(exact.status)) {
    throw new Error(`treatment_registry: treatment ${JSON.stringify(id)} is ${exact.status} and cannot be dispatched`);
  }
  if (exact) return exact;
  if (!normalizedId) return pickTreatmentCandidates(root, beat, { channel: beat.channel })[0] || enabled.treatments.find(item => item.id === "still-motion");
  throw new Error(`treatment_registry: treatment ${JSON.stringify(id)} is not enabled for the active channel`);
}

/** Validate the immutable parameter envelope before it crosses an engine boundary. */
export function validateTreatmentParams(treatment, params = {}) {
  const errors = [];
  if (!treatment || typeof treatment !== "object") return ["treatment is required"];
  if (!params || typeof params !== "object" || Array.isArray(params)) return ["treatmentParams must be an object"];
  const schema = treatment.paramsSchema;
  for (const key of schema?.required || []) if (!(key in params)) errors.push(`${treatment.id}.treatmentParams.${key} is required`);
  if (schema?.properties && typeof schema.properties === "object") {
    for (const [key, rule] of Object.entries(schema.properties)) {
      if (!(key in params) || !rule?.type) continue;
      const value = params[key];
      const valid = rule.type === "string" ? typeof value === "string" : rule.type === "number" ? typeof value === "number" && Number.isFinite(value) : rule.type === "boolean" ? typeof value === "boolean" : true;
      if (!valid) errors.push(`${treatment.id}.treatmentParams.${key} must be ${rule.type}`);
    }
  }
  return errors;
}

export function resolveTreatmentRenderer(root = process.cwd(), id, beat = {}) {
  const treatment = resolveTreatment(root, id, beat);
  return { id: treatment.id, ...treatment.renderer, qaProfile: treatment.qaProfile };
}

export function parseTreatmentModuleSpecifier(specifier) {
  const match = MODULE_SPECIFIER.exec(text(specifier));
  if (!match) throw new Error(`treatment_registry: invalid renderer module ${JSON.stringify(specifier)}`);
  return { file: match[1], exportName: match[2] || null };
}

function assertRendererContract(treatment, renderer) {
  if (!object(renderer)) throw new Error(`treatment ${treatment.id}: renderer contract is missing`);
  if (renderer.TREATMENT_ID !== treatment.id) throw new Error(`treatment ${treatment.id}: module exports TREATMENT_ID=${JSON.stringify(renderer.TREATMENT_ID)}`);
  if (!object(renderer.PARAMS_SCHEMA)) throw new Error(`treatment ${treatment.id}: module PARAMS_SCHEMA is missing`);
  if (typeof renderer.validateParams !== "function" || typeof renderer.render !== "function") {
    throw new Error(`treatment ${treatment.id}: module must export validateParams() and render()`);
  }
}

/** Import a pure treatment module once. Legacy file#export renderers require an explicit adapter. */
export async function loadTreatmentRenderer(root = process.cwd(), treatment, { adaptLegacy } = {}) {
  if (!object(treatment) || treatment.renderer?.kind !== "subcomposition") {
    throw new Error(`treatment ${treatment?.id || "unknown"}: only subcomposition renderers can be dispatched`);
  }
  const parsed = parseTreatmentModuleSpecifier(treatment.renderer.module);
  const base = path.resolve(root);
  const file = path.resolve(base, ...parsed.file.split("/"));
  if (file === base || !file.startsWith(`${base}${path.sep}`)) throw new Error(`treatment ${treatment.id}: renderer module escapes the project root`);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`treatment ${treatment.id}: renderer module is missing: ${parsed.file}`);
  const namespace = await import(pathToFileURL(file).href);
  let renderer;
  // An adapter only claims the legacy specifiers it knows; anything it declines (null) loads through its own export, so a caller
  // passing the evidence-card adapter can still load catalog factories such as createCatalogAdoptedRenderer (F17).
  if (parsed.exportName && adaptLegacy) renderer = await adaptLegacy({ treatment, namespace, exportName: parsed.exportName, file: parsed.file });
  if (!renderer) {
    if (parsed.exportName && typeof namespace[parsed.exportName] === "function") renderer = await namespace[parsed.exportName](treatment);
    else if (parsed.exportName) renderer = namespace[parsed.exportName];
    else renderer = namespace;
  }
  if (!renderer) throw new Error(`treatment ${treatment.id}: renderer export ${parsed.exportName || "default"} is missing`);
  assertRendererContract(treatment, renderer);
  return { treatment, renderer, moduleFile: parsed.file, exportName: parsed.exportName };
}

function stringList(value, label) {
  if (!Array.isArray(value) || value.some(item => typeof item !== "string" || !item.trim())) throw new Error(`${label} must be an array of non-empty strings`);
  return [...new Set(value.map(item => item.trim()))];
}

/** Validate params and the complete fragment envelope before gen.mjs injects any bytes. */
export function renderTreatmentFragment(loaded, input = {}) {
  const treatment = loaded?.treatment;
  const renderer = loaded?.renderer;
  assertRendererContract(treatment, renderer);
  const beatId = text(input?.beat?.id) || "unknown";
  const checked = renderer.validateParams(input.params, input);
  if (!object(checked) || typeof checked.valid !== "boolean" || !Array.isArray(checked.errors)) {
    throw new Error(`treatment ${treatment.id} beat ${beatId}: validateParams returned an invalid result`);
  }
  if (!checked.valid) throw new Error(`treatment ${treatment.id} beat ${beatId}: invalid params: ${checked.errors.join("; ")}`);
  const fragment = renderer.render(input);
  if (!object(fragment)) throw new Error(`treatment ${treatment.id} beat ${beatId}: render() returned no fragment`);
  for (const field of ["html", "css", "timeline"]) if (typeof fragment[field] !== "string") throw new Error(`treatment ${treatment.id} beat ${beatId}: fragment.${field} must be a string`);
  const html = fragment.html.trim();
  if (!/^<div\b[\s\S]*<\/div>$/.test(html) || !html.includes(`data-treatment="${treatment.id}"`)) {
    throw new Error(`treatment ${treatment.id} beat ${beatId}: fragment.html must be one treatment root div`);
  }
  if (/\b(?:Math\.random|Date\.now)\b/.test(fragment.timeline)) throw new Error(`treatment ${treatment.id} beat ${beatId}: timeline is nondeterministic`);
  if (!Array.isArray(fragment.assets) || fragment.assets.some(asset => !object(asset) || !text(asset.role) || !text(asset.file))) {
    throw new Error(`treatment ${treatment.id} beat ${beatId}: fragment.assets must contain {role,file,sha256?} rows`);
  }
  if (!object(fragment.qa)) throw new Error(`treatment ${treatment.id} beat ${beatId}: fragment.qa is required`);
  return {
    html,
    css: fragment.css,
    timeline: fragment.timeline,
    assets: fragment.assets.map(asset => ({ role: text(asset.role), file: text(asset.file).replaceAll("\\", "/"), ...(text(asset.sha256) ? { sha256: text(asset.sha256).toLowerCase() } : {}) })),
    qa: {
      expectText: stringList(fragment.qa.expectText, `treatment ${treatment.id} beat ${beatId}: qa.expectText`),
      expectElements: stringList(fragment.qa.expectElements, `treatment ${treatment.id} beat ${beatId}: qa.expectElements`),
    },
  };
}

/** Lift framework-owned timed media out of a timed treatment host. */
export function hoistTreatmentTimedMedia(treatmentId, fragment, { startSec, durationSec, trackIndex = 80 } = {}) {
  if (treatmentId !== "tracked-annotation") return { fragment, mediaHtml: "" };
  const match = fragment.html.match(/<video\b(?=[^>]*\bdata-role="media")[^>]*><\/video>/i);
  if (!match) return { fragment, mediaHtml: "" };
  const start = Number(startSec), duration = Number(durationSec), track = Number(trackIndex);
  if (![start, duration, track].every(Number.isFinite) || start < 0 || duration <= 0 || !Number.isInteger(track) || track < 0) {
    throw new Error(`treatment ${treatmentId}: invalid hoisted media timing`);
  }
  const id = /\bid="([^"]+)"/i.exec(match[0])?.[1];
  if (!id) throw new Error(`treatment ${treatmentId}: hoisted media requires an id`);
  const stripped = match[0].replace(/\sdata-(?:start|duration|track-index)="[^"]*"/gi, "");
  const styled = /\sstyle="/i.test(stripped)
    ? stripped
     : stripped.replace(">", ' style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain;object-position:50% 50%;z-index:0;background:#071a33">');
  const mediaHtml = styled.replace(">", ` data-start="${start.toFixed(4)}" data-duration="${duration.toFixed(4)}" data-track-index="${track}">`);
  const html = fragment.html
    .replace(match[0], "")
    .replace(/<div\b[^>]*\bdata-role="media-layer"[^>]*>\s*<\/div>/i, "");
  const localLookup = 'root.querySelector("[data-role=media]")';
  const globalLookup = `document.getElementById(${JSON.stringify(id)})||${localLookup}`;
  const timeline = fragment.timeline
    .replaceAll(localLookup, globalLookup)
    .replaceAll("video.pause();", "")
    .replace(/window\.addEventListener\("hf-seek",event=>\{const time=Number\(event\.detail\.time\);[\s\S]*?event\.detail\.waitUntil\(pending\);\}\);/g, "");
  return { fragment: { ...fragment, html, timeline }, mediaHtml };
}

/** Stable composition attributes shared by every registered renderer, including sub-compositions. */
export function treatmentMarkupAttributes(treatment, look = {}, metadata = {}) {
  if (!treatment || typeof treatment !== "object" || !treatment.id || !treatment.renderer) throw new Error("treatment_registry: treatment markup requires a resolved treatment");
  const attrs = [`data-treatment-id="${htmlAttr(treatment.id)}"`, `data-treatment-kind="${htmlAttr(treatment.renderer.kind)}"`, `data-treatment-renderer="${htmlAttr(treatment.renderer.module)}"`, `data-treatment-qa="${htmlAttr(treatment.qaProfile)}"`];
  if (look?.grade) attrs.push(`data-look-grade="${htmlAttr(look.grade)}"`);
  if (look?.textureOverlay) attrs.push(`data-look-texture="${htmlAttr(look.textureOverlay)}"`);
  const typed = {
    "data-treatment-asset-class": metadata.assetClass,
    "data-treatment-rights": metadata.rightsPolicyId || treatment.rightsPolicy,
    "data-treatment-qa-profile": metadata.qaProfileId || treatment.qaProfile,
    "data-treatment-rationale": metadata.treatmentRationale,
  };
  for (const [name, value] of Object.entries(typed)) {
    if (value !== undefined && value !== null && String(value).trim()) attrs.push(`${name}="${htmlAttr(value)}"`);
  }
  if (metadata.treatmentParams && typeof metadata.treatmentParams === "object" && !Array.isArray(metadata.treatmentParams)) {
    attrs.push(`data-treatment-params="${encodeURIComponent(JSON.stringify(metadata.treatmentParams))}"`);
    attrs.push(`data-treatment-params-hash="${parameterHash(metadata.treatmentParams)}"`);
  }
  if (Array.isArray(metadata.treatmentAssets)) attrs.push(`data-treatment-assets="${encodeURIComponent(JSON.stringify(metadata.treatmentAssets))}"`);
  if (metadata.treatmentQa && typeof metadata.treatmentQa === "object" && !Array.isArray(metadata.treatmentQa)) {
    attrs.push(`data-treatment-qa-binding="${encodeURIComponent(JSON.stringify(metadata.treatmentQa))}"`);
  }
  const lineageFields = ["allocationId", "treatmentId", "treatmentParams", "treatmentParamsHash", "assetClass", "rightsPolicyId", "qaProfileId", "treatmentRationale", "motionTreatment", "topicPoolMatch", "generatedResidual", "treatmentLadder", "catalogItem", "catalogBindings", "catalogEmission", "sourceType", "sourceCandidateId"];
  const treatmentLineage = Object.fromEntries(lineageFields
    .filter((field) => metadata[field] !== undefined && metadata[field] !== null)
    .map((field) => [field, metadata[field]]));
  if (Object.keys(treatmentLineage).length) attrs.push(`data-treatment-lineage="${encodeURIComponent(JSON.stringify(treatmentLineage))}"`);
  return attrs.join(" ");
}
