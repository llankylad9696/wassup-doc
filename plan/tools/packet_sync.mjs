#!/usr/bin/env node
// Keep HEAD-tracking identity in an ignored runtime sidecar. The tracked packet contains governance only.
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {CONTROL_PACKET_PATH, CONTROL_PACKET_RUNTIME_PATH} from "../../build/tools/lib/control_packet.mjs";

function git(root, args) {
  return execFileSync("git", ["-C", root, ...args], {encoding: "utf8", windowsHide: true}).trim();
}

function writeAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
}

export function syncPacketIdentity(root) {
  const base = path.resolve(root);
  const packetPath = path.join(base, CONTROL_PACKET_PATH);
  if (!fs.existsSync(packetPath)) return {updated: false, reason: "packet-missing"};
  const branch = git(base, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch !== (process.env.PACKET_SYNC_BRANCH || "codex/astra")) return {updated: false, reason: "not-engine-branch"};
  const head = git(base, ["rev-parse", "HEAD"]);
  const runtimePath = path.join(base, CONTROL_PACKET_RUNTIME_PATH);
  let current = null;
  try { current = JSON.parse(fs.readFileSync(runtimePath, "utf8")); } catch {}
  if (current?.schemaVersion === 1 && current.current_revision_sha === head && current.next_action?.exact_head === head && Number.isFinite(Date.parse(current.updated_at || ""))) return {updated: false, head};
  const runtime = {schemaVersion: 1, current_revision_sha: head, updated_at: new Date().toISOString(), next_action: {exact_head: head}};
  writeAtomic(runtimePath, runtime);
  if (!process.argv.includes("--quiet")) console.log(`control packet runtime identity -> ${head.slice(0, 7)}`);
  return {updated: true, head, runtimePath: CONTROL_PACKET_RUNTIME_PATH};
}

const thisFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === thisFile) {
  const rootIndex = process.argv.indexOf("--root");
  const root = rootIndex >= 0 ? path.resolve(process.argv[rootIndex + 1] || ".") : path.resolve(path.dirname(thisFile), "../..");
  syncPacketIdentity(root);
}
