import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SCHEMA_VERSION = "RunLedgerV1";
const ENTRY_FIELDS = [
  "episodeId", "runId", "stageId", "attempt", "startedAt", "endedAt", "wallClockMs",
  "modelCalls", "providerCalls", "bytesWritten", "bytesDeleted", "status"
];
const ZERO_HASH = "0".repeat(64);

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
  return value;
}

function digest(value) {
  return crypto.createHash("sha256").update(JSON.stringify(stableValue(value))).digest("hex");
}

function safeIdentity(value, name) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(value) || value === "." || value === "..") {
    throw new TypeError(`${name} must be a safe path identity`);
  }
  return value;
}

function ledgerFile({ root, episodeId, runId }) {
  if (typeof root !== "string" || !root.trim()) throw new TypeError("run ledger root is required");
  const base = path.resolve(root);
  const episode = safeIdentity(episodeId, "episodeId");
  const run = safeIdentity(runId, "runId");
  const file = path.resolve(base, "build", "runtime", "pipeline", episode, "runs", run, "run_ledger.jsonl");
  if (!file.startsWith(`${base}${path.sep}`)) throw new TypeError("run ledger path escapes the project root");
  return file;
}

function ensureRealDirectory(directory) {
  try {
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`run ledger directory is not a real directory: ${directory}`);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    fs.mkdirSync(directory, { recursive: true });
  }
}

function ensureParents(base, destination) {
  ensureRealDirectory(base);
  const relative = path.relative(base, path.dirname(destination));
  let current = base;
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    ensureRealDirectory(current);
  }
}

function requireInteger(value, name, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new TypeError(`${name} must be an integer >= ${minimum}`);
}

function validateEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new TypeError("run ledger entry must be an object");
  for (const key of Object.keys(entry)) if (!ENTRY_FIELDS.includes(key)) throw new TypeError(`run ledger entry has unknown field: ${key}`);
  for (const key of ENTRY_FIELDS) if (!(key in entry)) throw new TypeError(`run ledger entry is missing ${key}`);
  safeIdentity(entry.episodeId, "episodeId");
  safeIdentity(entry.runId, "runId");
  if (typeof entry.stageId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(entry.stageId)) throw new TypeError("stageId must be a non-empty safe identifier");
  requireInteger(entry.attempt, "attempt", 1);
  for (const key of ["startedAt", "endedAt"]) {
    if (typeof entry[key] !== "string" || !Number.isFinite(Date.parse(entry[key]))) throw new TypeError(`${key} must be a valid date-time string`);
  }
  requireInteger(entry.wallClockMs, "wallClockMs");
  requireInteger(entry.bytesWritten, "bytesWritten");
  requireInteger(entry.bytesDeleted, "bytesDeleted");
  if (!Array.isArray(entry.modelCalls)) throw new TypeError("modelCalls must be an array");
  for (const call of entry.modelCalls) {
    if (!call || typeof call !== "object" || Array.isArray(call) ||
        typeof call.route !== "string" || !call.route.trim() || typeof call.model !== "string" || !call.model.trim()) {
      throw new TypeError("each model call requires route and model");
    }
    requireInteger(call.inputTokens, "modelCalls.inputTokens");
    requireInteger(call.outputTokens, "modelCalls.outputTokens");
    if (!(call.costUsd === null || (typeof call.costUsd === "number" && Number.isFinite(call.costUsd) && call.costUsd >= 0))) {
      throw new TypeError("modelCalls.costUsd must be a non-negative number or null");
    }
    for (const key of Object.keys(call)) if (!["route", "model", "inputTokens", "outputTokens", "costUsd"].includes(key)) throw new TypeError(`model call has unknown field: ${key}`);
  }
  if (!entry.providerCalls || typeof entry.providerCalls !== "object" || Array.isArray(entry.providerCalls)) throw new TypeError("providerCalls must be an object");
  for (const [providerId, count] of Object.entries(entry.providerCalls)) {
    if (!providerId.trim()) throw new TypeError("providerCalls keys must be non-empty");
    requireInteger(count, `providerCalls.${providerId}`);
  }
  if (typeof entry.status !== "string" || !entry.status.trim()) throw new TypeError("status must be a non-empty string");
}

