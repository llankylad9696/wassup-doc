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

export function resolveDomainStrategy(root = process.cwd()) {
  const configFile = path.join(root, CONFIG_PATH);
  const profileFile = path.join(root, PROFILE_PATH);
  const config = readJson(configFile, CONFIG_PATH);
  const profile = readJson(profileFile, PROFILE_PATH);
  if (config.schemaVersion !== 1 || !config.strategies || typeof config.strategies !== "object") {
    throw new Error("domain_strategy: build/config/domain_strategies.json is malformed");
  }

  const explicit = normalize(profile.domain_strategy);
  const nicheId = normalize(profile.niche_id);
  const aliases = config.aliases && typeof config.aliases === "object" ? config.aliases : {};
  const canonical = value => normalize(aliases[value] || value);
  const defaultId = canonical(config.defaultStrategy || "generic");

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
  if (!strategy) throw new Error(`domain_strategy: default strategy ${JSON.stringify(requested)} is not registered`);
  if (!strategy.researchMode || !strategy.mediaPlanMode) {
    throw new Error(`domain_strategy: strategy ${requested} must declare researchMode and mediaPlanMode`);
  }

  return {
    id: requested,
    source,
    researchMode: strategy.researchMode,
    mediaPlanMode: strategy.mediaPlanMode,
    options: strategy.mediaPlan || {},
    description: strategy.description || "",
    profile: {
      primary_niche: profile.primary_niche || null,
      niche_id: profile.niche_id || null,
      format: profile.format || null,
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
