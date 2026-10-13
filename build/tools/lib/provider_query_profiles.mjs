import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

// W535 (user 2026-10-13): no global or family-wide query rule decides what a provider is sent. Each provider has its own
// profile, chosen from live probes with real episode beats (plan/tools/provider_query_probe.mjs) and stored with that
// evidence in build/config/provider_query_profiles.json. A provider without a profile keeps its family builder until probed.
const CONFIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../config/provider_query_profiles.json");
export const PROFILE_SHAPES = Object.freeze(["plan.literal", "plan.location", "plan.era", "plan.generic", "plan.action",
  "entity", "place", "entity+place", "entity+year", "literal.2words", "location.2words"]);

let cache = null;
export function providerQueryProfiles(file = CONFIG) {
  const stat = fs.statSync(file, {throwIfNoEntry: false});
  const signature = stat ? `${file}|${stat.size}|${stat.mtimeMs}` : `${file}|missing`;
  if (cache?.signature === signature) return cache.profiles;
  const profiles = stat ? JSON.parse(fs.readFileSync(file, "utf8")).providers || {} : {};
  for (const [providerId, profile] of Object.entries(profiles)) {
    const unknown = (profile.shapes || []).filter(shape => !PROFILE_SHAPES.includes(shape));
    if (!Array.isArray(profile.shapes) || !profile.shapes.length || unknown.length) throw new TypeError(`provider query profile ${providerId} has invalid shapes: ${unknown.join(", ") || "none"}`);
    if (typeof profile.dateFilter !== "boolean") throw new TypeError(`provider query profile ${providerId} must declare dateFilter true or false`);
  }
  cache = {signature, profiles};
  return profiles;
}
export const providerQueryProfile = (providerId, file) => providerQueryProfiles(file)[providerId] || null;

const yearOf = value => (String(value || "").match(/\b(?:18|19|20)\d{2}s?\b/) || [])[0] || "";
const firstWords = (value, count) => String(value || "").normalize("NFKC").trim().split(/\s+/u).slice(0, count).join(" ");
// One query per profile shape, in profile order; empty and duplicate queries drop out.
export function profileQueries(profile, {plan = {}, entity = "", place = "", era = ""} = {}) {
  const contains = (a, b) => a && b && a.toLocaleLowerCase().includes(b.toLocaleLowerCase());
  const values = {
    "plan.literal": plan.literal, "plan.location": plan.location, "plan.era": plan.era, "plan.generic": plan.generic, "plan.action": plan.action,
    entity, place: contains(entity, place) ? "" : place,
    "entity+place": entity && place && !contains(entity, place) && !contains(place, entity) ? `${entity} ${place}` : "",
    "entity+year": entity && yearOf(era) ? `${entity} ${yearOf(era)}` : "",
    "literal.2words": firstWords(plan.literal, 2), "location.2words": firstWords(plan.location, 2),
  };
  const seen = new Set();
  return profile.shapes.flatMap(shape => {
    const query = typeof values[shape] === "string" ? values[shape].normalize("NFKC").replace(/\s+/gu, " ").trim() : "";
    if (!query || seen.has(query.toLocaleLowerCase())) return [];
    seen.add(query.toLocaleLowerCase());
    return [{shape, query}];
  });
}
