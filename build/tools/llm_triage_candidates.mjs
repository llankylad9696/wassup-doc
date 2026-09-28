#!/usr/bin/env node
// LLM CANDIDATE TRIAGE (2026-07-27). Two-pass narrowing over assets/history/_review/candidates.json:
// (1) the configured Gemini text route reads metadata (title/description/query text, no media) to
// reject obviously off-topic candidates; (2) Gemini opens preview images for survivors and narrows
// again on visual grounds. NEITHER pass selects -- this writes a narrowed ordering that
// a human/Claude still shortlists and reviews through the existing author_stock_shortlist.mjs +
// llm_review_media.mjs / verify_media_review.mjs path. mayAccept:false is enforced by llm_client.mjs
// reading llm_routing.json; this tool does not additionally check it, but never treats triage output
// as a pick.
//
// This is the metadata+visual triage half of the D8 sourcing-acceleration plan (judge before you
// download): it deliberately works off previewUrl/localPreview (small, already-fetched images) so it
// can run BEFORE the expensive --strips download+ffmpeg materialization step, not after.
//
// Usage: node build/tools/llm_triage_candidates.mjs [--name <allocationName>] [--episode EPxxx]
import fs from "node:fs";
import path from "node:path";
import {flagValue} from "./lib/files.mjs";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
verifyGateIntegrity("llm_triage_candidates.mjs");
import { runLlmTask } from "./lib/llm_client.mjs";
import { GEMINI_MAX_PREVIEW_BYTES, fetchWithSizeCap, VISUAL_TRIAGE_MAX_CANDIDATES, REVIEW_CONCURRENCY, runWithConcurrency } from "./lib/llm_limits.mjs";
import { FLOW_IDS, resolveMediaFlow } from "./lib/media_flow_identity.mjs";

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const arg = (flag) => flagValue(argv,flag);
const ONLY_NAME = arg("--name");
const EP = (arg("--episode") || process.env.EPISODE_ID || "").toUpperCase();

const REVIEW_DIR = path.join(ROOT, "assets", "history", "_review");
const CANDIDATES = path.join(REVIEW_DIR, "candidates.json");
const OUT = path.join(REVIEW_DIR, "llm_triage.json");
if (!fs.existsSync(CANDIDATES)) { console.error(`missing ${path.relative(ROOT, CANDIDATES)}`); process.exit(1); }
const sheet = JSON.parse(fs.readFileSync(CANDIDATES, "utf8"));
const isPoolFirst = sheet.flowId === FLOW_IDS.POOL_FIRST;

const metadataPrompt = (name, record, rows) => `You are triaging b-roll/image candidates for a documentary beat by METADATA ONLY -- you have not
seen the media yet. Beat: "${name}". Context: ${record.intendedUse || record.narrativeContext || "(none recorded)"}.
Requirements it must show: ${JSON.stringify(record.mustShow || [])}
Requirements it must NOT show: ${JSON.stringify(record.mustAvoid || [])}

Candidates (id, query used, title/description):
${rows.map((r, i) => `${i + 1}. id="${r.id}" query="${r.query || ""}" title="${r.title || r.description || ""}"`).join("\n")}

Reply with ONLY a JSON object: {"keep": ["<id>", ...ordered most-to-least promising], "reject": [{"id":"<id>", "reason":"<why the metadata alone rules it out, min 15 chars>"}]}
Only reject when the metadata itself is clearly off-topic or violates a must-avoid; when unsure, keep it for visual triage.`;

const visualPrompt = (name, record, row) => `You are visually triaging ONE candidate image for a documentary beat, before any expensive
download/processing. Beat: "${name}". Context: ${record.intendedUse || record.narrativeContext || "(none recorded)"}.
Requirements it must show: ${JSON.stringify(record.mustShow || [])}
Requirements it must NOT show: ${JSON.stringify(record.mustAvoid || [])}
Candidate title: "${row.title || row.description || ""}"

Look at the attached image. Reply with ONLY a JSON object:
{"onTopic": true|false, "observed": "<what is actually visible, concrete, min 20 chars>", "reason": "<min 15 chars>"}`;

