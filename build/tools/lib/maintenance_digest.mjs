// W744 item 2 (2026-10-25): the daily maintenance report was written every morning and read by nobody. Every non-info
// finding is now tied to exactly one deduplicated order (one per finding identity, kept until the finding clears), and every
// run ends with a digest of what is new, what cleared and which high findings still have no director order. The session
// start guard (plan/tools/director_guard.mjs maintenance) shows those, so a report nobody reads can no longer go unnoticed.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {renameWithRetry} from "./files.mjs";

const STATE_FILE = "build/runtime/maintenance/digest_state.json";
const DIGEST_FILE = "build/runtime/maintenance/digest.json";
const DIGEST_MD = "build/runtime/maintenance/digest.md";
const ORDER_PREFIX = "maintenance-";
const text = value => String(value ?? "").trim();
const norm = value => String(value || "").replaceAll("\\", "/");

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function writeAtomic(file, body) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, body, "utf8");
  renameWithRetry(tmp, file, {removeSourceOnFailure: true});
}

// Engine root keeps orders beside the director's (plan/orders/auto, git-excluded); a channel project has no plan tree.
export function maintenanceOrderDir(root) {
  return fs.existsSync(path.join(root, "plan", "tools")) ? "plan/orders/auto" : "build/runtime/repair_queue/maintenance";
}

// Update classes by blast radius (W744 rule): 1 agent guidance (auto-applied), 2 engine dependencies (prepared, shipped in
// the next batched release, never hot-swapped), 3 provider/model routes (degraded by the contract watch, judged by health).
export function findingClass(finding) {
  const type = text(finding?.type);
  if (/^(skills-|hyperframes-registry-)/.test(type)) return 1;
  if (/^auto-adopt-/.test(type)) return 2;
  if (/^(dependency-|npm-audit-)/.test(type)) return 2;
  if (/^provider-/.test(type)) return 3;
  // 2026-10-27: a YouTube policy finding printed the provider-contract steps (every unknown type fell through to class 3).
  if (/^youtube-policy-/.test(type)) return 4;
  return 5;
}

// Identity is the thing that is wrong, never its current numbers: hyperframes 0.8.195 -> 0.8.196 stays one order.
export function findingKey(finding) {
  const parts = [finding?.type, finding?.package, finding?.provider, finding?.task, finding?.model, finding?.check, finding?.tier, finding?.path]
    .map(text).filter(Boolean);
  return crypto.createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 12);
}

export function orderWorthy(finding) {
  return text(finding?.severity).toLowerCase() !== "info";
}

const CLASS_STEPS = {
  1: ["Agent guidance is auto-applied by daily maintenance (link-safe). A failure here means the refresh itself broke:",
    "read the skillsRefresh / hyperframesRegistry block in build/runtime/maintenance/daily_report.json and fix the cause."],
  2: ["Never hot-swap under a live episode. Prepare the upgrade on a fresh worktree, run the affected suites (and for the",
    "renderer a frame render regression with --gpu against the current renderer), then add the green candidate to the next",
    "batched release train (plan/tools/ship_release.sh)."],
  3: ["The provider contract watch already keeps preflight off a degraded route. Audit the adapter against the provider's",
    "current docs with a live probe and fix it; routing may reorder, never remove a provider. A provider that blocks API",
    "clients (no bypass) is recorded as provider-blocked in a director order."],
  4: ["Monetization compliance is release-blocking. Read the changed lines (diff.removed / diff.added text) in",
    "build/runtime/maintenance/youtube_policy_orders.json. Page boilerplate (tokens, locale, navigation) is a watcher defect: fix",
    "youtube_policy_watch.mjs normalization with a regression. A substantive policy change: update the compliance rows the order",
    "names (platform_compliance_policy.json, P12 checks) in a director order before the next release."],
  5: ["No class playbook for this finding type: read its source block in build/runtime/maintenance/daily_report.json, find the",
    "root cause, and open a director order that names this file."],
};

function orderBody({key, finding, firstSeen, relative}) {
  const cls = findingClass(finding);
  const facts = Object.entries(finding).filter(([name, value]) => name !== "message" && value !== null && value !== undefined && typeof value !== "object")
    .map(([name, value]) => `- ${name}: ${value}`);
  return [
    `# Maintenance finding ${key}: ${finding.type}`,
    "",
    `Opened by daily maintenance (W744) on ${firstSeen}. Kept until the finding clears; then removed and listed as resolved`,
    "in build/runtime/maintenance/digest.json. The session start guard lists high findings until a director order",
    `(plan/orders/W*/...md) names this file: ${relative}`,
    "",
    `Message: ${text(finding.message) || "see daily report"}`,
    "",
    ...facts,
    `- class: ${cls}`,
    "",
    "## What to do",
    "",
    ...CLASS_STEPS[cls],
    "",
  ].join("\n");
}

/**
 * Tie each non-info finding to one order, write the digest and the state for the next run. Pure filesystem; the caller
 * passes the finding list it already built.
 */
