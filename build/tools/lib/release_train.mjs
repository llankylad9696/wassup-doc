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
export function releaseTrainDecision({lanes, hotfixReason = ""}) {
  if (!lanes.length) return {ok: true, mode: "batched"};
  if (String(hotfixReason).trim().length >= 12) return {ok: true, mode: "hotfix", reason: String(hotfixReason).trim(), uncollected: lanes};
  return {ok: false, uncollected: lanes, message: `W611 release train: collect lane work first (${lanes.map(row => `${row.lane}: ${row.reason}`).join("; ")}), or set SHIP_HOTFIX_REASON to the live blocker`};
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const decision = releaseTrainDecision({lanes: uncollectedLanes(process.argv[2] || process.cwd()), hotfixReason: process.env.SHIP_HOTFIX_REASON || ""});
  console.log(JSON.stringify(decision));
  process.exit(decision.ok ? 0 : 3);
}
