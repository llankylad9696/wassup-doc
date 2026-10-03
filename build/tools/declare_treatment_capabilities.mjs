#!/usr/bin/env node
// Deterministically declare the data and renderer capabilities of every treatment.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const REGISTRY_PATH = "build/config/treatment_registry.json";
const PACKAGE_LOCK_PATH = "package-lock.json";
const HYPERFRAMES_LOCK_PATH = "hyperframes.lock.json";

// These are the family-level inputs required by the renderer, keyed by the registry's
// stable QA profile. Parameter names below can add kinds when a treatment has extra needs.
const REQUIRED_KINDS_BY_QA_PROFILE = Object.freeze({
  "still-motion-v1": ["image"],
  "video-v1": ["video"],
  "designed-scene-v1": ["text"],
  "evidence-card-v1": ["text"],
  "annotation-v1": ["image"],
  "chart-v1": ["numeric-series"],
  "stat-callout-v1": ["numeric-series"],
  "comparison-v1": ["image"],
  "diagram-v1": ["text"],
  "map-v1": ["geo"],
  "globe-v1": ["geo"],
  "atmosphere-v1": ["image"],
  "tracked-annotation-v1": ["tracking", "video"],
  "object-3d-v1": ["model3d"],
  "catalog-annotation-v1": ["image"],
  "catalog-still-camera-v1": ["image"],
  "catalog-data-viz-v1": ["numeric-series"],
  "catalog-data-viz-reveal-v1": ["numeric-series"],
  "catalog-map-v1": ["geo"],
  "catalog-document-v1": ["image"],
  "catalog-archival-texture-v1": ["image", "video"],
  "catalog-structure-v1": ["text"],
  "catalog-seam-transition-v1": ["video"],
});

const PARAM_KINDS = [
  {kind: "numeric-series", pattern: /^(?:series|points|frames|rows|states|value|values|number|count|amount|rate|statistic|numeric)/i},
  {kind: "geo", pattern: /(?:coordinate|coordinates|region|regions|route|geometry|geojson|geodata|location|origin|destination)/i},
  {kind: "image", pattern: /(?:image|photo|picture|still|cutout|depthmap|texture|foreground|mask)/i},
  {kind: "video", pattern: /(?:video|footage|clip|frame)/i},
  {kind: "tracking", pattern: /(?:tracking|bbox|boundingbox|transformmapping)/i},
  {kind: "model3d", pattern: /(?:model|glb|gltf|mesh|3d)/i},
  {kind: "text", pattern: /(?:title|text|caption|label|headline|lowerthird|quote)/i},
];

const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

function lockEntryHash(packageLock, packageName) {
  const entry = packageLock?.packages?.[`node_modules/${packageName}`];
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`package-lock.json has no node_modules/${packageName} lock entry`);
  return sha256(Buffer.from(canonicalJson(entry), "utf8"));
}

function parameterNames(schema, output = []) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return output;
  for (const key of schema.required || []) if (typeof key === "string") output.push(key);
  for (const [key, child] of Object.entries(schema.properties || {})) {
    output.push(key);
    parameterNames(child, output);
  }
  return output;
}

export function deriveRequiredDataKinds(treatment) {
  if (!treatment || typeof treatment !== "object") throw new Error("treatment must be an object");
  const base = REQUIRED_KINDS_BY_QA_PROFILE[treatment.qaProfile];
  if (!base) throw new Error(`no requiredDataKinds derivation is declared for qaProfile ${JSON.stringify(treatment.qaProfile)}`);
  const kinds = new Set(base);
  // Retain existing explicit declarations (notably the eight numeric-series declarations).
  for (const kind of treatment.requiredDataKinds || []) {
    if (typeof kind !== "string" || !kind.trim()) throw new Error(`treatment ${treatment.id} has a malformed existing requiredDataKinds value`);
    kinds.add(kind.trim());
  }
  for (const name of parameterNames(treatment.paramsSchema)) {
    for (const rule of PARAM_KINDS) if (rule.pattern.test(name)) kinds.add(rule.kind);
  }
  if (kinds.size === 0) throw new Error(`treatment ${treatment.id} must declare at least one required data kind`);
  return [...kinds].sort();
}

