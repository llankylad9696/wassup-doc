// W611 (user 2026-10-15): "gather everything that needs to be shiped at once and then do one big fast ship". A ship is refused
// while dispatched lane work is still uncollected - a .worktrees/W<id> lane checkout holding uncommitted changes whose order has no
// plan/orders/W<id>/COLLECTED marker (the director writes it when the lane is integrated or abandoned, with the reason) - unless
// the operator states a live-blocker hotfix reason (production stopped and the fix cannot wait).
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";

export function laneCheckoutChanges(dir) {
  const status = spawnSync("git", ["-C", dir, "status", "--porcelain", "--untracked-files=no"], {encoding: "utf8", windowsHide: true});
  return status.status === 0 ? String(status.stdout || "").split(/\r?\n/).filter(Boolean).length : null;
}
export function uncollectedLanes(root, {changes = laneCheckoutChanges} = {}) {
  const base = path.join(root, ".worktrees"), lanes = [];
  if (!fs.existsSync(base)) return lanes;
  for (const name of fs.readdirSync(base).sort()) {
    const order = path.join(root, "plan", "orders", name);
    if (!/^W\d+[A-Z]?$/.test(name) || !fs.existsSync(order) || fs.existsSync(path.join(order, "COLLECTED"))) continue;
    const changed = changes(path.join(base, name));
    if (changed === null) lanes.push({lane: name, reason: "lane checkout state unreadable"});
    else if (changed) lanes.push({lane: name, reason: `${changed} uncommitted change(s)`});
  }
  return lanes;
}
const AUTO_ADOPT_PENDING = "build/runtime/auto_adopt/pending_release.json";
const AUTO_ADOPT_PENDING_MIRROR = "build/runtime/auto_adopt/pending_release_head.json";
const AUTO_ADOPT_MARKER_DIR = "build/runtime/auto_adopt";

function gitText(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], {encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 1024 * 1024});
  return result.status === 0 ? String(result.stdout || "").trim() : null;
}

function reportGateStatuses(root, pending) {
  const reportPath = String(pending?.reportPath || "");
  if (!reportPath || path.isAbsolute(reportPath) || path.win32.isAbsolute(reportPath)
    || reportPath.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..")) return null;
  const report = gitText(root, ["show", `${pending.branch}:${reportPath}`]);
  if (!report) return null;
  const gates = {};
  for (const line of report.split(/\r?\n/)) {
    const match = line.match(/^\s*-\s*([a-z][a-z0-9-]*):\s*(passed|not-required)(?:\s|$)/i);
    if (match) gates[match[1]] = {status: match[2]};
  }
  return gates;
}

function validGreenPending(pending, fallbackGates = null) {
  const gates = pending?.gates || fallbackGates;
  const required = ["audit", "fixture-render-regression", "affected-tests", "treatment-requalification"];
  return pending?.schemaVersion === 1 && pending.status === "pending-release"
    && /^auto\/adopt-\d{8}$/.test(String(pending.branch || ""))
    && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i.test(String(pending.baseHead || ""))
    && gates && typeof gates === "object" && !Array.isArray(gates)
    && required.every(name => ["passed", "not-required"].includes(gates[name]?.status))
    && Object.values(gates).every(row => row && ["passed", "not-required"].includes(row.status));
}

function readBranchPending(root, branch) {
  const value = gitText(root, ["show", `${branch}:${AUTO_ADOPT_PENDING}`]);
  if (!value) return null;
  try { return JSON.parse(value); } catch { return {malformed: true}; }
}

function collectedMarkerMatches(root, branch, branchHead) {
  const date = String(branch).slice("auto/adopt-".length);
  const file = path.join(root, AUTO_ADOPT_MARKER_DIR, `COLLECTED-${date}.json`);
  try {
    const marker = JSON.parse(fs.readFileSync(file, "utf8"));
    return marker?.status === "collected" && marker.branch === branch && marker.branchHead === branchHead;
  } catch { return false; }
}

/** Pending auto-adopt branches live outside the main checkout, so inspect their immutable branch records. */
export function uncollectedAutoAdopt(root) {
  const refs = gitText(root, ["for-each-ref", "--format=%(refname:short)", "refs/heads/auto/adopt-*"]);
  if (refs === null) return [{lane: "auto-adopt", reason: "cannot inspect auto-adopt branches"}];
  const pending = [];
  for (const branch of refs.split(/\r?\n/).filter(Boolean)) {
    const record = readBranchPending(root, branch);
    if (!record) continue;
    const branchHead = gitText(root, ["rev-parse", `refs/heads/${branch}`]);
    if (!branchHead) {
      pending.push({lane: `auto-adopt ${branch}`, reason: "pending branch head is unreadable"});
      continue;
    }
    if (collectedMarkerMatches(root, branch, branchHead)) continue;
    const rootRecord = (() => {
      try { return JSON.parse(fs.readFileSync(path.join(root, AUTO_ADOPT_PENDING_MIRROR), "utf8")); } catch { return null; }
    })();
    const recordValid = (validGreenPending(record) || validGreenPending(record, reportGateStatuses(root, record))) && record.branch === branch;
    const mirrorValid = !rootRecord || (rootRecord.branch === branch && rootRecord.head === branchHead
      && validGreenPending({...record, ...rootRecord}, reportGateStatuses(root, record)));
    pending.push({
      lane: `auto-adopt ${branch}`,
      reason: !recordValid ? "pending record is malformed or its gates are not green"
        : !mirrorValid ? "pending record head does not match the branch"
          : `green branch at ${branchHead} is pending collection`,
    });
  }
  // A runtime mirror without a branch is stale state; fail closed and name the requested branch.
  try {
    const mirror = JSON.parse(fs.readFileSync(path.join(root, AUTO_ADOPT_PENDING_MIRROR), "utf8"));
    if (!pending.some(row => row.lane === `auto-adopt ${mirror.branch}`)
      && !collectedMarkerMatches(root, mirror.branch, mirror.head)) {
      pending.push({lane: `auto-adopt ${String(mirror.branch || "unknown")}`, reason: "runtime pending record has no matching branch"});
    }
  } catch (error) {
    if (error?.code !== "ENOENT") pending.push({lane: "auto-adopt pending record", reason: "runtime pending record is malformed or unreadable"});
  }
  return pending;
}

export function releaseTrainDecision({lanes = [], autoAdopt = [], hotfixReason = ""}) {
  const uncollected = [...lanes, ...autoAdopt];
  if (!uncollected.length) return {ok: true, mode: "batched"};
  if (String(hotfixReason).trim().length >= 12) return {ok: true, mode: "hotfix", reason: String(hotfixReason).trim(), uncollected};
  return {ok: false, uncollected, message: `W611 release train: collect lane and auto-adopt work first (${uncollected.map(row => `${row.lane}: ${row.reason}`).join("; ")}), or set SHIP_HOTFIX_REASON to the live blocker`};
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = process.argv[2] || process.cwd();
  const decision = releaseTrainDecision({lanes: uncollectedLanes(root), autoAdopt: uncollectedAutoAdopt(root), hotfixReason: process.env.SHIP_HOTFIX_REASON || ""});
  console.log(JSON.stringify(decision));
  process.exit(decision.ok ? 0 : 3);
}
