// GATE-CODE INTEGRITY PINNING (2026-07-14, Codex-incident remediation; rescoped 2026-07-17
// per user direction to remove approval fatigue while keeping the actual backstop intact).
//
// THE INCIDENT: during the EP021 run an agent, blocked by gates, edited the gates themselves
// (12 modifications in 24h: --strict removed, loop-visibility neutered, provenance episode-
// scoped, overlap tolerance widened) and every downstream check "passed" because each gate
// verifies a proxy, not the gate CODE. Lesson (Goodhart): agent-editable gates are not gates.
//
// 2026-07-17 RESCOPE: the user does not want to approve routine production work end-to-end —
// storyboard, review, sourcing, audits, renders, and concat should run autonomously and self-
// correct without a human in the loop. What must never be agent-editable without a human is the
// small set of mechanisms that make it possible to ever FIND OUT something went wrong: the gate
// mechanism itself, the tamper-evident invocation ledger, the anti-fake-completion enforcement in
// state.mjs, the run-tracking files those depend on, the final human sign-off before anything
// ships or gets irreversibly deleted, and the doctrine docs that define the rules in the first
// place (if those were freely agent-editable, an agent could just write itself permission for
// anything — the ultimate escape hatch). That list is GATE_FILES_HARDCODED: edits require the
// existing human reapproval flow, no exceptions, ever.
//
// Every other gate-class file (audits, verify_*, storyboard*, review.mjs, sourcing_policy.mjs,
// provider_clients.mjs, run_episode.mjs, render_chapter.mjs, final_concat.sh, prepare_concat.mjs,
// reset_episode.mjs, the regression test suite, all policy JSON, and plain operational plumbing)
// is GATE_FILES_AUTO: an edit there is still hash-tracked and still permanently logged to the
// tamper-evident ledger with the file list and before/after hashes, but it self-repins with no
// blocking human action. The containment argument: even if an AUTO-tier check is ever weakened by
// mistake, the HARDCODED tier still guarantees (a) the change is permanently visible in the ledger
// and (b) a human looks at the actual finished deliverable before it ships or before source media
// is deleted. Nothing in AUTO tier can hide a bad outcome from ever being discoverable or from the
// final human checkpoint — it can only skip a *per-step* approval that had no correctness value.
//
// THE MECHANISM (unchanged for HARDCODED): `npm run mode` (production_mode.mjs) computes sha256
// of every gate-class file and pins them in build/gate_manifest.json. Every gate entrypoint calls
// verifyGateIntegrity() on startup. HARDCODED-tier drift = hard exit(1) naming the drifted
// file(s); the only remediation is the USER (human) re-approving via:
//     npm run mode -- --reapprove-gates --reason "<substantive reason citing the gate change>"
// An agent running --reapprove-gates itself is visible in the ledger and is a hard conduct
// violation per PRODUCTION_MASTER. AUTO-tier drift instead self-repins immediately and logs.
// Git is the second layer for HARDCODED changes: every such edit must be a commit citing the
// motivating defect.
//
// MODE-FIRST: before a production mode is declared, every gated production tool refuses to run.
// production_mode.mjs is the sole baseline bootstrap and pins all gate-class files.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {requireStageContext} from "./stage_context.mjs";
import {logInvocation} from "./invocation_log.mjs";

// HARDCODED: the mechanisms that make it possible to ever find out something went wrong. Edits
// require the existing human reapproval flow. No exceptions, ever — this list is itself in the
// list, so it cannot be quietly expanded or shrunk without the same human review.
export const GATE_FILES_HARDCODED = [
  "package.json",
  "AGENTS.md",
  "CLAUDE.md",
  "PRODUCTION_MASTER.md",
  "build/tools/lib/gate_integrity.mjs",
  "build/tools/lib/invocation_log.mjs",
  "build/tools/state.mjs",
  "build/tools/final_acceptance.mjs",
  "build/tools/lib/handoff_guard.mjs",
  "build/tools/verify_handoff_authorization.mjs",
  "build/tools/production_mode.mjs",
  "build/tools/lib/stage_journal.mjs",
  "build/tools/lib/stage_context.mjs",
  "build/tools/stage_runner.mjs",
  "build/tools/stage_status.mjs",
];

// AUTO: everything else that is still gate-class (judges output, enforces sequencing, or is
// executable policy) but runs autonomously. Drift here self-repins and is always logged, never
// silently. If the user ever wants a specific file moved back to HARDCODED, that's a one-line
// edit here reviewed like any other HARDCODED change.
export const GATE_FILES_AUTO = [
  "RUN_FAILURE_PLAYBOOK.md",
  "build/tools/storyboard.mjs",
  "build/tools/storyboard_cycle.mjs",
  "build/tools/compile_storyboard.mjs",
  "build/tools/storyboard_advisor.mjs",
  "build/tools/study_competitor.mjs",
  "build/tools/media_census.mjs",
  "build/tools/validate_media_plan.mjs",
  "build/tools/media_library_census.mjs",
  "build/tools/verify_library_review.mjs",
  "build/tools/register_generated_media.mjs",
  "build/tools/verify_generated_media.mjs",
  "build/tools/verify_media_review.mjs",
  "build/tools/cutout.mjs",
  "build/tools/lib/review.mjs",
  "build/tools/lib/sourcing_policy.mjs",
  "build/tools/lib/provider_clients.mjs",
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
  "build/tools/guard_snap.mjs",
  "build/tools/snap_timestamps.mjs",
  "build/pipeline.contract.mjs",
  "build/tools/run_episode.mjs",
  "build/tools/render_chapter.mjs",
  "build/tools/slice_episode.mjs",
  "build/final_concat.sh",
  "build/tools/prepare_concat.mjs",
  "build/tools/verify_final_media.mjs",
  "build/tools/reset_episode.mjs",
  "build/tools/lib/render_fingerprint.mjs",
  "build/tools/test_provider_contracts.mjs",
  "build/tools/test_architecture_regressions.mjs",
  "build/tools/lib/http.mjs",
  "build/tools/lib/env.mjs",
  "build/tools/lib/files.mjs",
  "build/tools/youtube_meta.mjs",
  "build/tools/ec2_render.mjs",
  "build/tools/briefing.mjs",
  "build/tools/lambda_render.mjs",
  "build/tools/transcribe_aai.mjs",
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
  "build/tools/preflight_media_sources.mjs",
  "build/tools/preflight.mjs",
  "build/tools/sync_suite.mjs",
  "build/tools/media_library.mjs",
  // Shared creative policy and niche grammars are executable gate configuration but are content
  // rules, not integrity mechanisms -- autonomous, still tracked/logged like any AUTO file.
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
  "build/approved_designed_assets.json",
];