function modulePath(specifier) {
  if (typeof specifier !== "string" || !specifier.trim()) throw new Error("renderer module is missing");
  return specifier.split("#", 1)[0];
}

function readRendererSources(root, treatment) {
  const modules = new Set([modulePath(treatment.renderer?.module)]);
  if (treatment.family === "map" || treatment.family === "globe" || treatment.id.startsWith("map-") || treatment.id.startsWith("globe-")) {
    modules.add("build/treatments/map-common.mjs");
  }
  if (treatment.family && treatment.renderer?.module?.includes("catalog_adopted.mjs")) {
    modules.add("build/treatments/catalog_adopted.mjs");
  }
  return [...modules].sort().map(relative => {
    const absolute = path.resolve(root, ...relative.split("/"));
    if (!absolute.startsWith(`${root}${path.sep}`) || !fs.existsSync(absolute)) throw new Error(`renderer source is missing: ${relative}`);
    return {relative, source: fs.readFileSync(absolute, "utf8")};
  });
}

export function computeRendererDependencies(treatment, {root = ROOT} = {}) {
  const absoluteRoot = path.resolve(root);
  const hyperframesLock = fs.readFileSync(path.join(absoluteRoot, HYPERFRAMES_LOCK_PATH));
  const packageLock = JSON.parse(fs.readFileSync(path.join(absoluteRoot, PACKAGE_LOCK_PATH), "utf8"));
  const sources = readRendererSources(absoluteRoot, treatment);
  const sourceText = sources.map(row => row.source).join("\n");
  const dependencies = [{rendererId: "hyperframes", manifestHash: sha256(hyperframesLock)}];
  if (/\bmaplibre-gl\b/.test(sourceText)) dependencies.push({rendererId: "maplibre-gl", manifestHash: lockEntryHash(packageLock, "maplibre-gl")});
  if (/(?:^|[^\w$])three(?:\/|["'`])/.test(sourceText)) dependencies.push({rendererId: "three", manifestHash: lockEntryHash(packageLock, "three")});
  dependencies.sort((left, right) => left.rendererId.localeCompare(right.rendererId));
  if (new Set(dependencies.map(row => row.rendererId)).size !== dependencies.length) throw new Error(`treatment ${treatment.id} has duplicate renderer dependencies`);
  return dependencies;
}

export function buildTreatmentCapabilityDeclarations(registry, options = {}) {
  if (!registry || !Array.isArray(registry.treatments)) throw new Error("treatment registry is malformed");
  const treatments = registry.treatments.map(treatment => ({
    ...treatment,
    requiredDataKinds: deriveRequiredDataKinds(treatment),
    rendererDependencies: computeRendererDependencies(treatment, options),
  }));
  return {...registry, treatments};
}

export function rewriteTreatmentCapabilityRegistry({root = ROOT} = {}) {
  const absoluteRoot = path.resolve(root);
  const file = path.join(absoluteRoot, REGISTRY_PATH);
  const registry = JSON.parse(fs.readFileSync(file, "utf8"));
  const updated = buildTreatmentCapabilityDeclarations(registry, {root: absoluteRoot});
  const bytes = `${JSON.stringify(updated, null, 2)}\n`;
  const changed = fs.readFileSync(file, "utf8") !== bytes;
  if (changed) fs.writeFileSync(file, bytes, "utf8");
  return {file, treatmentCount: updated.treatments.length, sha256: sha256(Buffer.from(bytes, "utf8")), changed};
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const result = rewriteTreatmentCapabilityRegistry();
  process.stdout.write(`declared capability metadata for ${result.treatmentCount} treatments (${result.sha256})\n`);
}
