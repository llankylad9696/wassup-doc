const DATA_TREATMENT_IDS = new Set([
  "count-up", "animated-bar-chart", "mk-line-graph", "decline-chart",
  "number-wheel", "split-flap-board", "chart", "stat-callout", "nyt-graph",
  "bar-chart-race", "comparison-split", "before-after-wipe",
]);
const EASINGS = new Set(["linear", "power1.in", "power1.out", "power1.inOut", "power2.in", "power2.out", "power2.inOut", "power3.in", "power3.out", "power3.inOut"]);
const sha256 = /^[a-f0-9]{64}$/i;
const text = value => typeof value === "string" && value.trim().length > 0;
const finite = value => typeof value === "number" && Number.isFinite(value);

export function validateDataTreatmentParams(id, params, { requireTiming = true, requireClaim = true } = {}) {
  const errors = [];
  if (!DATA_TREATMENT_IDS.has(id)) errors.push(`unsupported data treatment ${id}`);
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  const source = params.source;
  if (!source || typeof source !== "object" || Array.isArray(source)) errors.push("source must be a bound source object");
  else {
    if (!text(source.sourceId)) errors.push("source.sourceId is required");
    if (!text(source.citation) || source.citation.length < 8) errors.push("source.citation must identify the factual source");
    if (!sha256.test(source.sha256 || "")) errors.push("source.sha256 must be a SHA-256 digest");
  }
  if (requireClaim && !text(params.claimId)) errors.push("claimId must bind the displayed value to a script claim");
  if (params.unit !== undefined && !text(params.unit)) errors.push("unit must be a non-empty string when supplied");
  if (!text(params.locale)) errors.push("locale is required");
  try { new Intl.NumberFormat(params.locale).format(1); } catch { errors.push("locale must be a supported BCP 47 number-format locale"); }
  const format = params.numberFormat;
  if (!format || typeof format !== "object" || Array.isArray(format)) errors.push("numberFormat is required");
  else {
    if (format.style !== undefined && !["decimal", "percent", "currency"].includes(format.style)) errors.push("numberFormat.style is unsupported");
    for (const key of ["minimumFractionDigits", "maximumFractionDigits"]) {
      if (format[key] !== undefined && (!Number.isInteger(format[key]) || format[key] < 0 || format[key] > 6)) errors.push(`numberFormat.${key} must be an integer from zero to six`);
    }
    if (format.minimumFractionDigits !== undefined && format.maximumFractionDigits !== undefined && format.minimumFractionDigits > format.maximumFractionDigits) errors.push("numberFormat.minimumFractionDigits cannot exceed maximumFractionDigits");
    if (format.useGrouping !== undefined && typeof format.useGrouping !== "boolean") errors.push("numberFormat.useGrouping must be boolean");
    if (format.style === "currency" && !/^[A-Z]{3}$/.test(format.currency || "")) errors.push("currency formatting requires an ISO 4217 currency code");
  }
  if (requireTiming) {
    if (!finite(params.durationSec) || params.durationSec < 0.5 || params.durationSec > 30) errors.push("durationSec must be between 0.5 and 30 seconds");
    if (!EASINGS.has(params.easing)) errors.push("easing must be a supported deterministic easing name");
  }
  if (params.missingDataPolicy !== "error") errors.push("missingDataPolicy must be error; missing numeric inputs fail closed");
  const values = [];
  if (params.value !== undefined) values.push({ value: params.value, sourceId: source?.sourceId, claimId: params.claimId, unit: params.unit });
  for (const collection of [params.series, params.points, params.rows]) {
    if (!Array.isArray(collection)) continue;
    for (const [index, row] of collection.entries()) {
      if (row === null) { errors.push(`data row ${index + 1} is missing`); continue; }
      if (!row || typeof row !== "object" || Array.isArray(row)) { errors.push(`data row ${index + 1} must be an object`); continue; }
      const nested = Array.isArray(row.values) ? row.values : Array.isArray(row.segments) ? row.segments : null;
      if (nested) {
        for (const [partIndex, part] of nested.entries()) values.push({ ...(typeof part === "number" ? { value: part } : part), unit: part?.unit || row.unit || params.unit || params.units, sourceId: part?.sourceId || row.sourceId, claimId: part?.claimId || row.claimId || params.claimId });
        continue;
      }
      values.push(row);
    }
  }
  for (const [index, row] of values.entries()) {
    if (!finite(row.value)) errors.push(`data value ${index + 1} must be finite`);
    if (!text(row.unit || params.unit || params.units || params.suffix) && format?.style !== "currency") errors.push(`data value ${index + 1} requires a unit`);
    if (!text(row.sourceId) && !text(row.source?.sourceId)) errors.push(`data value ${index + 1} requires a sourceId`);
    if (requireClaim && !text(row.claimId || params.claimId)) errors.push(`data value ${index + 1} requires a claimId`);
  }
  return { valid: errors.length === 0, errors };
}

export function createDataNumberFormatter(params = {}, localeFallback = "en-US") {
  const options = { useGrouping: params.numberFormat?.useGrouping !== false };
  for (const key of ["minimumFractionDigits", "maximumFractionDigits"]) if (Number.isInteger(params.numberFormat?.[key])) options[key] = params.numberFormat[key];
  if (params.numberFormat?.style) options.style = params.numberFormat.style;
  if (params.numberFormat?.style === "currency") options.currency = params.numberFormat.currency;
  return new Intl.NumberFormat(params.locale || localeFallback, options);
}

export function formatDataValue(value, params = {}, localeFallback = "en-US") {
  return createDataNumberFormatter(params, localeFallback).format(value);
}

export function interpolateDataValue(from, to, progress, params = {}) {
  if (![from, to, progress].every(finite)) throw new TypeError("interpolation inputs must be finite numbers");
  const clamped = Math.max(0, Math.min(1, progress));
  const value = from + (to - from) * clamped;
  return Number.isFinite(value) ? value : to;
}
