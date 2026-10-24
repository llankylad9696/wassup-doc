import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {readReuseLedger} from "./reuse_ledger.mjs";

export const REUSE_AUDIT_CLASSES = Object.freeze(["CHANGED_DECLARED_INPUT", "FAILED_PREVIOUSLY", "NO_PRIOR_PASS", "DECLARED_NON_REUSABLE", "OVERBROAD_IDENTITY", "UNTRACEABLE", "UNDECLARED_PATH"]);
// Declared non-reusable outcomes (closed table, W541). P04 reuses inside the stage through checkpointed provider pages and P13
// performs the purge/close side effect (P_NON_REUSABLE_STAGES in p_stage_runtime.mjs); neither is a reuse defect.
export const DECLARED_NON_REUSABLE_REASONS = Object.freeze(new Set(["non-reusable-stage", "p04-results-expired", "p04-deferred-work", "p04-frontier-unfinished"]));
export const REUSE_AUDIT_DEFECTS = new Set(["OVERBROAD_IDENTITY", "UNTRACEABLE", "UNDECLARED_PATH"]);
const PASS = new Set(["hit", "ran"]);
const safe = value => String(value || "unknown").replace(/[^a-zA-Z0-9_./:@,-]/g, "_").slice(0, 240);
const result = (classification, component) => ({classification, component: safe(component), defect: REUSE_AUDIT_DEFECTS.has(classification)});

// The order of these branches is deliberate: an incomplete trace cannot prove a changed input.
// Unknown reasons never become an unexplained success.
export function classifyReuseAudit({outcome = "ran", reason = null, previous = null, changedComponents = [], declaredReadSet = [], traceComplete = true, traceReason = null} = {}) {
  if (!REUSE_AUDIT_CLASSES.length || !["ran", "miss", "refused"].includes(outcome)) return result("UNDECLARED_PATH", reason || outcome);
  if (DECLARED_NON_REUSABLE_REASONS.has(reason)) return result("DECLARED_NON_REUSABLE", reason);
  if (!traceComplete || String(reason || "").startsWith("trace-incomplete:")) return result("UNTRACEABLE", traceReason || String(reason || "").slice("trace-incomplete:".length) || "trace-incomplete");
  if (reason === "retry-after-failure" || reason === "receipt-gate-failed" || reason === "receipt-gate-error" || previous?.outcome === "miss" || previous?.outcome === "refused") return result("FAILED_PREVIOUSLY", reason || "previous-failure");
  if (reason === "no-prior-pass" || reason === "receipt-missing" || (!previous && !changedComponents.length && !reason)) return result("NO_PRIOR_PASS", reason || "first-run");
  const changed = [...new Set(changedComponents.length ? changedComponents : String(reason || "").split(",").filter(part => part.startsWith("identity-changed:")).map(part => part.slice("identity-changed:".length)))];
  if (changed.length) {
    const reads = new Set(declaredReadSet);
    const excess = changed.find(component => !reads.has(component));
    return excess ? result("OVERBROAD_IDENTITY", excess) : result("CHANGED_DECLARED_INPUT", changed.join(","));
  }
  return result("UNDECLARED_PATH", reason || "unchanged-identity-cache-miss");
}

export function stageDeclaredReadSet({root, episode, stageId, receipt, identity} = {}) {
  let trace = null;
  try { trace = JSON.parse(fs.readFileSync(path.join(root, "build/runtime/pipeline", episode, "code_identity", `${stageId}.json`), "utf8")); } catch {}
  const code = Object.keys(identity?.components?.stageCodeReadSet || {});
  const recorded = Object.keys(receipt?.inputHashes || {});
  // The receipt's frozen input inventory is broader than the stage's actual reads.
  // A complete code trace is authoritative when it exists. Without one, allow
  // recorded non-gate inputs while refusing to bless the whole gate manifest.
  const reads = trace?.complete ? [...trace.reads || [], ...trace.lists || [], ...trace.trees || []] : recorded.filter(name => !/gate_manifest\.json$/i.test(name));
  return {reads: [...new Set([...code, ...reads, "stageCodeReadSet", "upstreamArtifactContent", "outputContent", "p00Binding"])], traceComplete: trace ? trace.complete === true : true, traceReason: trace?.unsafeReasons?.join(",") || "stage-code-trace-incomplete"};
}

export function changedStageInputs(previousReceipt, currentReceipt) {
  const old = previousReceipt?.inputHashes || {}, now = currentReceipt?.inputHashes || {};
  return [...new Set([...Object.keys(old), ...Object.keys(now)])].filter(key => old[key] !== now[key]).sort();
}

