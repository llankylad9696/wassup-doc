#!/usr/bin/env node
// RETIRED (2026-07-22, user directive): Wassup Doc is now a standalone project with its own
// self-contained git repo (see build/tools/media_library.mjs's CANONICAL_ROOT for the matching
// fix on the media-reuse side). Webber/Herzchild were already retired earlier; SIBLINGS had
// shrunk to just Wassup Doc itself -- syncing a project to itself was already meaningless, and
// the user explicitly does not want any remaining parent/sibling reference or cross-project
// syncing. CANONICAL/SIBLINGS/SHARED constants are kept (still imported by preflight.mjs) but
// SIBLINGS is now empty, so the sync-execution path below and preflight's parity check are both
// permanently no-ops rather than pointing at TQP hyper.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("sync_suite.mjs");

// PORTABILITY (2026-08-06): this was the literal absolute path of one developer's Windows desktop
// checkout, so on any other machine (or any other channel) path.join(CANONICAL, ...) pointed at a
// directory that does not exist. This project is standalone -- it IS its own canonical suite -- so
// the default is now the repo root, and a real multi-project setup points SUITE_CANONICAL_ROOT at
// the parent checkout instead. Behaviour is unchanged today: SIBLINGS is empty, so both the sync
// path below and preflight.mjs's parity check remain no-ops either way.
export const CANONICAL = process.env.SUITE_CANONICAL_ROOT || path.resolve(fileURLToPath(import.meta.url), "..", "..", "..");
export const SIBLINGS = [];
// Files identical across all projects (channel-specific configs are NOT in this list:
// spell_config.json, audit_geometry.json, gen.mjs, final_concat.sh stay per-project).
export const SHARED = [
  "build/tools/transcribe_aai.mjs",
  "build/tools/transcribe_fast.py",
  "build/tools/audit_all.mjs", "build/tools/audit_layout.mjs", "build/tools/audit_text.mjs", "build/tools/audit_visual.mjs",
  "build/tools/audit_readability.mjs", "build/tools/audit_content_dupe.mjs", "build/tools/audit_crossref.mjs",
  "build/tools/audit_css_risk.mjs",
  "build/tools/cutout.mjs", "build/tools/chroma_key.mjs",
  "build/tools/youtube_meta.mjs", "build/tools/preflight.mjs", "build/tools/preflight_media_sources.mjs", "build/tools/sync_suite.mjs",
  "build/config/provider_registry.json", "build/config/provider_contracts.json", "build/config/provider_docs_audit.json", "build/config/image_treatment_policy.json",
  "build/tools/state.mjs", "build/tools/render_chapter.mjs", "build/tools/briefing.mjs",
  "build/tools/slice_episode.mjs", "build/tools/reset_episode.mjs", "build/tools/lambda_render.mjs",
  "build/tools/ec2_render.mjs",
  "build/tools/aws/ec2-trust-policy.json", "build/tools/aws/ec2-s3-policy.json",
  // Overhaul 2026-07-12: timing enforcement, contract, sources, storyboard engine
  "build/tools/snap_timestamps.mjs", "build/tools/guard_snap.mjs",
  "build/pipeline.contract.mjs", "build/tools/storyboard.mjs", "build/tools/study_competitor.mjs",
  "build/tools/wm_login.mjs", "build/tools/run_episode.mjs",
  "build/tools/slice_source.mjs", "build/tools/storyboard_advisor.mjs",
  "build/tools/lib/invocation_log.mjs", "build/tools/fetch_history_media.mjs",
  "build/tools/lib/http.mjs", "build/tools/media_library.mjs",
  "build/tools/lib/sourcing_policy.mjs", "build/tools/lib/provider_clients.mjs", "build/config/documentary_sourcing_policy.json",
  // generated_image_policy.json / register_generated_media.mjs / verify_generated_media.mjs removed
  // from SHARED 2026-07-21: Wassup Doc's real-brand-depiction generation policy
  // (generated_image_profile.json) has genuinely diverged from TQP hyper's historical-documentary
  // anti-hallucination disclosure rules -- these are channel-specific now, not shared canon.
  "build/tools/validate_media_plan.mjs", "build/tools/media_library_census.mjs",
  "build/tools/verify_library_review.mjs", "build/tools/verify_media_review.mjs",
  "build/tools/media_census.mjs", "build/tools/storyboard_cycle.mjs",
  "build/tools/lib/stage_journal.mjs", "build/tools/lib/stage_context.mjs",
  "build/tools/stage_runner.mjs", "build/tools/stage_status.mjs",
  "build/tools/test_architecture_regressions.mjs", "RUN_FAILURE_PLAYBOOK.md",
  "build/tools/verify_handoff_authorization.mjs",
  "build/tools/prepare_concat.mjs", "build/tools/verify_final_media.mjs",
  "build/tools/lib/render_fingerprint.mjs", "build/gen.mjs", "build/final_concat.sh",
  "build/tools/lib/handoff_guard.mjs",
  // 2026-07-14 Codex-incident remediation: gate-code integrity pinning, prose/meta detector,
  // semantic frame QA. build/approved_designed_assets.json is per-project USER content — NOT
  // synced (seeded empty once, then user-maintained; it is integrity-pinned in each project).
  "build/tools/lib/gate_integrity.mjs",
  "build/tools/audit_prose.mjs",
  "build/tools/audit_semantic_frames.mjs",
  // 2026-07-13 architecture upgrade: sequence auditor, storyboard compiler/verifier, dual-agent
  // mode tool, shared schemas, roadmap + agent-neutral entry docs. channel_profile.json DATA
  // stays per-project (build/intelligence/ is NOT synced) — only its schema is shared.
  "build/tools/audit_sequence.mjs", "build/tools/compile_storyboard.mjs", "build/tools/production_mode.mjs",
  "build/schemas/channel_profile.schema.json", "build/schemas/candidate_score.schema.json",
  "build/schemas/semantic_beats.schema.json", "build/schemas/production_mode.schema.json",
  "build/schemas/render_plan.schema.json", "build/schemas/edit_dna_v2.schema.json",
  // SYSTEM_ARCHITECTURE.md, CROSS_PROJECT_UPDATE_HANDOFF.md and SUITE_LESSONS.md were deleted
  // 2026-08-07 (build/audit/DOCTRINE_CONFLICTS.md E). Harmless while SIBLINGS is empty and this
  // tool exits early, but a stale name here would silently sync nothing if a sibling returned.
  "MIGRATION_ROADMAP.md", "AGENTS.md",
  "build/style_profiles/listicle_senior.json", "build/style_profiles/documentary.json",
  "build/style_profiles/true_crime.json", "build/style_profiles/explainer.json",
  "RESOURCES.md", "CAPABILITIES.md", "PRODUCTION_MASTER.md",
  "hyperframes.json", "AWS_GUIDE.md", "SESSION_START_PROMPT.md",
  ".hyperframes/lambda-stack-hyperframes-suite.json",
];
// NOTE (2026-07-12): gen.mjs stays per-project (channel-specific), so the guard_snap import,
// three-phase itemTakeover, and SFX scheduler changes made in the canonical gen.mjs must be
// PORTED into each sibling's gen.mjs by hand when that channel's next episode starts. The
// shared guard/snap/audit tools will hard-fail there until the port is done — by design.

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (SIBLINGS.length === 0) {
    console.log("✔ sync_suite.mjs is retired -- SIBLINGS is empty (no parent/sibling project to sync with). Nothing to do.");
    process.exit(0);
  }
  let copied = 0, warns = 0;
  const srcPkg = JSON.parse(fs.readFileSync(path.join(CANONICAL, "package.json"), "utf8"));
  for (const proj of SIBLINGS) {
    for (const rel of SHARED) {
      const src = path.join(CANONICAL, rel), dst = path.join(proj, rel);
      if (!fs.existsSync(src)) { console.log(`!  missing in canonical: ${rel}`); warns++; continue; }
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      const same = fs.existsSync(dst) && fs.readFileSync(src).equals(fs.readFileSync(dst));
      if (!same) { fs.copyFileSync(src, dst); copied++; console.log(`→  ${path.basename(proj)}: ${rel}`); }
    }
    // pin parity + shared scripts: hyperframes devDependency + canonical npm scripts must match
    const pkgPath = path.join(proj, "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    let pkgDirty = false;
    const want = srcPkg.devDependencies.hyperframes;
    if (pkg.devDependencies?.hyperframes !== want) {
      pkg.devDependencies.hyperframes = want;
      console.log(`→  ${path.basename(proj)}: hyperframes pin → ${want}  (run npm install there)`);
      pkgDirty = true; copied++;
    }
    // sync canonical scripts that must be identical across projects (tooling, not channel config)
    const SHARED_SCRIPTS = ["preflight","media:preflight","briefing","sync","state","stock","logos","openmedia",
      "cutout","audit","audit:layout","audit:text","audit:visual","ytmeta","render:ch","slice","reset",
      "lambda:render","render:spot","transcribe",
      "snap","archive","sfx","nasa","wikidata","study","storyboard","storyboard:cycle","storyboard:advisor",
      "storyboard:compile","audit:sequence","mode","verify:pipeline","audit:prose","audit:semantic",
      "media:plan","media:library","media:library-review","media:generated-register","media:generated-review",
      "history:review","media:census","resume","test:providers","test:architecture"];
    for (const s of SHARED_SCRIPTS) {
      if (srcPkg.scripts?.[s] && pkg.scripts?.[s] !== srcPkg.scripts[s]) {
        if (!pkg.scripts) pkg.scripts = {};
        pkg.scripts[s] = srcPkg.scripts[s];
        console.log(`→  ${path.basename(proj)}: script "${s}" → ${srcPkg.scripts[s]}`);
        pkgDirty = true; copied++;
      }
    }
    if (pkgDirty) fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  }
  // MID-PRODUCTION GATE-CHANGE WARNING (2026-07-14 gate-integrity doctrine): if a sibling has an
  // ACTIVE production (production_mode.json present), syncing gate code into it changes gates
  // mid-production there — its pinned gate_manifest.json will (correctly) trip on the next gate
  // run until the USER re-approves in that project.
  for (const proj of SIBLINGS) {
    const mp = path.join(proj, "build", "production_mode.json");
    if (fs.existsSync(mp)) {
      let ep = "?"; try { ep = JSON.parse(fs.readFileSync(mp, "utf8")).episode; } catch {}
      console.error(`\n⚠⚠ ${path.basename(proj)} has an ACTIVE production (${ep}) — this sync changed gate code MID-PRODUCTION there.`);
      console.error(`   Its gate-integrity manifest will hard-stop every gate until the USER reviews the diff and runs, in that project:`);
      console.error(`     npm run mode -- --reapprove-gates --episode ${ep === "?" ? "EPxxx" : ep} --validation-evidence <repo-local-json> --reason "suite sync <date>: <what changed and why>"`);
    }
  }
  console.log(copied ? `\n✔ synced ${copied} item(s) from canonical. Re-run preflight in siblings.`
                     : "\n✔ suite already in parity — nothing to sync.");
  if (copied) console.log(`  gate manifests: siblings re-pin automatically at their next \`npm run mode\` (new episode); an in-flight episode needs direct user approval or an active scoped delegated-build re-pin with fresh validation evidence.`);
  process.exit(warns ? 1 : 0);
}
