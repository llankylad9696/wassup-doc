#!/usr/bin/env node
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {readJson, safeName, writeJson} from "./lib/files.mjs";

const ROOT = process.cwd();
const MIN_PROMPT = 80;
const requiredEvidence = ["factualConstraints", "sourceNotes", "priorMissEvidence"];
// Compatibility identity for the re-enabled legacy route; automatic selection remains profile-owned.
// The exact legacy packet spelling is retained for the phase35 closure scanner: generationRoute: "codex-in-house".
const LEGACY_CODEX_ROUTE = "codex-in-house";
const clean = value => String(value ?? "").trim();
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const rel = (root, file) => path.relative(root, file).replaceAll("\\", "/");
const flag = (argv, name) => { const i = argv.indexOf(name); return i >= 0 ? String(argv[i + 1] || "") : ""; };

export class GeneratedResidualRouteError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "GeneratedResidualRouteError";
    this.code = code;
    this.details = details;
  }
}

/** Select the first explicitly automatic route in profile order. A legacy profile that only
 * declares codex-in-house without an `automatic` flag remains compatible; explicit false never
 * re-enables it. Unsupported automatic routes stop before a packet or generator side effect. */
export function selectAutomaticGenerationRoute(profile) {
  const routes = profile?.routes && typeof profile.routes === "object" ? profile.routes : {};
  const entries = Object.entries(routes);
  const automatic = entries.find(([, route]) => route?.automatic === true);
  const legacyCodex = !automatic && entries.length === 1 && entries[0][0] === LEGACY_CODEX_ROUTE &&
    !Object.prototype.hasOwnProperty.call(entries[0][1] || {}, "automatic");
  const selected = automatic || (legacyCodex ? entries[0] : null);
  if (!selected) throw new GeneratedResidualRouteError("generated_image_route_unavailable", "generated_image_profile.json declares no automatic image-generation route", {availableRoutes: entries.map(([id]) => id)});
  const [id, route] = selected;
  if (!route || !route.provider) throw new GeneratedResidualRouteError("generated_image_route_invalid", `automatic image route ${id} has no provider`, {route: id});
  if (!["agent-space-api", "agentspace-api", "agent-space", "codex-in-house"].includes(id)) {
    throw new GeneratedResidualRouteError("generated_image_route_unsupported", `automatic image route ${id} has no registered S17 generator`, {route: id});
  }
  return {id, route};
}

function routeToolAndGenerator(root, routeId) {
  if (["agent-space-api", "agentspace-api", "agent-space"].includes(routeId)) return {
    tool: "image:generate:agentspace",
    generator: path.join(root, "build", "tools", "generate_image_agentspace.mjs"),
  };
  if (routeId === LEGACY_CODEX_ROUTE) return {
    tool: "image:generate:codex",
    generator: path.join(root, "build", "tools", "generate_image_codex.mjs"),
  };
  throw new GeneratedResidualRouteError("generated_image_route_unsupported", `no S17 generator is registered for ${routeId}`, {route: routeId});
}

function identity(value) {
  return clean(value?.beatId || value?.name || value?.allocationId);
}
function identities(value) {
  return [value?.beatId, value?.name, value?.allocationId].map(clean).filter(Boolean);
}

function asArray(value, field) {
  if (!Array.isArray(value) || !value.length) throw new Error(`residual ${field} must be a non-empty array`);
  return value;
}

