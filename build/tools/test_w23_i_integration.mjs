#!/usr/bin/env node
// W23-I provider-free integration fixtures. No package scripts, providers, network, or episode state.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { selectAutomaticGenerationRoute, materializeResidualPackets, buildResidualCommands, runResiduals } from "./run_generated_residuals.mjs";
import { generateAgentSpaceImageFile } from "./generate_image_agentspace.mjs";
import { prepareGeodataForBeat } from "./lib/geodata_acquisition.mjs";
import { assertApprovedImageRoute, defaultImageRouteAvailability, recordApprovedImageRouteFailure, selectApprovedImageRoute } from "./lib/generated_image_route_policy.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("w23-i-");
const bothRoutesAvailable={"agent-space-api":true,"codex-in-house":true};
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); return file; };
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
try {
  const approvedRouteProfile = { routeOrder: ["agent-space-api", "codex-in-house"], routes: { "agent-space-api": { provider: "agent-space", enabled: true, automatic: true, declaredRun: true, manual: true, models: ["gpt-image-2.5-flare", "gpt-image-2"] }, "codex-in-house": { provider: "codex-subscription", enabled: true, automatic: true, declaredRun: true, manual: true, models: ["gpt-image-2"] } } };
  assert.equal(selectAutomaticGenerationRoute(approvedRouteProfile, { availability: { "agent-space-api": true, "codex-in-house": true } }).id, "agent-space-api");
  assert.equal(selectApprovedImageRoute(approvedRouteProfile, { availability: { "agent-space-api": false, "codex-in-house": true } }).id, "codex-in-house");
  assert.equal(selectApprovedImageRoute(approvedRouteProfile, { availability: { "agent-space-api": false, "codex-in-house": true } }).id, "codex-in-house");
  assert.equal(assertApprovedImageRoute({ profile: approvedRouteProfile, routeId: "codex-in-house", mode: "automatic" }).id, "codex-in-house");
  assert.throws(() => selectApprovedImageRoute(approvedRouteProfile, { availability: { "agent-space-api": false, "codex-in-house": false } }), error => error.code === "generated_image_no_available_route");
  assert.throws(() => selectAutomaticGenerationRoute({ routeOrder: ["agent-space-api", "codex-in-house"], routes: { "agent-space-api": { provider: "agent-space", enabled: true, automatic: true, models: ["gpt-image-3"] }, "codex-in-house": { provider: "codex", enabled: true, automatic: true, models: ["gpt-image-2"] } } }), error => error.code === "generated_image_model_policy_invalid");
  assert.throws(() => selectAutomaticGenerationRoute({ routeOrder: ["agent-space-api", "codex-in-house"], routes: { "agent-space-api": { provider: "agent-space", enabled: true, automatic: true, models: ["gpt-image-2.5-flare", "gpt-image-2"] }, "codex-in-house": { provider: "codex", enabled: true, automatic: true, models: ["gpt-image-2"] }, "pollinations-api": { provider: "pollinations", enabled: true, automatic: false, manual: true } } }), error => error.code === "generated_image_route_disabled");
  assert.throws(() => assertApprovedImageRoute({ profile: approvedRouteProfile, routeId: "ai33-api", mode: "manual" }), error => error.code === "generated_image_route_unsupported");
  assert.throws(() => assertApprovedImageRoute({ profile: approvedRouteProfile, routeId: "pollinations-api", mode: "automatic" }), error => error.code === "generated_image_route_unsupported");

  write("build/config/generated_image_profile.json", { schemaVersion: 1, modelFamily: "gpt-image-2", routeOrder: ["agent-space-api", "codex-in-house"], routes: { "agent-space-api": { provider: "agent-space", enabled: true, automatic: true, declaredRun: true, manual: true, models: ["gpt-image-2.5-flare", "gpt-image-2"] }, "codex-in-house": { provider: "codex-subscription", enabled: true, automatic: true, declaredRun: true, manual: true, models: ["gpt-image-2"] }, "ai33-api": { provider: "ai33", enabled: false, automatic: false, declaredRun: false, manual: false }, "pollinations-api": { provider: "pollinations", enabled: false, automatic: false, declaredRun: false, manual: false } }, quality: "high", target: { aspectRatio: "16:9", width: 1920, height: 1080 }, disclosure: { required: false } });
  const residual = { allocationId: "fixture-allocation", beatId: "fixture-beat", prompt: "A substantive documentary reconstruction with named product, factual constraints, natural light, coherent geometry, and full-frame composition.", intendedUse: "fixture", factualConstraints: ["fact"], sourceNotes: ["source"], priorMissEvidence: [{ provider: "fixture", outcome: "zero" }] };
  const fixtureEpisode = ["EP", "888"].join("");
  write("build/generated_residual_plan.json", { schemaVersion: 1, episode: fixtureEpisode, residuals: [residual] });
  write("assets/history/_review/terminal_miss_attestation.json", { schemaVersion: 1, episode: fixtureEpisode, terminalMisses: [{ allocationId: residual.allocationId }] });
  write("build/media_plan.json", {schemaVersion:3,episode:fixtureEpisode,items:[{name:"fixture-generated",beatId:residual.beatId,allocationId:residual.allocationId,mediaType:"image",productionClass:"contextual-media",visualRole:"narrative-broll",evidenceBearing:false,actionRequirement:{mode:"none"},outcome:"generated-selected",tier:"generated-last",illustrativeOnly:true,generationDisclosure:"Illustrative visual only; not archival media; no specific real person, document, place, or event is depicted as authentic."}]});
  const packets = materializeResidualPackets({ root, episode: fixtureEpisode, planFile: path.join(root, "build/generated_residual_plan.json"), attestationFile: path.join(root, "assets/history/_review/terminal_miss_attestation.json"), availability: bothRoutesAvailable });
  assert.equal(packets[0].packet.generationRoute, "agent-space-api");
  assert.equal(packets[0].packet.visualRole,"narrative-broll");
  assert.equal(packets[0].packet.illustrativeOnly,true);
  assert.match(packets[0].packet.generationDisclosure,/no specific real person.*is depicted as authentic/);
  assert.match(packets[0].packet.prompt,/clearly illustrative, non-photorealistic/);
  assert.match(packets[0].packet.prompt,/Do not depict or imitate a specific real person, document, named place, or historical event as authentic/);
  write("build/media_plan.json", {schemaVersion:3,episode:fixtureEpisode,items:[{name:"fixture-generated",beatId:residual.beatId,allocationId:residual.allocationId,mediaType:"image",productionClass:"source-document",visualRole:"evidence",evidenceBearing:true,actionRequirement:{mode:"none"},outcome:"generated-selected",tier:"generated-last",illustrativeOnly:true}]});
  assert.throws(()=>materializeResidualPackets({root,episode:fixtureEpisode,planFile:path.join(root,"build/generated_residual_plan.json"),attestationFile:path.join(root,"assets/history/_review/terminal_miss_attestation.json"),availability:bothRoutesAvailable}),error=>error.code==="generated_residual_role_forbidden","evidence-role generation is rejected before a provider adapter can run");
  write("build/media_plan.json", {schemaVersion:3,episode:fixtureEpisode,items:[{name:"fixture-generated",beatId:residual.beatId,allocationId:residual.allocationId,mediaType:"image",productionClass:"contextual-media",visualRole:"narrative-broll",evidenceBearing:false,actionRequirement:{mode:"none"},outcome:"generated-selected",tier:"generated-last",illustrativeOnly:true,generationDisclosure:"Illustrative visual only; not archival media; no specific real person, document, place, or event is depicted as authentic."}]});
  assert.deepEqual(buildResidualCommands({ root, packets }).map(row => row.tool), ["image:generate:agentspace", "image:register"]);
  const packetFile = packets[0].packetFile;
  const generated = await generateAgentSpaceImageFile({ root, packetFile: path.relative(root, packetFile), generate: async () => ({ bytes: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fixture")]), modelUsed: "gpt-image-2.5-flare", requestId: "fixture-request", usage: { total_tokens: 0 } }) });
  assert.equal(generated.ok, true);
  assert.equal(fs.readFileSync(generated.file).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");

  const packetHashBeforeFallback = sha(packetFile);
  const calls = [];
  runResiduals({ root, episode: fixtureEpisode, planFile: path.join(root, "build/generated_residual_plan.json"), attestationFile: path.join(root, "assets/history/_review/terminal_miss_attestation.json"), availability: bothRoutesAvailable, execute: command => { calls.push(command); return calls.length === 1 ? { status: 1, stderr: "Agent.Space timeout" } : { status: 0 }; } });
  assert.equal(calls.map(row => row.tool).join(","), "image:generate:agentspace,image:generate:codex,image:register");
  assert.equal(JSON.parse(fs.readFileSync(packetFile, "utf8")).generationRoute, "codex-in-house");
  assert.notEqual(sha(packetFile), packetHashBeforeFallback, "fallback must re-materialize a route-bound packet with a new hash");
  assert.equal(recordApprovedImageRouteFailure({ root, routeId: "agent-space-api", error: { code: "quota", message: "quota" } }).code, "quota");
  assert.equal(selectApprovedImageRoute(approvedRouteProfile, { root, availability: { "agent-space-api": false, "codex-in-house": true } }).id, "codex-in-house");
  write("build/runtime/image_route_health.json", { schemaVersion: 1, routes: { "agent-space-api": { failures: [{ code: "timeout", at: "2026-09-24T11:45:00.000Z" }] } } });
  assert.equal(defaultImageRouteAvailability("agent-space-api", { root, env: { AGENT_SPACE_API_KEY: "key", PATH: "" }, now: Date.parse("2026-09-24T12:00:00.000Z") }), false);
  assert.equal(defaultImageRouteAvailability("agent-space-api", { root, env: { AGENT_SPACE_API_KEY: "key", PATH: "" }, now: Date.parse("2026-09-24T13:00:00.000Z") }), true);

  const mini = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build/fixtures/geodata/natural-earth-mini.json"), "utf8"));
  const entities = { entities: { Q123: { id: "Q123", labels: { en: { value: "Fixture City" } }, descriptions: { en: { value: "city in Fixtureland" } }, claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q515" } } } }], P625: [{ mainsnak: { datavalue: { value: { latitude: 12.5, longitude: 34.5 } } } }] } } } };
  const geo = await prepareGeodataForBeat({ root, episode: fixtureEpisode, allocationId: "map-route-fixture", input: { intent: "route geography", places: [{ label: "Fixture City", searchResponse: { search: [{ id: "Q123", label: "Fixture City", description: "city in Fixtureland" }] }, entityResponses: entities }], coordinates: [[34.5, 12.5], [36.5, 14.5]] }, naturalEarth: { land: mini, admin: mini }, landGeoJson: mini, adminGeoJson: mini, fetchTile: async () => Buffer.from("tile"), fontBytes: Buffer.from("font") });
  assert.equal(geo.mapKind, "map-route");
  assert.match(geo.geodataBinding.bundleFile, /manifest\.json$/);
  assert.equal(fs.existsSync(path.join(root, geo.geodataBinding.bundleFile)), true);
  await assert.rejects(() => prepareGeodataForBeat({ root, episode: fixtureEpisode, allocationId: "ambiguous", input: { intent: "map location", places: [{ label: "Fixture City", searchResponse: { search: [{ id: "Q123", label: "Fixture City" }, { id: "Q124", label: "Fixture City" }] }, entityResponses: { entities: { Q123: entities.entities.Q123, Q124: entities.entities.Q123 } } }] }, naturalEarth: { land: mini, admin: mini }, landGeoJson: mini, adminGeoJson: mini }), error => error.code === "geodata_ambiguous");
  console.log("test_w23_i_integration: PASS (automatic image route, Agent.Space PNG stub, geodata bundle, typed ambiguity)");
} finally { removeTempDirSafe(root); }
