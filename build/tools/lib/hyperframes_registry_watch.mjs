import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {renameWithRetry} from "./files.mjs";
import {redactSecretText} from "./secret_redaction.mjs";
import { HYPERFRAMES_VERSION } from "./hyperframes_version.mjs";

const PIN = HYPERFRAMES_VERSION;
const json = (file, fallback = null) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const atomic = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" }); renameWithRetry(tmp, file, {removeSourceOnFailure: true}); };
const identity = item => `${String(item.type || item.sourceRecordType || "").replace(/^hyperframes:/,"" ).toLowerCase()}:${String(item.name || "").toLowerCase()}`;
const catalogIdentityHash = item => digest(JSON.stringify({name:String(item.name||""),type:String(item.type||item.sourceRecordType||"").replace(/^hyperframes:/,"" ).toLowerCase(),title:String(item.title||item.name||""),description:String(item.description||""),tags:Array.isArray(item.tags)?item.tags.map(String):[],dimensions:item.dimensions||null,duration:item.duration??item.durationSeconds??null}));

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
  return items.map(row => ({
    name: String(row.name), type: String(row.type).toLowerCase(), title: String(row.title || row.name),
    description: String(row.description || ""), tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    ...(row.dimensions && typeof row.dimensions === "object" ? { dimensions: row.dimensions } : {}),
    ...(row.duration !== undefined ? { duration: row.duration } : row.durationSeconds !== undefined ? { durationSeconds: row.durationSeconds } : {}),
  })).sort((a, b) => identity(a).localeCompare(identity(b)));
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
  const intake = json(path.join(root, settings.intakeFile || "build/qualification/catalog_items/intake.json"), {});
  const indexRelative = settings.indexFile || "build/config/hyperframes_catalog_index.json";
  const index = json(path.join(root, indexRelative), {});
  const indexItems=Array.isArray(index?.items)?index.items:[];
  const indexFresh = index?.kind === "hyperframes-catalog-index" && index.counts?.registryItems === inventory?.itemCount && index.counts?.total === indexItems.length && indexItems.filter(row=>row.type!=="example-port").length===inventory?.itemCount && Array.isArray(inventory?.items) && inventory.items.every(row=>indexItems.some(item=>item.id===row.name&&item.registryIdentityHash===catalogIdentityHash(row)))
    && indexItems.every(row => row.compatibility?.pinnedHyperFrames === inventory?.pinnedVersion)
    && index.counts?.integratedRegistryItems + index.counts?.genericCatalogItems === index.counts?.registryItems
    && indexItems.filter(row => row.tier === "integrated" && row.type !== "example-port").length === index.counts?.integratedRegistryItems
    && indexItems.filter(row => row.tier === "catalog").length === index.counts?.genericCatalogItems
    && indexItems.filter(row => row.type === "example-port").length === index.counts?.integratedExamplePorts;
  const pendingIntakeCount=Array.isArray(intake.items)?intake.items.filter(row=>row.status==="pending").length:0;
  return { fresh: fresh && indexFresh, lastCheckedAt, status: inventory?.status || "missing", indexFresh, indexCount: index?.counts?.total || 0, pendingIntakeCount, pendingReviewCount:pendingIntakeCount };
}

/** Daily registry inventory comparison. Differences are handed to the isolated auto-adopt gate. */
export function checkHyperFramesRegistry({ root = process.cwd(), now = new Date(), policy, runHyperFrames, persistCatalogIntake = true } = {}) {
  const settings = policy?.domains?.hyperframesRegistry;
  if (!settings) throw new Error("maintenance_policy.json requires domains.hyperframesRegistry");
  // The W760 version module and package.json are the source of truth. Honor an old optional
  // pin only as a mismatch detector while older callers/tests migrate to the new policy shape.
  if (settings.pinnedVersion && settings.pinnedVersion !== PIN) throw new Error(`hyperframes-registry-watch: configured legacy pin must match pin ${PIN}`);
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
  const priorMap = new Map(prior.items.map(row=>[identity(row),row]));
  const liveIds = new Set(live.map(identity));
  const intakeFile=settings.intakeFile||"build/qualification/catalog_items/intake.json";
  const existingIntake=json(path.join(root,intakeFile),{});
  const intakeMap=new Map((Array.isArray(existingIntake.items)?existingIntake.items:[]).filter(row=>row?.name).map(row=>[identity(row),row]));
  const discovered=live.filter(item=>!priorMap.has(identity(item))||catalogIdentityHash(priorMap.get(identity(item)))!==catalogIdentityHash(item)).map(item=>{
    const previous=priorMap.get(identity(item));
    return{...item,intakeId:`registry:${item.type}:${item.name}`,status:"pending",changeKind:previous?"changed":"new",firstSeenAt:intakeMap.get(identity(item))?.firstSeenAt||now.toISOString(),sourceInventory:prior.source,pinnedVersion:installed.version,registryIdentityHash:catalogIdentityHash(item)};
  });
  for(const row of discovered)intakeMap.set(identity(row),{...intakeMap.get(identity(row)),...row,status:"pending",autoAdoption:"gated"});
  const removed=prior.items.filter(row=>!liveIds.has(identity(row)));
  for(const row of persistCatalogIntake ? removed : []){
    const recordFile=path.join(root,"build/qualification/catalog_items",`${row.name}.json`);
    const record=json(recordFile);
    if(record){
      const stale={...record,status:"STALE",staleAt:now.toISOString(),staleReason:"registry-item-removed",previousStatus:record.status};
      atomic(recordFile,stale);
    }
    const entry=intakeMap.get(identity(row));if(entry)intakeMap.set(identity(row),{...entry,status:"stale",staleAt:now.toISOString(),staleReason:"registry-item-removed"});
  }
  const intakeItems=[...intakeMap.values()].sort((a,b)=>identity(a).localeCompare(identity(b)));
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
    addedSincePrior: discovered.filter(row=>row.changeKind==="new").map(row => row.intakeId),
    changedSincePrior: discovered.filter(row=>row.changeKind==="changed").map(row=>row.intakeId),
    removedSincePrior: removed.map(row => identity(row)).sort(),
  };
  atomic(path.join(root, settings.inventoryFile), inventory);
  if(persistCatalogIntake)atomic(path.join(root,intakeFile),{schemaVersion:1,status:intakeItems.some(row=>row.status==="pending")?"pending":"clear",updatedAt:now.toISOString(),source:"pinned hyperframes catalog",autoAdoption:"gated",items:intakeItems});
  const changedItems=discovered.map(row=>({...row}));
  const removedItems=removed.map(row=>({...row,intakeId:`registry:${String(row.type||row.sourceRecordType||"").replace(/^hyperframes:/,"")}:${row.name}`,changeKind:"removed",status:"stale"}));
  return { status: "current", checkedAt: inventory.checkedAt, discovered: discovered.filter(row=>row.changeKind==="new").length, changed:discovered.filter(row=>row.changeKind==="changed").length, removed: inventory.removedSincePrior.length, changes:changedItems, removedItems, intakeFile, inventoryFile: settings.inventoryFile, indexFile: settings.indexFile || "build/config/hyperframes_catalog_index.json", indexCount:live.length, itemCount: live.length };
}
