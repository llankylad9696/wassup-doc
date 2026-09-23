#!/usr/bin/env node
// W23-I provider-free integration fixtures. No package scripts, providers, network, or episode state.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { selectAutomaticGenerationRoute, materializeResidualPackets, buildResidualCommands } from "./run_generated_residuals.mjs";
import { generateAgentSpaceImageFile } from "./generate_image_agentspace.mjs";
import { prepareGeodataForBeat } from "./lib/geodata_acquisition.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "w23-i-"));
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); return file; };
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
try {
  assert.equal(selectAutomaticGenerationRoute({ routes: { "agent-space-api": { provider: "agent-space", automatic: true }, "codex-in-house": { provider: "codex", automatic: false } } }).id, "agent-space-api");
  assert.equal(selectAutomaticGenerationRoute({ routes: { "codex-in-house": { provider: "codex" } } }).id, "codex-in-house");
  assert.throws(() => selectAutomaticGenerationRoute({ routes: { "codex-in-house": { provider: "codex", automatic: false } } }), error => error.code === "generated_image_route_unavailable");

  write("build/config/generated_image_profile.json", { schemaVersion: 1, modelFamily: "gpt-image-2", routes: { "agent-space-api": { provider: "agent-space", automatic: true, models: ["gpt-image-2.5-flare", "gpt-image-2"] } }, quality: "high", target: { aspectRatio: "16:9", width: 1920, height: 1080 }, disclosure: { required: false } });
  const residual = { allocationId: "fixture-allocation", beatId: "fixture-beat", prompt: "A substantive documentary reconstruction with named product, factual constraints, natural light, coherent geometry, and full-frame composition.", intendedUse: "fixture", factualConstraints: ["fact"], sourceNotes: ["source"], priorMissEvidence: [{ provider: "fixture", outcome: "zero" }] };
  const fixtureEpisode = ["EP", "888"].join("");
  write("build/generated_residual_plan.json", { schemaVersion: 1, episode: fixtureEpisode, residuals: [residual] });
  write("assets/history/_review/terminal_miss_attestation.json", { schemaVersion: 1, episode: fixtureEpisode, terminalMisses: [{ allocationId: residual.allocationId }] });
  const packets = materializeResidualPackets({ root, episode: fixtureEpisode, planFile: path.join(root, "build/generated_residual_plan.json"), attestationFile: path.join(root, "assets/history/_review/terminal_miss_attestation.json") });
  assert.equal(packets[0].packet.generationRoute, "agent-space-api");
  assert.deepEqual(buildResidualCommands({ root, packets }).map(row => row.tool), ["image:generate:agentspace", "image:register"]);
  const packetFile = packets[0].packetFile;
  const generated = await generateAgentSpaceImageFile({ root, packetFile: path.relative(root, packetFile), generate: async () => ({ bytes: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fixture")]), modelUsed: "gpt-image-2.5-flare", requestId: "fixture-request", usage: { total_tokens: 0 } }) });
  assert.equal(generated.ok, true);
  assert.equal(fs.readFileSync(generated.file).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");

  const mini = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build/fixtures/geodata/natural-earth-mini.json"), "utf8"));
  const entities = { entities: { Q123: { id: "Q123", labels: { en: { value: "Fixture City" } }, descriptions: { en: { value: "city in Fixtureland" } }, claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q515" } } } }], P625: [{ mainsnak: { datavalue: { value: { latitude: 12.5, longitude: 34.5 } } } }] } } } };
  const geo = await prepareGeodataForBeat({ root, episode: fixtureEpisode, allocationId: "map-route-fixture", input: { intent: "route geography", places: [{ label: "Fixture City", searchResponse: { search: [{ id: "Q123", label: "Fixture City", description: "city in Fixtureland" }] }, entityResponses: entities }], coordinates: [[34.5, 12.5], [36.5, 14.5]] }, naturalEarth: { land: mini, admin: mini }, landGeoJson: mini, adminGeoJson: mini, fetchTile: async () => Buffer.from("tile"), fontBytes: Buffer.from("font") });
  assert.equal(geo.mapKind, "map-route");
  assert.match(geo.geodataBinding.bundleFile, /manifest\.json$/);
  assert.equal(fs.existsSync(path.join(root, geo.geodataBinding.bundleFile)), true);
  await assert.rejects(() => prepareGeodataForBeat({ root, episode: fixtureEpisode, allocationId: "ambiguous", input: { intent: "map location", places: [{ label: "Fixture City", searchResponse: { search: [{ id: "Q123", label: "Fixture City" }, { id: "Q124", label: "Fixture City" }] }, entityResponses: { entities: { Q123: entities.entities.Q123, Q124: entities.entities.Q123 } } }] }, naturalEarth: { land: mini, admin: mini }, landGeoJson: mini, adminGeoJson: mini }), error => error.code === "geodata_ambiguous");
  console.log("test_w23_i_integration: PASS (automatic image route, Agent.Space PNG stub, geodata bundle, typed ambiguity)");
} finally { fs.rmSync(root, { recursive: true, force: true }); }
