#!/usr/bin/env node
// Static/offline proof that every registry renderer has a deterministic dispatch marker and
// every generated composition consumes the resolved look contract. No stage or render is run.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadTreatmentRegistry, treatmentMarkupAttributes } from "./lib/treatment_registry.mjs";
import { resolveLookProfile } from "./lib/creative_director.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const source = fs.readFileSync(path.join(root, "build", "gen.mjs"), "utf8");
const registry = loadTreatmentRegistry(root);
assert.match(source, /resolveTreatment\(/);
assert.match(source, /treatmentMarkupAttributes\(/);
assert.match(source, /--look-grade:/);
assert.match(source, /--font-display:/);
for (const treatment of registry.treatments) {
  const attrs = treatmentMarkupAttributes(treatment, { grade: "fixture", textureOverlay: "fixture" }, { treatmentParams: {} });
  assert.match(attrs, new RegExp(`data-treatment-id="${treatment.id}"`));
  assert.match(attrs, new RegExp(`data-treatment-renderer="${treatment.renderer.module.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
  if (treatment.renderer.kind === "subcomposition") assert.match(attrs, /data-composition-src=/);
}
for (const strategy of ["grocery-label-investigation", "space-explainer", "landmark-history"]) {
  const look = resolveLookProfile(root, { domain_strategy: strategy });
  assert.ok(look.canvas.width > 0 && look.canvas.height > 0 && look.canvas.fps > 0);
  assert.ok(look.brand && look.grade && look.typography.display && look.typography.body);
}
console.log(`test_treatment_dispatch: PASS (${registry.treatments.length} registry renderers; look CSS contract present)`);