export function writeMaintenanceDigest({root, findings = [], now = new Date(), skillsRefresh = null} = {}) {
  const at = now.toISOString();
  const stateFile = path.join(root, STATE_FILE);
  const prior = readJson(stateFile, {})?.open || {};
  const dir = maintenanceOrderDir(root);
  const open = {}, added = [], resolved = [];
  for (const finding of findings.filter(orderWorthy)) {
    const key = findingKey(finding);
    if (open[key]) continue;
    const relative = `${dir}/${ORDER_PREFIX}${text(finding.type).replace(/[^A-Za-z0-9_-]+/g, "-")}-${key}.md`;
    const before = prior[key];
    const firstSeen = before?.firstSeen || at;
    const file = path.join(root, relative);
    // Written once, so the file's age is the finding's age (director_guard workitems flags unlinked orders after 24 h).
    if (!fs.existsSync(file)) writeAtomic(file, orderBody({key, finding, firstSeen, relative}));
    open[key] = {key, type: finding.type, severity: text(finding.severity) || "medium", class: findingClass(finding), firstSeen, lastSeen: at, orderPath: relative, message: text(finding.message), finding};
    if (!before) added.push(open[key]);
  }
  for (const [key, row] of Object.entries(prior)) {
    if (open[key]) continue;
    resolved.push({key, type: row.type, severity: row.severity, firstSeen: row.firstSeen, resolvedAt: at, orderPath: row.orderPath});
    const relative = norm(row.orderPath);
    // Only our own order files, inside our own order dir, are ever removed.
    if (relative.startsWith(`${dir}/${ORDER_PREFIX}`) && !relative.includes("..")) {
      const file = path.join(root, relative);
      try { if (fs.lstatSync(file).isFile()) fs.rmSync(file); } catch { /* already gone */ }
    }
  }
  const rows = Object.values(open);
  const digest = {
    schemaVersion: 1, kind: "maintenance-digest", checkedAt: at,
    counts: {open: rows.length, new: added.length, resolved: resolved.length, high: rows.filter(row => row.severity === "high").length},
    skillsRefresh: skillsRefresh ? {status: skillsRefresh.status} : null,
    new: added.map(({finding, ...row}) => row), resolved,
    high: rows.filter(row => row.severity === "high").map(({finding, ...row}) => row),
  };
  writeAtomic(stateFile, `${JSON.stringify({schemaVersion: 1, checkedAt: at, open}, null, 2)}\n`);
  writeAtomic(path.join(root, DIGEST_FILE), `${JSON.stringify(digest, null, 2)}\n`);
  const line = row => `- [${row.severity}] ${row.type}: ${row.message || ""} -> ${row.orderPath}`;
  writeAtomic(path.join(root, DIGEST_MD), [
    "# Maintenance digest", "", `- Checked: ${at}`, `- Open: ${digest.counts.open} (high ${digest.counts.high}), new ${digest.counts.new}, resolved ${digest.counts.resolved}`,
    ...(skillsRefresh ? [`- Skills: ${skillsRefresh.status}`] : []), "",
    ...(added.length ? ["## New since last run", "", ...added.map(line), ""] : []),
    ...(resolved.length ? ["## Resolved since last run", "", ...resolved.map(row => `- ${row.type} (${row.orderPath})`), ""] : []),
    ...(digest.high.length ? ["## Open high", "", ...digest.high.map(line), ""] : []),
  ].join("\n"));
  return digest;
}

/**
 * Session-start view: open high findings whose order no director order names yet, plus a stale digest (the daily task
 * stopped running). Returns attention lines; empty means nothing to show.
 */
export function maintenanceAttention(root, {now = Date.now(), staleMs = 48 * 60 * 60 * 1000} = {}) {
  const digest = readJson(path.join(root, DIGEST_FILE), null);
  if (!digest) return ["no maintenance digest yet: build/tools/maintenance_daily.mjs has not run on this engine since W744"];
  const lines = [];
  const age = now - Date.parse(digest.checkedAt || "");
  if (!Number.isFinite(age) || age > staleMs) lines.push(`maintenance digest is stale (${digest.checkedAt || "no date"}): the daily maintenance task is not running`);
  const orders = path.join(root, "plan", "orders"), linked = [];
  if (fs.existsSync(orders)) for (const entry of fs.readdirSync(orders, {withFileTypes: true})) {
    if (!entry.isDirectory() || entry.name === "auto") continue;
    const sub = path.join(orders, entry.name);
    for (const name of fs.readdirSync(sub)) if (name.endsWith(".md")) { try { linked.push(fs.readFileSync(path.join(sub, name), "utf8")); } catch { /* unreadable order */ } }
  }
  for (const row of digest.high || []) {
    if (linked.some(body => body.includes(row.orderPath))) continue;
    lines.push(`[high] ${row.type}${row.finding?.provider ? ` ${row.finding.provider}` : ""}: ${row.message} -> ${row.orderPath}`);
  }
  return lines;
}
