#!/usr/bin/env node
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { TREATMENT_ID, PARAMS_SCHEMA, validateParams, render, frameState, EFFECT_CAPS } from "../treatments/atmosphere.mjs";
import { resolveLookProfile } from "./lib/creative_director.mjs";
import { resolveLookLayer, gradeToCssFilter } from "./lib/look_layer.mjs";
import { renderTreatmentFragment } from "./lib/treatment_registry.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
assert.equal(TREATMENT_ID, "atmosphere");
assert.deepEqual(PARAMS_SCHEMA.required, ["seed"]);
assert.equal(validateParams({}).valid, false);
assert.equal(validateParams({ seed: "fixture", effects: { grain: 0.5, particles: 0.4 } }).valid, true);
assert.equal(validateParams({ seed: "fixture", effects: { grain: 1.1 } }).valid, false);

const params = { seed: "same-seed", effects: { grain: 0.8, flicker: 0.8, particles: 0.8 }, particleCount: 4 };
const beat = { id: "beat-01", durationSec: 4 };
const look = { palette: { ink: "#101827", paper: "#fff", signal: "#ffc53d" }, typography: { display: "Arial" }, canvas: { width: 1920, height: 1080, fps: 25 } };
const first = frameState({ params, beat, t: 2 });
frameState({ params, beat, t: 3 });
frameState({ params, beat, t: 0.5 });
const again = frameState({ params, beat, t: 2 });
assert.deepEqual(first, again, "frame state must not accumulate across seeks");
assert.ok(first.effects.grain.intensity <= EFFECT_CAPS.grain);
assert.ok(first.effects.flicker.intensity <= EFFECT_CAPS.flicker);
assert.ok(first.effects.particles.intensity <= EFFECT_CAPS.particles);

const fragment = render({ params, look, beat, canvas: look.canvas });
assert.match(fragment.html, /^<div class="tr-atmosphere"[\s\S]*<\/div>$/);
assert.match(fragment.html, /data-treatment="atmosphere"/);
assert.equal(fragment.assets.length, 0);
assert.ok(fragment.css.includes('.tr-atmosphere[data-beat="beat-01"]'));
assert.ok(fragment.timeline.includes("power3.out"));
assert.ok(fragment.qa.expectElements.includes("grain"));
const dispatched = renderTreatmentFragment({
  treatment: { id: "atmosphere", paramsSchema: PARAMS_SCHEMA },
  renderer: { TREATMENT_ID, PARAMS_SCHEMA, validateParams, render },
}, { params, look, beat, canvas: look.canvas });
assert.equal(dispatched.assets.length, 0);
assert.match(dispatched.html, /data-treatment="atmosphere"/);

const grocery = resolveLookLayer(resolveLookProfile(root, { domain_strategy: "grocery-label-investigation" }), { id: "shot-1", treatmentId: "still-motion" }, {}, { seed: "g" });
const space = resolveLookLayer(resolveLookProfile(root, { domain_strategy: "space-explainer" }), { id: "space-1", treatmentId: "still-motion" }, {}, { seed: "s" });
const landmark = resolveLookLayer(resolveLookProfile(root, { domain_strategy: "landmark-history" }), { id: "archive-1", treatmentId: "evidence-card", productionClass: "source-document" }, {}, { seed: "l" });
assert.ok(grocery.effects.some((effect) => effect.id === "grain"));
assert.ok(space.effects.some((effect) => effect.id === "particles"));
assert.ok(landmark.effects.some((effect) => effect.id === "paper-texture"));
assert.equal(resolveLookLayer(resolveLookProfile(root, { domain_strategy: "grocery-label-investigation" }), {}, {}, { effects: { grain: 1 } }).effects.find((effect) => effect.id === "grain").intensity, 0.3);
assert.equal(landmark.grade, null, "evidence beats must preserve document colour accuracy");
assert.match(gradeToCssFilter("deep-blue-teal"), /saturate/);
assert.equal(resolveLookLayer({ look: resolveLookProfile(root, { domain_strategy: "space-explainer" }), beat: { treatmentId: "document" }, treatmentParams: {} }).grade, null);

console.log("test_atmosphere_look_layer: PASS (contract, deterministic seek state, caps, three look profiles, evidence grade hold)");
