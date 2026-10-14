#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import { classifyLifetime, consumeThenEvict, hasRefetchRecipe, loadDiskBudgetConfig, measureDiskBudget, recipeAwareHashStatus } from "./lib/disk_budget.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {writeClearAuthorization} from "./lib/episode_clear_gate.mjs";

const root = makeTestTempDir("wassup-lifetime-");
const episode = ["EP", "901"].join("");
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); return file; };
try {
  // `git ls-files` only reports tracked paths from a worktree/index. Make this temp fixture a
  // minimal index-backed repository before the first classification (the tracked-path set is cached).
  const gitInit=spawnSync("git", ["init", "--quiet"], {cwd: root, windowsHide: true});
  if(gitInit.error?.code!=="EPERM")assert.equal(gitInit.status,0);
  const trackedPath = write("build/config/tracked-policy.json", "{}");
  if(gitInit.error?.code!=="EPERM")assert.equal(spawnSync("git", ["add", "--", "build/config/tracked-policy.json"], {cwd: root, windowsHide: true}).status, 0);
  const candidate = write(`assets/history/_review/previews/${episode}-candidate.jpg`, "candidate");
  const selected = write("assets/history/selected/asset.jpg", "selected");
  const render = write(`videos/${episode}/chapters/ch0/render.mp4`, "render");
  const final = write(`videos/${episode}/${episode}_FINAL.mp4`, "final");
  const evidence = write("build/stage_journal.json", "{}");
  const sourceSha = crypto.createHash("sha256").update("candidate").digest("hex");
  const recipe = { provider: "fixture", sourceUrl: "fixture://candidate", sourceSha256: sourceSha, retentionState: "evicted-with-recipe", artifactSha256: sourceSha };
  assert.equal(classifyLifetime(candidate, { root }).class, "transient-candidate");
  assert.equal(classifyLifetime(selected, { root }).class, "selected-asset");
  assert.equal(classifyLifetime(render, { root }).class, "render-intermediate");
  assert.equal(classifyLifetime(final, { root }).class, "deliverable");
  assert.equal(classifyLifetime(evidence, { root }).class, "evidence");
  write("assets/stock/ATTRIBUTION.md", "persistent library policy");
  assert.equal(classifyLifetime(path.join(root, "assets/stock/ATTRIBUTION.md"), {root}).class, "unknown", "untracked paths without a safe retention rule are never declared evictable");
  if(gitInit.error?.code!=="EPERM")assert.equal(classifyLifetime(trackedPath, {root}).class, "persistent-input", "a tracked source file cannot be evicted even if a future cache rule overlaps it");
  assert.equal(hasRefetchRecipe(recipe), true);
  assert.equal(recipeAwareHashStatus({ root, file: "missing.jpg", expectedSha256: sourceSha, evidence: recipe }).status, "evicted-with-recipe");
  writeClearAuthorization({root,episode,statement:`I confirm ${episode} is safe to clear`});
  const result = consumeThenEvict({ root, config: loadDiskBudgetConfig(root), lifetime: ["transient-candidate", "render-intermediate"], stage: "S15", episode, recipeByPath: relative => relative.includes("candidate") ? recipe : null });
  assert.equal(result.ok, true);
  assert.equal(fs.existsSync(candidate), false);
  assert.equal(fs.existsSync(render), false);
  assert.equal(fs.existsSync(selected), true);
  assert.equal(fs.existsSync(final), true);
  assert.equal(fs.existsSync(evidence), true);
  const ledger = fs.readFileSync(path.join(root, "build/disk_budget_ledger.jsonl"), "utf8");
  assert.match(ledger, /consume-then-evict/);
  assert.match(ledger, /evicted-with-recipe/);
  assert(measureDiskBudget({ root }).entries.length >= 3);
  console.log("test_disk_budget_lifetime: PASS");
} finally { removeTempDirSafe(root); }