// CONTAINMENT (2026-08-05 fix): row.localPreview comes from candidates.json, an artifact this
// tool does not itself produce -- resolving it against ROOT without checking it stays inside the
// review tree would let a crafted "../../.." path read (and exfiltrate to the LLM API) any file
// on disk. Require the resolved path to stay under REVIEW_DIR, same containment shape as the
// `inside()` helpers elsewhere in this tree.
// path.resolve alone is not enough: a SYMLINK sitting inside _review whose target is outside it
// resolves to an in-tree path and passes the prefix test, after which readFileSync happily follows
// it and base64s the target into an LLM request. Re-check containment against the fully resolved
// real path (and the real REVIEW_DIR, in case the tree itself is reached through a symlink).
const REVIEW_DIR_REAL = (() => { try { return fs.realpathSync(REVIEW_DIR); } catch { return REVIEW_DIR; } })();
const insideReviewDir = (relative) => {
  const resolved = path.resolve(ROOT, relative);
  if (resolved !== REVIEW_DIR && !resolved.startsWith(`${REVIEW_DIR}${path.sep}`)) return null;
  let real;
  try { real = fs.realpathSync(resolved); } catch { return null; } // missing/unreadable: caller falls through to previewUrl
  if (real !== REVIEW_DIR_REAL && !real.startsWith(`${REVIEW_DIR_REAL}${path.sep}`)) return null;
  return real;
};

// MIME SNIFFING (2026-08-05 fix): this used to hardcode "image/jpeg" for every candidate
// regardless of actual format; a PNG/GIF/WEBP preview sent with the wrong mimeType can be
// rejected or mis-decoded by the vision API. Sniff the real format from magic bytes.
const detectImageMime = (buffer) => {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 6 && buffer.toString("ascii", 0, 6) === "GIF87a") return "image/gif";
  if (buffer.length >= 6 && buffer.toString("ascii", 0, 6) === "GIF89a") return "image/gif";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return "image/jpeg";
};

const fetchPreviewBase64 = async (row) => {
  if (row.localPreview) {
    const resolved = insideReviewDir(row.localPreview);
    if (resolved && fs.existsSync(resolved)) {
      // A single unreadable local preview (permissions, transient FS error) must not abort the
      // whole concurrent run -- treat it as "no preview" and fall through, same as a missing file.
      try {
        const buffer = fs.readFileSync(resolved);
        return { base64: buffer.toString("base64"), mimeType: detectImageMime(buffer) };
      } catch (error) {
        console.error(`llm_triage_candidates: failed to read local preview ${row.localPreview}: ${error.message}`);
      }
    }
  }
  if (!row.previewUrl) return null;
  const buffer = await fetchWithSizeCap(row.previewUrl, GEMINI_MAX_PREVIEW_BYTES);
  if (!buffer) return null; // missing, failed, or larger than a real thumbnail should ever be
  return { base64: buffer.toString("base64"), mimeType: detectImageMime(buffer) };
};

