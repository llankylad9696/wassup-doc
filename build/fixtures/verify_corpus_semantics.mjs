#!/usr/bin/env node
// DOES THE FROZEN FIXTURE MEDIA ACTUALLY DEPICT WHAT IT IS FILED UNDER? (2026-08-07)
//
// The corpus builder accepted a provider's top orientation-matching result for a query. A provider
// title/query match is not evidence of visual content, and the gap between them is not theoretical:
// "a hand lifting a package off a shelf" was frozen as a removals worker loading boxes into a van,
// and "a shopper reaching for a product" as footage inside a Joann craft store. Both are real,
// correctly-licensed media. Neither depicts the subject the fixture asserts it depicts, so every
// beat relying on them fails semantic review for a reason that has nothing to do with the pipeline.
//
// This asks one narrow question per asset -- does the media VISIBLY depict its declared subject --
// and is deliberately not a production editorial review: no tone, no audience fit, no mustAvoid.
// It routes to media-triage-visual (the cheapest vision route configured) because the question is
// small and the answer needs to be cheap enough to run over the whole corpus.
//
// Usage:
//   node build/fixtures/verify_corpus_semantics.mjs            # audit the frozen corpus
//   node build/fixtures/verify_corpus_semantics.mjs --json     # machine-readable only
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runLlmTask } from "../tools/lib/llm_client.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const INDEX = path.join(REPO_ROOT, "assets", "fixtures", "corpus", "index.json");
const AUDIT_OUT = path.join(REPO_ROOT, "build", "fixtures", "corpus_semantic_audit.json");

/** A still is judged directly; a clip is judged on a contact sheet of evenly spaced frames, because
 *  a single frame can miss the very action the subject claims. Six matches the review pipeline's
 *  strip so the bootstrap check and production review look at comparable evidence. */
export function contactSheet(mediaPath, kind) {
  if (kind !== "video") return { file: mediaPath, temporary: false };
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fixture-verify-")), "sheet.jpg");
  const result = spawnSync("ffmpeg", [
    "-v", "error", "-y", "-i", mediaPath,
    "-vf", "fps=1,scale=320:-1,tile=6x1", "-frames:v", "1", out,
  ], { shell: false });
  if (result.status !== 0 || !fs.existsSync(out)) {
    // A clip shorter than 6s yields fewer than 6 sampled frames; fall back to the thumbnail filter,
    // which always produces one representative frame.
    const alt = spawnSync("ffmpeg", [
      "-v", "error", "-y", "-i", mediaPath,
      "-vf", "thumbnail,scale=480:-1", "-frames:v", "1", out,
    ], { shell: false });
    if (alt.status !== 0 || !fs.existsSync(out)) throw new Error(`could not build a contact sheet for ${mediaPath}`);
  }
  return { file: out, temporary: true };
}

const PROMPT = (subject) => `You are checking whether a piece of stock media can honestly be filed under a declared subject.

DECLARED SUBJECT: "${subject}"

Look at the attached media. If it is a strip of frames, it is one clip sampled over time.

Answer ONLY this: does the media VISIBLY depict the declared subject? Judge what is actually on screen, not what the media might be captioned or titled. Related-but-different is NOT a match: a museum lobby is not a mission-control room, a delivery van is not an archive reading room, a person holding any box is not a person lifting a specific object from a shelf.

Reply with ONLY this JSON object:
{"depicts": true or false, "observed": "one sentence describing what is actually visible", "reason": "one sentence on why that does or does not satisfy the declared subject"}`;

export async function verifyDepicts(root, asset) {
  const abs = path.join(root, asset.file);
  if (!fs.existsSync(abs)) return { ok: false, observed: "", reason: `file missing: ${asset.file}`, errorClass: "FILE_MISSING" };
  let sheet;
  try { sheet = contactSheet(abs, asset.kind); }
  catch (error) { return { ok: false, observed: "", reason: error.message, errorClass: "UNREADABLE_MEDIA" }; }
  try {
    const base64 = fs.readFileSync(sheet.file).toString("base64");
    const result = await runLlmTask(root, "media-triage-visual", {
      userText: PROMPT(asset.subject),
      media: [{ mimeType: "image/jpeg", base64 }],
      jsonMode: true,
    });
    if (result.fallback) return { ok: false, observed: "", reason: result.reason, errorClass: "VERIFIER_UNAVAILABLE" };
    let parsed;
    try { parsed = JSON.parse(result.text); }
    catch { return { ok: false, observed: "", reason: `verifier did not return JSON: ${String(result.text).slice(0, 120)}`, errorClass: "MODEL_OUTPUT_SCHEMA_INVALID" }; }
    if (!parsed || typeof parsed !== "object" || typeof parsed.depicts !== "boolean") {
      return { ok: false, observed: "", reason: "verifier reply carried no boolean depicts field", errorClass: "MODEL_OUTPUT_SCHEMA_INVALID" };
    }
    return {
      ok: parsed.depicts === true,
      observed: String(parsed.observed || "").trim(),
      reason: String(parsed.reason || "").trim(),
      verifierModel: `${result.authoredBy?.provider}/${result.authoredBy?.model}`,
    };
  } finally {
    // Clean up only what this function created; never touch the corpus file itself.
    if (sheet.temporary) { try { fs.rmSync(path.dirname(sheet.file), { recursive: true, force: true }); } catch { /* best effort */ } }
  }
}

async function main() {
  const index = JSON.parse(fs.readFileSync(INDEX, "utf8"));
  const rows = [];
  for (const asset of index.assets) {
    const verdict = await verifyDepicts(REPO_ROOT, asset);
    rows.push({
      fixtureId: asset.fixtureId,
      declaredSubject: asset.subject,
      kind: asset.kind,
      contentHash: asset.contentHash,
      depicts: verdict.ok,
      observed: verdict.observed,
      reason: verdict.reason,
      errorClass: verdict.errorClass || null,
      verifierModel: verdict.verifierModel || null,
    });
    console.log(`${verdict.ok ? "MATCH   " : "MISMATCH"} ${asset.fixtureId} [${asset.kind}]`);
    console.log(`   declared: ${asset.subject}`);
    console.log(`   observed: ${verdict.observed || verdict.reason}`);
  }
  const mismatched = rows.filter((r) => !r.depicts);
  fs.writeFileSync(AUDIT_OUT, `${JSON.stringify({
    auditedAt: new Date().toISOString(),
    corpusVersion: index.fixtureCorpusVersion,
    // Bound the audit to the exact bytes judged: a verdict about different bytes is not a verdict.
    corpusHash: crypto.createHash("sha256").update(index.assets.map((a) => a.contentHash).sort().join("")).digest("hex").slice(0, 16),
    total: rows.length,
    matched: rows.length - mismatched.length,
    mismatched: mismatched.length,
    assets: rows,
  }, null, 2)}\n`);
  console.log(`\n${rows.length - mismatched.length}/${rows.length} assets depict their declared subject.`);
  console.log(`wrote ${path.relative(REPO_ROOT, AUDIT_OUT)}`);
  if (mismatched.length) {
    console.log(`\nREPLACEMENT REQUIRED (${mismatched.length}):`);
    for (const r of mismatched) console.log(`  ${r.fixtureId}: declared "${r.declaredSubject}" / actual "${r.observed || r.reason}"`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) await main();
