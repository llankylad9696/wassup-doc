import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  EVIDENCE_CARD_TIER,
  createEvidenceCardSpec,
  evidenceCardEligibility,
  evidenceCardSpecHash,
  registerEvidenceCardSpecs,
  renderEvidenceCardHtml,
  validateEvidenceCardSpec,
} from "./lib/evidence_card.mjs";
import { sourcingTierOrder } from "./lib/sourcing_policy.mjs";
import { terminalReviewGapEligibility } from "./lib/autopilot_supervisor.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const TEST_EPISODE = ["EP", "900"].join("");
const source = {
  id: "source-1",
  claimText: "The cited ingredient line lists whole grain as the first ingredient.",
  name: "Ingredient record",
  publisher: "Example Publisher",
  date: "2026-01-15",
  url: "https://example.test/source-1",
};
const evidence = {
  evidenceBearing: true,
  productionClass: "product-proof",
  mediaType: "image",
  evidenceSources: [source],
  fallbackLadder: ["owned-library", "stock-api", EVIDENCE_CARD_TIER],
};

assert.equal(evidenceCardEligibility(evidence).eligible, true, "sourced evidence-bearing beat is eligible");
assert.equal(evidenceCardEligibility({ ...evidence, evidenceSources: [] }).reason, "no-source-record", "missing source is typed at S09");
assert.equal(evidenceCardEligibility({ ...evidence, actionIsEvidence: true }).reason, "action-is-evidence", "action-as-evidence stays temporal");
assert.equal(evidenceCardEligibility({ ...evidence, evidenceBearing: false, productionClass: "illustrative" }).eligible, false, "illustrative beats do not enter the evidence-card rung");

const ordered = sourcingTierOrder({ policy: { fallbackOrder: ["owned-library", "stock-api", "designed-scene", "generated-last"] } });
assert.deepEqual(ordered, ["owned-library", "stock-api", "designed-scene", EVIDENCE_CARD_TIER, "generated-last"], "evidence-card sits immediately before generated-last");
assert.deepEqual(sourcingTierOrder(ordered), ordered, "tier ordering is idempotent");

const terminalRecord = { ...evidence, name: "proof-gap" };
const terminal = terminalReviewGapEligibility({
  gap: { name: "proof-gap", classification: "semantic_exhausted", reason: "no candidate cleared review" },
  record: terminalRecord,
});
assert.deepEqual(
  { eligible: terminal.eligible, kind: terminal.kind, assignmentResolution: terminal.assignmentResolution },
  { eligible: true, kind: EVIDENCE_CARD_TIER, assignmentResolution: EVIDENCE_CARD_TIER },
  "semantic-exhausted sourced evidence resolves to the evidence-card assignment",
);
const noSourceTerminal = terminalReviewGapEligibility({
  gap: { name: "no-source", classification: "semantic_exhausted" },
  record: { ...terminalRecord, name: "no-source", evidenceSources: [] },
});
assert.equal(noSourceTerminal.eligible, false, "rows without a cited claim remain typed stops");
assert.notEqual(noSourceTerminal.assignmentResolution, EVIDENCE_CARD_TIER, "no-source rows never receive evidence-card resolution");

const spec = createEvidenceCardSpec({
  episode: TEST_EPISODE,
  beatId: "beat-proof",
  allocationId: "beat-proof-primary",
  timelineStartSec: 1,
  timelineEndSec: 4,
  sources: [source],
});
assert.equal(validateEvidenceCardSpec(spec, { episode: TEST_EPISODE }).length, 0, "hash-bound rights-clean spec validates");
assert.equal(spec.specSha256, evidenceCardSpecHash(spec), "spec hash excludes only its self-hash field");
const tampered = { ...spec, claimText: "A different claim" };
assert.match(validateEvidenceCardSpec(tampered, { episode: TEST_EPISODE }).join("; "), /specSha256/);

const root = makeTestTempDir("evidence-card-test-");
try {
  const registered = registerEvidenceCardSpecs({ root, episode: TEST_EPISODE, specs: [spec] });
  const manifest = JSON.parse(fs.readFileSync(path.join(root, registered.file), "utf8"));
  assert.equal(manifest.kind, "evidence-card-registry");
  assert.equal(manifest.assets[0].specSha256, spec.specSha256);
  assert.deepEqual(manifest.assets[0].rights, { basis: "project-designed", sources: [source.url] });
} finally {
  removeTempDirSafe(root);
}

const html = renderEvidenceCardHtml(spec, { id: "smoke" });
assert.match(html, /The cited ingredient line lists whole grain/);
assert.match(html, /Source: Ingredient record/);
assert.match(html, /Example Publisher/);
assert.match(html, /2026-01-15/);
assert.match(html, /smoke_claim/);

console.log("test_evidence_card: PASS (eligibility, ladder, terminal routing, registration, renderer smoke)");
