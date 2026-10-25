import crypto from "node:crypto";
import {requestJson, withRequestPolicy} from "../http.mjs";
import {withProviderDispatch} from "../geodata_adapters.mjs";
import {classifyAdapterError, DataSourceError} from "../data_source_router.mjs";

export const USGS_WATER_QUERY_PROFILE = Object.freeze({
  id: "lees-ferry-discharge-instantaneous-v1",
  siteId: "09380000",
  parameterCode: "00060",
  unit: "ft3/s",
  startDate: "2024-01-01",
  endDate: "2024-01-02",
});

const endpoint = "https://waterservices.usgs.gov/nwis/iv/";
const hashBody = body => crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");

export async function usgsWaterServicesAdapter({label, source, root, transport} = {}) {
  const exchanges = [];
  try {
    if (String(label || "").trim().toLocaleLowerCase() !== "colorado river discharge at lees ferry") throw new DataSourceError("INPUT_INVALID", "USGS profile supports Colorado River discharge at Lees Ferry");
    const url = new URL(endpoint);
    for (const [key, value] of Object.entries({format: "json", sites: USGS_WATER_QUERY_PROFILE.siteId, parameterCd: USGS_WATER_QUERY_PROFILE.parameterCode, startDT: USGS_WATER_QUERY_PROFILE.startDate, endDT: USGS_WATER_QUERY_PROFILE.endDate, siteStatus: "all"})) url.searchParams.set(key, value);
    const requestUrl = url.toString();
    const fetch = async () => {
      const body = transport ? await transport(requestUrl, {headers: {accept: "application/json"}}) : await requestJson(requestUrl, {headers: {accept: "application/json"}, timeoutMs: 45_000}, 45_000);
      exchanges.push({url: requestUrl, sha256: hashBody(body)});
      return body;
    };
    const body = transport ? await fetch() : await withRequestPolicy({totalDeadlineMs: 60_000}, () => withProviderDispatch({root, provider: source.ratePolicy.providerKey, model: USGS_WATER_QUERY_PROFILE.id, endpoint: "/nwis/iv/", scopeValue: label, fetcher: fetch}));
    const series = body?.value?.timeSeries;
    const first = Array.isArray(series) ? series.find(row => row?.sourceInfo?.siteCode?.some(code => code.value === USGS_WATER_QUERY_PROFILE.siteId) && row?.variable?.variableCode?.some(code => code.value === USGS_WATER_QUERY_PROFILE.parameterCode)) : null;
    if (!first) throw new DataSourceError("NOT_FOUND", "USGS returned no Colorado River at Lees Ferry discharge series", {exchanges});
    const observations = (first.values || []).flatMap(group => group.value || []).filter(row => row?.value !== undefined && Number.isFinite(Number(row.value)) && Number(row.value) !== Number(first.variable.noDataValue) && Number.isFinite(Date.parse(row.dateTime))).map(row => ({dateTime: row.dateTime, value: Number(row.value), unit: first.variable.unit?.unitCode || USGS_WATER_QUERY_PROFILE.unit, qualifiers: [...(row.qualifiers || [])]})).sort((a, b) => a.dateTime.localeCompare(b.dateTime));
    if (!observations.length) throw new DataSourceError("PROVIDER_SHAPE_ERROR", "USGS returned a valid site response with no usable discharge observations", {exchanges});
    return {value: {type: "numeric-series", providerId: "usgs-water-services", seriesId: `${USGS_WATER_QUERY_PROFILE.siteId}-${USGS_WATER_QUERY_PROFILE.parameterCode}`, label: "Colorado River discharge at Lees Ferry", unit: first.variable.unit?.unitCode || USGS_WATER_QUERY_PROFILE.unit, observations}, sourceUrl: requestUrl, disambiguation: {method: "exact-unique-label", matchedTerms: []}, exchanges};
  } catch (error) { throw classifyAdapterError(error, exchanges); }
}