// CONCURRENCY (2026-07-28): items are independent of each other -- one item's metadata+visual
// calls don't depend on any other item's result. Before this, the outer loop was a plain
// sequential `for` over all 193 items despite the project having 7 Gemini keys x 5 models (35
// usable combos, each with its own RPM/RPD budget) sitting idle. Confirmed live: a fully serial
// pass at ~15-25s/visual-call was on pace for ~3 hours; running items concurrently spends the
// already-approved multi-key/model capacity instead of leaving it unused. 8 is a deliberately
// modest pool size -- high enough to cut wall-clock by roughly that factor, low enough that a
// burst of simultaneous calls doesn't itself trip a model's RPM ceiling before key/model rotation
// has a chance to spread the load (llm_client.mjs's sticky-exhaustion tracking is a shared module-
// level Set, so it stays correct across concurrent callers).
const run = async () => {
  if (sheet.flowId !== undefined) {
    const selection = resolveMediaFlow({requestedFlowId: sheet.flowId});
    if (!selection.ok) throw Object.assign(new Error(selection.reason.message), {code: selection.code, reason: selection.reason});
  }
  if (isPoolFirst) {
    const planFile = path.join(ROOT, "build", "media_plan.json");
    if (!fs.existsSync(planFile)) throw new Error("pool-first candidate triage requires the current S09 media plan");
    const currentPlan = JSON.parse(fs.readFileSync(planFile, "utf8"));
    if (currentPlan.flowId !== FLOW_IDS.POOL_FIRST || currentPlan.flowIdentitySha256 !== sheet.flowIdentitySha256) throw new Error("pool-first triage plan/candidate flow identities do not match");
    if (!process.env.STAGE_RUN_ID) throw new Error("pool-first descriptive triage requires its S13 stage run identity");
  }
  const out = isPoolFirst
    ? {schemaVersion: "pool-triage.v1", flowId: FLOW_IDS.POOL_FIRST, flowIdentitySha256: sheet.flowIdentitySha256, batchHash: sheet.batchHash, at: new Date().toISOString(), items: {}, poolTags: {}}
    : { batchHash: sheet.batchHash, at: new Date().toISOString(), items: {} };
  const poolTagModule = isPoolFirst ? await import("./lib/pool_index.mjs") : null;
  // INCREMENTAL FLUSH (2026-07-28): fs.writeFileSync used to happen only once, after the entire
  // loop finished -- confirmed live that killing the process mid-run (e.g. to apply a fix) loses
  // every item's work, even ones that completed minutes earlier, because nothing had been written
  // to disk yet. Flush after every completed item instead; a kill now loses at most the handful of
  // items mid-flight in the concurrency pool, not the whole run.
  const flush = () => fs.writeFileSync(OUT, `${JSON.stringify({ ...out, at: new Date().toISOString() }, null, 2)}\n`);

  const entries = Object.entries(sheet.items || {}).filter(([name]) => !ONLY_NAME || name === ONLY_NAME);
  await runWithConcurrency(entries, async ([name, record]) => {
    const rows = (Array.isArray(record.candidates) ? record.candidates : []).filter((r) => r.mediaType === "image" && r.id);
    if (!rows.length) return;
    if (isPoolFirst) poolTagModule.assertPoolTagRequestLimit(rows, `${name} descriptive triage request`);

    const metaResult = await runLlmTask(ROOT, "media-triage-metadata", {
      userText: metadataPrompt(name, record, rows), jsonMode: true, episode: EP || record.episode || "",
    });
    // FAIL OPEN, NEVER DROP THE ITEM (2026-07-28): both branches below used to `continue` past the
    // item entirely -- meaning it got NO entry in llm_triage.json at all, not even a "kept everything"
    // fallback. Confirmed live: with maxTokens=1200 (too low for an item with many candidates to
    // verbosely reject), 57/119 items with image candidates silently vanished from the output on one
    // real run. This is strictly worse than the intended fallback behavior (keep all, let visual
    // triage or the human/Claude review path sort it out) -- a narrowing pass must never be the
    // reason a real candidate never gets considered.
    let metaParsed;
    if (metaResult.fallback) {
      console.error(`llm_triage_candidates: ${name}: ${metaResult.reason} -- metadata triage unavailable, keeping all candidates`);
      metaParsed = { keep: rows.map((r) => r.id), reject: [] };
    } else {
      try {
        metaParsed = JSON.parse(metaResult.text);
        // JSON.parse("null") / a bare array parses fine but has no .keep -- dereferencing it below
        // would throw out of this concurrent task and kill the whole run, not just this item.
        if (!metaParsed || typeof metaParsed !== "object" || Array.isArray(metaParsed)) throw new Error(`expected a JSON object, got ${Array.isArray(metaParsed) ? "an array" : String(metaParsed)}`);
      }
      catch (error) {
        console.error(`llm_triage_candidates: ${name}: metadata triage returned invalid JSON: ${error.message} -- keeping all candidates`);
        metaParsed = { keep: rows.map((r) => r.id), reject: [] };
      }
    }
    // ID-TYPE COERCION + DEDUPE (2026-08-05 fix): metaParsed.keep is LLM-authored JSON; a model can
    // return numeric ids (e.g. [1,2,3]) instead of the string ids handed to it, which would silently
    // match nothing against the string-keyed rows below and drop the whole item's candidates. Coerce
    // to strings and dedupe so a repeated id doesn't trigger duplicate visual-triage calls.
    const rawKeep = Array.isArray(metaParsed.keep) ? metaParsed.keep : [];
    const keptOrder = rawKeep.length ? [...new Set(rawKeep.map((id) => String(id)))] : rows.map((r) => r.id);
    const keptIds = new Set(keptOrder);
    // Coerce the ROW side too: candidates.json is not authored here, and a provider that emits a
    // numeric id (Pexels-style) would never match the stringified keep list -- every candidate
    // would silently fall out of visual triage with no error.
    const byId = new Map(rows.filter((r) => keptIds.has(String(r.id))).map((r) => [String(r.id), r]));
    const orderedSurvivors = keptOrder.map((id) => byId.get(id)).filter(Boolean);
    const survivors = orderedSurvivors.slice(0, VISUAL_TRIAGE_MAX_CANDIDATES);
    const skippedByCap = orderedSurvivors.slice(VISUAL_TRIAGE_MAX_CANDIDATES);

    const visual = [];
    for (const row of skippedByCap) {
      visual.push({ id: row.id, onTopic: true, observed: "(not visually triaged -- past the top-N metadata-ranked cap)", reason: "volume cap, kept by default for full review", authoredBy: null });
    }
    // PER-CANDIDATE CONCURRENCY (2026-07-30): this used to be a sequential `for...await` over up to
    // VISUAL_TRIAGE_MAX_CANDIDATES (10) candidates -- with the outer item loop already at
    // REVIEW_CONCURRENCY (24) lanes, that capped real in-flight Gemini calls at 24 regardless of how
    // large the key pool is, since each of those 24 lanes could only have ONE candidate call in
    // flight at a time. The 23-key pool has room for far more genuinely concurrent calls; running
    // each item's own candidates concurrently (bounded, not unbounded, so one item can't monopolize
    // the whole pool) multiplies real throughput without changing per-call behavior.
    const visualResults = await runWithConcurrency(survivors, async (row) => {
      const b64 = await fetchPreviewBase64(row);
      if (!b64) return { id: row.id, onTopic: true, observed: "(no preview available, kept by default)", reason: "no preview media to triage", authoredBy: null };
      const visResult = await runLlmTask(ROOT, "media-triage-visual", {
        userText: visualPrompt(name, record, row), media: [{ mimeType: b64.mimeType, base64: b64.base64 }], jsonMode: true, episode: EP || record.episode || "", transmissionPurpose: "candidate-triage",
      });
      if (visResult.fallback) return { id: row.id, onTopic: true, observed: "(visual triage fell back, kept by default)", reason: visResult.reason, authoredBy: null };
      let visParsed;
      try {
        visParsed = JSON.parse(visResult.text);
        if (!visParsed || typeof visParsed !== "object" || Array.isArray(visParsed)) throw new Error("not a JSON object"); // "null" parses cleanly; reading .onTopic off it would abort the run
      }
      catch { return { id: row.id, onTopic: true, observed: "(invalid triage response, kept by default)", reason: "parse error", authoredBy: null }; }
      return { id: row.id, onTopic: visParsed.onTopic !== false, observed: visParsed.observed, reason: visParsed.reason, authoredBy: visResult.authoredBy };
    }, VISUAL_TRIAGE_MAX_CANDIDATES); // no separate arbitrary cap -- VISUAL_TRIAGE_MAX_CANDIDATES already bounds how many candidates one item ever has, so let all of them run in parallel; REVIEW_CONCURRENCY (the outer item loop) is the real global throttle
    visual.push(...visualResults);

    if (isPoolFirst) {
      const byId = new Map(rows.map(row => [String(row.id), row]));
      for (const visualRow of visualResults) {
        if (Object.hasOwn(out.poolTags, String(visualRow.id)) || !visualRow.authoredBy) continue;
        const candidate = byId.get(String(visualRow.id));
        if (!candidate?.contentSha256) continue;
        const attestation = poolTagModule.createPoolTagAttestation({
          candidate,
          observed: visualRow.observed,
          authoredBy: visualRow.authoredBy,
          producerRunId: sheet.producerRunId,
          reviewerRunId: process.env.STAGE_RUN_ID,
        });
        if (attestation) out.poolTags[String(candidate.id)] = attestation;
      }
    }

    out.items[name] = {
      metadataKept: [...keptIds],
      metadataRejected: metaParsed.reject || [],
      visualTriage: visual,
      recommendedOrder: visual.filter((v) => v.onTopic).map((v) => v.id).concat(visual.filter((v) => !v.onTopic).map((v) => v.id)),
      authoredByMetadata: metaResult.authoredBy,
    };
    console.log(`  ${name}: ${rows.length} -> ${survivors.length} metadata survivors -> ${visual.filter((v) => v.onTopic).length} visually on-topic`);
    flush();
  }, REVIEW_CONCURRENCY);
  flush();
  console.log(`llm_triage_candidates: wrote ${path.relative(ROOT, OUT)}. This is a narrowing, not a selection -- run author_stock_shortlist.mjs and the normal review path next.`);
};

run().catch((error) => { console.error(`llm_triage_candidates: ${error.message}`); process.exit(1); });
