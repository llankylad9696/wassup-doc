import crypto from "node:crypto";
import {requestJson, withRequestPolicy} from "../http.mjs";
import {withProviderDispatch} from "../geodata_adapters.mjs";
import {classifyAdapterError, DataSourceError} from "../data_source_router.mjs";

export const USBR_RISE_QUERY_PROFILE = Object.freeze({
  id: "lake-mead-elevation-daily-v1",
  locationId: "3514",
  parameterId: "2",
  unit: "ft",
  startDate: "2024-01-01",
  endDate: "2024-01-03",
  maxItems: 10,
});

const endpoint = "https://data.usbr.gov/rise/api/result";
const hashBody = body => crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");

export async function usbrRiseAdapter({label, source, root, transport} = {}) {
  const exchanges = [];
  try {
    if (String(label || "").trim().toLocaleLowerCase() !== "lake mead elevation") throw new DataSourceError("INPUT_INVALID", "USBR RISE profile supports the exact query label Lake Mead elevation");
    const url = new URL(endpoint);
    url.searchParams.set("locationId", USBR_RISE_QUERY_PROFILE.locationId);
    url.searchParams.set("parameterId", USBR_RISE_QUERY_PROFILE.parameterId);
    url.searchParams.set("dateTime[before]", "2024-01-04");
    url.searchParams.set("dateTime[after]", USBR_RISE_QUERY_PROFILE.startDate);
    url.searchParams.set("itemsPerPage", String(USBR_RISE_QUERY_PROFILE.maxItems));
    url.searchParams.set("catalogItem.isModeled", "false");
    const requestUrl = url.toString();
    const fetch = async () => {
      const body = transport ? await transport(requestUrl, {headers: {accept: "application/vnd.api+json"}}) : await requestJson(requestUrl, {headers: {accept: "application/vnd.api+json"}, timeoutMs: 45_000}, 45_000);
      exchanges.push({url: requestUrl, sha256: hashBody(body)});
      return body;
    };
    const body = transport ? await fetch() : await withRequestPolicy({totalDeadlineMs: 60_000}, () => withProviderDispatch({root, provider: source.ratePolicy.providerKey, model: USBR_RISE_QUERY_PROFILE.id, endpoint: "/rise/api/result", scopeValue: label, fetcher: fetch}));
    if (!Array.isArray(body?.data) || !body.data.length || body.data.length > USBR_RISE_QUERY_PROFILE.maxItems) throw new DataSourceError("PROVIDER_SHAPE_ERROR", "USBR RISE returned no bounded JSON:API result rows", {exchanges});
    const observations = body.data.map(row => row?.attributes).filter(row => row && row.locationId === Number(USBR_RISE_QUERY_PROFILE.locationId) && row.parameterId === Number(USBR_RISE_QUERY_PROFILE.parameterId) && row.resultAttributes?.resultType === "observed" && Number.isFinite(Number(row.result)) && Number.isFinite(Date.parse(row.dateTime))).map(row => ({dateTime: row.dateTime, value: Number(row.result), unit: USBR_RISE_QUERY_PROFILE.unit, resultId: row._id})).sort((a, b) => a.dateTime.localeCompare(b.dateTime));
    if (!observations.length) throw new DataSourceError("NOT_FOUND", "USBR RISE response contained no observed Lake Mead elevation rows", {exchanges});
    return {value: {type: "numeric-series", providerId: "usbr-rise", seriesId: "location-3514-parameter-2", label: "Lake Mead elevation", unit: USBR_RISE_QUERY_PROFILE.unit, observations}, sourceUrl: requestUrl, disambiguation: {method: "exact-unique-label", matchedTerms: []}, exchanges};
  } catch (error) { throw classifyAdapterError(error, exchanges); }
}
