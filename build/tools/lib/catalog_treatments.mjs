import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {catalogItemPolicyStatus} from "./hyperframes_catalog.mjs";
import {catalogQualificationIsCurrent, catalogQualifierImplementationHash} from "./catalog_qualification_identity.mjs";
import {readRemotionCatalogInputs} from "./remotion_catalog.mjs";

export const HYPERFRAMES_CATALOG_INDEX_REL = "build/config/hyperframes_catalog_index.json";
export const CATALOG_QUALIFICATION_DIR_REL = "build/qualification/catalog_items";
export const CATALOG_VARIATION_CAPS = Object.freeze({maxConsecutive: 1, minSpacingSec: 20, maxPerSection: 3, maxEpisodeShare: 0.1});
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const text = value => typeof value === "string" ? value.trim() : "";
const object = value => value && typeof value === "object" && !Array.isArray(value);
const array = value => Array.isArray(value) ? value : [];
const normalize = value => text(value).toLowerCase();
const safeName = value => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(String(value || ""));

function canonicalFileHashRows(fileHashes) {
  const rows = Array.isArray(fileHashes)
    ? fileHashes.map(row => [String(row?.path || "").replaceAll("\\", "/"), String(row?.sha256 || row?.hash || "").toLowerCase()])
    : object(fileHashes) ? Object.entries(fileHashes).map(([file, hash]) => [String(file).replaceAll("\\", "/"), String(hash || "").toLowerCase()]) : [];
  return rows.filter(([file, hash]) => file && hash).sort(([left], [right]) => left.localeCompare(right));
}


function familySlug(value) {
  return normalize(value).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function assetClassesFor(item) {
  const classes = new Set();
  const known = new Set(["transition", "overlay", "designed-scene", "data", "map", "texture", "camera", "typography"]);
  for (const family of array(item.families)) {
    const value = familySlug(family);
    if (known.has(value)) classes.add(value);
    else {
      if (/transition|seam|wipe|cut/.test(value)) classes.add("transition");
      if (/overlay|annotation|callout|label|pointer/.test(value)) classes.add("overlay");
      if (/scene|diagram|graphic|component/.test(value)) classes.add("designed-scene");
      if (/data|chart|stat|graph|counter/.test(value)) classes.add("data");
      if (/map|geo|globe|route/.test(value)) classes.add("map");
      if (/texture|grain|noise|vignette|grade/.test(value)) classes.add("texture");
      if (/camera|motion|move|zoom|pan|focus|parallax/.test(value)) classes.add("camera");
      if (/type|text|title|caption|word/.test(value)) classes.add("typography");
    }
  }
  if (!classes.size) classes.add("designed-scene");
  return [...classes];
}

function visibleSlot(slot) {
  return slot?.visible !== false && slot?.isVisible !== false && slot?.visibility !== "hidden";
}

function slotName(slot, index, used) {
  const raw = text(slot?.name || slot?.id || slot?.key || slot?.field || slot?.type) || `slot-${index + 1}`;
  const base = raw.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-|-$/g, "") || `slot-${index + 1}`;
  let name = base, suffix = 2;
  while (used.has(name)) name = `${base}-${suffix++}`;
  used.add(name);
  return name;
}

function paramsSchemaFor(item) {
  const properties = {}, required = [], slotNames = {};
  let requiresSourceBinding = false;
  const slots = array(item.slots);
  const used = new Set();
  slots.forEach((slot, index) => {
    const name = slotName(slot, index, used), type = normalize(slot?.type || slot?.kind || slot?.valueType);
    slotNames[`${index}`] = name;
    const sourceBound = /number|numeric|date|named.?entity|entity/.test(`${type} ${normalize(slot?.name)} ${normalize(slot?.role)}`);
    requiresSourceBinding ||= sourceBound;
    if (!visibleSlot(slot)) return;
    if (["text", "string", "named-entity", "named_entity", "entity", "date"].includes(type)) {
      properties[name] = {type: "string"};
      required.push(name);
    } else if (["number", "numeric", "integer", "float"].includes(type)) {
      properties[name] = {type: "number"};
      required.push(name);
    }
  });
  return {schema: {type: "object", required, additionalProperties: false, properties, requiresSourceBinding}, slotNames};
}

function durationBounds(value) {
  if (Number.isFinite(value)) return {minSec: Number(value), maxSec: Number(value)};
  if (!object(value)) return null;
  const min = value.minSec ?? value.min ?? value.minimum;
  const max = value.maxSec ?? value.max ?? value.maximum;
  const bounds = {
    ...(min !== null && min !== undefined && Number.isFinite(Number(min)) ? {minSec: Number(min)} : {}),
    ...(max !== null && max !== undefined && Number.isFinite(Number(max)) ? {maxSec: Number(max)} : {}),
  };
  return Object.keys(bounds).length ? bounds : null;
}

