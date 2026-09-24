const BASE_URL = "https://www.ncei.noaa.gov/access/services/data/v1";
const FORMATS = new Set(["csv", "ssv", "json", "pdf", "netcdf"]);
const UNITS = new Set(["metric", "standard"]);

function list(value) {
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean);
  if (value == null || String(value).trim() === "") return [];
  return String(value).split(",").map(item => item.trim()).filter(Boolean);
}

function optionalBoolean(value) {
  if (value == null || value === "") return null;
  return value === true || String(value).toLowerCase() === "true" ? "true" : "false";
}

function normalizeBbox(value) {
  if (value == null || value === "") return "";
  if (Array.isArray(value)) {
    if (value.length !== 4) throw new TypeError("NCEI bbox must be [north, west, south, east]");
    return value.map(Number).join(",");
  }
  if (typeof value === "object") {
    const ordered = [value.north ?? value.N, value.west ?? value.W, value.south ?? value.S, value.east ?? value.E];
    if (ordered.some(item => item == null || !Number.isFinite(Number(item)))) throw new TypeError("NCEI bbox must include north, west, south, and east");
    return ordered.map(Number).join(",");
  }
  const parts = String(value).split(",").map(item => item.trim());
  if (parts.length !== 4 || parts.some(item => !Number.isFinite(Number(item)))) throw new TypeError("NCEI bbox must be N,W,S,E");
  return parts.join(",");
}

export class NceiAccessError extends Error {
  constructor(message, {status = 0, requestUrl = "", providerError = null, responseText = ""} = {}) {
    super(message);
    this.name = "NceiAccessError";
    this.provider = "ncei-access";
    this.code = status === 400 ? "ncei-invalid-request" : status >= 500 ? "ncei-transient-failure" : "ncei-request-failed";
    this.status = status;
    this.requestUrl = requestUrl;
    this.providerError = providerError;
    this.responseText = responseText;
  }
}

export function buildNceiAccessUrl(options = {}) {
  const dataset = String(options.dataset || "").trim();
  if (!dataset) throw new TypeError("NCEI dataset is required");
  const format = String(options.format || "json").toLowerCase();
  if (!FORMATS.has(format)) throw new TypeError(`unsupported NCEI format: ${format}`);
  const units = options.units == null || options.units === "" ? "" : String(options.units).toLowerCase();
  if (units && !UNITS.has(units)) throw new TypeError(`unsupported NCEI units: ${units}`);

  const url = new URL(BASE_URL);
  url.searchParams.set("dataset", dataset);
  for (const [key, value] of [
    ["stations", list(options.stations).join(",")],
    ["startDate", options.startDate],
    ["endDate", options.endDate],
    ["dataTypes", list(options.dataTypes).join(",")],
    ["bbox", normalizeBbox(options.bbox)],
    ["format", format],
    ["units", units],
  ]) if (value != null && String(value) !== "") url.searchParams.set(key, String(value));
  for (const key of ["includeAttributes", "includeStationName", "includeStationLocation"]) {
    const value = optionalBoolean(options[key]);
    if (value != null) url.searchParams.set(key, value);
  }
  return url.toString();
}

export async function fetchNceiData(options = {}, {fetchImpl = globalThis.fetch} = {}) {
  if (typeof fetchImpl !== "function") throw new TypeError("NCEI adapter requires a fetch implementation");
  const requestUrl = buildNceiAccessUrl(options);
  const dataset = String(options.dataset).trim();
  const stations = list(options.stations);
  const dates = {startDate: options.startDate || null, endDate: options.endDate || null};
  let response;
  try { response = await fetchImpl(requestUrl, {method: "GET", headers: {accept: options.format === "json" || !options.format ? "application/json" : "*/*"}}); }
  catch (error) { throw new NceiAccessError(`NCEI request failed: ${error.message}`, {requestUrl}); }

  const format = String(options.format || "json").toLowerCase();
  let payload;
  let responseText = "";
  if (format === "netcdf" || format === "pdf") payload = new Uint8Array(await response.arrayBuffer());
  else {
    responseText = await response.text();
    if (format === "json") {
      try { payload = responseText ? JSON.parse(responseText) : null; }
      catch { payload = responseText; }
    } else payload = responseText;
  }

  if (!response.ok) {
    let providerError = payload;
    if (format !== "json" && responseText) {
      try { providerError = JSON.parse(responseText); } catch { providerError = responseText; }
    }
    const detail = typeof providerError === "string" ? providerError : JSON.stringify(providerError);
    throw new NceiAccessError(`NCEI HTTP ${response.status}${detail ? `: ${detail}` : ""}`, {status: response.status, requestUrl, providerError, responseText});
  }

  return {
    data: payload,
    provenance: {
      provider: "ncei-access",
      dataset,
      stations,
      dates,
      requestUrl,
      media: false,
      retrievedAt: new Date().toISOString(),
    },
  };
}

