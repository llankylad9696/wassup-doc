#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {readJson, renameWithRetry} from "./lib/files.mjs";
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const filesFor = episode => ["build/semantic_qa_pass.json", `build/semantic_qa/${episode}/review_sheet.json`, "build/final_watchthrough_pass.json", "build/storyboard/final.json", `videos/${episode}/standards_audit.json`];
export function verifyCreativeQaVerdict({root = process.cwd(), episode, draftFile = "build/creative_qa_verdict_draft.json", passFile = "build/creative_qa_pass.json"} = {}) {
  const ep = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(ep)) throw new Error("creative QA requires explicit EP###");
  const draftPath = path.join(root, draftFile), draft = readJson(draftPath);
  const paths = filesFor(ep), inputBindings = Object.fromEntries(paths.map(relative => {
    const absolute = path.resolve(root, relative);
    if (!fs.existsSync(absolute)) throw new Error(`creative QA input missing: ${relative}`);
    return [relative, sha(absolute)];
  }));
  if (draft.schemaVersion !== 1 || String(draft.episode || "").toUpperCase() !== ep) throw new Error("creative QA verdict identity mismatch");
  if (draft.verdict !== "accept") throw new Error(`creative QA rejected: ${String(draft.summary || "no rationale supplied")}`);
  if (typeof draft.summary !== "string" || draft.summary.trim().length < 30 || !Array.isArray(draft.issues) || draft.issues.length) throw new Error("creative QA acceptance requires substantive summary and zero issues");
  if (JSON.stringify(draft.inputBindings) !== JSON.stringify(inputBindings)) throw new Error("creative QA verdict is stale against current semantic, storyboard, or standards evidence");
  const out = {schemaVersion: 1, episode: ep, verdict: "accept", summary: draft.summary, draftFile, draftSha256: sha(draftPath), inputBindings, verifiedAt: new Date().toISOString()};
  const target = path.join(root, passFile), temporary = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(out, null, 2)}\n`, {flag: "wx"});
  renameWithRetry(temporary, target, {removeSourceOnFailure: true});
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  verifyGateIntegrity("creative_qa_verdict.mjs");
  const result = verifyCreativeQaVerdict({root: process.cwd(), episode: process.argv.find(value => /^EP\d{3}$/i.test(value))});
  console.log(`CREATIVE QA ACCEPTED: ${result.episode} -> build/creative_qa_pass.json`);
}
