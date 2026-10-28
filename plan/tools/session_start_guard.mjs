#!/usr/bin/env node
// SessionStart hook (user rule W541, 2026-10-13): every Claude account opening this project sees, before it works,
// which director-memory rules lack a rule_registry pointer and whether the handoff UPDATE is stale. Never blocks.
import {spawnSync} from "node:child_process";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const slug = root.replace(/[:\\/ ]/g, "-");
const memory = path.join(os.homedir(), ".claude", "projects", slug, "memory");
const run = args => {
  const result = spawnSync(process.execPath, [path.join(root, "plan/tools/director_guard.mjs"), ...args], {cwd: root, encoding: "utf8", shell: false, timeout: 20000, windowsHide: true});
  const text = `${result.stdout || ""}${result.stderr || ""}`.trim();
  return {ok: result.status === 0, text: text || (result.error ? String(result.error.message) : "")};
};
// W744: maintenance runs from the episode run; its open high findings reach every account here, not a report nobody reads.
const checks = [["memory", run(["memory", memory])], ["handoff", run(["handoff"])], ["maintenance", run(["maintenance"])]];
const lines = checks.map(([name, r]) => r.ok ? `director_guard ${name}: OK` : `director_guard ${name}: ATTENTION\n${r.text.split(/\r?\n/).slice(0, 15).join("\n")}`);
// User 2026-10-28: the critical path must survive compaction and account switches; this hook runs on startup, resume and compact.
const cp = spawnSync(process.execPath, [path.join(root, "plan/tools/critical_path.mjs")], {cwd: root, encoding: "utf8", shell: false, timeout: 20000, windowsHide: true});
const cpText = `${cp.stdout || ""}${cp.stderr || ""}`.trim() || "critical path: no output (plan/tools/critical_path.mjs)";
const context = [cpText, "Hard rules live in build/config/rule_registry.json + DECISIONS.md (W541); memory is only a pointer.", ...lines].join("\n");
process.stdout.write(JSON.stringify({hookSpecificOutput: {hookEventName: "SessionStart", additionalContext: context}}));
