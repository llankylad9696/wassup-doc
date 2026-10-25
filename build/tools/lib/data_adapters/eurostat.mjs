import crypto from "node:crypto";
import {requestJson, withRequestPolicy} from "../http.mjs";
import {withProviderDispatch} from "../geodata_adapters.mjs";
import {classifyAdapterError, DataSourceError} from "../data_source_router.mjs";

export const EUROSTAT_QUERY_PROFILE = Object.freeze({
  id: "germany-real-gdp-annual-v1",
  dataset: "nama_10_gdp",
  geography: "DE",
  nationalAccountsItem: "B1GQ",
  unitCode: "CLV10_MEUR",
  frequency: "A",
  years: Object.freeze(["2020", "2021", "2022", "2023", "2024"]),
  unit: "million euro (chain-linked volumes, 2010 reference year)",
});

const endpoint = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data";
const hashBody = body => crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");

export async function eurostatAdapter({label, source, root, transport} = {}) {
  const exchanges = [];
  try {
    if (String(label || "").trim().toLocaleLowerCase() !== "germany real gdp") throw new DataSourceError("INPUT_INVALID", "Eurostat profile supports Germany real GDP");
    const url = new URL(`${endpoint}/${EUROSTAT_QUERY_PROFILE.dataset}`);
    url.searchParams.set("lang", "EN");
    url.searchParams.set("freq", EUROSTAT_QUERY_PROFILE.frequency);
    url.searchParams.set("unit", EUROSTAT_QUERY_PROFILE.unitCode);
    url.searchParams.set("na_item", EUROSTAT_QUERY_PROFILE.nationalAccountsItem);
    url.searchParams.set("geo", EUROSTAT_QUERY_PROFILE.geography);
    for (const year of EUROSTAT_QUERY_PROFILE.years) url.searchParams.append("time", year);
    const requestUrl = url.toString();
    const fetch = async () => {
      const body = transport ? await transport(requestUrl, {headers: {accept: "application/json"}}) : await requestJson(requestUrl, {headers: {accept: "application/json"}, timeoutMs: 45_000}, 45_000);
      exchanges.push({url: requestUrl, sha256: hashBody(body)});
      return body;
    };
    const body = transport ? await fetch() : await withRequestPolicy({totalDeadlineMs: 60_000}, () => withProviderDispatch({root, provider: source.ratePolicy.providerKey, model: EUROSTAT_QUERY_PROFILE.id, endpoint: "/api/dissemination/statistics/1.0/data", scopeValue: label, fetcher: fetch}));
    const categories = body?.dimension?.time?.category;
    if (body?.class !== "dataset" || !Array.isArray(body.id) || !body.id.includes("time") || !categories?.index || !body.value || typeof body.value !== "object") throw new DataSourceError("PROVIDER_SHAPE_ERROR", "Eurostat response is not a filtered JSON-stat dataset", {exchanges});
    const timeIndex = body.id.indexOf("time"), values = Object.entries(categories.index).map(([period, index]) => ({period, index: Number(index)})).filter(row => EUROSTAT_QUERY_PROFILE.years.includes(row.period)).sort((a, b) => a.index - b.index);
    const observations = values.map(row => ({period: row.period, value: body.value[String(row.index)] ?? null, status: body.status?.[String(row.index)] || null, unit: EUROSTAT_QUERY_PROFILE.unit})).filter(row => row.value !== null && Number.isFinite(Number(row.value)));
    if (timeIndex < 0 || !observations.length || body.dimension.geo?.category?.index?.[EUROSTAT_QUERY_PROFILE.geography] === undefined) throw new DataSourceError("NOT_FOUND", "Eurostat returned no Germany GDP values for the selected years", {exchanges});
    return {value: {type: "numeric-series", providerId: "eurostat", seriesId: `${EUROSTAT_QUERY_PROFILE.dataset}-${EUROSTAT_QUERY_PROFILE.geography}-${EUROSTAT_QUERY_PROFILE.nationalAccountsItem}`, label: "Germany real GDP", unit: EUROSTAT_QUERY_PROFILE.unit, observations}, sourceUrl: requestUrl, disambiguation: {method: "exact-unique-label", matchedTerms: []}, exchanges};
  } catch (error) { throw classifyAdapterError(error, exchanges); }
}