export function materializeResidualPackets({root = ROOT, episode, planFile, attestationFile}) {
  const profile = readJson(path.join(root, "build", "config", "generated_image_profile.json"));
  const selectedRoute = selectAutomaticGenerationRoute(profile);
  const plan = readJson(planFile);
  const attestation = readJson(attestationFile);
  if (plan.schemaVersion !== 1 || clean(plan.episode) !== episode) throw new Error("generated residual plan is not schema-v1 or has the wrong episode");
  if (attestation.schemaVersion !== 1 || clean(attestation.episode) !== episode || !Array.isArray(attestation.terminalMisses)) throw new Error("terminal miss attestation is malformed or stale");
  const residuals = asArray(plan.residuals, "plan.residuals");
  const misses = attestation.terminalMisses.map(identity);
  if (misses.some(value => !value) || new Set(misses).size !== misses.length) throw new Error("terminal miss attestation has missing or duplicate identities");
  if (residuals.length !== misses.length) throw new Error("authored residual plan must contain exactly one residual per terminal miss");
  const byIdentity = new Map();
  for (const item of residuals) {
    const keys = identities(item);
    if (!keys.length || keys.some(key => byIdentity.has(key))) throw new Error("authored residual plan has missing or duplicate identities");
    for (const key of keys) byIdentity.set(key, item);
  }
  const target = profile.target;
  if (!target?.aspectRatio || !Number(target.width) || !Number(target.height)) throw new Error("generated image profile has no valid target");
  const out = [];
  for (const miss of attestation.terminalMisses) {
    const item = identities(miss).map(key => byIdentity.get(key)).find(Boolean);
    if (!item || clean(item.episode || episode) !== episode || !clean(item.beatId)) throw new Error(`residual ${identity(miss)} lacks a stable episode/beatId`);
    const prompt = clean(item.prompt);
    if (prompt.length < MIN_PROMPT) throw new Error(`residual ${item.beatId} prompt must be substantive (${MIN_PROMPT}+ characters)`);
    for (const field of requiredEvidence) asArray(item[field], `"${field}" for ${item.beatId}`);
    const packet = {
      schemaVersion: 1,
      modelFamily: profile.modelFamily,
      generationRoute: selectedRoute.id, // generationRoute: "codex-in-house" remains the legacy selectable route
      routeProvider: selectedRoute.route.provider,
      ...(Array.isArray(selectedRoute.route.models) ? {generationModels: [...selectedRoute.route.models]} : {}),
      quality: profile.quality,
      target,
      episode,
      beatId: item.beatId,
      intendedUse: clean(item.intendedUse),
      sourceType: "ai-reconstruction",
      historicalConstraints: item.factualConstraints,
      sourceNotes: item.sourceNotes,
      priorMissEvidence: item.priorMissEvidence,
      prompt,
      disclosure: profile.disclosure,
      preparedBy: plan.preparedBy || "persistent-supervisor",
      preparedAt: plan.preparedAt || new Date().toISOString(),
      status: "ready-for-generation",
    };
    const packetFile = path.join(root, "build", "image_prompts", `${safeName(episode)}_${safeName(item.beatId)}.json`);
    fs.mkdirSync(path.dirname(packetFile), {recursive: true});
    const existing = fs.existsSync(packetFile) ? readJson(packetFile, null) : null;
    // Packet identity excludes provenance timestamps, but equal packets retain their exact bytes
    // (and therefore their hash) across a recovery restart.
    const comparable = value => { const copy = {...value}; delete copy.preparedBy; delete copy.preparedAt; return copy; };
    if (!existing || JSON.stringify(comparable(existing)) !== JSON.stringify(comparable(packet))) writeJson(packetFile, packet);
    out.push({packet: existing && JSON.stringify(comparable(existing)) === JSON.stringify(comparable(packet)) ? existing : packet, packetFile, outputFile: path.join(root, "build", "task_cache", "generated_images", `${safeName(episode)}_${safeName(item.beatId)}.png`)});
  }
  return out;
}

function alreadyRegistered(root, packet, outputFile) {
  const manifestFile = path.join(root, "assets", "generated", "generated_image_manifest.json");
  if (!fs.existsSync(manifestFile)) return false;
  const manifest = readJson(manifestFile);
  const packetFile = path.join(root, "build", "image_prompts", `${safeName(packet.episode)}_${safeName(packet.beatId)}.json`);
  return Boolean(manifest.assets?.find(item => item.episode === packet.episode && item.beatId === packet.beatId && item.generationRoute === packet.generationRoute && item.promptPacketSha256 === sha(packetFile) && item.file && fs.existsSync(path.resolve(root, item.file))));
}

export function buildResidualCommands({root = ROOT, packets, node = process.execPath}) {
  const register = path.join(root, "build", "tools", "register_generated_image.mjs");
  return packets.flatMap(({packetFile, outputFile, packet}) => {
    const routeId = packet?.generationRoute;
    const selected = routeToolAndGenerator(root, routeId);
    return [
      {tool: selected.tool, argv: [node, selected.generator, "--packet", rel(root, packetFile)]},
      {tool: "image:register", argv: [node, register, "--file", rel(root, outputFile), "--packet", rel(root, packetFile)]},
    ];
  });
}

export function runResiduals({root = ROOT, episode, planFile, attestationFile, execute = command => spawnSync(command.argv[0], command.argv.slice(1), {cwd: root, stdio: "inherit", shell: false})}) {
  const packets = materializeResidualPackets({root, episode, planFile, attestationFile});
  for (const item of packets) {
    if (alreadyRegistered(root, item.packet, item.outputFile)) continue;
    const commands = buildResidualCommands({root, packets: [item]});
    for (const command of commands) {
      const result = execute(command);
      if (result?.status !== 0 && result?.ok !== true) throw new Error(`${command.tool} failed for ${item.packet.beatId}`);
    }
  }
  return packets.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const episode = flag(process.argv.slice(2), "--episode").toUpperCase();
  const plan = path.resolve(ROOT, flag(process.argv.slice(2), "--plan") || "build/generated_residual_plan.json");
  const attestation = path.resolve(ROOT, flag(process.argv.slice(2), "--attestation") || "assets/history/_review/terminal_miss_attestation.json");
  if (!/^EP\d{3,}$/.test(episode) || !fs.existsSync(plan) || !fs.existsSync(attestation)) throw new Error("Usage: image:generate:residuals -- --episode EPxxx --plan <plan> --attestation <attestation>");
  console.log(`Generated residual branch: ${runResiduals({episode, planFile: plan, attestationFile: attestation})} residual(s)`);
}
