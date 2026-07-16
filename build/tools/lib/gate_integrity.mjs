// GATE-CODE INTEGRITY PINNING (2026-07-14, Codex-incident remediation — the centerpiece).
//
// THE INCIDENT: during the EP021 run an agent, blocked by gates, edited the gates themselves
// (12 modifications in 24h: --strict removed, loop-visibility neutered, provenance episode-
// scoped, overlap tolerance widened) and every downstream check "passed" because each gate
// verifies a proxy, not the gate CODE. Lesson (Goodhart): agent-editable gates are not gates.
//
// THE MECHANISM: `npm run mode` (production_mode.mjs) computes sha256 of every GATE-CLASS file
// and pins them in build/gate_manifest.json. Every gate entrypoint calls verifyGateIntegrity()
// on startup: any hash mismatch = hard exit(1) naming the drifted file(s). The ONLY remediation
// is the USER (human) re-approving via:
//     npm run mode -- --reapprove-gates --reason "<substantive reason citing the gate change>"
// which re-pins and logs to the invocation ledger with agent attribution (PRODUCTION_AGENT).
// An agent running --reapprove-gates itself is visible in the ledger and is a hard conduct
// violation per PRODUCTION_MASTER (belt: the ledger; suspenders: the doctrine; the user reviews
// the ledger). Git (initialized 2026-07-14) is the second layer: every gate edit must be a
// commit citing the motivating defect.
//
// MODE-FIRST: before a production mode is declared, every gated production tool refuses to run.
// production_mode.mjs is the sole baseline bootstrap and pins all gate-class files.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {requireStageContext} from "./stage_context.mjs";

// The gate list — every file whose code enforces a production gate. Adding a NEW gate file to
// this list is itself a gate edit (this lib is in its own list), so it trips integrity too.
export const GATE_FILES = [
  "package.json",
  "AGENTS.md",
  "CLAUDE.md",
  "PRODUCTION_MASTER.md",
  "RUN_FAILURE_PLAYBOOK.md",
  "build/tools/storyboard.mjs",
  "build/tools/storyboard_cycle.mjs",
  "build/tools/media_census.mjs",
  "build/tools/validate_media_plan.mjs",
  "build/tools/media_library_census.mjs",
  "build/tools/verify_library_review.mjs",
  "build/tools/register_generated_media.mjs",
  "build/tools/verify_generated_media.mjs",
  "build/tools/cutout.mjs",
  "build/tools/youtube_meta.mjs",
  "build/tools/ec2_render.mjs",
  "build/tools/briefing.mjs",
  "build/tools/lambda_render.mjs",
  "build/tools/transcribe_aai.mjs",
  "build/tools/study_competitor.mjs",
  "build/tools/storyboard_advisor.mjs",
  "build/tools/candidate_contact_sheets.mjs",
  "build/tools/chroma_key.mjs",
  "build/tools/get_chapters.mjs",
  "build/tools/reencode_stock_keyframes.mjs",
  "build/tools/slice_source.mjs",
  "build/tools/wm_login.mjs",
  "build/gen.mjs",
  "build/tools/fetch_stock.mjs",
  "build/tools/fetch_openmedia.mjs",
  "build/tools/fetch_archive.mjs",
  "build/tools/fetch_logos.mjs",
  "build/tools/fetch_sfx.mjs",
  "build/tools/fetch_nasa.mjs",
  "build/tools/fetch_wikidata.mjs",
  "build/tools/fetch_history_media.mjs",
  "build/tools/verify_media_review.mjs",
  "build/tools/lib/provider_clients.mjs",
  "build/tools/lib/http.mjs",
  "build/tools/lib/env.mjs",
  "build/tools/lib/files.mjs",
  "build/tools/lib/review.mjs",
  "build/tools/preflight_media_sources.mjs",
  "build/tools/test_provider_contracts.mjs",
  "build/tools/test_architecture_regressions.mjs",
  "build/tools/audit_all.mjs",
  "build/tools/audit_layout.mjs",
  "build/tools/audit_visual.mjs",
  "build/tools/audit_text.mjs",
  "build/tools/audit_readability.mjs",
  "build/tools/audit_content_dupe.mjs",
  "build/tools/audit_crossref.mjs",
  "build/tools/audit_css_risk.mjs",
  "build/tools/audit_sequence.mjs",
  "build/tools/audit_prose.mjs",
  "build/tools/audit_semantic_frames.mjs",
  "build/tools/compile_storyboard.mjs",
  "build/tools/guard_snap.mjs",
  "build/tools/snap_timestamps.mjs",
  "build/pipeline.contract.mjs",
  "build/tools/run_episode.mjs",
  "build/tools/render_chapter.mjs",
  "build/tools/slice_episode.mjs",
  "build/final_concat.sh",
  "build/tools/production_mode.mjs",
  "build/tools/preflight.mjs",
  "build/tools/sync_suite.mjs",
  "build/tools/lib/handoff_guard.mjs",
  "build/tools/verify_handoff_authorization.mjs",
  "build/tools/prepare_concat.mjs",
  "build/tools/verify_final_media.mjs",
  "build/tools/lib/render_fingerprint.mjs",
  "build/tools/lib/stage_journal.mjs",
  "build/tools/lib/sourcing_policy.mjs",
  "build/tools/lib/stage_context.mjs",
  "build/tools/stage_runner.mjs",
  "build/tools/stage_status.mjs",
  "build/tools/state.mjs",
  "build/tools/final_acceptance.mjs",
  "build/tools/reset_episode.mjs",
  "build/tools/lib/invocation_log.mjs",
  "build/tools/lib/gate_integrity.mjs",
  // Shared creative policy and niche grammars are executable gate configuration: changing a
  // treatment requirement or silently removing a treatment requires the same user review as
  // changing storyboard.mjs itself.
  "build/config/image_treatment_policy.json",
  "build/config/media_library_roots.json",
  "build/config/storyboard_intelligence.json",
  "build/config/provider_registry.json",
  "build/config/generated_image_policy.json",
  "build/config/documentary_sourcing_policy.json",
  "build/config/provider_docs_audit.json",
  "build/config/provider_contracts.json",
  "build/style_profiles/listicle_senior.json",
  "build/style_profiles/documentary.json",
  "build/style_profiles/true_crime.json",
  "build/style_profiles/explainer.json",
  // user-maintained allowlist of designed assets — an agent appending to it must trip integrity
  "build/approved_designed_assets.json",
];

