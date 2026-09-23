#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { channelBySlug, git, gitBranch, gitClean, gitHead, readRegistry, resolveBranch, writeRegistry } from "./lib/channel_projects.mjs";

const args = process.argv.slice(2);
const value = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : null; };
const moduleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const engineRoot = path.resolve(value("--engine-root") || moduleRoot);
const asJson = args.includes("--json");

function emit(report) {
  if (asJson) console.log(JSON.stringify(report, null, 2));
  else console.log(`${report.status}: ${report.slug} ${report.channelHead || "unknown"} (engine ${report.engineHead || "unknown"})${report.message ? ` — ${report.message}` : ""}`);
}

try {
  const slug = value("--channel");
  if (!slug) throw new Error("usage: node channel_sync.mjs --channel <slug> [--from-branch <branch>] [--json]");
  const registry = readRegistry(engineRoot);
  const row = channelBySlug(registry, slug);
  const engineBranch = value("--from-branch") || row.engineBranch || registry.engine?.branch || gitBranch(engineRoot);
  const root = path.resolve(row.root);
  const report = { schemaVersion: 1, slug: row.slug, root, branch: row.branch, engineBranch, status: "blocked", channelHead: null, engineHead: null, mergeCommit: null, conflicts: [], message: null };
  report.engineHead = resolveBranch(engineRoot, engineBranch);
  report.channelHead = gitHead(root);
  if (gitBranch(root) !== row.branch) throw new Error(`channel worktree is not checked out on ${row.branch}`);
  if (!gitClean(root)) throw new Error("channel tree is dirty; commit channel-owned bootstrap/customization before syncing");

  const ancestor = git(root, ["merge-base", "--is-ancestor", report.engineHead, "HEAD"], { allowFailure: true });
  if (ancestor.status === 0) {
    report.status = "up-to-date";
    report.message = "channel already contains the engine head";
    emit(report);
    process.exit(0);
  }

  const fastForward = git(root, ["merge", "--ff-only", engineBranch], { allowFailure: true });
  if (fastForward.status === 0) {
    report.status = "synced-fast-forward";
    report.channelHead = gitHead(root);
    report.mergeCommit = report.channelHead;
    report.message = "engine updates fast-forwarded";
  } else {
    const merge = git(root, ["merge", "--no-edit", "--no-ff", engineBranch], { allowFailure: true });
    if (merge.status !== 0) {
      report.status = /CONFLICT|conflict/i.test(`${merge.stdout}\n${merge.stderr}`) ? "conflict" : "merge-failed";
      report.conflicts = git(root, ["diff", "--name-only", "--diff-filter=U"], { allowFailure: true }).stdout.split(/\r?\n/).filter(Boolean);
      report.message = merge.stderr || merge.stdout || "engine merge failed";
      git(root, ["merge", "--abort"], { allowFailure: true });
      report.channelHead = gitHead(root);
      emit(report);
      process.exitCode = 2;
    } else {
      report.status = "synced-merge";
      report.channelHead = gitHead(root);
      report.mergeCommit = report.channelHead;
      report.message = "engine updates merged";
    }
  }

  if (report.status.startsWith("synced")) {
    registry.channels[row.slug] = { ...row, lastSyncAt: new Date().toISOString(), lastSyncedEngineHead: report.engineHead, head: report.channelHead };
    writeRegistry(engineRoot, registry);
  }
  emit(report);
} catch (error) {
  const report = { schemaVersion: 1, status: "blocked", message: error.message };
  emit(report);
  process.exitCode = 1;
}
