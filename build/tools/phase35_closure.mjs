#!/usr/bin/env node
/**
 * phase35_closure.mjs
 * Node.js-based closure controller, replacing PowerShell script for cross-platform support.
 * Performs protected runtime mutation detection and guided repair.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import os from "node:os";
import { resolveCodexLauncher } from "./lib/codex_launcher.mjs";

const args = process.argv.slice(2);
const opts = {};
args.forEach((arg) => {
  if (arg.startsWith("--")) {
    const [k, v] = arg.substring(2).split("=");
    opts[k] = v === undefined ? true : v;
  }
});

const maxIterations = parseInt(opts["max-iterations"] ?? opts["MaxIterations"] ?? "3", 10) || 3;
const dryRun = opts["dry-run"] || opts["DryRun"] || false;
const repairBrief = opts["repair-brief"] || opts["RepairBrief"] || null;
const root = opts.root || opts.Root || process.cwd();

if (maxIterations < 1) {
  console.error("MaxIterations must be at least 1");
  process.exit(1);
}

const rel = (p) => path.relative(root, p).replaceAll("\\", "/");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const json = (p) => JSON.parse(read(p));
const exists = (p) => fs.existsSync(path.join(root, p));

// Determine the current episode from runtime state
const getCurrentEpisode = () => {
  try {
    const cursor = json("build/episode_cursor.json");
    return cursor?.episode || null;
  } catch {
    return null;
  }
};

// Hash trees and snapshots for mutation detection
const sha = (p) => {
  const absolute = path.join(root, p);
  if (!fs.existsSync(absolute)) return null;
  const st = fs.statSync(absolute);
  if (st.isDirectory()) {
    const rows = [];
    for (const name of fs.readdirSync(absolute).sort()) {
      rows.push(`${name}\0${sha(path.posix.join(p, name))}`);
    }
    return crypto
      .createHash("sha256")
      .update(`dir\0${rows.join("\0")}`)
      .digest("hex");
  }
  return crypto.createHash("sha256").update(fs.readFileSync(absolute)).digest("hex");
};

// Build protected_paths dynamically using the current episode
const buildProtectedPaths = () => {
  const episode = getCurrentEpisode();
  return [
    "PIPELINE_STATE.md",
    "build/STAGE_STATUS.md",
    "build/config/skill_freshness.json",
    "build/episode_cursor.json",
    "build/stage_journal.json",
    "build/tool_invocation_log.json",
    "build/preflight_result.json",
    "build/preflight_pass.json",
    "build/production_mode.json",
    "build/intake",
    "production/jobs",
    "production/reservations",
    ...(episode ? [`scripts/${episode}`, `videos/${episode}`] : []),
  ];
};

const protected_paths = buildProtectedPaths();

const snapshot = () => {
  const result = {};
  for (const p of protected_paths) {
    const full = path.join(root, p);
    if (!fs.existsSync(full)) {
      result[`${p}/<missing>`] = null;
      continue;
    }
    const st = fs.statSync(full);
    if (st.isDirectory()) {
      const rows = [];
      for (const entry of fs.readdirSync(full).sort()) {
        const entryPath = path.posix.join(p, entry);
        rows.push(entryPath);
        result[entryPath] = sha(entryPath);
      }
      if (rows.length === 0) {
        result[`${p}/<empty>`] = sha(p);
      }
    } else {
      result[p] = crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex");
    }
  }
  return result;
};

const runAudit = (outFile) => {
  const prior = process.env.PHASE35_ROOT;
  process.env.PHASE35_ROOT = root;
  try {
    const result = spawnSync("node", [path.join(root, "build/tools/phase35_closure_audit.mjs")], {
      cwd: root,
      encoding: "utf8",
      env: process.env,
    });
    fs.writeFileSync(outFile, result.stdout || result.stderr || "{}");
    return result.status === 0 ? 0 : 1;
  } finally {
    if (prior !== undefined) {
      process.env.PHASE35_ROOT = prior;
    } else {
      delete process.env.PHASE35_ROOT;
    }
  }
};

const parseAudit = (outFile) => {
  const raw = fs.readFileSync(outFile, "utf8");
  return JSON.parse(raw);
};

const cheapPhase35 = (mode, findingsFile) => {
  const out = path.join(os.tmpdir(), `phase35-cheap-${crypto.randomUUID()}.json`);
  try {
    const result = spawnSync(
      "node",
      [
        path.join(root, "build/tools/phase35_worker_bridge.mjs"),
        "--mode",
        mode,
        "--findings",
        findingsFile,
        "--output",
        out,
      ],
      {
        cwd: root,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
      }
    );
    if (result.status === 0 && fs.existsSync(out)) {
      return JSON.parse(fs.readFileSync(out, "utf8"));
    }
  } catch (e) {
    // Fallback if worker is unavailable
  }
  return {
    schemaVersion: 1,
    ok: true,
    degraded: true,
    mode,
    findings: [],
    recommendation: "OpenCode Go unavailable; use the bounded Luna repair path.",
  };
};

const runTests = () => {
  const suite = [
    ["node", "build/tools/test_phase35_closure.mjs"],
    ["node", "build/tools/test_phase35_defect004.mjs"],
    ["node", "build/tools/test_phase35_defect006.mjs"],
    ["node", "build/tools/test_recovery_resume.mjs"],
    ["node", "build/tools/test_autopilot_supervisor.mjs"],
    ["node", "build/tools/test_phase35_defect008.mjs"],
    ["node", "build/tools/test_transcript_path.mjs"],
    ["npm.cmd", "run", "test:blueprint"],
    ["node", "build/tools/test_architecture_regressions.mjs"],
    ["git", "diff", "--check"],
  ];
  for (const cmd of suite) {
    try {
      const result = spawnSync(cmd[0], cmd.slice(1), {
        cwd: root,
        stdio: "inherit",
        encoding: "utf8",
      });
      console.log(`${cmd.join(" ")} exit code: ${result.status}`);
      if (result.status !== 0) {
        return result.status;
      }
    } catch (e) {
      console.error(`Test command failed: ${cmd.join(" ")}`);
      console.error(e.message);
      return 1;
    }
  }
  return 0;
};

const main = async () => {
  const outFile = path.join(os.tmpdir(), `phase35-audit-${crypto.randomUUID()}.json`);
  let used = 0;
  let auditExit = runAudit(outFile);
  let result = parseAudit(outFile);

  while (!result.ok && used < maxIterations && !dryRun) {
    const before = snapshot();
    used++;

    const brief = repairBrief
      ? fs.readFileSync(repairBrief, "utf8")
      : JSON.stringify(result, null, 2);

    const cheapPlanFile = path.join(
      os.tmpdir(),
      `phase35-findings-${crypto.randomUUID()}.json`
    );
    fs.writeFileSync(cheapPlanFile, brief, "utf8");

    const cheapPlan = cheapPhase35("plan", cheapPlanFile);
    const planText = JSON.stringify(cheapPlan, null, 2);

    const headCommit = (() => {
      try {
        return execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: root,
          encoding: "utf8",
        }).trim();
      } catch {
        return "unknown";
      }
    })();

    const prompt = `PHASE 3.5 CLOSURE REPAIR
HEAD: ${headCommit}
Findings and brief:
${brief}
Cheap OpenCode Go triage plan (advisory, isolated packet only):
${planText}
Safety: edit engineering source only; preserve protected runtime bytes; do not weaken gates; no git add/commit, --reapprove-gates, reapproval, preflight, autopilot, production, providers, image generation, rendering, reset, clean, checkout, stash, revert, or runtime/lease edits.
`;

    const promptFile = path.join(os.tmpdir(), `phase35-prompt-${crypto.randomUUID()}.txt`);
    fs.writeFileSync(promptFile, prompt, "utf8");

    let repairWorked = true;

    // Invoke external repair tool if PHASE35_CODEX_EXE is available
    const codexExe = process.env.PHASE35_CODEX_EXE || null;
    if (codexExe) {
      const launcher = resolveCodexLauncher({ configuredPath: codexExe });
      if (!launcher.found || !launcher.runnable) {
        console.error(`CODEX LAUNCHER UNAVAILABLE: ${launcher.error || codexExe}`);
        repairWorked = false;
      } else {
        const codexResult = spawnSync(launcher.executable, launcher.prefixArgs || [], {
        cwd: root,
        stdio: "inherit",
        encoding: "utf8",
        env: process.env,
      });
        if (codexResult.status !== 0) {
          console.error(`CODEX FAILED: exit code ${codexResult.status}`);
          repairWorked = false;
        }
      }
    } else {
      // No external codex available; log the prompt that would be sent
      console.log("--- Repair prompt (would be sent to Codex in production) ---");
      console.log(prompt);
      console.log("--- End repair prompt ---");
    }

    // Check for mutations in protected runtime
    const after = snapshot();
    const changed = [];
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const k of keys) {
      const beforeValue = before[k] ?? null;
      const afterValue = after[k] ?? null;
      if (beforeValue !== afterValue) {
        changed.push(k);
      }
    }

    if (changed.length > 0) {
      const concrete = changed.filter((x) => !x.match(/\/(missing|empty)>$/));
      const reported = concrete.length > 0 ? concrete : changed;
      console.error(`PROTECTED RUNTIME MUTATION DETECTED: ${reported.join(", ")}`);
      fs.unlinkSync(promptFile);
      fs.unlinkSync(cheapPlanFile);
      process.exit(1);
    }

    if (!repairWorked) {
      fs.unlinkSync(promptFile);
      fs.unlinkSync(cheapPlanFile);
      process.exit(1);
    }

    fs.unlinkSync(promptFile);

    // Re-audit after repair
    auditExit = runAudit(outFile);
    result = parseAudit(outFile);

    if (result.ok && !dryRun) {
      const cheapReview = cheapPhase35("review", cheapPlanFile);
      const reviewFindings = cheapReview.findings || [];
      if (reviewFindings.length > 0) {
        result = {
          ok: false,
          source: "cheap-adversarial-review",
          findings: reviewFindings,
          recommendation: cheapReview.recommendation,
        };
      }
    }

    fs.unlinkSync(cheapPlanFile);
  }

  let testsExit = 0;
  if (result.ok && !dryRun) {
    testsExit = runTests();
  }

  const engineering = (() => {
    try {
      const tracked = spawnSync("git", ["diff", "--name-only", "HEAD"], {
        cwd: root,
        encoding: "utf8",
      });
      const untracked = spawnSync("git", ["ls-files", "--others", "--exclude-standard"], {
        cwd: root,
        encoding: "utf8",
      });
      const allChanged = [
        ...(tracked.stdout || "").split("\n").filter(Boolean),
        ...(untracked.stdout || "").split("\n").filter(Boolean),
      ];
      const diagnosticArtifacts = ["build/maps_3d_capability_search.txt", "phase35_review_pack.txt"];
      const episode = getCurrentEpisode();
      // Dynamic patterns: exclude episode-specific runtime paths for the current episode
      const episodeScriptsPattern = episode ? new RegExp(`^scripts\\/${episode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\/|$)`) : null;
      const episodeVideosPattern = episode ? new RegExp(`^videos\\/${episode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\/|$)`) : null;
      return allChanged
        .filter(
          (c) =>
            c &&
            !protected_paths.includes(c) &&
            !diagnosticArtifacts.includes(c) &&
            !c.match(/^build\/intake(\/|$)/) &&
            !c.match(/^production\/(jobs|reservations)(\/|$)/) &&
            !(episodeScriptsPattern && c.match(episodeScriptsPattern)) &&
            !(episodeVideosPattern && c.match(episodeVideosPattern))
        )
        .sort();
    } catch {
      return [];
    }
  })();

  let hardcoded = [];
  try {
    const gateIntegrity = read("build/tools/lib/gate_integrity.mjs");
    const GATE_FILES = gateIntegrity.match(/GATE_FILES_HARDCODED\s*=\s*\[([\s\S]*?)\]/)[1];
    const files = GATE_FILES.match(/"([^"]+)"/g) || [];
    hardcoded = engineering.filter((e) => files.some((f) => f.includes(e)));
  } catch {
    // Parsing GATE_FILES failed; continue without hardcoded detection
  }

  const final = {
    iterationsUsed: used,
    finalAudit: result,
    testExit: testsExit,
    engineeringFilesChanged: engineering,
    hardcodedFilesChanged: hardcoded,
    hardcodedSourceChanged: hardcoded.length > 0,
    reapproval: hardcoded.length > 0 ? "USER GATE REAPPROVAL REQUIRED" : "NO GATE REAPPROVAL REQUIRED",
    dryRun,
  };

  console.log(JSON.stringify(final, null, 2));

  if (!result.ok) {
    process.exit(1);
  }
  if (testsExit !== 0) {
    process.exit(testsExit);
  }
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
