import crypto from "node:crypto";
import {requestJson, withRequestPolicy} from "../http.mjs";
import {withProviderDispatch} from "../geodata_adapters.mjs";
import {classifyAdapterError, DataSourceError} from "../data_source_router.mjs";

export const OECD_SDMX_QUERY_PROFILE = Object.freeze({
  id: "composite-leading-indicator-monthly-v1",
  dataflow: "OECD.SDD.STES,DSD_STES@DF_CLI",
  dimensionKey: ".M.LI...AA...H",
  startPeriod: "2023-02",
  endPeriod: "2024-02",
  unit: "index points (OECD-defined composite leading indicator)",
});

const endpoint = "https://sdmx.oecd.org/public/rest/data";
const hashBody = body => crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");

function observationsFromSdmx(body) {
  const dataSet = body?.data?.dataSets?.[0] || body?.dataSets?.[0];
  const dimensions = body?.data?.structures?.[0]?.dimensions?.observation || body?.structures?.[0]?.dimensions?.observation || body?.structure?.dimensions?.observation || [];
  const timeDimension = dimensions.find(row => row.id === "TIME_PERIOD");
  const periods = (timeDimension?.values || []).map(row => row.id || row.name);
  const series = dataSet?.series && typeof dataSet.series === "object" ? Object.values(dataSet.series) : [dataSet].filter(Boolean);
  return series.flatMap(row => Object.entries(row?.observations || {}).map(([index, value]) => ({period: periods[Number(index)] || String(index), value: Array.isArray(value) ? value[0] : value}))).filter(row => row.value !== null && row.value !== undefined && Number.isFinite(Number(row.value)) && row.period >= OECD_SDMX_QUERY_PROFILE.startPeriod && row.period <= OECD_SDMX_QUERY_PROFILE.endPeriod).map(row => ({period: row.period, value: Number(row.value), unit: OECD_SDMX_QUERY_PROFILE.unit})).sort((a, b) => a.period.localeCompare(b.period));
}

export async function oecdSdmxAdapter({label, source, root, transport} = {}) {
  const exchanges = [];
  try {
    if (String(label || "").trim().toLocaleLowerCase() !== "oecd composite leading indicator") throw new DataSourceError("INPUT_INVALID", "OECD profile supports the composite leading indicator query");
    const requestUrl = `${endpoint}/${OECD_SDMX_QUERY_PROFILE.dataflow}/${OECD_SDMX_QUERY_PROFILE.dimensionKey}?startPeriod=${encodeURIComponent(OECD_SDMX_QUERY_PROFILE.startPeriod)}&endPeriod=${encodeURIComponent(OECD_SDMX_QUERY_PROFILE.endPeriod)}&dimensionAtObservation=AllDimensions&format=jsondata`;
    const fetch = async () => {
      const body = transport ? await transport(requestUrl, {headers: {accept: "application/vnd.sdmx.data+json;version=2"}}) : await requestJson(requestUrl, {headers: {accept: "application/vnd.sdmx.data+json;version=2"}, timeoutMs: 45_000}, 45_000);
      exchanges.push({url: requestUrl, sha256: hashBody(body)});
      return body;
    };
    const body = transport ? await fetch() : await withRequestPolicy({totalDeadlineMs: 60_000}, () => withProviderDispatch({root, provider: source.ratePolicy.providerKey, model: OECD_SDMX_QUERY_PROFILE.id, endpoint: "/public/rest/data", scopeValue: label, fetcher: fetch}));
    const observations = observationsFromSdmx(body);
    if (!observations.length) throw new DataSourceError("PROVIDER_SHAPE_ERROR", "OECD returned no observations in the expected SDMX-JSON response shape", {exchanges});
    return {value: {type: "numeric-series", providerId: "oecd-sdmx", seriesId: `${OECD_SDMX_QUERY_PROFILE.dataflow}${OECD_SDMX_QUERY_PROFILE.dimensionKey}`, label: "OECD composite leading indicator", unit: OECD_SDMX_QUERY_PROFILE.unit, observations}, sourceUrl: requestUrl, disambiguation: {method: "exact-unique-label", matchedTerms: []}, exchanges};
  } catch (error) { throw classifyAdapterError(error, exchanges); }
}
