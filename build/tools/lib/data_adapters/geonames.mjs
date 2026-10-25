import crypto from "node:crypto";
import {DataSourceError} from "../data_source_router.mjs";
import {requestJson, withRequestPolicy} from "../http.mjs";
import {loadEnv, credential} from "../env.mjs";
import {withProviderDispatch, normalizeLabel} from "../geodata_adapters.mjs";

// GeoNames documents secure.geonames.org as its HTTPS API endpoint. api.geonames.org currently
// presents a certificate for secure.geonames.org, so using the alias would fail TLS validation.
export const GEONAMES_ENDPOINT = "https://secure.geonames.org";
export const GEONAMES_SEARCH_URL = "https://www.geonames.org/export/geonames-search.html";
export const GEONAMES_SERVICE_DOCS_URL = "https://www.geonames.org/export/web-services.html";
export const GEONAMES_LIMITS_URL = "https://www.geonames.org/export/";
export const GEONAMES_RIGHTS = Object.freeze({
  license: "CC-BY-4.0",
  attribution: "GeoNames",
  commercialUse: true,
  evidenceRef: GEONAMES_LIMITS_URL,
});

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const text = value => String(value ?? "").trim();
const normalized = value => normalizeLabel(text(value));
const nonEmpty = value => typeof value === "string" && value.trim().length > 0;
const queryValues = value => (Array.isArray(value) ? value : value == null ? [] : [value]).map(text).filter(Boolean);
const safeUrl = (raw, username) => {
  const url = new URL(raw);
  if (username) url.searchParams.set("username", "[REDACTED:GEONAMES_USERNAME]");
  return url.toString();
};
const redactText = (value, secret) => {
  const message = String(value ?? "");
  return secret ? message.split(secret).join("[REDACTED:GEONAMES_USERNAME]") : message;
};
function isTransportFailure(error) {
  const seen = new Set();
  for (let current = error; current && !seen.has(current); current = current.cause) {
    seen.add(current);
    if (["AbortError", "TimeoutError"].includes(current.name) || /fetch failed|network error|socket|timed out/i.test(String(current.message || ""))) return true;
    if (/^(?:ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|ERR_TLS_CERT_ALTNAME_INVALID)$/.test(String(current.code || ""))) return true;
  }
  return false;
}

function makeUrl(operation, params, username) {
  const url = new URL(`${GEONAMES_ENDPOINT}/${operation}`);
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) for (const item of value) url.searchParams.append(key, String(item));
    else if (value != null && value !== "") url.searchParams.set(key, String(value));
  }
  url.searchParams.set("username", username);
  return url;
}

function queryProfile(requirement = {}) {
  const profile = requirement.queryProfile || requirement.geonames || requirement;
  const context = requirement.context || {};
  const geonamesContext = context.geonames || {};
  const featureClass = queryValues(profile.featureClass ?? profile.featureClasses ?? geonamesContext.featureClass ?? context.featureClass)
    .filter(value => /^[A-HLPRSTUV]$/i.test(value)).map(value => value.toUpperCase());
  const featureCode = queryValues(profile.featureCode ?? profile.featureCodes ?? geonamesContext.featureCode ?? context.featureCode)
    .filter(value => /^[A-Z0-9_]{1,10}$/i.test(value)).map(value => value.toUpperCase());
  const countryBias = text(profile.countryBias ?? profile.countryCode ?? profile.country ?? geonamesContext.countryBias ?? context.countryBias ?? context.countryCode ?? context.country).toUpperCase();
  return {
    featureClass: [...new Set(featureClass)],
    featureCode: [...new Set(featureCode)],
    countryBias: /^[A-Z]{2}$/.test(countryBias) ? countryBias : "",
  };
}

function providerStatus(document, secret) {
  const status = document?.status;
  if (!status || status.value == null) return;
  const code = Number(status.value);
  const rawMessage = redactText(text(status.message), secret).slice(0, 500);
  if (code === 10) {
    const notEnabled = /(?:not enabled|enable).*(?:web services|webservice)|(?:web services|webservice).*(?:not enabled|enable)/i.test(rawMessage);
    throw new DataSourceError("AUTH_UNAVAILABLE", notEnabled ? "GeoNames account is not enabled to use web services" : "GeoNames authorization is unavailable", {providerStatus: code});
  }
  if ([18, 19, 20].includes(code)) throw new DataSourceError("RATE_LIMIT", rawMessage || `GeoNames credit limit reached (${code})`, {providerStatus: code});
  if (code === 15) throw new DataSourceError("NOT_FOUND", rawMessage || "GeoNames found no matching place", {providerStatus: code});
  if (code === 14 || code === 21 || code === 27) throw new DataSourceError("INPUT_INVALID", rawMessage || `GeoNames rejected the query (${code})`, {providerStatus: code});
  throw new DataSourceError("PROVIDER_SHAPE_ERROR", rawMessage || `GeoNames returned status ${code}`, {providerStatus: code});
}

