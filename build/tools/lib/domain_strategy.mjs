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
  const overlays = config.formatOverlays && typeof config.formatOverlays === "object" && !Array.isArray(config.formatOverlays) ? config.formatOverlays : {};
  for (const [key, overlay] of Object.entries(overlays)) {
    if (normalize(key) !== key || !overlay || typeof overlay !== "object" || Array.isArray(overlay)) {
      throw new Error(`domain_strategy: format overlay ${JSON.stringify(key)} is malformed`);
    }
    if (overlay.id && normalize(overlay.id) !== key) throw new Error(`domain_strategy: format overlay ${key} declares mismatched id ${JSON.stringify(overlay.id)}`);
    if (overlay.durationSec !== undefined && (!Array.isArray(overlay.durationSec) || overlay.durationSec.length !== 2 || overlay.durationSec.some(value => !(Number(value) > 0)))) {
      throw new Error(`domain_strategy: format overlay ${key} durationSec must be [min,max]`);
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

function mergeLook(base, override) {
  if (!override || typeof override !== "object" || Array.isArray(override)) return {...(base || {})};
  const nested = ["palette", "typography", "canvas", "sonicIdentity"];
  const result = {...(base || {}), ...override};
  for (const key of nested) if (base?.[key] || override[key]) result[key] = {...(base?.[key] || {}), ...(override[key] || {})};
  return result;
}

function mergeStrategy(strategy, overlay, overlayId) {
  if (!overlay) return {...strategy, formatOverlay: null, formatOverlayId: null};
  return {
    ...strategy,
    mediaPlan: {...(strategy.mediaPlan || {}), ...(overlay.mediaPlan || {})},
    treatments: {
      ...(strategy.treatments || {}), ...(overlay.treatments || {}),
      pacing: {...(strategy.treatments?.pacing || {}), ...(overlay.treatments?.pacing || {})},
    },
    lookProfile: mergeLook(strategy.lookProfile, overlay.lookProfile),
    formatOverlay: overlay,
    formatOverlayId: overlayId,
  };
}

export function resolveDomainStrategy(root = process.cwd(), options = {}) {
  const configFile = path.join(root, CONFIG_PATH);
  const profileFile = path.join(root, PROFILE_PATH);
  const config = readJson(configFile, CONFIG_PATH);
  const profile = options.channelProfile || readJson(profileFile, PROFILE_PATH);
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

  const baseStrategy = config.strategies[requested];
  if (!baseStrategy) throw new Error(`domain_strategy: resolved strategy ${JSON.stringify(requested)} is not registered`);
  const requestedOverlay = normalize(profile.format_overlay || profile.formatOverlay);
  const overlay = requestedOverlay ? config.formatOverlays?.[requestedOverlay] : null;
  if (requestedOverlay && !overlay) throw new Error(`domain_strategy: explicit format overlay ${JSON.stringify(profile.format_overlay || profile.formatOverlay)} is not registered`);
  const strategy = mergeStrategy(baseStrategy, overlay, requestedOverlay || null);

  const creditPolicyFile = path.join(root, "build", "config", "credited_excerpt_policy.json");
  let creditPolicy = {};
  try { creditPolicy = readJson(creditPolicyFile, "credited excerpt policy").creditOverlay || {}; } catch {}
  const creditDefaults = {
    format: creditPolicy.format || "CREDIT: source name",
    position: creditPolicy.defaultPosition || "bottom-left",
    fontPxAt1080p: Number(creditPolicy.fontPxAt1080p || creditPolicy.minimumFontPxAt1080p || 19),
    fontWeight: Number(creditPolicy.fontWeight || 400),
    color: creditPolicy.textColor || "#FFFFFF",
    opacity: Number(creditPolicy.opacity ?? 0.63),
    shadow: creditPolicy.shadow || "0 1px 4px rgba(0,0,0,0.42)",
    background: creditPolicy.background || "none",
    safeInsetPx: Number(creditPolicy.titleSafeInsetPx || 192),
    bottomInsetPx: Number(creditPolicy.bottomSafeInsetPx || 300),
    entireClip: true,
  };
  const creditOverride = {
    ...(strategy.sourcing?.sourceCreditOverlay || {}),
    ...(profile.sourceCreditOverlay || {}),
  };
  const sourceCreditOverlay = {...creditDefaults, ...creditOverride};
  if (sourceCreditOverlay.position !== "bottom-left" || sourceCreditOverlay.background !== "none"
      || !(Number(sourceCreditOverlay.fontPxAt1080p) >= 18 && Number(sourceCreditOverlay.fontPxAt1080p) <= 20)
      || !(Number(sourceCreditOverlay.fontWeight) >= 300 && Number(sourceCreditOverlay.fontWeight) <= 500)
      || !(Number(sourceCreditOverlay.opacity) >= 0.55 && Number(sourceCreditOverlay.opacity) <= 0.70)
      || !/^#(?:fff|ffffff)$/i.test(String(sourceCreditOverlay.color))
      || !(Number(sourceCreditOverlay.safeInsetPx) >= 192) || !(Number(sourceCreditOverlay.bottomInsetPx) >= 164)) {
    throw new Error("domain_strategy: sourceCreditOverlay must preserve lower-left, readable, background-free credit styling");
  }
  strategy.sourcing = {...(strategy.sourcing || {}), sourceCreditOverlay};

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
    youtube: strategy.youtube || null,
    entityQueryPolicy: strategy.entityQueryPolicy || null,
    sceneGrammar: strategy.sceneGrammar || null,
    sourceLadder: strategy.sourcing?.sourceLadder || strategy.mediaPlan?.sourceLadder || [],
    formatOverlay: strategy.formatOverlay || null,
    formatOverlayId: strategy.formatOverlayId || null,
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