function servesFor(item) {
  const source = [item.title, item.description, ...array(item.tags)].filter(value => typeof value === "string");
  const tokens = source.flatMap(value => [value, ...value.toLowerCase().split(/[^a-z0-9]+/).filter(token => token.length > 1)]);
  return [...new Set(tokens.map(value => String(value).trim()).filter(Boolean))];
}

function engineIdsAt(root, existingIds = []) {
  const ids = new Set(existingIds.map(normalize));
  if (existingIds.length) return ids;
  const registryPath = path.join(root, "build", "config", "treatment_registry.json");
  if (!fs.existsSync(registryPath)) return ids;
  let registry;
  try { registry = JSON.parse(fs.readFileSync(registryPath, "utf8")); }
  catch (error) { throw new Error(`catalog_treatments: engine treatment registry is malformed (${error.message})`); }
  for (const row of array(registry?.treatments)) if (text(row?.id)) ids.add(normalize(row.id));
  return ids;
}

function treatmentRow(item, pin) {
  const id = text(item.id), families = array(item.families).map(text).filter(Boolean), family = familySlug(families[0] || "catalog");
  const params = paramsSchemaFor(item);
  const canonicalFiles = canonicalFileHashRows(item.fileHashes).map(([file, hash]) => ({path: file, sha256: hash}));
  return {
    id: `catalog:${id.toLowerCase()}`,
    kind: "catalog-generic",
    catalogItemId: id,
    title: text(item.title) || id,
    description: text(item.description),
    whenToUse: text(item.description),
    slots: structuredClone(array(item.slots)),
    slotNames: params.slotNames,
    contentBearing: item.contentBearing === true,
    flags: object(item.flags) ? structuredClone(item.flags) : {},
    family,
    sceneRoles: [...new Set(families.map(familySlug).filter(Boolean))],
    serves: servesFor(item),
    assetClasses: assetClassesFor(item),
    ...(durationBounds(item.durationSec) ? {durationSec: durationBounds(item.durationSec)} : {}),
    safeArea: 0.08,
    variationCaps: {...CATALOG_VARIATION_CAPS},
    paramsSchema: params.schema,
    registry: {pin, itemHash: item.itemHash, files: canonicalFiles},
    // P10 handles catalog-generic rows through registry-native materialization.
    rightsPolicy: "hyperframes-registry-pinned",
    renderer: {kind: "subcomposition", module: "build/tools/lib/generic_catalog_emission.mjs"},
    qaProfile: "hyperframes-catalog-fixture-v1",
    costClass: "low",
    hardwareClass: "cpu-light",
    enabledByDefault: true,
    status: "qualified",
    catalogItem: {
      ...structuredClone(item),
      id,
      category: families,
      version: text(item.itemHash),
      compatibility: {pinnedHyperFrames: pin},
    },
  };
}

