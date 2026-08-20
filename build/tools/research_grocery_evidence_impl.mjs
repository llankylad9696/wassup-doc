#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {asUrl, requestJson, setDefaultUserAgent} from "./lib/http.mjs";
import {credential, loadEnv} from "./lib/env.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {resolveDomainStrategy} from "./lib/domain_strategy.mjs";

const ROOT = process.cwd();
verifyGateIntegrity("research_grocery_evidence.mjs");
const strategy = resolveDomainStrategy(ROOT);
if (strategy.id !== "grocery-label-investigation" || strategy.researchMode !== "grocery-regulatory-v1") {
  throw new Error(`grocery evidence implementation received incompatible domain strategy ${strategy.id}`);
}
const args = process.argv.slice(2);
const inputArg = args.indexOf("--input");
const inputFile = path.resolve(ROOT, inputArg >= 0 ? args[inputArg + 1] || "" : "");
if (inputArg < 0 || !fs.existsSync(inputFile)) {
  throw new Error("usage: node build/tools/research_grocery_evidence.mjs --input research/grocery_queries.example.json");
}

// S06 still names grocery_evidence_sources.json as an active-episode compatibility input. Keep that
// path semantically inert for generic channels: it is only a descriptor saying which explicit
// domain strategy may follow the implementationConfig pointer. Provider endpoints/credentials live
// in the specialized implementation config and are never exposed as universal S06 authoring input.
const SOURCE_DESCRIPTOR_REL = "build/config/grocery_evidence_sources.json";
const descriptorFile = path.join(ROOT, SOURCE_DESCRIPTOR_REL);
const sourceDescriptor = JSON.parse(fs.readFileSync(descriptorFile, "utf8"));
if (
  sourceDescriptor.schemaVersion !== 1 ||
  sourceDescriptor.kind !== "domain-strategy-source-config" ||
  sourceDescriptor.domainStrategy !== strategy.id ||
  sourceDescriptor.usableByGenericStrategy !== false
) {
  throw new Error("grocery evidence source descriptor is invalid or not strategy-isolated");
}
const sourceConfigRel = String(sourceDescriptor.implementationConfig || "").replaceAll("\\", "/");
if (!sourceConfigRel.startsWith("build/config/") || path.isAbsolute(sourceConfigRel) || sourceConfigRel.includes("..")) {
  throw new Error("grocery evidence implementationConfig must be a relative build/config path");
}
const sourceConfigFile = path.resolve(ROOT, sourceConfigRel);
const config = JSON.parse(fs.readFileSync(sourceConfigFile, "utf8"));
if (
  config.schemaVersion !== 1 ||
  config.domainStrategy !== strategy.id ||
  !config.sources?.usdaFoodDataCentral ||
  !config.sources?.openFdaFoodEnforcement
) {
  throw new Error("grocery evidence implementation config is invalid or belongs to another strategy");
}

const input = JSON.parse(fs.readFileSync(inputFile, "utf8"));
if (!/^EP\d{3}$/.test(String(input.episode || "")) || !Array.isArray(input.items) || !input.items.length) {
  throw new Error("input needs episode EP### and non-empty items[]");
}

const env = loadEnv(ROOT);
const key = credential(env, "DATA_GOV_API_KEY");
if (!key) throw new Error("DATA_GOV_API_KEY is required for FoodData Central and recommended for openFDA");
// Same neutral pipeline fallback the other sourcing tools use (fetch_history_media.mjs,
// fetch_entity_inventory.mjs, preflight_media_sources.mjs) -- a channel brand name here meant any
// other channel running this shared tool without DOCUMENTARY_USER_AGENT self-identified as
// GroceryVerdict to every API.
setDefaultUserAgent(credential(env, "DOCUMENTARY_USER_AGENT") || "TQP-hyper-media-pipeline/1.0 (automated media sourcing)");

