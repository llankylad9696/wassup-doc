#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { classifyLifetime, consumeThenEvict, hasRefetchRecipe, loadDiskBudgetConfig, measureDiskBudget, recipeAwareHashStatus } from "./lib/disk_budget.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "wassup-lifetime-"));
const episode = ["EP", "901"].join("");
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); return file; };
try {
  const candidate = write("assets/history/_review/previews/candidate.jpg", "candidate");
  const selected = write("assets/history/selected/asset.jpg", "selected");
  const render = write(`videos/${episode}/chapters/ch0/render.mp4`, "render");
  const final = write(`videos/${episode}/${episode}_FINAL.mp4`, "final");
  const evidence = write("build/review_attestation.json", "{}");
  const sourceSha = crypto.createHash("sha256").update("candidate").digest("hex");
  const recipe = { provider: "fixture", sourceUrl: "fixture://candidate", sourceSha256: sourceSha, retentionState: "evicted-with-recipe", artifactSha256: sourceSha };
  assert.equal(classifyLifetime(candidate, { root }).class, "transient-candidate");
  assert.equal(classifyLifetime(selected, { root }).class, "selected-asset");
  assert.equal(classifyLifetime(render, { root }).class, "render-intermediate");
  assert.equal(classifyLifetime(final, { root }).class, "deliverable");
  assert.equal(classifyLifetime(evidence, { root }).class, "evidence");
  assert.equal(hasRefetchRecipe(recipe), true);
  assert.equal(recipeAwareHashStatus({ root, file: "missing.jpg", expectedSha256: sourceSha, evidence: recipe }).status, "evicted-with-recipe");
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
} finally { fs.rmSync(root, { recursive: true, force: true }); }
