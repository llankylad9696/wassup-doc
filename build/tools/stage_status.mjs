#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {readStageJournal} from "./lib/stage_journal.mjs";
const root=process.cwd(),journal=readStageJournal(root),status=path.join(root,"build","STAGE_STATUS.md");

// 2026-07-18: print AGENTS.md's gate-pinned state at the top of every `npm run resume`, since
// that command is the mandated first read of every session (Claude and Codex). verifyGateIntegrity
// already hard-blocks any gated command on drift, but a session can read a stale/edited AGENTS.md
// into context long before it runs a gated tool -- this makes the current pinned hash and who/when
// approved it impossible to miss at session start, closing that gap without adding new enforcement.
const manifestPath = path.join(root, "build", "gate_manifest.json");
if (fs.existsSync(manifestPath)) {
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const agentsPath = path.join(root, "AGENTS.md");
    const liveHash = fs.existsSync(agentsPath) ? crypto.createHash("sha256").update(fs.readFileSync(agentsPath)).digest("hex") : null;
    const pinnedHash = manifest.files?.["AGENTS.md"] ?? null;
    const drifted = liveHash !== pinnedHash;
    console.log(`AGENTS.md gate pin: ${drifted ? "DRIFTED -- gated commands will refuse until user reapproval" : "clean"} (pinned ${manifest.pinnedAt} by ${manifest.pinnedBy}, hash ${String(pinnedHash).slice(0, 12)})`);
  } catch (err) { console.error(`AGENTS.md gate pin: unreadable gate_manifest.json (${err.message}) -- gate_integrity.mjs will report this loudly on the next gated command`); }
} else {
  console.log("AGENTS.md gate pin: no build/gate_manifest.json yet (production mode not declared) -- nothing pinned to check for drift.");
}

if (fs.existsSync(status)) process.stdout.write(fs.readFileSync(status,"utf8"));
else console.log(JSON.stringify(journal,null,2));
