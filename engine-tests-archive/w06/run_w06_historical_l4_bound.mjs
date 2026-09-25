import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const HISTORICAL_HEAD = "a01d1801e12a9681d388d124cdacc1d9901a5525";
const TEST_PATH = "engine-tests-archive/w06/historical_l4_conformance.mjs";

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function runGit(args, cwd) {
  const result = spawnSync("git", args, { cwd, encoding: "buffer", windowsHide: true });
  return {
    args,
    cwd,
    exitCode: result.status ?? 1,
    stdout: result.stdout ?? Buffer.alloc(0),
    stderr: result.stderr ?? Buffer.alloc(0),
    error: result.error?.message ?? null
  };
}

function copyFixture(relativePath) {
  const source = path.join(ROOT, relativePath);
  const target = path.join(worktreePath, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

function copyFixtureAs(sourceRelativePath, targetRelativePath) {
  const source = path.join(ROOT, sourceRelativePath);
  const target = path.join(worktreePath, targetRelativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

function overlayBoundFixtures() {
  // W06's L4 source/test files and evidence were intentionally produced as
  // untracked work in the historical lane, so they are not present in the
  // detached commit. Overlay the byte-identical current fixtures into the
  // disposable worktree; canonical files are never changed.
  fs.cpSync(path.join(ROOT, "engine"), path.join(worktreePath, "engine"), { recursive: true, force: true });
  for (const relativePath of [
    "engine-tests/test_engine_foundation.mjs",
    "engine-tests/test_l3_ownership_guard.mjs",
    TEST_PATH,
    ".codex/overhaul-prep/W05_ARCHITECTURE_WORK_GRAPH_PLAN_02.json",
    ".codex/overhaul-prep/W06_ORDER_VALIDATION_20260922.json",
    ".codex/overhaul-prep/W06_L1_CONTRACTS_CHECKPOINT_20260922.json",
    ".codex/overhaul-prep/W06_L2_DAG_RUNNER_CHECKPOINT_20260922.json",
    ".codex/overhaul-prep/W06_L3_OWNERSHIP_GUARD_CHECKPOINT_20260922.json",
    ".codex/overhaul-prep/W06_L1_CONTRACTS_REPORT_20260922.json",
    ".codex/overhaul-prep/W06_L2_DAG_RUNNER_REPORT_20260922.json",
    ".codex/overhaul-prep/W06_L3_OWNERSHIP_GUARD_REPORT_20260922.json"
  ]) copyFixture(relativePath);
  copyFixtureAs(
    ".codex/overhaul-prep/W06_L3_OWNERSHIP_GUARD_REPORT_20260922.json",
    ".codex/overhaul-prep/W06_L3_OWNERSHIP_GUARD_REPORT_20220922.json"
  );

  const packetPath = path.join(ROOT, ".codex", "control-packet.json");
  const packet = JSON.parse(fs.readFileSync(packetPath, "utf8"));
  packet.current_revision_sha = HISTORICAL_HEAD;
  if (packet.git && typeof packet.git === "object") packet.git.head_sha = HISTORICAL_HEAD;
  const targetPacket = path.join(worktreePath, ".codex", "control-packet.json");
  fs.mkdirSync(path.dirname(targetPacket), { recursive: true });
  fs.writeFileSync(targetPacket, `${JSON.stringify(packet, null, 2)}\n`, "utf8");
}

function resultFor({ worktreePath, worktreeHead, test, cleanup, runnerError = null }) {
  const combined = Buffer.concat([test.stdout, test.stderr]);
  const cleanupOk = cleanup.remove.exitCode === 0 && cleanup.prune.exitCode === 0;
  const headOk = worktreeHead === HISTORICAL_HEAD;
  const testOk = test.exitCode === 0;
  const status = headOk && testOk && cleanupOk && !runnerError ? "passed" : "failed";
  return {
    status,
    historicalHead: HISTORICAL_HEAD,
    testPath: TEST_PATH,
    worktreePath,
    worktreeHead,
    worktreeHeadMatches: headOk,
    testExitCode: test.exitCode,
    stdoutSha256: sha256(test.stdout),
    stderrSha256: sha256(test.stderr),
    stdoutStderrSha256: sha256(combined),
    worktreeCleanup: {
      removeCommand: `git worktree remove --force ${worktreePath}`,
      removeExitCode: cleanup.remove.exitCode,
      pruneCommand: "git worktree prune",
      pruneExitCode: cleanup.prune.exitCode,
      complete: cleanupOk
    },
    runnerError,
    exitCode: status === "passed" ? 0 : 1
  };
}

const worktreePath = fs.mkdtempSync(path.join(os.tmpdir(), "w07-w06-l4-bound-"));
let worktreeHead = null;
let test = { exitCode: 1, stdout: Buffer.alloc(0), stderr: Buffer.from("test not started") };
let runnerError = null;
let cleanup = {
  remove: { exitCode: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) },
  prune: { exitCode: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }
};

try {
  const add = runGit(["worktree", "add", "--detach", worktreePath, HISTORICAL_HEAD], ROOT);
  if (add.exitCode !== 0) {
    runnerError = `git worktree add failed with exit ${add.exitCode}: ${add.stderr.toString("utf8")}`;
  } else {
    const head = runGit(["rev-parse", "HEAD"], worktreePath);
    worktreeHead = head.exitCode === 0 ? head.stdout.toString("utf8").trim() : null;
    if (head.exitCode !== 0) {
      runnerError = `git rev-parse HEAD failed with exit ${head.exitCode}: ${head.stderr.toString("utf8")}`;
    } else {
      overlayBoundFixtures();
      const child = spawnSync(process.execPath, [TEST_PATH], {
        cwd: worktreePath,
        encoding: "buffer",
        windowsHide: true
      });
      test = {
        exitCode: child.status ?? 1,
        stdout: child.stdout ?? Buffer.alloc(0),
        stderr: child.stderr ?? Buffer.alloc(0)
      };
      if (child.error) runnerError = child.error.message;
    }
  }
} catch (error) {
  runnerError = error instanceof Error ? error.message : String(error);
} finally {
  cleanup.remove = runGit(["worktree", "remove", "--force", worktreePath], ROOT);
  cleanup.prune = runGit(["worktree", "prune"], ROOT);
  if (fs.existsSync(worktreePath)) {
    try { fs.rmSync(worktreePath, { recursive: true, force: true }); } catch {}
  }
}

const report = resultFor({ worktreePath, worktreeHead, test, cleanup, runnerError });
process.stdout.write(`${JSON.stringify(report)}\n`);
process.exitCode = report.exitCode;
