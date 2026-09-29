#!/usr/bin/env node
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {readJson, safeName, writeJson, flagValue} from "./lib/files.mjs";
import { assertApprovedImageRoute, recordApprovedImageRouteFailure, selectApprovedImageRoute } from "./lib/generated_image_route_policy.mjs";
import {beatVisualRole} from "./lib/review.mjs";

const ROOT = process.cwd();
const MIN_PROMPT = 80;
const ILLUSTRATIVE_ONLY_DIRECTIVE = "Render a clearly illustrative, non-photorealistic editorial image. Do not depict or imitate a specific real person, document, named place, or historical event as authentic; do not create an archival-looking photograph, screenshot, map label, logo, or readable text. Use generic shapes, environments, and visual metaphors only.";
const requiredEvidence = ["factualConstraints", "sourceNotes", "priorMissEvidence"];
const clean = value => String(value ?? "").trim();
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const rel = (root, file) => path.relative(root, file).replaceAll("\\", "/");
const flag = (argv, name) => flagValue(argv, name);

export class GeneratedResidualRouteError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "GeneratedResidualRouteError";
    this.code = code;
    this.details = details;
  }
}

/** Select the first available approved route in the profile's binding order. */
export function selectAutomaticGenerationRoute(profile, options = {}) {
  const selected = selectApprovedImageRoute(profile, { mode: "automatic", ...options });
  return { id: selected.id, route: selected.route, models: selected.models, attempted: selected.attempted };
}

function routeToolAndGenerator(root, routeId) {
  if (["agent-space-api", "agentspace-api", "agent-space"].includes(routeId)) return {
    tool: "image:generate:agentspace",
    generator: path.join(root, "build", "tools", "generate_image_agentspace.mjs"),
  };
  if (routeId === "codex-in-house") return {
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

export function materializeResidualPackets({root = ROOT, episode, planFile, attestationFile, availability, only = null}) {
  const profile = readJson(path.join(root, "build", "config", "generated_image_profile.json"));
  const selectedRoute = selectAutomaticGenerationRoute(profile, {availability, root});
  const plan = readJson(planFile);
  const attestation = readJson(attestationFile);
  const mediaPlan = readJson(path.join(root, "build", "media_plan.json"));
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
    const terminal = (mediaPlan.items || []).find(row => row?.outcome === "generated-selected" && row.beatId === item.beatId && row.illustrativeOnly === true);
    if (!terminal || beatVisualRole(terminal) !== "narrative-broll" || terminal.evidenceBearing === true || terminal.actionRequirement?.mode === "required")
      throw new GeneratedResidualRouteError("generated_residual_role_forbidden", `generated still ${item.beatId} is not a terminal narrative-broll residual`, {beatId: item.beatId});
    if (only && !only.has(item.beatId) && !identities(item).some(key => only.has(key))) continue;
    const authoredPrompt = clean(item.prompt);
    const prompt = `${authoredPrompt}\n\nIllustrative-only constraints: ${ILLUSTRATIVE_ONLY_DIRECTIVE}`;
    if (authoredPrompt.length < MIN_PROMPT) throw new Error(`residual ${item.beatId} prompt must be substantive (${MIN_PROMPT}+ characters)`);
    for (const field of requiredEvidence) asArray(item[field], `"${field}" for ${item.beatId}`);
    const packet = {
      schemaVersion: 1,
      modelFamily: profile.modelFamily,
      generationRoute: selectedRoute.id,
      routeProvider: selectedRoute.route.provider,
      ...(Array.isArray(selectedRoute.route.models) ? {generationModels: [...selectedRoute.route.models]} : {}),
      quality: profile.quality,
      target,
      episode,
      beatId: item.beatId,
      visualRole: "narrative-broll",
      illustrativeOnly: true,
      generationDisclosure: clean(terminal.generationDisclosure) || "Illustrative visual only; not archival media; no specific real person, document, place, or event is depicted as authentic.",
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

export function runResiduals({root = ROOT, episode, planFile, attestationFile, availability, execute = command => spawnSync(command.argv[0], command.argv.slice(1), {cwd: root, stdio: "inherit", shell: false})}) {
  const packets = materializeResidualPackets({root, episode, planFile, attestationFile, availability});
  for (let index = 0; index < packets.length; index += 1) {
    let item = packets[index];
    if (alreadyRegistered(root, item.packet, item.outputFile)) continue;
    let fallbackHops = 0;
    while (true) {
      const commands = buildResidualCommands({root, packets: [item]});
      const generation = commands[0];
      const result = execute(generation);
      if (result?.status !== 0 && result?.ok !== true) {
        const failure = recordApprovedImageRouteFailure({
          root,
          routeId: item.packet.generationRoute,
          error: {code: result?.error?.code || result?.code, message: result?.stderr || result?.stdout || `${generation.tool} failed`},
        });
        if (fallbackHops >= 1) throw new GeneratedResidualRouteError("generated_image_no_available_route", `image generation failed on ${item.packet.generationRoute}; no fallback hop remains`, {beatId: item.packet.beatId, failure});
        const failedRoute = item.packet.generationRoute;
        const nextAvailability = routeId => {
          if (routeId === failedRoute) return false;
          if (typeof availability === "function") return availability(routeId);
          if (availability instanceof Map) return availability.get(routeId);
          if (availability && typeof availability === "object" && Object.hasOwn(availability, routeId)) return availability[routeId];
          return undefined;
        };
        let replacement;
        try {
          replacement = materializeResidualPackets({root, episode, planFile, attestationFile, availability: nextAvailability, only: new Set([item.packet.beatId, ...identities(item.packet)])});
        } catch (error) {
          if (error?.code === "generated_image_no_available_route") throw new GeneratedResidualRouteError("generated_image_no_available_route", `image generation failed on ${failedRoute}; no approved route remains`, {beatId: item.packet.beatId, failure, cause: error.details});
          throw error;
        }
        if (!replacement.length || replacement[0].packet.generationRoute === failedRoute) throw new GeneratedResidualRouteError("generated_image_no_available_route", `image generation failed on ${failedRoute}; no approved route remains`, {beatId: item.packet.beatId, failure});
        item = replacement[0];
        packets[index] = item;
        fallbackHops += 1;
        continue;
      }
      const registration = execute(commands[1]);
      if (registration?.status !== 0 && registration?.ok !== true) throw new Error(`${commands[1].tool} failed for ${item.packet.beatId}`);
      break;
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
