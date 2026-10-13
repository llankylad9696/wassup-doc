// W535 live probe: measure which query shape each provider answers best, with real episode beats.
// Usage: node plan/tools/provider_query_probe.mjs --channel-root <dir> --opportunities <json> [--providers a,b] [--sample 12] [--out file]
// Count-only research: candidates are not kept, keys are read from the env file and never printed.
import fs from "node:fs";
import path from "node:path";
import {loadEnv} from "../../build/tools/lib/env.mjs";
import {searchProvider} from "../../build/tools/lib/provider_clients.mjs";
import {formatProviderNativeQuery} from "../../build/tools/lib/sourcing_query_planner.mjs";
import {PROFILE_SHAPES, profileQueries} from "../../build/tools/lib/provider_query_profiles.mjs";

const args = Object.fromEntries(process.argv.slice(2).reduce((rows, value, index, all) => value.startsWith("--") ? [...rows, [value.slice(2), all[index + 1]]] : rows, []));
const channelRoot = path.resolve(args["channel-root"] || ".");
const env = {...process.env, ...loadEnv(channelRoot), ...loadEnv(process.cwd()), ...(args["env-root"] ? loadEnv(path.resolve(args["env-root"])) : {})};
const providers = (args.providers || "europeana,internet-archive,nara,loc,dpla,smithsonian,wikimedia,commons-agency,nasa,openverse").split(",");
const sample = Number(args.sample || 12);
const opportunities = JSON.parse(fs.readFileSync(args.opportunities, "utf8"));
const items = (opportunities.payload?.items || opportunities.items || []).filter(item => item.visualPlan?.queries && (item.context?.entities?.length || item.context?.places?.length));
const step = Math.max(1, Math.floor(items.length / sample));
const picked = items.filter((_, index) => index % step === 0).slice(0, sample);

const text = value => typeof value === "string" ? value : value?.label || value?.name || value?.text || "";
const words = value => text(value).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length >= 4);
function shapes(item, providerId) {
  const ctx = item.context || {}, plan = item.visualPlan.queries || {};
  const entity = text(ctx.entities?.[0]), place = text(ctx.places?.[0]), era = text(ctx.eras?.[0]);
  const year = (era.match(/\b(?:18|19|20)\d{2}s?\b/) || [])[0] || "";
  const providerPrefix = {"internet-archive":"ia", europeana:"europeana", smithsonian:"smithsonian", "commons-agency":"commons", wikimedia:"wikimedia", nara:"nara", dpla:"dpla"}[providerId];
  const selected = PROFILE_SHAPES.filter(shape => !shape.includes(".") || shape.startsWith("plan.") || shape.endsWith(".1word") || shape.endsWith(".2words") || (providerPrefix && shape.startsWith(`${providerPrefix}.`)));
  return profileQueries({shapes:selected}, {plan, entity, place, era}).map(row => ({
    ...row,
    // NARA/DPLA field filters are separate parameters. Their q stays the plain anchor in a direct probe.
    query: /^(?:nara|dpla)\./.test(row.shape) ? row.query.match(/:"([^"]+)"$/)?.[1] || row.query.replace(/^[^:]+:/, "") : row.query,
    era:year,
  }));
}
function onSubject(candidate, item) {
  const ctx = item.context || {};
  const anchors = new Set([...(ctx.entities || []), ...(ctx.places || [])].flatMap(words));
  const hay = `${candidate.title || ""} ${candidate.description || ""}`.toLowerCase();
  return [...anchors].some(word => hay.includes(word));
}
async function probe(providerId, item, {shape, query, era}, dateFilter) {
  const mediaType = item.mediaType === "video" ? "video" : "image";
  const native = formatProviderNativeQuery(providerId, query, {exactQuery: true, queryShape: shape, mediaType, queryContext: {era: dateFilter ? era : ""}});
  try {
    const result = await searchProvider(providerId, query, {limit: 8, mediaType, env, nativeQuery: native, root: channelRoot, maxMetadataRequests: 8});
    const candidates = result.candidates || [];
    return {providerId, shape: dateFilter ? `${shape}+date` : shape, query, total: Number(result.totalAvailable) || 0, usable: candidates.length, onSubject: candidates.filter(row => onSubject(row, item)).length};
  } catch (error) {
    return {providerId, shape: dateFilter ? `${shape}+date` : shape, query, error: String(error?.code || error?.message || error).slice(0, 120)};
  }
}

const rows = [];
await Promise.all(providers.map(async providerId => {
  for (const item of picked) for (const variant of shapes(item, providerId)) {
    rows.push({requirement: item.opportunityId || item.id, ...(await probe(providerId, item, variant, false))});
    if (variant.era && ["europeana", "internet-archive", "dpla", "nasa"].includes(providerId)) rows.push({requirement: item.opportunityId || item.id, ...(await probe(providerId, item, variant, true))});
  }
}));
const summary = {};
for (const row of rows) {
  const key = `${row.providerId}\t${row.shape}`;
  const cell = summary[key] ||= {providerId: row.providerId, shape: row.shape, probes: 0, errors: 0, withUsable: 0, withOnSubject: 0, usable: 0, onSubject: 0};
  cell.probes++;
  if (row.error) { cell.errors++; continue; }
  cell.usable += row.usable; cell.onSubject += row.onSubject;
  if (row.usable) cell.withUsable++;
  if (row.onSubject) cell.withOnSubject++;
}
const table = Object.values(summary).sort((a, b) => a.providerId.localeCompare(b.providerId) || b.withOnSubject - a.withOnSubject || b.onSubject - a.onSubject);
const out = args.out || "plan/orders/W535/probe_results.json";
fs.mkdirSync(path.dirname(out), {recursive: true});
fs.writeFileSync(out, JSON.stringify({schemaVersion: "ProviderQueryProbeV1", probedAt: new Date().toISOString(), sampledRequirements: picked.length, table, rows}, null, 2) + "\n");
for (const cell of table) console.log([cell.providerId, cell.shape, `hit ${cell.withOnSubject}/${cell.probes}`, `usable ${cell.usable}`, `onSubject ${cell.onSubject}`, cell.errors ? `errors ${cell.errors}` : ""].join("\t"));
