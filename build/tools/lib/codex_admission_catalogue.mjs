import crypto from "node:crypto";

const MODELS = Object.freeze(["gpt-6-luna", "gpt-6-astra", "gpt-6-sol"]);
const SOURCE = "https://developers.openai.com/api/docs/models/";
const CATALOGUE_BODY = Object.freeze({
  schemaVersion: 1,
  observedAt: "2026-10-05T00:00:00.000Z",
  validUntil: "2026-10-12T00:00:00.000Z",
  sourceKind: "official-model-docs",
  rows: Object.freeze(MODELS.map(model => Object.freeze({
    model, providerMaxOutputTokens: 128000, contextWindow: 1050000,
    sourceUrl: `${SOURCE}${model}`
  })))
});

export function canonicalCodexValue(value) {
  if (Array.isArray(value)) return value.map(canonicalCodexValue);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalCodexValue(value[key])]));
  return value;
}
export function hashCodexValue(value) {
  return `sha256:${crypto.createHash("sha256").update(JSON.stringify(canonicalCodexValue(value))).digest("hex")}`;
}
const deepFreeze = value => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
};
export const CODEX_MODEL_CATALOGUE = deepFreeze({ ...CATALOGUE_BODY, catalogueHash: hashCodexValue(CATALOGUE_BODY) });
// No installed launcher/profile has version-bound evidence for measurement and reservation.
export const QUALIFIED_CODEX_CLI_PROFILES = Object.freeze([]);

const validDate = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value));
const MODEL_ALIAS = /^(?:codex-)?(luna|astra|sol)$/i;
export function validateCodexCatalogue(value, { clock = Date.now } = {}) {
  const errors = [];
  if (!value || Object.keys(value).sort().join(",") !== ["catalogueHash", "observedAt", "rows", "schemaVersion", "sourceKind", "validUntil"].sort().join(",")) errors.push("catalogue contains missing or unknown fields");
  if (!value || value.schemaVersion !== 1 || value.sourceKind !== "official-model-docs") errors.push("catalogue schema or provenance is invalid");
  if (!validDate(value?.observedAt) || !validDate(value?.validUntil)) errors.push("catalogue dates are invalid");
  else if (Date.parse(value.observedAt) > clock() || Date.parse(value.validUntil) <= clock() || Date.parse(value.observedAt) >= Date.parse(value.validUntil)) errors.push("catalogue is future dated or expired");
  if (!Array.isArray(value?.rows) || value.rows.length !== MODELS.length) errors.push("catalogue model rows are incomplete");
  const seen = new Set();
  for (const row of value?.rows || []) {
    if (!row || Object.keys(row).sort().join(",") !== ["contextWindow", "model", "providerMaxOutputTokens", "sourceUrl"].sort().join(",")) errors.push("catalogue row contains missing or unknown fields");
    if (!MODELS.includes(row?.model) || seen.has(row?.model)) errors.push("catalogue model row is unknown or duplicated");
    if (row?.providerMaxOutputTokens !== 128000 || row?.contextWindow !== 1050000) errors.push("catalogue capacity differs from documented model evidence");
    if (typeof row?.sourceUrl !== "string" || row.sourceUrl !== `${SOURCE}${row?.model}`) errors.push("catalogue source is invalid");
    seen.add(row?.model);
  }
  const { catalogueHash, ...body } = value || {};
  if (catalogueHash !== hashCodexValue(body)) errors.push("catalogue hash mismatch");
  return { ok: errors.length === 0, errors };
}

export function validateCodexCliCatalogueRows(rows, documented = CODEX_MODEL_CATALOGUE.rows) {
  if (!Array.isArray(rows)) return { ok: false, errors: ["CLI model rows must be an array"] };
  const errors = [], seen = new Set(), doc = new Map(documented.map(row => [row.model, row]));
  for (const row of rows) {
    if (!row || !MODELS.includes(row.model) || seen.has(row.model)) { errors.push("CLI model row is unknown or duplicated"); continue; }
    seen.add(row.model);
    if (!Number.isSafeInteger(row.providerMaxOutputTokens) || row.providerMaxOutputTokens < 1 || !Number.isSafeInteger(row.contextWindow) || row.contextWindow < 1) errors.push("CLI model capacity is malformed");
    const known = doc.get(row.model);
    if (known && (row.providerMaxOutputTokens !== known.providerMaxOutputTokens || row.contextWindow !== known.contextWindow)) errors.push("CLI model capacity conflicts with reviewed documentation");
    if (Object.keys(row).some(key => !["model", "providerMaxOutputTokens", "contextWindow"].includes(key))) errors.push("CLI model row contains an unmapped field");
  }
  return { ok: errors.length === 0, errors };
}

export function lookupCodexModel(model, catalogue = CODEX_MODEL_CATALOGUE, { clock = Date.now } = {}) {
  if (typeof model !== "string" || !MODELS.includes(model)) {
    if (typeof model === "string" && MODEL_ALIAS.test(model)) throw Object.assign(new Error("Codex model aliases are not admitted"), { code: "MODEL_CATALOGUE_UNQUALIFIED" });
    throw Object.assign(new Error("unknown Codex model"), { code: "MODEL_CATALOGUE_UNQUALIFIED" });
  }
  const checked = validateCodexCatalogue(catalogue, { clock });
  if (!checked.ok) throw Object.assign(new Error("Codex model catalogue is invalid or expired"), { code: "MODEL_CATALOGUE_UNQUALIFIED" });
  return catalogue.rows.find(row => row.model === model);
}
