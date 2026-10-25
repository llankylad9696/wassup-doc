import crypto from "node:crypto";
import {requestJson, withRequestPolicy} from "../http.mjs";
import {withProviderDispatch} from "../geodata_adapters.mjs";
import {classifyAdapterError, DataSourceError} from "../data_source_router.mjs";

export const WORLD_BANK_INDICATOR_QUERY_PROFILE = Object.freeze({
  id: "us-gdp-per-capita-current-usd-v1",
  countryCode: "USA",
  indicatorCode: "NY.GDP.PCAP.CD",
  startYear: "2020",
  endYear: "2024",
  unit: "current US dollars per person",
});

const endpoint = "https://api.worldbank.org/v2";
const hashBody = body => crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");

export async function worldBankIndicatorsAdapter({label, source, root, transport} = {}) {
  const exchanges = [];
  try {
    if (String(label || "").trim().toLocaleLowerCase() !== "usa gdp per capita") throw new DataSourceError("INPUT_INVALID", "World Bank profile supports USA GDP per capita");
    const url = new URL(`${endpoint}/country/${WORLD_BANK_INDICATOR_QUERY_PROFILE.countryCode}/indicator/${WORLD_BANK_INDICATOR_QUERY_PROFILE.indicatorCode}`);
    url.searchParams.set("date", `${WORLD_BANK_INDICATOR_QUERY_PROFILE.startYear}:${WORLD_BANK_INDICATOR_QUERY_PROFILE.endYear}`);
    url.searchParams.set("format", "json");
    url.searchParams.set("per_page", "100");
    const requestUrl = url.toString();
    const fetch = async () => {
      const body = transport ? await transport(requestUrl, {headers: {accept: "application/json"}}) : await requestJson(requestUrl, {headers: {accept: "application/json"}, timeoutMs: 45_000}, 45_000);
      exchanges.push({url: requestUrl, sha256: hashBody(body)});
      return body;
    };
    const body = transport ? await fetch() : await withRequestPolicy({totalDeadlineMs: 60_000}, () => withProviderDispatch({root, provider: source.ratePolicy.providerKey, model: WORLD_BANK_INDICATOR_QUERY_PROFILE.id, endpoint: "/v2/country/{country}/indicator/{indicator}", scopeValue: label, fetcher: fetch}));
    if (!Array.isArray(body) || !body[1] || !Array.isArray(body[1])) throw new DataSourceError("PROVIDER_SHAPE_ERROR", "World Bank returned an invalid v2 indicator envelope", {exchanges});
    const rows = body[1].filter(row => row?.countryiso3code === WORLD_BANK_INDICATOR_QUERY_PROFILE.countryCode && row?.indicator?.id === WORLD_BANK_INDICATOR_QUERY_PROFILE.indicatorCode && row.value !== null && Number.isFinite(Number(row.value)));
    if (!rows.length) throw new DataSourceError("NOT_FOUND", "World Bank returned no USA GDP per capita observations", {exchanges});
    const observations = rows.map(row => ({period: String(row.date), value: Number(row.value), unit: WORLD_BANK_INDICATOR_QUERY_PROFILE.unit})).sort((a, b) => a.period.localeCompare(b.period));
    return {value: {type: "numeric-series", providerId: "world-bank-indicators", seriesId: `${WORLD_BANK_INDICATOR_QUERY_PROFILE.countryCode}-${WORLD_BANK_INDICATOR_QUERY_PROFILE.indicatorCode}`, label: "USA GDP per capita", unit: WORLD_BANK_INDICATOR_QUERY_PROFILE.unit, observations}, sourceUrl: requestUrl, disambiguation: {method: "exact-unique-label", matchedTerms: []}, exchanges};
  } catch (error) { throw classifyAdapterError(error, exchanges); }
}
