import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const sha256File = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const uniq = (items) => [...new Set(items.filter(Boolean))];
const finite = (value) => Number.isFinite(Number(value)) ? Number(value) : null;
const round = (value, digits = 3) => Number(Number(value).toFixed(digits));
const normalizeAliasToken = (value) => String(value || "").trim().toLowerCase().replace(/\s+/g, "-");

function weightedScalar(entries, getter) {
  let value = 0;
  let weight = 0;
  for (const entry of entries) {
    const candidate = finite(getter(entry.profile));
    if (candidate == null) continue;
    value += candidate * entry.weight;
    weight += entry.weight;
  }
  return weight > 0 ? round(value / weight) : null;
}

function weightedRange(entries, getter, fallback = null) {
  const min = weightedScalar(entries, (profile) => getter(profile)?.[0]);
  const max = weightedScalar(entries, (profile) => getter(profile)?.[1]);
  return min != null && max != null ? [min, max] : fallback;
}

function loadRegistry(root) {
  const file = path.join(root, "build", "config", "style_profile_registry.json");
  if (!fs.existsSync(file)) throw new Error("creative-director: missing build/config/style_profile_registry.json");
  const registry = json(file);
  if (!Number.isInteger(Number(registry.version)) || Number(registry.version) < 1) {
    throw new Error("creative-director: style profile registry needs a positive integer version");
  }
  if (!Array.isArray(registry.profiles) || registry.profiles.length < 1) throw new Error("creative-director: style profile registry has no profiles");

  // Portability depends on this registry being an unambiguous data authority. A duplicate profile
  // id, two profiles claiming the same normalized alias, or a registered profile whose file is
  // missing would otherwise make a future channel resolve differently depending on array order.
  // Validate the complete registry up front instead of discovering those defects only when a
  // particular profile happens to become dominant.
  const ids = new Set();
  const aliasOwners = new Map();
  for (const [index, item] of registry.profiles.entries()) {
    if (!item || typeof item !== "object") throw new Error(`creative-director: style profile registry row ${index + 1} is not an object`);
    const id = String(item.id || "").trim();
    if (!id) throw new Error(`creative-director: style profile registry row ${index + 1} has no id`);
    if (ids.has(id)) throw new Error(`creative-director: duplicate style profile id ${id}`);
    ids.add(id);
    if (item.aliases !== undefined && !Array.isArray(item.aliases)) {
      throw new Error(`creative-director: style profile ${id} aliases must be an array`);
    }
    for (const alias of uniq([id, ...(item.aliases || [])]).map(normalizeAliasToken)) {
      if (!alias) throw new Error(`creative-director: style profile ${id} contains an empty alias`);
      const owner = aliasOwners.get(alias);
      if (owner && owner !== id) {
        throw new Error(`creative-director: ambiguous style alias ${JSON.stringify(alias)} is registered by both ${owner} and ${id}`);
      }
      aliasOwners.set(alias, id);
    }

    const profileFile = path.join(root, "build", "style_profiles", `${id}.json`);
    if (!fs.existsSync(profileFile)) {
      throw new Error(`creative-director: registered style profile ${id} is missing ${path.relative(root, profileFile)}`);
    }
    const profile = json(profileFile);
    if (profile.id !== id) {
      throw new Error(`creative-director: ${path.relative(root, profileFile)} id=${profile.id} does not match registry id=${id}`);
    }
  }
  return { file, registry };
}

function resolveAlias(registry, value) {
  const needle = normalizeAliasToken(value);
  if (!needle) return null;
  for (const item of registry.profiles) {
    const aliases = uniq([item.id, ...(item.aliases || [])]).map(normalizeAliasToken);
    if (aliases.includes(needle)) return item.id;
  }
  return null;
}

