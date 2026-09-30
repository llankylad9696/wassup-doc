import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { buildHyperFramesCatalogIndex } from "./hyperframes_catalog.mjs";
import {renameWithRetry} from "./files.mjs";
import {redactSecretText} from "./secret_redaction.mjs";

const PIN = "0.8.67";
const json = (file, fallback = null) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const atomic = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" }); renameWithRetry(tmp, file, {removeSourceOnFailure: true}); };
const identity = item => `${String(item.type || item.sourceRecordType || "").toLowerCase()}:${String(item.name || "").toLowerCase()}`;

function pinnedHyperFrames(root) {
  const pkg = json(path.join(root, "package.json"), {}), installed = json(path.join(root, "node_modules", "hyperframes", "package.json"), {});
  const pin = pkg.devDependencies?.hyperframes || pkg.dependencies?.hyperframes;
  if (pin !== PIN || installed.version !== PIN) throw new Error(`hyperframes-registry-watch: expected pinned and installed HyperFrames ${PIN}; pin=${pin || "missing"}, installed=${installed.version || "missing"}`);
  const bin = path.resolve(root, "node_modules", "hyperframes", typeof installed.bin === "string" ? installed.bin : installed.bin?.hyperframes || "bin/hyperframes.mjs");
  if (!fs.existsSync(bin)) throw new Error("hyperframes-registry-watch: pinned CLI is missing");
  return { version: PIN, bin };
}

function lastInventory(root, inventoryFile, baselineFile) {
  const current = json(path.join(root, inventoryFile));
  if (Array.isArray(current?.items)) return { version: current.version, items: current.items, source: inventoryFile };
  const baseline = json(path.join(root, baselineFile));
  if (!Array.isArray(baseline?.records)) throw new Error(`hyperframes-registry-watch: prior inventory is missing: ${baselineFile}`);
  const items = baseline.records.filter(row => row.sourceCollection === "HeyGen HyperFrames registry / CLI catalog" && ["block", "component"].includes(String(row.sourceRecordType).toLowerCase())).map(row => ({ name: row.name, type: row.sourceRecordType, title: row.title, description: row.description, tags: row.tags || [] }));
  return { version: baseline.pinnedHyperFramesVersion, items, source: baselineFile };
}

function parseCatalog(result) {
  if (result?.status !== 0) throw new Error(`registry-fetch-failed: status=${result?.status ?? "null"}; ${String(result?.stderr || result?.error?.message || "no diagnostic").slice(0, 1200)}`);
  let parsed;
  try { parsed = JSON.parse(String(result.stdout || "")); } catch (error) { throw new Error(`registry-json-invalid: ${error.message}`); }
  const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : null;
  if (!items || items.some(row => !row?.name || !["block", "component"].includes(String(row.type).toLowerCase()))) throw new Error("registry-schema-invalid: catalog must be a JSON list of blocks/components with names");
  return items.map(row => ({ name: String(row.name), type: String(row.type).toLowerCase(), title: String(row.title || row.name), description: String(row.description || ""), tags: Array.isArray(row.tags) ? row.tags.map(String) : [] })).sort((a, b) => identity(a).localeCompare(identity(b)));
}

export function inspectHyperFramesRegistryWatch({ root = process.cwd(), now = new Date(), policy } = {}) {
  const settings = policy?.domains?.hyperframesRegistry;
  if (!settings) return { fresh: true, status: "disabled-in-test-policy", pendingReviewCount: 0 };
  const inventory = json(path.join(root, settings.inventoryFile));
  const lastCheckedAt = inventory?.checkedAt || null;
  const nextEligibleAt = inventory?.nextEligibleAt || null;
  const nextTime = Date.parse(nextEligibleAt || "");
  const age = Date.parse(lastCheckedAt || "");
  const fresh = Number.isFinite(nextTime) && nextTime > now.getTime()
    ? true
    : Number.isFinite(age) && now.getTime() - age <= Number(settings.maxAgeSeconds || 86400) * 1000;
  const review = json(path.join(root, settings.reviewFile), {});
  const indexRelative = settings.indexFile || "build/runtime/maintenance/hyperframes_catalog_index.json";
  const index = json(path.join(root, indexRelative), {});
  const indexFresh = index?.kind === "hyperframes-catalog-index" && index.generatedAt === inventory?.checkedAt && index.counts?.registryItems === inventory?.itemCount && index.counts?.total === index.items?.length && index.items?.every(row => row.compatibility?.pinnedHyperFrames === inventory?.pinnedVersion)
    && index.counts?.integratedRegistryItems + index.counts?.genericCatalogItems === index.counts?.registryItems
    && index.items.filter(row => row.tier === "integrated" && row.type !== "example-port").length === index.counts?.integratedRegistryItems
    && index.items.filter(row => row.tier === "catalog").length === index.counts?.genericCatalogItems
    && index.items.filter(row => row.type === "example-port").length === index.counts?.integratedExamplePorts;
  return { fresh: fresh && indexFresh, lastCheckedAt, status: inventory?.status || "missing", indexFresh, indexCount: index?.counts?.total || 0, pendingReviewCount: Array.isArray(review.items) ? review.items.filter(row => row.status === "review-required").length : 0 };
}

