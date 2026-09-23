import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const CONFIG_PATH = path.join("build", "config", "domain_strategies.json");
const PROFILE_PATH = path.join("build", "intelligence", "channel_profile.json");

function readJson(file, label) {
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`domain_strategy: cannot read ${label} (${error.message})`); }
  return parsed;
}

function digest(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function normalize(value) {
  return String(value || "").trim().toLowerCase();
}

function validateConfig(config) {
  if (config.schemaVersion !== 1 || !config.strategies || typeof config.strategies !== "object" || Array.isArray(config.strategies)) {
    throw new Error("domain_strategy: build/config/domain_strategies.json is malformed");
  }
  const strategyEntries = Object.entries(config.strategies);
  if (!strategyEntries.length) throw new Error("domain_strategy: build/config/domain_strategies.json has no strategies");
  for (const [key, strategy] of strategyEntries) {
    if (!strategy || typeof strategy !== "object") throw new Error(`domain_strategy: strategy ${key} is malformed`);
    if (normalize(key) !== key) throw new Error(`domain_strategy: strategy key ${JSON.stringify(key)} must be normalized lowercase`);
    if (strategy.id && normalize(strategy.id) !== key) throw new Error(`domain_strategy: strategy ${key} declares mismatched id ${JSON.stringify(strategy.id)}`);
    if (!strategy.researchMode || !strategy.mediaPlanMode) {
      throw new Error(`domain_strategy: strategy ${key} must declare researchMode and mediaPlanMode`);
    }
  }
  const aliases = config.aliases && typeof config.aliases === "object" && !Array.isArray(config.aliases) ? config.aliases : {};
  for (const [rawAlias, rawTarget] of Object.entries(aliases)) {
    const alias = normalize(rawAlias);
    const target = normalize(rawTarget);
    if (!alias || alias !== rawAlias) throw new Error(`domain_strategy: alias key ${JSON.stringify(rawAlias)} must be normalized lowercase`);
    if (!config.strategies[target]) {
      throw new Error(`domain_strategy: alias ${JSON.stringify(rawAlias)} targets unregistered strategy ${JSON.stringify(rawTarget)}; aliases must terminate directly at a strategy`);
    }
  }
  const defaultRaw = normalize(config.defaultStrategy || "generic");
  const defaultId = normalize(aliases[defaultRaw] || defaultRaw);
  if (!config.strategies[defaultId]) {
    throw new Error(`domain_strategy: default strategy ${JSON.stringify(config.defaultStrategy || "generic")} is not registered`);
  }
  return {aliases, defaultId};
}

export function resolveDomainStrategy(root = process.cwd()) {
  const configFile = path.join(root, CONFIG_PATH);
  const profileFile = path.join(root, PROFILE_PATH);
  const config = readJson(configFile, CONFIG_PATH);
  const profile = readJson(profileFile, PROFILE_PATH);
  const {aliases, defaultId} = validateConfig(config);

  const explicit = normalize(profile.domain_strategy);
  const nicheId = normalize(profile.niche_id);
  const canonical = value => normalize(aliases[value] || value);

  let requested;
  let source;
  if (explicit) {
    requested = canonical(explicit);
    source = "channel_profile.domain_strategy";
    if (!config.strategies[requested]) {
      throw new Error(`domain_strategy: explicit strategy ${JSON.stringify(profile.domain_strategy)} is not registered; explicit unknown strategies fail closed`);
    }
  } else if (nicheId && config.strategies[canonical(nicheId)]) {
    requested = canonical(nicheId);
    source = "channel_profile.niche_id";
  } else {
    requested = defaultId;
    source = "defaultStrategy";
  }

  const strategy = config.strategies[requested];
  if (!strategy) throw new Error(`domain_strategy: resolved strategy ${JSON.stringify(requested)} is not registered`);

  return {
    id: requested,
    source,
    researchMode: strategy.researchMode,
    mediaPlanMode: strategy.mediaPlanMode,
    options: strategy.mediaPlan || {},
    relevance: strategy.relevance || {},
    metrics: strategy.metrics || {},
    treatments: strategy.treatments || {},
    lookProfile: strategy.lookProfile || null,
    sourcing: strategy.sourcing || {},
    review: strategy.review || {},
    evidenceClassVocabulary: strategy.evidenceClassVocabulary || {},
    description: strategy.description || "",
    profile: {
      primary_niche: profile.primary_niche || null,
      niche_id: profile.niche_id || null,
      format: profile.format_id || profile.format || null,
      audience: profile.audience || {},
      editorial: profile.editorial || {},
    },
    provenance: {
      configPath: CONFIG_PATH.replaceAll("\\", "/"),
      profilePath: PROFILE_PATH.replaceAll("\\", "/"),
      configSha256: digest(config),
      profileSha256: digest(profile),
    },
  };
}