function loadStyleProfile(root, id) {
  const file = path.join(root, "build", "style_profiles", `${id}.json`);
  if (!fs.existsSync(file)) throw new Error(`creative-director: unknown style profile ${id} (${path.relative(root, file)} missing)`);
  const profile = json(file);
  if (profile.id !== id) throw new Error(`creative-director: ${path.relative(root, file)} id=${profile.id} does not match filename id=${id}`);
  return { file, profile };
}

function normalizeMix(root, channelProfile, registry) {
  const raw = Object.entries(channelProfile?.profile_mix || {})
    .map(([id, value]) => [id, finite(value)])
    .filter(([, value]) => value != null && value > 0);

  let selected = raw;
  if (!selected.length) {
    const inferred = resolveAlias(registry, channelProfile?.format_id || channelProfile?.format);
    if (!inferred) {
      throw new Error("creative-director: channel profile has no positive profile_mix and no exact registered format alias; refuse silent style fallback");
    }
    selected = [[inferred, 1]];
  }

  // A profile may be named by its canonical id or by a registered alias. If a project supplies both
  // forms, combine them before normalization. Object.fromEntries on duplicate canonical ids would
  // otherwise silently overwrite one weight and make the emitted mix no longer sum to one.
  const canonicalWeights = new Map();
  for (const [rawId, weight] of selected) {
    const id = resolveAlias(registry, rawId) || rawId;
    canonicalWeights.set(id, (canonicalWeights.get(id) || 0) + weight);
  }

  const expanded = [...canonicalWeights.entries()].map(([id, weight]) => {
    const loaded = loadStyleProfile(root, id);
    return { id, weight, ...loaded };
  });
  const total = expanded.reduce((sum, item) => sum + item.weight, 0);
  if (!(total > 0)) throw new Error("creative-director: active profile weights sum to zero");
  return expanded.map((item) => ({ ...item, weight: round(item.weight / total, 6) }));
}

function profileSafety(entries) {
  const constraints = [];
  for (const { profile } of entries) {
    if (profile.compliance) constraints.push(String(profile.compliance));
    for (const avoid of profile.sfx?.avoid || []) constraints.push(`SFX avoid: ${avoid}`);
    if (profile.sources?.hardRule) constraints.push(String(profile.sources.hardRule));
  }
  return uniq(constraints);
}