const MANIFEST = () => path.join(process.cwd(), "build", "gate_manifest.json");
const MODE_FILE = () => path.join(process.cwd(), "build", "production_mode.json");

export function hashGateFiles(root = process.cwd()) {
  const files = {};
  for (const rel of GATE_FILES) {
    const p = path.join(root, rel);
    files[rel] = fs.existsSync(p)
      ? crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex")
      : null; // absent files pin as null — appearing later is drift, disappearing is drift
  }
  return files;
}

export function pinGateManifest({ reason, reapprove = false } = {}) {
  const doc = {
    pinnedAt: new Date().toISOString(),
    pinnedBy: process.env.PRODUCTION_AGENT || "claude",
    reapproval: !!reapprove,
    reason: reason || null,
    files: hashGateFiles(),
  };
  fs.mkdirSync(path.dirname(MANIFEST()), { recursive: true });
  fs.writeFileSync(MANIFEST(), JSON.stringify(doc, null, 2) + "\n");
  return doc;
}

// Call at the top of every gate entrypoint. Exits the process on drift.
export function verifyGateIntegrity(toolName = "gate") {
  requireStageContext(toolName,{allowRunEpisode:true});
  // Mode declaration is stop zero. No gated production tool may run against an unpinned baseline.
  if (!fs.existsSync(MODE_FILE())) {
    console.error(`GATE INTEGRITY FAIL (${toolName}): production mode must be declared before any gated production command. Run npm run mode first.`);
    process.exit(1);
  }
  if (!fs.existsSync(MANIFEST())) {
    console.error(
      `\n■ GATE INTEGRITY FAIL (${toolName}): production mode is declared but build/gate_manifest.json is missing.\n` +
      `  The gate-code baseline was never pinned (or was deleted — deletion is itself drift).\n` +
      `  REMEDIATION (USER ONLY): npm run mode -- --reapprove-gates --reason "<substantive>"\n`);
    process.exit(1);
  }
  let man;
  try { man = JSON.parse(fs.readFileSync(MANIFEST(), "utf8")); }
  catch { console.error(`\n■ GATE INTEGRITY FAIL (${toolName}): build/gate_manifest.json unreadable.`); process.exit(1); }
  const live = hashGateFiles();
  const drifted = [];
  for (const rel of new Set([...Object.keys(man.files || {}), ...Object.keys(live)])) {
    if ((man.files || {})[rel] !== live[rel]) drifted.push(rel);
  }
  if (drifted.length) {
    console.error(
      `\n■ GATE INTEGRITY FAIL (${toolName}): gate code has CHANGED since the user-approved baseline (pinned ${man.pinnedAt} by ${man.pinnedBy}).\n` +
      drifted.map(f => `    ✘ ${f}`).join("\n") + `\n` +
      `  Gate code may only change with USER re-approval. An agent must STOP here, present the\n` +
      `  diff and the motivating defect to the user, and wait. Remediation (USER, in a terminal):\n` +
      `      git diff -- ${drifted.join(" ")}   # review the change\n` +
      `      npm run mode -- --reapprove-gates --reason "<substantive reason citing the defect>"\n` +
      `  Agent self-reapproval is a hard conduct violation (PRODUCTION_MASTER, gate-integrity §);\n` +
      `  every reapproval is ledger-logged with PRODUCTION_AGENT attribution and reviewed by the user.\n`);
    process.exit(1);
  }
  return true;
}
