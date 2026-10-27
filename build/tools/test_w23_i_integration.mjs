#!/usr/bin/env node
// W23-I provider-free integration fixtures. No package scripts, network, or episode state.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { selectAutomaticGenerationRoute, materializeResidualPackets, buildResidualCommands, runResiduals } from "./run_generated_residuals.mjs";
import { prepareGeodataForBeat } from "./lib/geodata_acquisition.mjs";
import { assertApprovedImageRoute, recordApprovedImageRouteFailure, selectApprovedImageRoute } from "./lib/generated_image_route_policy.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("w23-i-");
const routeAvailable={"codex-in-house":true};
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); return file; };
try {
  const approvedRouteProfile = { routeOrder: ["codex-in-house"], routes: { "codex-in-house": { provider: "codex-subscription", enabled: true, automatic: true, declaredRun: true, manual: true, models: ["gpt-image-2"] } } };
  assert.equal(selectAutomaticGenerationRoute(approvedRouteProfile, { availability: routeAvailable }).id, "codex-in-house");
  assert.equal(selectApprovedImageRoute(approvedRouteProfile, { availability: routeAvailable }).id, "codex-in-house");
  assert.equal(assertApprovedImageRoute({ profile: approvedRouteProfile, routeId: "codex-in-house", mode: "automatic" }).id, "codex-in-house");
  assert.throws(() => selectApprovedImageRoute(approvedRouteProfile, { availability: { "codex-in-house": false } }), error => error.code === "generated_image_no_available_route");
  assert.throws(() => selectAutomaticGenerationRoute({ routeOrder: ["codex-in-house"], routes: { "codex-in-house": { provider: "codex-subscription", enabled: true, automatic: true, models: ["gpt-image-3"] } } }), error => error.code === "generated_image_model_policy_invalid");
  assert.throws(() => assertApprovedImageRoute({ profile: approvedRouteProfile, routeId: "pollinations-api", mode: "automatic" }), error => error.code === "generated_image_route_unsupported");

  write("build/config/generated_image_profile.json", { schemaVersion: 1, modelFamily: "gpt-image-2", routeOrder: ["codex-in-house"], routes: { "codex-in-house": { provider: "codex-subscription", enabled: true, automatic: true, declaredRun: true, manual: true, models: ["gpt-image-2"] }, "ai33-api": { provider: "ai33", enabled: false, automatic: false, declaredRun: false, manual: false }, "pollinations-api": { provider: "pollinations", enabled: false, automatic: false, declaredRun: false, manual: false } }, quality: "high", target: { aspectRatio: "16:9", width: 1920, height: 1080 }, disclosure: { required: false } });
  const residual = { allocationId: "fixture-allocation", beatId: "fixture-beat", prompt: "A substantive documentary reconstruction with named product, factual constraints, natural light, coherent geometry, and full-frame composition.", intendedUse: "fixture", factualConstraints: ["fact"], sourceNotes: ["source"], priorMissEvidence: [{ provider: "fixture", outcome: "zero" }] };
  const fixtureEpisode = ["EP", "888"].join("");
  write("build/generated_residual_plan.json", { schemaVersion: 1, episode: fixtureEpisode, residuals: [residual] });
  write("assets/history/_review/terminal_miss_attestation.json", { schemaVersion: 1, episode: fixtureEpisode, terminalMisses: [{ allocationId: residual.allocationId }] });
  write("build/media_plan.json", {schemaVersion:3,episode:fixtureEpisode,items:[{name:"fixture-generated",beatId:residual.beatId,allocationId:residual.allocationId,mediaType:"image",productionClass:"contextual-media",visualRole:"narrative-broll",evidenceBearing:false,actionRequirement:{mode:"none"},outcome:"generated-selected",tier:"generated-last",illustrativeOnly:true,generationDisclosure:"Illustrative visual only; not archival media; no specific real person, document, place, or event is depicted as authentic."}]});
  const packets = materializeResidualPackets({ root, episode: fixtureEpisode, planFile: path.join(root, "build/generated_residual_plan.json"), attestationFile: path.join(root, "assets/history/_review/terminal_miss_attestation.json"), availability: routeAvailable });
  assert.equal(packets[0].packet.generationRoute, "codex-in-house");
  assert.equal(packets[0].packet.visualRole,"narrative-broll");
  assert.equal(packets[0].packet.illustrativeOnly,true);
  assert.match(packets[0].packet.generationDisclosure,/no specific real person.*is depicted as authentic/);
  assert.match(packets[0].packet.prompt,/clearly illustrative, non-photorealistic/);
  assert.match(packets[0].packet.prompt,/Do not depict or imitate a specific real person, document, named place, or historical event as authentic/);
  write("build/media_plan.json", {schemaVersion:3,episode:fixtureEpisode,items:[{name:"fixture-generated",beatId:residual.beatId,allocationId:residual.allocationId,mediaType:"image",productionClass:"source-document",visualRole:"evidence",evidenceBearing:true,actionRequirement:{mode:"none"},outcome:"generated-selected",tier:"generated-last",illustrativeOnly:true}]});
  assert.throws(()=>materializeResidualPackets({root,episode:fixtureEpisode,planFile:path.join(root,"build/generated_residual_plan.json"),attestationFile:path.join(root,"assets/history/_review/terminal_miss_attestation.json"),availability:routeAvailable}),error=>error.code==="generated_residual_role_forbidden","evidence-role generation is rejected before an image adapter can run");
  write("build/media_plan.json", {schemaVersion:3,episode:fixtureEpisode,items:[{name:"fixture-generated",beatId:residual.beatId,allocationId:residual.allocationId,mediaType:"image",productionClass:"contextual-media",visualRole:"narrative-broll",evidenceBearing:false,actionRequirement:{mode:"none"},outcome:"generated-selected",tier:"generated-last",illustrativeOnly:true,generationDisclosure:"Illustrative visual only; not archival media; no specific real person, document, place, or event is depicted as authentic."}]});
  assert.deepEqual(buildResidualCommands({ root, packets }).map(row => row.tool), ["image:generate:codex", "image:register"]);
  const packetFile = packets[0].packetFile, calls = [];
  runResiduals({ root, episode: fixtureEpisode, planFile: path.join(root, "build/generated_residual_plan.json"), attestationFile: path.join(root, "assets/history/_review/terminal_miss_attestation.json"), availability: routeAvailable, execute: command => { calls.push(command); return { status: 0 }; } });
  assert.equal(calls.map(row => row.tool).join(","), "image:generate:codex,image:register");
  assert.equal(JSON.parse(fs.readFileSync(packetFile, "utf8")).generationRoute, "codex-in-house");
  assert.equal(recordApprovedImageRouteFailure({ root, routeId: "codex-in-house", error: { code: "quota", message: "quota" } }).code, "quota");
  assert.throws(() => selectApprovedImageRoute(approvedRouteProfile, { root, availability: { "codex-in-house": false } }), error => error.code === "generated_image_no_available_route");

  const mini = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build/fixtures/geodata/natural-earth-mini.json"), "utf8"));
  const entities = { entities: { Q123: { id: "Q123", labels: { en: { value: "Fixture City" } }, descriptions: { en: { value: "city in Fixtureland" } }, claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q515" } } } }], P625: [{ mainsnak: { datavalue: { value: { latitude: 12.5, longitude: 34.5 } } } }] } } } };
  const geo = await prepareGeodataForBeat({ root, episode: fixtureEpisode, allocationId: "map-route-fixture", input: { intent: "route geography", places: [{ label: "Fixture City", searchResponse: { search: [{ id: "Q123", label: "Fixture City", description: "city in Fixtureland" }] }, entityResponses: entities }], coordinates: [[34.5, 12.5], [36.5, 14.5]] }, naturalEarth: { land: mini, admin: mini }, landGeoJson: mini, adminGeoJson: mini, fetchTile: async () => Buffer.from("tile"), fontBytes: Buffer.from("font") });
  assert.equal(geo.mapKind, "map-route");
  assert.match(geo.geodataBinding.bundleFile, /manifest\.json$/);
  assert.equal(fs.existsSync(path.join(root, geo.geodataBinding.bundleFile)), true);
  await assert.rejects(() => prepareGeodataForBeat({ root, episode: fixtureEpisode, allocationId: "ambiguous", input: { intent: "map location", places: [{ label: "Fixture City", searchResponse: { search: [{ id: "Q123", label: "Fixture City" }, { id: "Q124", label: "Fixture City" }] }, entityResponses: { entities: { Q123: entities.entities.Q123, Q124: entities.entities.Q123 } } }] }, naturalEarth: { land: mini, admin: mini }, landGeoJson: mini, adminGeoJson: mini }), error => error.code === "geodata_ambiguous");
  console.log("test_w23_i_integration: PASS (Codex image route and geodata bundle)");
} finally { removeTempDirSafe(root); }