export function resolveCreativeContract(root = process.cwd(), options = {}) {
  const defaultsFile = path.join(root, "build", "config", "creative_contract_defaults.json");
  if (!fs.existsSync(defaultsFile)) throw new Error("creative-director: missing build/config/creative_contract_defaults.json");
  const defaults = json(defaultsFile);
  const { file: registryFile, registry } = loadRegistry(root);

  const channelProfileFile = options.channelProfilePath || path.join(root, "build", "intelligence", "channel_profile.json");
  const channelProfile = options.channelProfile || (fs.existsSync(channelProfileFile) ? json(channelProfileFile) : null);
  if (!channelProfile) throw new Error("creative-director: active build/intelligence/channel_profile.json is required");

  const entries = normalizeMix(root, channelProfile, registry);
  const dominant = [...entries].sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id))[0];
  const excerptPolicyFile = path.join(root, "build", "config", "credited_excerpt_policy.json");
  const excerptPolicy = fs.existsSync(excerptPolicyFile) ? json(excerptPolicyFile) : null;

  const patternInterruptEverySec = weightedScalar(entries, (p) => p.retention?.patternInterruptEverySec);
  const contract = {
    version: 1,
    kind: "resolved-creative-contract",
    channel: {
      primaryNiche: channelProfile.primary_niche || null,
      nicheId: channelProfile.niche_id || null,
      domainStrategy: channelProfile.domain_strategy || null,
      format: channelProfile.format_id || channelProfile.format || null,
      audience: channelProfile.audience || null,
      editorial: channelProfile.editorial || null,
    },
    profiles: {
      dominant: dominant.id,
      mix: Object.fromEntries(entries.map((item) => [item.id, item.weight])),
      sources: Object.fromEntries(entries.map((item) => [item.id, {
        sha256: sha256File(item.file),
        path: path.relative(root, item.file).replaceAll("\\", "/"),
      }])),
    },
    pacing: {
      cutsPerMinute: weightedRange(entries, (p) => p.pacing?.cutsPerMinute),
      takeoverHoldMaxSec: weightedScalar(entries, (p) => p.pacing?.takeoverHoldMax),
      brollSegmentMaxSec: weightedScalar(entries, (p) => p.pacing?.brollSegmentMax),
      dominantGuidance: dominant.profile.pacing?.breathingRoom || dominant.profile.pacing?.tension || null,
    },
    hook: {
      coldOpenMaxSec: weightedScalar(entries, (p) => p.hook?.coldOpenMaxSec),
      firstPayoffMaxSec: weightedScalar(entries, (p) => p.hook?.firstPayoffMaxSec),
      device: dominant.profile.hook?.device || null,
    },
    retention: {
      patternInterruptEverySec,
      openLoops: dominant.profile.retention?.openLoops || null,
      midRollReHook: dominant.profile.retention?.midRollReHook || null,
      outro: dominant.profile.retention?.outro || null,
      chapterRestartEverySec: defaults.retention?.chapterRestartEverySec || null,
      rule: defaults.retention?.rule || null,
    },
    transitions: {
      default: defaults.transitions?.default || "hard-cut",
      profileGuidance: dominant.profile.motionGrammar?.rules?.transitions || null,
      rule: defaults.transitions?.rule || null,
    },
    motion: {
      allowedTreatments: uniq(entries.flatMap((item) => item.profile.motionGrammar?.treatments || [])),
      dominantRules: dominant.profile.motionGrammar?.rules || {},
    },
    foley: {
      densityPerMinute: weightedRange(entries, (p) => p.sfx?.densityPerMinute, defaults.foley?.defaultDensityPerMinute || null),
      character: dominant.profile.sfx?.character || null,
      avoid: uniq(entries.flatMap((item) => item.profile.sfx?.avoid || [])),
      rule: defaults.foley?.rule || null,
    },
    cta: {
      ...defaults.cta,
      profileOutro: dominant.profile.retention?.outro || null,
    },
    annotations: {
      ...defaults.annotations,
      typography: dominant.profile.typography || null,
    },
    geography: {
      ...defaults.geography,
      authoredGuidance: dominant.profile.sources?.maps || dominant.profile.motionGrammar?.rules?.map || null,
    },
    attribution: {
      ...defaults.attribution,
      excerptPolicy: excerptPolicy ? {
        path: path.relative(root, excerptPolicyFile).replaceAll("\\", "/"),
        sha256: sha256File(excerptPolicyFile),
        overlay: excerptPolicy.creditOverlay || null,
      } : null,
    },
    structure: dominant.profile.structure || [],
    safetyConstraints: profileSafety(entries),
    provenance: {
      registry: { path: path.relative(root, registryFile).replaceAll("\\", "/"), sha256: sha256File(registryFile) },
      defaults: { path: path.relative(root, defaultsFile).replaceAll("\\", "/"), sha256: sha256File(defaultsFile) },
      channelProfile: options.channelProfile ? { path: null, sha256: crypto.createHash("sha256").update(JSON.stringify(channelProfile)).digest("hex") } : {
        path: path.relative(root, channelProfileFile).replaceAll("\\", "/"),
        sha256: sha256File(channelProfileFile),
      },
    },
  };

  contract.contractSha256 = crypto.createHash("sha256").update(JSON.stringify(contract)).digest("hex");
  return contract;
}

export function writeCreativeContract(root = process.cwd(), outFile = path.join(root, "build", "creative_contract.json"), options = {}) {
  const contract = resolveCreativeContract(root, options);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(contract, null, 2)}\n`);
  return contract;
}
