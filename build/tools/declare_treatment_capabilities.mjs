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
// stable QA profile. Table-only (2026-10-03): kinds are the inventory inputs a treatment cannot render without.
const REQUIRED_KINDS_BY_QA_PROFILE = Object.freeze({
  "still-motion-v1": ["media-candidate"],
  "video-v1": ["media-candidate"],
  "designed-scene-v1": ["media-candidate"],
  "evidence-card-v1": ["source-claim"],
  "annotation-v1": ["media-candidate"],
  "chart-v1": ["numeric-series"],
  "stat-callout-v1": ["numeric-series"],
  "comparison-v1": ["paired-states"],
  "diagram-v1": ["media-candidate"],
  "map-v1": ["coordinates"],
  "globe-v1": ["coordinates"],
  "atmosphere-v1": ["media-candidate"],
  "tracked-annotation-v1": ["entity", "media-candidate"],
  "object-3d-v1": ["model3d"],
  "catalog-annotation-v1": ["media-candidate"],
  "catalog-still-camera-v1": ["media-candidate"],
  "catalog-data-viz-v1": ["numeric-series"],
  "catalog-data-viz-reveal-v1": ["numeric-series"],
  "catalog-map-v1": ["coordinates"],
  // W625: us-map / us-map-flow moved to their own QA profile; their data needs are unchanged.
  "catalog-us-map-v1": ["coordinates"],
  "catalog-document-v1": ["media-candidate"],
  "catalog-archival-texture-v1": ["media-candidate"],
  "catalog-structure-v1": ["media-candidate"],
  "catalog-seam-transition-v1": ["media-candidate"],
});

// Treatments whose real input differs from their QA profile's family.
const REQUIRED_KINDS_BY_TREATMENT = Object.freeze({
  "before-after-wipe": ["paired-states"],
  "comparison-split": ["paired-states"],
});

const PARAM_KINDS = [
  {kind: "numeric-series", pattern: /^(?:series|points|frames|rows|states|value|values|number|count|amount|rate|statistic|numeric)/i},
  {kind: "coordinates", pattern: /(?:coordinate|coordinates|region|regions|route|geometry|geojson|geodata|location|origin|destination)/i},
  {kind: "media-candidate", pattern: /(?:image|photo|picture|still|cutout|depthmap|texture|foreground|mask)/i},
  {kind: "media-candidate", pattern: /(?:video|footage|clip|frame)/i},
  {kind: "entity", pattern: /(?:tracking|bbox|boundingbox|transformmapping)/i},
  {kind: "model3d", pattern: /(?:model|glb|gltf|mesh|3d)/i},
  {kind: "entity", pattern: /(?:title|text|caption|label|headline|lowerthird|quote)/i},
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

// Canonical data kinds (ChannelEvidenceV1 / ChannelProfileProposalV1 / DataSourceLedgerV1 enums).
const CANONICAL_DATA_KINDS = new Set(["coordinates", "entity", "numeric-series", "paired-states", "media-candidate", "model3d", "source-claim", "chapter-boundary"]);

export function deriveRequiredDataKinds(treatment) {
  if (!treatment || typeof treatment !== "object") throw new Error("treatment must be an object");
  const base = REQUIRED_KINDS_BY_TREATMENT[treatment.id] || REQUIRED_KINDS_BY_QA_PROFILE[treatment.qaProfile];
  if (!base) throw new Error(`no requiredDataKinds derivation is declared for qaProfile ${JSON.stringify(treatment.qaProfile)}`);
  const kinds = new Set(base);
  // Retain existing explicit declarations (notably the eight numeric-series declarations).
  for (const kind of (treatment.requiredDataKinds || []).filter(value => CANONICAL_DATA_KINDS.has(value) && base.includes(value))) {
    if (typeof kind !== "string" || !kind.trim()) throw new Error(`treatment ${treatment.id} has a malformed existing requiredDataKinds value`);
    kinds.add(kind.trim());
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
