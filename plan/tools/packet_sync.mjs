#!/usr/bin/env node
// Keep .codex/control-packet.json's identity equal to the live HEAD (AGENTS.md §2 requires
// current_revision_sha === git rev-parse HEAD before any execution). A committed packet can never
// name the commit that contains it, so the director keeps the packet's identity current in the
// working tree: this runs from the git post-commit hook (plan/tools/install_hooks.sh) and on demand.
// Identity only — work orders, decisions and evidence are never touched here.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const file = path.join(root, ".codex", "control-packet.json");
if (!fs.existsSync(file)) process.exit(0);
// Only the engine checkout (branch codex/astra) carries the live control packet; channel projects and
// isolated worktrees share these git hooks but must not get a dirty packet (channel_sync needs a clean tree).
const branch = execFileSync("git", ["-C", root, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim();
if (branch !== (process.env.PACKET_SYNC_BRANCH || "codex/astra")) process.exit(0);
const head = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const packet = JSON.parse(fs.readFileSync(file, "utf8"));
if (packet.current_revision_sha === head) process.exit(0);
packet.current_revision_sha = head;
packet.updated_at = new Date().toISOString();
if (packet.next_action && typeof packet.next_action === "object") packet.next_action.exact_head = head;
const tmp = `${file}.${process.pid}.tmp`;
fs.writeFileSync(tmp, `${JSON.stringify(packet, null, 2)}\n`);
fs.renameSync(tmp, file);
if (!process.argv.includes("--quiet")) console.log(`control packet identity -> ${head.slice(0, 7)}`);
