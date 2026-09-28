import fs from "node:fs";
import path from "node:path";

const PACKET_RELATIVE = ".codex/control-packet.json";
const RUNTIME_RELATIVE = ".codex/control-packet.runtime.json";
const REVISION = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i;

export function readControlPacket(root = process.cwd()) {
  const base = path.resolve(root);
  const packet = JSON.parse(fs.readFileSync(path.join(base, PACKET_RELATIVE), "utf8"));
  const runtimePath = path.join(base, RUNTIME_RELATIVE);
  if (!fs.existsSync(runtimePath)) return packet;
  const runtime = JSON.parse(fs.readFileSync(runtimePath, "utf8"));
  if (runtime?.schemaVersion !== 1 || !REVISION.test(String(runtime.current_revision_sha || "")) || !REVISION.test(String(runtime.next_action?.exact_head || "")) || runtime.current_revision_sha !== runtime.next_action.exact_head || typeof runtime.updated_at !== "string" || !Number.isFinite(Date.parse(runtime.updated_at))) {
    throw new Error("control packet runtime sidecar is malformed; authority validation refuses to continue");
  }
  packet.current_revision_sha = runtime.current_revision_sha;
  packet.updated_at = runtime.updated_at;
  if (packet.next_action && typeof packet.next_action === "object") packet.next_action.exact_head = runtime.next_action.exact_head;
  return packet;
}

export const CONTROL_PACKET_PATH = PACKET_RELATIVE;
export const CONTROL_PACKET_RUNTIME_PATH = RUNTIME_RELATIVE;