function parsePlace(row) {
  const geonameId = text(row?.geonameId);
  const latitudeText = text(row?.lat), longitudeText = text(row?.lng ?? row?.lon);
  const latitude = Number(latitudeText), longitude = Number(longitudeText);
  if (!/^\d+$/.test(geonameId) || !latitudeText || !longitudeText || !Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
  const label = text(row?.toponymName || row?.name);
  if (!label) return null;
  return {
    type: "coordinate-point",
    crs: "OGC:CRS84",
    lon: longitude,
    lat: latitude,
    label,
    externalId: geonameId,
    license: GEONAMES_RIGHTS.license,
    attribution: GEONAMES_RIGHTS.attribution,
    rights: {...GEONAMES_RIGHTS},
  };
}

async function fetchJson(url, {transport = null, fetchJson: injectedFetch = null} = {}) {
  if (transport) return transport(url.toString(), {method: "GET", headers: {accept: "application/json"}});
  if (injectedFetch) return injectedFetch(url.toString(), {method: "GET", headers: {accept: "application/json"}, timeoutMs: 30_000});
  return requestJson(url.toString(), {headers: {accept: "application/json"}}, 30_000);
}

async function exchange({operation, params, username, secret, transport, injectedFetch, exchanges}) {
  const url = makeUrl(operation, params, username);
  try {
    const body = await fetchJson(url, {transport, fetchJson: injectedFetch});
    exchanges.push({operation, method: "GET", url: safeUrl(url, secret), status: 200, sha256: sha256(JSON.stringify(body))});
    providerStatus(body, secret);
    return body;
  } catch (error) {
    if (!exchanges.some(row => row.url === safeUrl(url, secret))) exchanges.push({operation, method: "GET", url: safeUrl(url, secret), status: Number(error?.status) || null, sha256: null, errorCode: error?.code || null, message: redactText(error?.message, secret).slice(0, 500)});
    if (error instanceof DataSourceError) throw new DataSourceError(error.code, redactText(error.message, secret), {...error.details, exchanges});
    const status = Number(error?.status);
    if (status === 429) throw new DataSourceError("RATE_LIMIT", redactText(error?.message, secret), {exchanges});
    if (status === 401 || status === 403) throw new DataSourceError("AUTH_UNAVAILABLE", "GeoNames authorization is unavailable", {exchanges});
    if (status >= 500 || isTransportFailure(error)) throw new DataSourceError("TRANSPORT_FAILURE", redactText(error?.message, secret), {exchanges});
    throw new DataSourceError("PROVIDER_SHAPE_ERROR", redactText(error?.message, secret).slice(0, 500), {exchanges});
  }
}

function attachRights(value) {
  return {...value, license: GEONAMES_RIGHTS.license, attribution: GEONAMES_RIGHTS.attribution, rights: {...GEONAMES_RIGHTS}};
}

/** Fetch a GeoNames place record by its numeric geonameId. */
export async function getGeoNamesPlace({geonameId, root = process.cwd(), env = null, transport = null, fetchJson: injectedFetch = null, exchanges = []} = {}) {
  const id = text(geonameId);
  if (!/^\d+$/.test(id)) throw new DataSourceError("INPUT_INVALID", "GeoNames geonameId must contain only digits");
  const mergedEnv = env || {...loadEnv(root), ...process.env};
  const username = credential(mergedEnv, "GEONAMES_USERNAME");
  if (!username) throw new DataSourceError("AUTH_UNAVAILABLE", "GeoNames username is missing (GEONAMES_USERNAME)");
  const body = await exchange({operation: "getJSON", params: {geonameId: id, style: "FULL"}, username, secret: username, transport, injectedFetch, exchanges});
  const row = body?.geoname || body;
  const value = parsePlace(row);
  if (!value) throw new DataSourceError("PROVIDER_SHAPE_ERROR", "GeoNames getJSON response did not contain a geonameId and valid coordinates", {exchanges});
  return {value: attachRights(value), sourceUrl: `https://www.geonames.org/${id}/`, disambiguation: {method: "explicit-geoname-id", matchedTerms: []}, exchanges};
}

/** Search GeoNames by place name, applying only bounded profile fields supplied by the requirement. */
export async function searchGeoNamesPlace(label, {requirement = {}, root = process.cwd(), env = null, transport = null, fetchJson: injectedFetch = null, exchanges = []} = {}) {
  const name = text(label);
  if (!name) throw new DataSourceError("INPUT_INVALID", "GeoNames place name is empty");
  const mergedEnv = env || {...loadEnv(root), ...process.env};
  const username = credential(mergedEnv, "GEONAMES_USERNAME");
  if (!username) throw new DataSourceError("AUTH_UNAVAILABLE", "GeoNames username is missing (GEONAMES_USERNAME)");
  const profile = queryProfile(requirement);
  const body = await exchange({operation: "searchJSON", params: {
    name,
    featureClass: profile.featureClass,
    featureCode: profile.featureCode,
    countryBias: profile.countryBias,
    maxRows: 10,
    style: "FULL",
  }, username, secret: username, transport, injectedFetch, exchanges});
  if (!Array.isArray(body?.geonames)) throw new DataSourceError("PROVIDER_SHAPE_ERROR", "GeoNames searchJSON response does not contain geonames[]", {exchanges});
  const validRows = body.geonames.map(row => ({row, value: parsePlace(row)})).filter(({row, value}) => value &&
    (!profile.featureClass.length || profile.featureClass.includes(text(row?.fcl).toUpperCase())) &&
    (!profile.featureCode.length || profile.featureCode.includes(text(row?.fcode).toUpperCase())));
  const exact = validRows.filter(({row, value}) => normalized(row?.name) === normalized(name) || normalized(row?.toponymName) === normalized(name));
  const countryMatched = profile.countryBias ? exact.filter(({row}) => text(row.countryCode).toUpperCase() === profile.countryBias) : [];
  const selected = countryMatched.length ? countryMatched : exact;
  if (!selected.length) throw new DataSourceError("NOT_FOUND", `GeoNames returned no exact-name place for ${JSON.stringify(name)}`, {exchanges});
  if (selected.length !== 1 && (!profile.countryBias || !countryMatched.length)) throw new DataSourceError("AMBIGUOUS", `GeoNames returned ${selected.length} exact-name places for ${JSON.stringify(name)} without a matching country bias`, {exchanges, candidates: selected.map(({row, value}) => ({geonameId: value.externalId, label: value.label, countryCode: text(row.countryCode) || null, sourceUrl: `https://www.geonames.org/${value.externalId}/`}))});
  // GeoNames searchJSON returns its best ranked record first. When an exact label has several
  // same-country instances, the requirement's explicit country bias makes the provider ranking
  // an admissible tie-break; record it so downstream evidence does not imply a unique label.
  const {row, value} = selected[0];
  return {
    value: attachRights(value),
    sourceUrl: `https://www.geonames.org/${value.externalId}/`,
    disambiguation: {method: selected.length > 1 ? "exact-name-country-biased-provider-rank" : countryMatched.length === 1 ? "exact-name-country-bias" : "exact-name-match", matchedTerms: []},
    exchanges,
    candidate: {geonameId: value.externalId, name: text(row.name), toponymName: text(row.toponymName), countryCode: text(row.countryCode) || null, featureClass: text(row.fcl) || null, featureCode: text(row.fcode) || null, license: GEONAMES_RIGHTS.license, attribution: GEONAMES_RIGHTS.attribution},
  };
}

/** Router adapter matching wikidata-p625-v1's coordinate resolver shape. */
export async function geonamesAdapter({label, source, root = process.cwd(), transport = null, requirement = {}, env = null, fetchJson: injectedFetch = null} = {}) {
  const exchanges = [];
  const run = async () => {
    if (requirement?.geonameId != null) return getGeoNamesPlace({geonameId: requirement.geonameId, root, env, transport, fetchJson: injectedFetch, exchanges});
    return searchGeoNamesPlace(label, {requirement, root, env, transport, fetchJson: injectedFetch, exchanges});
  };
  try {
    const result = transport || injectedFetch
      ? await withRequestPolicy({totalDeadlineMs: 65_000}, run)
      : await withRequestPolicy({totalDeadlineMs: 65_000}, () => withProviderDispatch({root, provider: source?.ratePolicy?.providerKey || "geonames", model: "searchJSON+getJSON", endpoint: "/searchJSON", scopeValue: requirement?.geonameId || label, fetcher: run}));
    return result;
  } catch (error) {
    if (error instanceof DataSourceError) throw error;
    const code = error?.code;
    if (code === "geodata_provider_cooldown") throw new DataSourceError("COOLDOWN", error.message, {nextEligibleAt: error.details?.nextEligibleAt || null, exchanges});
    throw new DataSourceError("PROVIDER_SHAPE_ERROR", redactText(error?.message, credential(env || {...loadEnv(root), ...process.env}, "GEONAMES_USERNAME")).slice(0, 500), {exchanges});
  }
}