function assertLedgerRow(row, previousHash, index) {
  if (!row || typeof row !== "object" || Array.isArray(row) || row.schemaVersion !== SCHEMA_VERSION ||
      row.previousHash !== previousHash || !/^[a-f0-9]{64}$/u.test(row.entryHash || "")) {
    throw new Error(`invalid run ledger chain at row ${index}`);
  }
  const { entryHash, ...body } = row;
  if (digest(body) !== entryHash) throw new Error(`run ledger hash mismatch at row ${index}`);
  const entry = Object.fromEntries(ENTRY_FIELDS.map(key => [key, row[key]]));
  validateEntry(entry);
}

function readLedgerFile(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("run ledger must be a regular file");
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
  const text = fs.readFileSync(file, "utf8");
  if (!text) return [];
  const lines = text.split(/\r?\n/u).filter(Boolean);
  const rows = [];
  let previousHash = ZERO_HASH;
  for (let index = 0; index < lines.length; index++) {
    let row;
    try {
      row = JSON.parse(lines[index]);
    } catch {
      throw new Error(`malformed run ledger row ${index + 1}`);
    }
    assertLedgerRow(row, previousHash, index + 1);
    rows.push(row);
    previousHash = row.entryHash;
  }
  return rows;
}

export function readLedger({ root, episodeId, runId } = {}) {
  return readLedgerFile(ledgerFile({ root, episodeId, runId }));
}

export function appendLedgerEntry({ root, ...entry } = {}) {
  validateEntry(entry);
  const file = ledgerFile({ root, episodeId: entry.episodeId, runId: entry.runId });
  const previous = readLedgerFile(file);
  const previousHash = previous.at(-1)?.entryHash || ZERO_HASH;
  const body = { schemaVersion: SCHEMA_VERSION, ...structuredClone(entry), previousHash };
  const row = { ...body, entryHash: digest(body) };
  ensureParents(path.resolve(root), file);
  fs.appendFileSync(file, `${JSON.stringify(row)}\n`, { encoding: "utf8", flag: "a" });
  return row;
}

function sumRows(rows) {
  let wallClockMs = 0;
  let attempts = 0;
  let modelCalls = 0;
  let providerCalls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let knownCostUsd = 0;
  let unknownCostCalls = 0;
  let bytesWritten = 0;
  let bytesDeleted = 0;
  for (const row of rows) {
    wallClockMs += row.wallClockMs;
    attempts += 1;
    modelCalls += row.modelCalls.length;
    inputTokens += row.modelCalls.reduce((sum, call) => sum + call.inputTokens, 0);
    outputTokens += row.modelCalls.reduce((sum, call) => sum + call.outputTokens, 0);
    for (const call of row.modelCalls) {
      if (call.costUsd === null) unknownCostCalls += 1;
      else knownCostUsd += call.costUsd;
    }
    providerCalls += Object.values(row.providerCalls).reduce((sum, count) => sum + count, 0);
    bytesWritten += row.bytesWritten;
    bytesDeleted += row.bytesDeleted;
  }
  return {
    wallClockMs,
    attempts,
    calls: { model: modelCalls, provider: providerCalls, total: modelCalls + providerCalls },
    tokens: { input: inputTokens, output: outputTokens, total: inputTokens + outputTokens },
    costUsd: unknownCostCalls === 0 ? knownCostUsd : null,
    knownCostUsd,
    unknownCostCalls,
    bytesWritten,
    bytesDeleted
  };
}

export function episodeReport({ root, episodeId, runId } = {}) {
  const entries = readLedger({ root, episodeId, runId });
  const grouped = new Map();
  for (const entry of entries) {
    if (!grouped.has(entry.stageId)) grouped.set(entry.stageId, []);
    grouped.get(entry.stageId).push(entry);
  }
  const stages = [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right))
    .map(([stageId, rows]) => ({ stageId, ...sumRows(rows) }));
  return {
    schemaVersion: "RunLedgerReportV1",
    episodeId,
    runId,
    stages,
    episodeTotals: sumRows(entries)
  };
}
