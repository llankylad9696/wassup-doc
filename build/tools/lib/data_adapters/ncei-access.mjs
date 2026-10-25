import crypto from "node:crypto";
import {requestJson, withRequestPolicy} from "../http.mjs";
import {withProviderDispatch} from "../geodata_adapters.mjs";
import {classifyAdapterError, DataSourceError} from "../data_source_router.mjs";

export const NCEI_ACCESS_QUERY_PROFILE = Object.freeze({
  id: "central-park-daily-precipitation-v1",
  dataset: "daily-summaries",
  station: "USW00094728",
  dataType: "PRCP",
  unit: "mm",
  startDate: "2024-01-01",
  endDate: "2024-01-03",
});

const endpoint = "https://www.ncei.noaa.gov/access/services/data/v1";
const hashBody = body => crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");

export async function nceiAccessAdapter({label, source, root, transport} = {}) {
  const exchanges = [];
  try {
    if (String(label || "").trim().toLocaleLowerCase() !== "central park precipitation") throw new DataSourceError("INPUT_INVALID", "NCEI profile supports Central Park precipitation");
    const url = new URL(endpoint);
    for (const [key, value] of Object.entries({dataset: NCEI_ACCESS_QUERY_PROFILE.dataset, stations: NCEI_ACCESS_QUERY_PROFILE.station, dataTypes: NCEI_ACCESS_QUERY_PROFILE.dataType, format: "json", startDate: NCEI_ACCESS_QUERY_PROFILE.startDate, endDate: NCEI_ACCESS_QUERY_PROFILE.endDate, units: "metric"})) url.searchParams.set(key, value);
    const requestUrl = url.toString();
    const fetch = async () => {
      const body = transport ? await transport(requestUrl, {headers: {accept: "application/json"}}) : await requestJson(requestUrl, {headers: {accept: "application/json"}, timeoutMs: 45_000}, 45_000);
      exchanges.push({url: requestUrl, sha256: hashBody(body)});
      return body;
    };
    const body = transport ? await fetch() : await withRequestPolicy({totalDeadlineMs: 60_000}, () => withProviderDispatch({root, provider: source.ratePolicy.providerKey, model: NCEI_ACCESS_QUERY_PROFILE.id, endpoint: "/access/services/data/v1", scopeValue: label, fetcher: fetch}));
    if (!Array.isArray(body)) throw new DataSourceError("PROVIDER_SHAPE_ERROR", "NCEI returned a non-array JSON payload", {exchanges});
    const observations = body.filter(row => row?.STATION === NCEI_ACCESS_QUERY_PROFILE.station && row.DATE >= NCEI_ACCESS_QUERY_PROFILE.startDate && row.DATE <= NCEI_ACCESS_QUERY_PROFILE.endDate && row.PRCP !== undefined && Number.isFinite(Number(String(row.PRCP).trim()))).map(row => ({date: row.DATE, value: Number(String(row.PRCP).trim()), unit: NCEI_ACCESS_QUERY_PROFILE.unit})).sort((a, b) => a.date.localeCompare(b.date));
    if (!observations.length) throw new DataSourceError("NOT_FOUND", "NCEI returned no Central Park precipitation observations for the selected interval", {exchanges});
    return {value: {type: "numeric-series", providerId: "ncei-access", seriesId: `${NCEI_ACCESS_QUERY_PROFILE.station}-${NCEI_ACCESS_QUERY_PROFILE.dataType}`, label: "Central Park precipitation", unit: NCEI_ACCESS_QUERY_PROFILE.unit, observations}, sourceUrl: requestUrl, disambiguation: {method: "exact-unique-label", matchedTerms: []}, exchanges};
  } catch (error) { throw classifyAdapterError(error, exchanges); }
}
