import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const sha = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const defaultModels = config => Object.keys(config?.publishedLimits || {}).filter(model => config.publishedLimits[model]?.status !== "zero-quota");

export function buildQualificationMatrix({config = {}, keys = []} = {}) {
  const models = defaultModels(config);
  return {
    schemaVersion: 1,
    artifact: "GeminiQualificationMatrixV1",
    generatedAt: new Date().toISOString(),
    source: "live-probe-required",
    cells: keys.flatMap(key => models.map(model => ({
      keyLabel: String(key.label || key.name || ""),
      keyFingerprint: String(key.fingerprint || key.keyFingerprint || ""),
      model,
      status: "PENDING",
      attempts: 0,
      updatedAt: null,
      observations: [],
    }))),
  };
}

export async function runQualificationCell({matrix, key, model, probe, now = new Date()} = {}) {
  if (!matrix || !Array.isArray(matrix.cells) || !key || !model || typeof probe !== "function") throw new TypeError("matrix, key, model, and probe are required");
  const label = String(key.label || key.name || "");
  const fingerprint = String(key.fingerprint || key.keyFingerprint || "");
  if (!/^GEMINI_API_KEY(?:_[1-9]|_1\d|_2[0-3])?$/.test(label) || !/^[a-f0-9]{16,64}$/i.test(fingerprint)) throw new TypeError("qualification key identity must be a safe label and fingerprint");
  let cell = matrix.cells.find(row => row.keyLabel === label && row.keyFingerprint === fingerprint && row.model === model);
  if (!cell) { cell = {keyLabel: label, keyFingerprint: fingerprint, model, status: "PENDING", attempts: 0, updatedAt: null, observations: []}; matrix.cells.push(cell); }
  if (["QUALIFIED", "AVAILABLE", "INVALID_KEY", "UNAVAILABLE_MODEL"].includes(cell.status)) return cell;
  cell.status = "RUNNING"; cell.attempts += 1;
  const started = Date.now();
  try {
    const result = await probe({key, model});
    const status = result?.status || (result?.ok ? "AVAILABLE" : "UNAVAILABLE");
    const observation = {
      status: String(status),
      statusCode: Number.isInteger(Number(result?.statusCode)) ? Number(result.statusCode) : null,
      available: result?.available === true || result?.ok === true,
      validKey: result?.validKey ?? null,
      latencyMs: Number.isFinite(Number(result?.latencyMs)) ? Number(result.latencyMs) : Date.now() - started,
      startedAt: result?.startedAt || new Date(started).toISOString(),
      completedAt: new Date(now).toISOString(),
      source: String(result?.source || "live-probe"),
      quotaMetric: result?.quotaMetric ? String(result.quotaMetric).slice(0, 120) : null,
      quotaScope: result?.quotaScope ? String(result.quotaScope).slice(0, 120) : null,
      retryAfterMs: Number.isFinite(Number(result?.retryAfterMs)) ? Number(result.retryAfterMs) : null,
      retryDetails: result?.retryDetails && typeof result.retryDetails === "object" ? result.retryDetails : null,
      providerRequestId: result?.providerRequestId ? String(result.providerRequestId).slice(0, 160) : null,
      sanitizedBody: result?.sanitizedBody ? String(result.sanitizedBody).slice(0, 1200) : null,
      errorClass: result?.errorClass ? String(result.errorClass).slice(0, 100) : null,
    };
    cell.observations.push(observation);
    cell.status = observation.validKey === false ? "INVALID_KEY" : status === "UNAVAILABLE_MODEL" ? "UNAVAILABLE_MODEL" : observation.available ? "AVAILABLE" : status;
  } catch (error) {
    cell.observations.push({status: "DEFERRED", available: false, validKey: null, latencyMs: Date.now() - started, startedAt: new Date(started).toISOString(), completedAt: new Date(now).toISOString(), source: "live-probe", errorClass: String(error?.code || error?.name || "provider-error").slice(0, 100), providerRequestId: error?.providerRequestId ? String(error.providerRequestId).slice(0, 160) : null});
    cell.status = "DEFERRED";
  }
  cell.updatedAt = new Date(now).toISOString();
  return cell;
}

export function qualificationMatrixHash(matrix) { return sha(JSON.stringify(matrix)); }

export function writeQualificationMatrix({root = process.cwd(), file = "build/qualification/gemini_evidence_v1.json", matrix} = {}) {
  if (!matrix || !Array.isArray(matrix.cells)) throw new TypeError("qualification matrix required");
  const target = path.isAbsolute(file) ? file : path.resolve(root, file);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  const sanitized = JSON.parse(JSON.stringify(matrix));
  for (const cell of sanitized.cells) {
    delete cell.key; delete cell.apiKey; delete cell.credential;
    for (const row of cell.observations || []) { delete row.url; delete row.requestUrl; delete row.body; }
  }
  sanitized.generatedAt = new Date().toISOString();
  sanitized.evidenceHash = qualificationMatrixHash(sanitized);
  const temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(sanitized, null, 2)}\n`, {encoding: "utf8", flag: "wx", mode: 0o600});
  fs.renameSync(temp, target);
  return target;
}
