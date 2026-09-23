import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const text = (value) => String(value ?? "").trim();

export function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function sidecarCandidates(artifactFile) {
  return [`${artifactFile}.task.json`, `${artifactFile}.codex.json`];
}

/**
 * Resolve the generation record written beside an image artifact. The sidecar
 * is the source of request/model/timing identity; route configuration is used
 * only for the provider when the sidecar records the route but not its owner.
 */
export function readGenerationRecord({ root, artifactFile, packet, profile } = {}) {
  const sidecar = sidecarCandidates(artifactFile).find((file) => fs.existsSync(file));
  if (!sidecar) {
    return {
      recordFile: null,
      recordSha256: null,
      provider: null,
      model: null,
      generatedAt: null,
      requestId: null,
      missing: ["generationRecord"],
      reason: "generation sidecar is missing"
    };
  }
  let record;
  try {
    record = readJson(sidecar);
  } catch (error) {
    return {
      recordFile: path.relative(root, sidecar).replaceAll("\\", "/"),
      recordSha256: sha256File(sidecar),
      provider: null,
      model: null,
      generatedAt: null,
      requestId: null,
      missing: ["generationRecord"],
      reason: `generation sidecar is malformed: ${error.message}`
    };
  }
  const task = record?.task && typeof record.task === "object" ? record.task : {};
  const route = profile?.routes?.[packet?.generationRoute] || {};
  const provider = text(record.provider) || text(record.routeProvider) || text(route.provider) || null;
  const model = text(record.model) || text(record.modelId) || text(record.model_id)
    || text(record.controller) || text(task.model) || text(task.modelId) || text(task.model_id) || null;
  const generatedAt = text(record.generatedAt) || text(record.createdAt) || text(record.created_at)
    || text(task.generatedAt) || text(task.createdAt) || text(task.created_at) || null;
  const requestId = text(record.requestId) || text(record.request_id) || text(record.taskId)
    || text(record.task_id) || text(record.threadId) || text(task.requestId) || text(task.request_id)
    || text(task.taskId) || text(task.task_id) || null;
  const missing = [];
  if (!provider) missing.push("provider");
  if (!model) missing.push("model");
  if (!generatedAt) missing.push("generatedAt");
  if (!requestId) missing.push("requestId");
  return {
    recordFile: path.relative(root, sidecar).replaceAll("\\", "/"),
    recordSha256: sha256File(sidecar),
    provider,
    model,
    generatedAt,
    requestId,
    missing,
    reason: missing.length ? `generation sidecar is missing ${missing.join(", ")}` : null
  };
}

/** Match one generated packet to the exact terminal-miss row that authorized it. */
export function readTerminalEligibility({ root, packet, terminalFile = "assets/history/_review/terminal_miss_attestation.json" } = {}) {
  const file = path.resolve(root, terminalFile);
  if (!fs.existsSync(file)) return { ok: false, reason: `${terminalFile} is missing` };
  let attestation;
  try {
    attestation = readJson(file);
  } catch (error) {
    return { ok: false, reason: `${terminalFile} is malformed: ${error.message}` };
  }
  if (!Array.isArray(attestation.terminalMisses)) return { ok: false, reason: `${terminalFile} terminalMisses must be an array` };
  const target = new Set([packet?.manifestName, packet?.beatId, packet?.allocationId].map(text).filter(Boolean));
  const match = attestation.terminalMisses.find((row) => [row?.name, row?.beatId, row?.allocationId].map(text).some((key) => key && target.has(key)));
  if (!match) return { ok: false, reason: `${terminalFile} has no terminal miss matching ${text(packet?.manifestName) || text(packet?.beatId) || "the generated packet"}` };
  return {
    ok: true,
    evidence: {
      path: path.relative(root, file).replaceAll("\\", "/"),
      sha256: sha256File(file),
      episode: attestation.episode ?? null,
      matchedTerminalMiss: {
        name: match.name ?? null,
        beatId: match.beatId ?? null,
        allocationId: match.allocationId ?? null
      }
    }
  };
}