const concrete = value => String(value || "").trim().replace(/\s+/g, " ");
const hashObject = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const safeOpenFdaTerm = value => concrete(value).replace(/[+\-!(){}\[\]^"~*?:\\/]/g, " ").replace(/\s+/g, " ").trim();
// Redact the api_key query param via URL parsing (not string replace on the raw key), since
// URLSearchParams percent-encodes the key when building the URL and the raw key may never appear
// verbatim in the string (e.g. it contains '+', '=', '&').
const redactApiKey = urlString => {
  const u = new URL(urlString);
  if (u.searchParams.has("api_key")) u.searchParams.set("api_key", "[REDACTED]");
  return u.toString();
};

async function foodData(item) {
  const source = config.sources.usdaFoodDataCentral;
  const data = await requestJson(asUrl(source.endpoint, {api_key:key}), {
    method:"POST",
    headers:{"content-type":"application/json","accept":"application/json"},
    body:JSON.stringify({
      query:item.query,
      dataType:["Branded"],
      pageSize:Number(source.pageSize || 10),
      pageNumber:1,
    }),
  });
  return (data.foods || []).map(food => ({
    fdcId:food.fdcId,
    description:food.description,
    brandOwner:food.brandOwner || food.brandName || "",
    gtinUpc:food.gtinUpc || "",
    ingredients:food.ingredients || "",
    publishedDate:food.publishedDate || "",
    dataType:food.dataType,
    recordUrl:`https://fdc.nal.usda.gov/fdc-app.html#/food-details/${food.fdcId}/nutrients`,
  }));
}

async function openFda(item) {
  const source = config.sources.openFdaFoodEnforcement;
  const brand = safeOpenFdaTerm(item.brand);
  const product = safeOpenFdaTerm(item.product || item.query);
  const clauses = [
    brand ? `recalling_firm:"${brand}"` : "",
    product ? `product_description:"${product}"` : "",
  ].filter(Boolean);
  if (!clauses.length) return [];
  const url = asUrl(source.endpoint, {
    api_key:key,
    search:clauses.join(" OR "),
    limit:Number(source.limit || 10),
  });
  try {
    const data = await requestJson(url, {headers:{accept:"application/json"}});
    return (data.results || []).map(row => ({
      recallNumber:row.recall_number,
      eventId:row.event_id,
      status:row.status,
      classification:row.classification,
      recallingFirm:row.recalling_firm,
      productDescription:row.product_description,
      reasonForRecall:row.reason_for_recall,
      distributionPattern:row.distribution_pattern,
      recallInitiationDate:row.recall_initiation_date,
      reportDate:row.report_date,
      terminationDate:row.termination_date || "",
      voluntaryMandated:row.voluntary_mandated,
      recordQuery:redactApiKey(url),
    }));
  } catch (error) {
    if (Number(error?.status) === 404) return [];
    throw error;
  }
}

const results = [];
for (const row of input.items) {
  const item = {
    id:concrete(row.id),
    brand:concrete(row.brand || row.entity),
    product:concrete(row.product || row.subject),
    query:concrete(row.query || `${row.brand || row.entity || ""} ${row.product || row.subject || ""}`),
  };
  if (!item.id || item.query.length < 5) throw new Error("every item needs id and a concrete query");
  const [foodDataCentral, openFdaEnforcement] = await Promise.all([foodData(item), openFda(item)]);
  results.push({item,foodDataCentral,openFdaEnforcement});
}

const output = {
  schemaVersion:1,
  episode:input.episode,
  generatedAt:new Date().toISOString(),
  inputFile:path.relative(ROOT,inputFile).replaceAll("\\","/"),
  inputSha256:crypto.createHash("sha256").update(fs.readFileSync(inputFile)).digest("hex"),
  sourceConfig:sourceConfigRel,
  sourceConfigHash:hashObject(config),
  sourceConfigDescriptor:SOURCE_DESCRIPTOR_REL,
  sourceConfigDescriptorHash:hashObject(sourceDescriptor),
  domainStrategy:strategy.id,
  disclaimer:"API results are research leads, not narration-ready claims. Verify exact product identity, date, recall status, and current primary-source wording before use.",
  results,
};
const destination = path.join(ROOT, "research", input.episode, "grocery_evidence.json");
fs.mkdirSync(path.dirname(destination), {recursive:true});
const temporary = `${destination}.${process.pid}.tmp`;
fs.writeFileSync(temporary, `${JSON.stringify(output,null,2)}\n`, "utf8");
fs.renameSync(temporary,destination);
console.log(`GROCERY EVIDENCE READY: ${path.relative(ROOT,destination)} (${results.length} query item(s))`);
