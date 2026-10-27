#!/usr/bin/env node
// Upstream conformance (user hard rule 2026-10-27): everything HyperFrames, the HyperFrames app/CLI and Remotion is done exactly as
// their docs, sites, skills and CLI output say: install, catalogue/template use, wiring, rendering. Never a guessed or invented path.
// Enforcement: every engine file that integrates them cites the official source it follows (an UPSTREAM-DOCS: line naming a docs URL,
// a skill reference or the CLI output it mirrors). The uncited baseline below is the 2026-10-27 inventory; it may only shrink as the
// conformance audit aligns each file. New orders that touch these files must carry official design refs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runEngineOnly} from "./lib/director_tooling.mjs";
import {OFFICIAL_SOURCE_PATTERN, orderUpstreamProblem, upstreamIntegrationFiles} from "./lib/upstream_conformance.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CITATION = /UPSTREAM-DOCS:\s*(.+)/g;

const UNCITED_BASELINE = Object.freeze([
  "build/tools/audit_all.mjs",
  "build/tools/audit_layout.mjs",
  "build/tools/audit_render_signature.mjs",
  "build/tools/author_sfx_autoplace.mjs",
  "build/tools/author_storyboard_draft.mjs",
  "build/tools/briefing.mjs",
  "build/tools/build_catalog_index.mjs",
  "build/tools/calibrate_treatment_reviewer.mjs",
  "build/tools/channel_init.mjs",
  "build/tools/competitor_benchmark.mjs",
  "build/tools/creative_author_bridge.mjs",
  "build/tools/cutout.mjs",
  "build/tools/declare_treatment_capabilities.mjs",
  "build/tools/ec2_render.mjs",
  "build/tools/ecosystem_census.mjs",
  "build/tools/hyperframes_render_cli.mjs",
  "build/tools/lambda_render.mjs",
  "build/tools/lib/ambience_planner.mjs",
  "build/tools/lib/assembly_handoff.mjs",
  "build/tools/lib/capability_lease.mjs",
  "build/tools/lib/catalog_item_qualification.mjs",
  "build/tools/lib/catalog_mount_harness.mjs",
  "build/tools/lib/catalog_qualification_identity.mjs",
  "build/tools/lib/catalog_treatments.mjs",
  "build/tools/lib/catalog_visual_review.mjs",
  "build/tools/lib/ecosystem_sources.mjs",
  "build/tools/lib/evidence_card.mjs",
  "build/tools/lib/fair_use_fallback.mjs",
  "build/tools/lib/freshness.mjs",
  "build/tools/lib/gate_file_tiers.mjs",
  "build/tools/lib/generic_catalog_emission.mjs",
  "build/tools/lib/handoff_guard.mjs",
  "build/tools/lib/hardening_test_catalog.mjs",
  "build/tools/lib/hyperframes_binaries.mjs",
  "build/tools/lib/hyperframes_catalog.mjs",
  "build/tools/lib/hyperframes_registry_watch.mjs",
  "build/tools/lib/hyperframes_render_wrapper.mjs",
  "build/tools/lib/hyperframes_version.mjs",
  "build/tools/lib/image_treatment.mjs",
  "build/tools/lib/maintenance.mjs",
  "build/tools/lib/maintenance_auto_adopt.mjs",
  "build/tools/lib/maintenance_dependencies.mjs",
  "build/tools/lib/maintenance_digest.mjs",
  "build/tools/lib/model3d_turntable.mjs",
  "build/tools/lib/p05_claude_judge.mjs",
  "build/tools/lib/p05_moment_index.mjs",
  "build/tools/lib/p12_delivery_supplier.mjs",
  "build/tools/lib/p12_delivery_writer.mjs",
  "build/tools/lib/p_chapter_audio.mjs",
  "build/tools/lib/p_chapter_audit.mjs",
  "build/tools/lib/p_production_media_services.mjs",
  "build/tools/lib/p_readiness.mjs",
  "build/tools/lib/p_render_adapters.mjs",
  "build/tools/lib/p_still_derivations.mjs",
  "build/tools/lib/provider_contract_watch.mjs",
  "build/tools/lib/qualification_identity.mjs",
  "build/tools/lib/remote_media.mjs",
  "build/tools/lib/remotion_sidecar_render.mjs",
  "build/tools/lib/render_oracle.mjs",
  "build/tools/lib/ship_phase_reuse.mjs",
  "build/tools/lib/treatment_check_gate.mjs",
  "build/tools/lib/treatment_fixture_qa.mjs",
  "build/tools/lib/treatment_qa_review.mjs",
  "build/tools/llm_draft_storyboard.mjs",
  "build/tools/maintenance_daily.mjs",
  "build/tools/media_census.mjs",
  "build/tools/p04_discovery.mjs",
  "build/tools/p07_base_allocation.mjs",
  "build/tools/p09_audio_plan.mjs",
  "build/tools/p11_render_chapters.mjs",
  "build/tools/preflight.mjs",
  "build/tools/publish_treatment_qualification.mjs",
  "build/tools/qualify_catalog_items.mjs",
  "build/tools/remotion_library_intake.mjs",
  "build/tools/render_catalog_adopted_fixture.mjs",
  "build/tools/render_chapter.mjs",
  "build/tools/render_treatment_fixture.mjs",
  "build/tools/run_episode.mjs",
  "build/tools/snapshot_regression.mjs",
  "build/tools/storyboard.mjs",
  "build/tools/sync_suite.mjs",
  "build/treatments/catalog_adopted.mjs",
  "build/treatments/comparison.mjs",
  "build/treatments/diagram.mjs",
  "build/treatments/map-common.mjs",
  "build/treatments/stat-callout.mjs",
  "build/treatments/still-motion.mjs",
  "build/treatments/tracked-annotation.mjs",
  "build/treatments/video.mjs",
]);

