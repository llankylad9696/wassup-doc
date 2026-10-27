import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const REMOTION_CATALOG_INDEX_REL = "build/config/remotion_catalog_index.json";
export const REMOTION_QUALIFICATION_DIR_REL = "build/qualification/remotion_items";
export const REMOTION_QUALIFIER_FILES = Object.freeze([
  "build/tools/remotion_library_intake.mjs",
  "build/tools/qualify_remotion_items.mjs",
  "build/tools/lib/remotion_catalog.mjs",
  "build/tools/lib/remotion_sidecar_render.mjs",
]);

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const array = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const normalize = value => text(value).toLowerCase();

export function remotionPackageLockHash(root = process.cwd()) {
  return sha256(fs.readFileSync(path.join(root, "package-lock.json")));
}

export function remotionQualifierImplementationHash(root = process.cwd()) {
  const rows = REMOTION_QUALIFIER_FILES.map(relative => ({
    path: relative,
    sha256: sha256(fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n")),
  }));
  return sha256(JSON.stringify(rows));
}

export function remotionQualificationIsCurrent(record, item, implementationHash, packageLockHash) {
  return Boolean(record && item && record.status === "PASS"
    && record.itemHash === item.itemHash
    && record.implementationHash === implementationHash
    && record.packageLockHash === packageLockHash);
}

function slotsFromSchema(item) {
  if (item.role === "decorative" || item.dataRole === "decorative") return [];
  const properties = object(item.propsSchema?.properties) ? item.propsSchema.properties : {};
  return Object.entries(properties).flatMap(([name, schema]) => {
    if (!object(schema) || schema["x-role"] === "decorative") return [];
    const role = text(schema["x-role"] || schema.role || "content");
    if (role !== "content" && role !== "data") return [];
    const rawType = Array.isArray(schema.type) ? schema.type.find(value => value !== "null") : schema.type;
    const type = rawType === "integer" ? "number" : rawType;
    if (!["string", "number", "boolean", "array", "object"].includes(type)) return [];
    return [{
      name,
      key: name,
      type,
      role,
      required: array(item.propsSchema?.required).includes(name),
      ...(schema.title ? {title: schema.title} : {}),
      ...(schema.description ? {description: schema.description} : {}),
      ...(Object.hasOwn(schema, "default") ? {default: schema.default} : {}),
    }];
  });
}

export function remotionCatalogRow(item) {
  if (!object(item) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(String(item.id || ""))) throw new TypeError("Remotion item id must be a safe non-empty identifier");
  if (item.kind !== "remotion-sidecar" || !object(item.propsSchema) || !object(item.propsSchema.properties)) throw new TypeError(`Remotion catalog item ${item.id} is malformed`);
  const slots = slotsFromSchema(item), contentBearing = item.role !== "decorative" && slots.length > 0;
  const properties = {}, required = [];
  for (const [name, schema] of Object.entries(item.propsSchema.properties)) {
    if (!object(schema)) continue;
    const rawType = Array.isArray(schema.type) ? schema.type.find(value => value !== "null") : schema.type;
    const type = rawType === "integer" ? "number" : rawType;
    if (!["string", "number", "boolean", "array", "object"].includes(type)) continue;
    properties[name] = {
      type,
      ...(schema.enum ? {enum: structuredClone(schema.enum)} : {}),
      ...(schema.minimum !== undefined ? {minimum: schema.minimum} : {}),
      ...(schema.maximum !== undefined ? {maximum: schema.maximum} : {}),
      ...(Object.hasOwn(schema, "default") ? {default: structuredClone(schema.default)} : {}),
    };
    if (array(item.propsSchema.required).includes(name) && (schema["x-role"] === "content" || schema["x-role"] === "data")) required.push(name);
  }
  const family = text(array(item.families)[0]) || "remotion-sidecar";
  const categories = [...new Set(array(item.families).map(text).filter(Boolean))];
  return {
    id: `catalog:${item.id}`,
    kind: "catalog-generic",
    catalogKind: "remotion-sidecar",
    catalogItemId: item.id,
    entry: item.entryPoint || item.compositionSource?.entry || null,
    entryPoint: item.entryPoint || item.compositionSource?.entryPoint || item.compositionSource?.entry || null,
    compositionId: item.compositionId || item.compositionSource?.compositionId || item.id,
    schemaSource: item.schemaSource || item.compositionSource?.schemaSource || null,
    defaultProps: structuredClone(item.defaultProps || item.compositionSource?.defaultProps || {}),
    calculatedMetadata: structuredClone(item.compositionSource?.calculatedMetadata || {
      width: item.width, height: item.height, fps: item.fps, durationInFrames: item.durationInFrames, calculateMetadata: false,
    }),
    compositionSource: structuredClone(item.compositionSource || {}),
    ...(object(item.dependencyInstall) ? {dependencyInstall: structuredClone(item.dependencyInstall)} : {}),
    title: text(item.title) || item.id,
    description: text(item.description),
    whenToUse: text(item.description),
    slots,
    contentBearing,
    role: contentBearing ? "data-carrier" : "decorative",
    family: family.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "remotion-sidecar",
    sceneRoles: categories,
    serves: [...new Set([item.title, item.description, ...categories].flatMap(value => text(value).toLowerCase().split(/[^a-z0-9]+/)).filter(value => value.length > 1))],
    assetClasses: array(item.assetClasses).length ? structuredClone(item.assetClasses) : ["designed-scene"],
    safeArea: 0.08,
    variationCaps: {maxConsecutive: 1, minSpacingSec: 20, maxPerSection: 3, maxEpisodeShare: 0.1},
    paramsSchema: {type: "object", required, additionalProperties: false, properties, requiresSourceBinding: contentBearing},
    rightsPolicy: "remotion-sidecar-verified-license",
    renderer: {kind: "subcomposition", module: "build/tools/lib/remotion_sidecar_render.mjs#renderRemotionSidecarTreatment"},
    qaProfile: "remotion-sidecar-v1",
    costClass: "low",
    hardwareClass: "gpu-browser",
    enabledByDefault: true,
    status: "qualified",
    remotionItem: structuredClone(item),
    catalogItem: {
      id: item.id,
      title: text(item.title) || item.id,
      description: text(item.description),
      category: categories,
      compatibility: {pinnedRemotionRef: item.pinnedRef, packageVersion: item.packageVersion || null},
    },
  };
}

/** Current PASS records only: stale identity, failed qualification, or absent evidence cannot enter the allocator. */
export function readRemotionCatalogInputs(root = process.cwd(), {implementationHash = null, packageLockHash = null} = {}) {
  const indexPath = path.join(root, ...REMOTION_CATALOG_INDEX_REL.split("/"));
  if (!fs.existsSync(indexPath)) return {rows: [], index: null, indexBytes: null, passRecords: []};
  const indexBytes = fs.readFileSync(indexPath), index = JSON.parse(indexBytes.toString("utf8"));
  if (!object(index) || index.kind !== "remotion-catalog-index" || !Array.isArray(index.items)) throw new Error("remotion_catalog: index must contain an items array and the remotion-catalog-index kind");
  const dir = path.join(root, ...REMOTION_QUALIFICATION_DIR_REL.split("/"));
  // Identity is computed only when a record exists to compare (2026-10-27: projects that carry the config index but no Remotion
  // qualification records, such as P11/P00 fixture projects, crashed reading qualifier sources they never use). With records
  // present, a missing qualifier source still throws (fail closed).
  let identity = null;
  const currentIdentity = () => identity || (identity = {implementation: implementationHash || remotionQualifierImplementationHash(root), lock: packageLockHash || remotionPackageLockHash(root)});
  const records = new Map(), passRecords = [];
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir).filter(value => value.endsWith(".json")).sort()) {
      let record;
      try { record = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")); }
      catch (error) { throw new Error(`remotion_catalog: malformed qualification record ${name} (${error.message})`); }
      if (!object(record) || typeof record.status !== "string") throw new Error(`remotion_catalog: malformed qualification record ${name}`);
      records.set(name, record);
      if (record.status === "PASS") passRecords.push({name: `remotion:${name}`, bytes: fs.readFileSync(path.join(dir, name))});
    }
  }
  const seen = new Set(), rows = [];
  for (const item of index.items) {
    const id = text(item?.id);
    if (!object(item) || !id || seen.has(normalize(id))) throw new Error("remotion_catalog: index items require unique non-empty ids");
    seen.add(normalize(id));
    if (item.kind !== "remotion-sidecar") throw new Error(`remotion_catalog: ${id} is not a remotion-sidecar item`);
    const record = records.get(`${id}.json`);
    if (!record) continue;
    const {implementation, lock} = currentIdentity();
    if (!remotionQualificationIsCurrent(record, item, implementation, lock)) continue;
    if (item.licenseVerified !== true || !text(item.licenseEvidencePath)) continue;
    rows.push(remotionCatalogRow(item));
  }
  return {rows, index, indexBytes, passRecords};
}

export function remotionCatalogTreatmentRows({root = process.cwd(), implementationHash = null, packageLockHash = null} = {}) {
  return readRemotionCatalogInputs(root, {implementationHash, packageLockHash}).rows;
}