/** Daily, read-only registry inventory comparison. It never installs or enables catalog items. */
export function checkHyperFramesRegistry({ root = process.cwd(), now = new Date(), policy, runHyperFrames } = {}) {
  const settings = policy?.domains?.hyperframesRegistry;
  if (!settings) throw new Error("maintenance_policy.json requires domains.hyperframesRegistry");
  if (settings.pinnedVersion !== PIN || settings.autoAdopt !== false) throw new Error("hyperframes-registry-watch: policy must pin 0.8.67 and disable auto-adoption");
  const installed = pinnedHyperFrames(root);
  const invoke = runHyperFrames || ((_root, args) => spawnSync(process.execPath, [installed.bin, ...args], { cwd: root, encoding: "utf8", timeout: 120000, maxBuffer: 32 * 1024 * 1024 }));
  const prior = lastInventory(root, settings.inventoryFile, settings.baselineInventoryFile);
  let live;
  try { live = parseCatalog(invoke(root, ["catalog", "--json"])); }
  catch (error) {
    if (!/registry-fetch-failed|network|timeout|ECONN|ENOTFOUND|socket/i.test(error.message)) throw error;
    const existing = json(path.join(root, settings.inventoryFile), {});
    const failure = { schemaVersion: 1, status: "deferred", deferredAt: now.toISOString(), nextEligibleAt: new Date(now.getTime() + 6 * 60 * 60 * 1000).toISOString(), reason: "hyperframes-registry-unavailable", diagnostic: redactSecretText(error.message, {root}).slice(0, 1500), pinnedVersion: installed.version };
    // Keep checkedAt bound to the last successful inventory/index pair. Advancing it on a
    // transport failure made inspectHyperFramesRegistryWatch see a stale index and immediately
    // retry, defeating the typed cooldown on every startup.
    atomic(path.join(root, settings.inventoryFile), { ...existing, ...failure, ...(existing.checkedAt ? { checkedAt: existing.checkedAt } : {}) });
    return { ...failure, discovered: 0 };
  }
  const priorIds = new Set(prior.items.map(identity));
  const liveIds = new Set(live.map(identity));
  const pending = json(path.join(root, settings.reviewFile), {});
  const reviewMap = new Map((Array.isArray(pending.items) ? pending.items : []).filter(row => row?.name).map(row => [identity(row), row]));
  const discovered = live.filter(item => !priorIds.has(identity(item))).map(item => ({ ...item, reviewId: `registry:${item.type}:${item.name}`, status: "review-required", firstSeenAt: now.toISOString(), sourceInventory: prior.source, pinnedVersion: installed.version, autoAdopted: false }));
  for (const row of discovered) if (!reviewMap.has(identity(row))) reviewMap.set(identity(row), row);
  const reviewItems = [...reviewMap.values()].map(row => ({ ...row, presentInCurrentRegistry: liveIds.has(identity(row)), autoAdopted: false })).sort((a, b) => identity(a).localeCompare(identity(b)));
  const inventory = {
    schemaVersion: 1,
    status: "current",
    checkedAt: now.toISOString(),
    nextEligibleAt: new Date(now.getTime() + Number(settings.maxAgeSeconds || 86400) * 1000).toISOString(),
    pinnedVersion: installed.version,
    source: "npx hyperframes catalog --json",
    sourceSha256: digest(JSON.stringify(live)),
    itemCount: live.length,
    items: live,
    priorInventory: prior.source,
    addedSincePrior: discovered.map(row => row.reviewId),
    removedSincePrior: prior.items.filter(row => !liveIds.has(identity(row))).map(row => identity(row)).sort(),
  };
  const baseline = json(path.join(root, settings.baselineInventoryFile), {});
  const adopted = json(path.join(root, settings.adoptedTreatmentsFile || "build/config/hyperframes_catalog_adopted.json"), {});
  const authoritativeRecords=[...baseline.records,...live.map(row=>{const source=baseline.records.find(item=>item?.name?.toLowerCase()===row.name.toLowerCase()&&item.sourceCollection==="HeyGen HyperFrames registry / CLI catalog")||{};return{...source,inventoryId:`registry:${row.name}`,sourceCollection:"HeyGen HyperFrames registry / CLI catalog",sourceRecordType:row.type,name:row.name,title:row.title,description:row.description,tags:row.tags||[],dimensions:row.dimensions||source.dimensions,durationSeconds:row.duration??source.durationSeconds,license:source.license||"Apache-2.0 (repository default; item metadata has no override; review bundled third-party assets separately)",licenseEvidence:source.licenseEvidence||"HyperFrames package declares Apache-2.0; no per-item license field",versionCompatibility:{pinnedHyperFrames:installed.version,...source.versionCompatibility,minimumCliVersion:source.versionCompatibility?.minimumCliVersion||"not declared in item metadata",compatibilityOn0_8_67:source.versionCompatibility?.compatibilityOn0_8_67||"not individually verified",compatibilityNote:source.versionCompatibility?.compatibilityNote||"Registry metadata does not prove compatibility; verify in an isolated fixture render."}}})];
  const index = buildHyperFramesCatalogIndex({registryItems:live,inventoryRecords:authoritativeRecords,pinnedVersion:installed.version,adopted,now});
  if (index.counts.registryItems !== inventory.itemCount || index.counts.integratedRegistryItems + index.counts.genericCatalogItems !== inventory.itemCount || index.counts.total !== index.items.length) throw new Error("hyperframes-catalog-index-invalid: index does not account for every pinned registry item and integrated port");
  atomic(path.join(root, settings.inventoryFile), inventory);
  atomic(path.join(root, settings.reviewFile), { schemaVersion: 1, status: reviewItems.some(row => row.status === "review-required") ? "review-required" : "clear", updatedAt: now.toISOString(), autoAdoption: false, items: reviewItems });
  atomic(path.join(root, settings.indexFile || "build/runtime/maintenance/hyperframes_catalog_index.json"), index);
  return { status: "current", checkedAt: inventory.checkedAt, discovered: discovered.length, removed: inventory.removedSincePrior.length, reviewFile: settings.reviewFile, inventoryFile: settings.inventoryFile, indexFile: settings.indexFile || "build/runtime/maintenance/hyperframes_catalog_index.json", indexCount:index.counts.total, itemCount: live.length };
}