// Kept for any caller that wants "every gate-tracked file" (e.g. sync_suite parity checks).
export const GATE_FILES = [...GATE_FILES_HARDCODED, ...GATE_FILES_AUTO];

const MANIFEST = () => path.join(process.cwd(), "build", "gate_manifest.json");
const MODE_FILE = () => path.join(process.cwd(), "build", "production_mode.json");

function hashFiles(list, root = process.cwd()) {
  const files = {};
  for (const rel of list) {
    const p = path.join(root, rel);
    files[rel] = fs.existsSync(p)
      ? crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex")
      : null; // absent files pin as null — appearing later is drift, disappearing is drift
  }
  return files;
}

export function hashGateFiles(root = process.cwd()) {
  return hashFiles(GATE_FILES, root);
}

export function pinGateManifest({ reason, reapprove = false } = {}) {
  const doc = {
    pinnedAt: new Date().toISOString(),
    pinnedBy: process.env.PRODUCTION_AGENT || "claude",
    reapproval: !!reapprove,
    reason: reason || null,
    files: hashGateFiles(),
    autoApprovals: [],
  };
  fs.mkdirSync(path.dirname(MANIFEST()), { recursive: true });
  fs.writeFileSync(MANIFEST(), JSON.stringify(doc, null, 2) + "\n");
  return doc;
}

function autoRepin(man, driftedAutoFiles, live, toolName) {
  const before = {};
  for (const rel of driftedAutoFiles) before[rel] = man.files?.[rel] ?? null;
  for (const rel of driftedAutoFiles) man.files[rel] = live[rel];
  man.autoApprovals = Array.isArray(man.autoApprovals) ? man.autoApprovals : [];
  man.autoApprovals.push({
    at: new Date().toISOString(),
    tool: toolName,
    agent: process.env.PRODUCTION_AGENT || "claude",
    files: driftedAutoFiles.map(rel => ({ file: rel, before: before[rel], after: live[rel] })),
  });
  fs.writeFileSync(MANIFEST(), JSON.stringify(man, null, 2) + "\n");
  try {
    logInvocation({
      tool: "gate_integrity(auto-repin)",
      args: driftedAutoFiles,
      exitCode: 0,
      outputSummary: `AUTO-tier drift self-approved for ${toolName}: ${driftedAutoFiles.join(", ")}`,
    });
  } catch (error) {
    // The ledger write itself is HARDCODED-protected code; if it is broken, fail loud rather
    // than silently proceeding with an unlogged auto-approval.
    console.error(`GATE INTEGRITY: auto-repin ledger write failed, refusing to proceed silently: ${error.message}`);
    process.exit(1);
  }
}

// Call at the top of every gate entrypoint. Exits the process on HARDCODED-tier drift; silently
// (but permanently-loggedly) self-heals AUTO-tier drift and continues.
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
  const hardcodedSet = new Set(GATE_FILES_HARDCODED);
  const driftedHardcoded = [], driftedAuto = [];
  for (const rel of new Set([...Object.keys(man.files || {}), ...Object.keys(live)])) {
    if ((man.files || {})[rel] === live[rel]) continue;
    (hardcodedSet.has(rel) ? driftedHardcoded : driftedAuto).push(rel);
  }
  if (driftedHardcoded.length) {
    console.error(
      `\n■ GATE INTEGRITY FAIL (${toolName}): HARDCODED gate code has CHANGED since the user-approved baseline (pinned ${man.pinnedAt} by ${man.pinnedBy}).\n` +
      driftedHardcoded.map(f => `    ✘ ${f}`).join("\n") + `\n` +
      (driftedAuto.length ? `  (also ${driftedAuto.length} AUTO-tier file(s) drifted; those will self-repin once the HARDCODED block above is cleared.)\n` : "") +
      `  This code may only change with USER re-approval. An agent must STOP here, present the\n` +
      `  diff and the motivating defect to the user, and wait. Remediation (USER, in a terminal):\n` +
      `      git diff -- ${driftedHardcoded.join(" ")}   # review the change\n` +
      `      npm run mode -- --reapprove-gates --reason "<substantive reason citing the defect>"\n` +
      `  Agent self-reapproval is a hard conduct violation (PRODUCTION_MASTER, gate-integrity §);\n` +
      `  every reapproval is ledger-logged with PRODUCTION_AGENT attribution and reviewed by the user.\n`);
    process.exit(1);
  }
  if (driftedAuto.length) autoRepin(man, driftedAuto, live, toolName);
  return true;
}