const files = upstreamIntegrationFiles(ROOT);
const uncited = [], badCitations = [];
for (const rel of files) {
  const citations = [...fs.readFileSync(path.join(ROOT, rel), "utf8").matchAll(CITATION)].map(match => match[1]);
  if (!citations.length) uncited.push(rel);
  else if (!citations.every(text => OFFICIAL_SOURCE_PATTERN.test(text))) badCitations.push(rel);
}
assert.deepEqual(badCitations, [], `UPSTREAM-DOCS: lines must name an official HyperFrames/Remotion doc URL, skill reference or CLI --json output: ${badCitations.join(", ")}`);
const unexpected = uncited.filter(rel => !UNCITED_BASELINE.includes(rel));
assert.deepEqual(unexpected, [], `HyperFrames/Remotion integration files must cite the official source they follow (UPSTREAM-DOCS: line); new uncited: ${unexpected.join(", ")}`);
assert.ok(uncited.length <= UNCITED_BASELINE.length, "the uncited integration baseline may only shrink");

// Orders written from this rule on (W791+) that change an integration file must cite official design refs.
runEngineOnly(ROOT, "upstream conformance: order design refs", () => {
  const ordersDir = path.join(ROOT, "plan/orders"), missing = [];
  for (const id of fs.readdirSync(ordersDir)) {
    const order = path.join(ordersDir, id, `${id}.md`);
    if (fs.existsSync(order) && orderUpstreamProblem(fs.readFileSync(order, "utf8"), id, files)) missing.push(id);
  }
  // The guard itself: an order without official refs is refused, one with them passes.
  const sample = rel => `Files:
- ${rel}
Changes:
`;
  assert.ok(orderUpstreamProblem(`Design refs: our own idea
${sample(files[0])}`, "W999", files), "an order without official refs is refused");
  assert.equal(orderUpstreamProblem(`Design refs: https://hyperframes.heygen.com/docs
${sample(files[0])}`, "W999", files), null, "official refs pass");
  assert.deepEqual(missing, [], `orders changing HyperFrames/Remotion integration files must cite official design refs: ${missing.join(", ")}`);
});
console.log(`test_upstream_conformance: PASS (${files.length} integration files, ${uncited.length}/${UNCITED_BASELINE.length} uncited baseline)`);