/** Read the catalog index and current PASS qualification rows once for registry and P07/P08 consumers. */
export function readCatalogTreatmentInputs(root = process.cwd(), {existingIds = [], qualifierImplementationHash = null} = {}) {
  const indexPath = path.join(root, ...HYPERFRAMES_CATALOG_INDEX_REL.split("/"));
  const remotion = readRemotionCatalogInputs(root);
  if (!fs.existsSync(indexPath)) {
    console.warn(`catalog_treatments: ${HYPERFRAMES_CATALOG_INDEX_REL} is absent; using engine treatments only`);
    return {rows: remotion.rows, index: null, indexBytes: remotion.indexBytes, passRecords: remotion.passRecords};
  }
  const indexBytes = fs.readFileSync(indexPath), index = JSON.parse(indexBytes.toString("utf8"));
  if (!object(index) || !Array.isArray(index.items)) throw new Error("catalog_treatments: catalog index must contain an items array");
  const qualificationDir = path.join(root, ...CATALOG_QUALIFICATION_DIR_REL.split("/"));
  const engineIds = engineIdsAt(root, existingIds), rows = [], passRecords = [], qualifications = new Map();
  if (fs.existsSync(qualificationDir)) {
    for (const name of fs.readdirSync(qualificationDir).filter(value => value.endsWith(".json")).sort()) {
      const recordPath = path.join(qualificationDir, name), recordBytes = fs.readFileSync(recordPath); let record;
      try { record = JSON.parse(recordBytes.toString("utf8")); }
      catch (error) { throw new Error(`catalog_treatments: malformed qualification record ${name} (${error.message})`); }
      if (!object(record) || typeof record.status !== "string") throw new Error(`catalog_treatments: qualification record ${name} is malformed`);
      qualifications.set(name, record);
      if (record.status === "PASS") passRecords.push({name, bytes: recordBytes});
    }
  }
  const seenItems = new Set();
  let currentImplementation = null;
  for (const item of index.items) {
    if (!object(item) || !text(item.id) || seenItems.has(normalize(item.id))) throw new Error("catalog_treatments: index items require unique non-empty ids");
    seenItems.add(normalize(item.id));
    if (!safeName(item.id)) throw new Error(`catalog_treatments: unsafe catalog qualification name for ${item.id}`);
    const record = qualifications.get(`${item.id}.json`);
    if (!record) continue;
    if (record.status !== "PASS") continue;
    // Fail closed: a PASS record is offered only when the qualifier implementation it is bound to can be verified at this root;
    // a root without those files (a fixture project) offers no catalog rows.
    if (currentImplementation === null) {
      try { currentImplementation = qualifierImplementationHash || catalogQualifierImplementationHash(root); }
      catch (error) {
        if (error?.code !== "ENOENT") throw error;
        currentImplementation = "";
        console.warn(`catalog_treatments: catalog qualifier implementation is absent at ${root}; no catalog item is selectable`);
      }
    }
    if (!catalogQualificationIsCurrent(record, item, currentImplementation)) continue;
    const baseId = normalize(item.id);
    if (engineIds.has(baseId) || engineIds.has(`catalog:${baseId}`)) continue;
    rows.push(treatmentRow(item, text(index.pinnedHyperFramesVersion || index.hyperframesVersion) || null));
  }
  const remotionRows = remotion.rows.filter(row => !engineIds.has(normalize(row.id)) && !engineIds.has(normalize(row.catalogItemId)));
  const combinedIndexBytes = remotion.indexBytes
    ? Buffer.from(JSON.stringify({hyperframesIndexSha256: sha256(indexBytes), remotionIndexSha256: sha256(remotion.indexBytes)}))
    : indexBytes;
  return {rows: [...rows, ...remotionRows], index, indexBytes: combinedIndexBytes,
    passRecords: [...passRecords.sort((a, b) => a.name.localeCompare(b.name)), ...remotion.passRecords]};
}

export function catalogTreatmentRows({root = process.cwd(), existingIds = [], qualifierImplementationHash = null} = {}) {
  return readCatalogTreatmentInputs(root, {existingIds, qualifierImplementationHash}).rows;
}

function styleProfileId(channelProfile) {
  const direct = [channelProfile?.styleProfileId, channelProfile?.style_profile_id, channelProfile?.styleProfile, channelProfile?.style_profile, channelProfile?.profileId, channelProfile?.profile_id].find(value => typeof value === "string" && value.trim());
  if (direct) return direct.trim();
  const mix = channelProfile?.profile_mix || channelProfile?.profileMix;
  if (object(mix)) return Object.entries(mix).filter(([, weight]) => Number(weight) > 0).sort((a, b) => Number(b[1]) - Number(a[1]))[0]?.[0] || null;
  return null;
}

/** Channel-owned catalogPolicy wins; otherwise use the selected engine style profile policy. */
export function catalogPolicyForRoot({root = process.cwd(), channelProfile = null, profile = null} = {}) {
  const channelPath = path.join(root, "build", "intelligence", "channel_profile.json");
  let channel = channelProfile;
  if (!channel && fs.existsSync(channelPath)) {
    try { channel = JSON.parse(fs.readFileSync(channelPath, "utf8")); }
    catch (error) { throw new Error(`catalog_treatments: malformed channel profile (${error.message})`); }
  }
  if (object(channel?.catalogPolicy)) return channel.catalogPolicy;
  if (object(profile?.catalogPolicy)) return profile.catalogPolicy;
  const id = styleProfileId(channel) || styleProfileId(profile) || profile?.style?.profileId || null;
  const registryPath = path.join(root, "build", "config", "style_profile_registry.json");
  if (fs.existsSync(registryPath)) {
    let registry;
    try { registry = JSON.parse(fs.readFileSync(registryPath, "utf8")); }
    catch (error) { throw new Error(`catalog_treatments: malformed style profile registry (${error.message})`); }
    const match = array(registry?.profiles).find(row => normalize(row.id) === normalize(id) || array(row.aliases).some(alias => normalize(alias) === normalize(id)));
    if (object(match?.catalogPolicy)) return match.catalogPolicy;
  }
  // Style profiles added after this module's defaults still fail open only to the engine's declared wildcard policy.
  return {allowCategories: ["*"], avoidCategories: [], avoidItems: [], preferItems: [], notes: "Engine default: all qualified catalog categories are available for beat-level selection."};
}

export function catalogPolicyAllowsTreatment(treatment, policy) {
  const item = treatment?.catalogItem || {id: treatment?.catalogItemId || treatment?.id, category: treatment?.sceneRoles || []};
  return catalogItemPolicyStatus(item, policy);
}