export function stageReuseAuditPath(root, episode) { return path.join(root, "build/runtime/pipeline", episode, "reuse_audit.jsonl"); }
export function readStageReuseAudits({root, episode, stageId, since = null} = {}) {
  let text = ""; try { text = fs.readFileSync(stageReuseAuditPath(root, episode), "utf8"); } catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const sinceMs = since ? Date.parse(since) : null;
  return text.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)).filter(row => row.stageId === stageId && (sinceMs === null || Date.parse(row.at) >= sinceMs));
}
// Every audit is persisted (defect or not) so the stage wall-clock review can set REUSE_DEFECT for the run it reviews.
export function queueStageReuseDefect({root, episode, stageId, audit} = {}) {
  if (!audit?.classification) throw new Error("reuse audit result is missing its classification");
  const auditFile = stageReuseAuditPath(root, episode); fs.mkdirSync(path.dirname(auditFile), {recursive: true});
  fs.appendFileSync(auditFile, `${JSON.stringify({at: new Date().toISOString(), stageId, classification: audit.classification, component: audit.component, defect: audit.defect === true})}\n`);
  if (!audit.defect) return null;
  const base = fs.existsSync(path.join(root, "plan", "tools")) ? "plan/orders/auto" : "build/runtime/repair_queue/stage_wallclock";
  const key = crypto.createHash("sha256").update(`${stageId}:${audit.classification}:${audit.component}`).digest("hex").slice(0, 16);
  const relative = `${base}/stage-wallclock-${stageId}-reuse-${key}.json`;
  const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify({schemaVersion: 1, kind: "stage-speed-up", episode, stage: stageId, hotspot: audit.component, verdict: "REUSE_DEFECT", classification: audit.classification, workItemPath: relative}, null, 2)}\n`);
  return relative;
}

export function auditPreshipExecutions({log, ledgerPath = null, executedCount = null} = {}) {
  const ledger = ledgerPath ? readReuseLedger({ledgerPath}) : [];
  const byTest = new Map();
  for (const row of ledger) if (row.step === "selected-test") { const list = byTest.get(row.unitId) || []; list.push(row); byTest.set(row.unitId, list); }
  const audits = [];
  for (const match of String(log || "").matchAll(/^RERUN_REASON ([^\s]+) ([^\r\n]+)/gm)) {
    const [, test, reason] = match, entries = byTest.get(test) || [];
    const last = entries.at(-1), previous = entries.length > 1 ? entries.at(-2) : null;
    const changed = reason.split(",").filter(part => part.startsWith("identity-changed:")).map(part => part.slice("identity-changed:".length));
    // sourceClosure is the traced file closure; harness is a coarse envelope and
    // cannot establish which file changed. It is only acceptable with sourceClosure.
    const declared = changed.includes("sourceClosure") ? ["sourceClosure", "harness", "lockfile", "command", "runtime", "allowedEnvironment"] : ["sourceClosure", "lockfile", "command", "runtime", "allowedEnvironment"];
    const audit = classifyReuseAudit({outcome: last?.outcome === "miss" ? "miss" : "ran", reason, previous: previous || (entries.length ? {outcome: "ran"} : null), changedComponents: changed, declaredReadSet: declared});
    audits.push({test, reason, ...audit});
  }
  if (Number.isSafeInteger(executedCount) && executedCount > audits.length) for (let index = audits.length; index < executedCount; index++) audits.push({test: `unlogged-execution-${index + 1}`, reason: "missing-rerun-reason", ...result("UNDECLARED_PATH", "missing-rerun-reason")});
  return {executed: audits.length, explained: audits.filter(row => !row.defect).length, defects: audits.filter(row => row.defect).length, audits};
}

export function auditStageLedger({ledgerPath} = {}) {
  const rows = readReuseLedger({ledgerPath}), last = new Map(), audits = [];
  for (const row of rows) {
    if (row.step !== "p-stage-receipt") continue;
    const previous = last.get(row.unitId) || null; last.set(row.unitId, row);
    if (row.outcome !== "miss" && row.outcome !== "ran") continue;
    const changed = previous ? [...new Set([...Object.keys(previous.componentDigests), ...Object.keys(row.componentDigests)])].filter(key => previous.componentDigests[key] !== row.componentDigests[key]) : [];
    // Historical ledgers have only aggregate component digests. A configReadSet
    // change cannot be attributed to a consumed file, so report the overbroad binding.
    const declared = ["stageCodeReadSet", "upstreamArtifactContent", "outputContent", "p00Binding"];
    const audit = classifyReuseAudit({outcome: row.outcome, reason: row.missReason, previous: previous ? {outcome: "ran"} : null, changedComponents: changed, declaredReadSet: declared});
    audits.push({stage: row.unitId, ...audit});
  }
  return audits;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), flag = name => args[args.indexOf(name) + 1];
  const ship = auditPreshipExecutions({log: fs.readFileSync(flag("--preship-log"), "utf8")});
  const stages = auditStageLedger({ledgerPath: path.resolve(flag("--stage-ledger"))});
  const latestStages = [...new Map(stages.map(row => [row.stage, row])).values()];
  const counts = rows => Object.fromEntries(REUSE_AUDIT_CLASSES.map(name => [name, rows.filter(row => row.classification === name).length]));
  console.log(JSON.stringify({ship: {executed: ship.executed, counts: counts(ship.audits)}, stages: {events: stages.length, counts: counts(latestStages), latest: latestStages}}, null, 2));
}
