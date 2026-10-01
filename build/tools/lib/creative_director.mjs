import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { resolveDomainStrategy } from "./domain_strategy.mjs";
import { resolveAdaptiveContract, creativeAdaptiveProjection, chooseAdaptiveTransition } from "./adaptive_contract.mjs";

const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const sha256File = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const uniq = (items) => [...new Set(items.filter(Boolean))];
const finite = (value) => Number.isFinite(Number(value)) ? Number(value) : null;
const round = (value, digits = 3) => Number(Number(value).toFixed(digits));
const normalizeAliasToken = (value) => String(value || "").trim().toLowerCase().replace(/\s+/g, "-");

function loadVersionedPolicy(root, relativePath, label) {
  const file = path.join(root, ...relativePath.split("/"));
  if (!fs.existsSync(file)) throw new Error(`creative-director: missing ${relativePath}`);
  const policy = json(file);
  if (!Number.isInteger(Number(policy.version)) || Number(policy.version) < 1) {
    throw new Error(`creative-director: ${label} needs a positive integer version`);
  }
  return {file, policy};
}

function policyRef(root, loaded) {
  return {
    path: path.relative(root, loaded.file).replaceAll("\\", "/"),
    sha256: sha256File(loaded.file),
    version: Number(loaded.policy.version),
  };
}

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

function getPath(object, dottedPath) {
  return String(dottedPath || "").split(".").filter(Boolean).reduce((value, key) => value?.[key], object);
}

export function creativeIdentityProjection(contract) {
  const provenance = contract?.provenance || {};
  return {
    channel: contract?.channel || null,
    domainStrategy: {
      id: contract?.domainStrategy?.id || null,
      sceneGrammar: contract?.domainStrategy?.sceneGrammar || null,
    },
    adaptiveContract: creativeAdaptiveProjection(contract?.adaptiveContract),
    formatOverlay: contract?.formatOverlay || null,
    look: contract?.look || null,
    profiles: contract?.profiles || null,
    pacing: contract?.pacing || null,
    hook: contract?.hook || null,
    retention: contract?.retention || null,
    transitions: contract?.transitions || null,
    motion: contract?.motion || null,
    foley: contract?.foley || null,
    presenter: contract?.presenter || null,
    cta: contract?.cta || null,
    annotations: contract?.annotations || null,
    geography: contract?.geography || null,
    structure: contract?.structure || null,
    safetyConstraints: contract?.safetyConstraints || [],
    provenance: {
      registry: provenance.registry || null,
      defaults: provenance.defaults || null,
      transitionPolicy: provenance.transitionPolicy || null,
      audioEventPolicy: provenance.audioEventPolicy || null,
      narrativeIntelligence: provenance.narrativeIntelligence || null,
      presenterModes: provenance.presenterModes || null,
      channelProfile: provenance.channelProfile || null,
    },
  };
}

export function creativeIdentitySha256(contract) {
  return crypto.createHash("sha256").update(JSON.stringify(creativeIdentityProjection(contract))).digest("hex");
}

function resolvePresenter(channelProfile, presenterPolicy) {
  const requested = channelProfile?.presenter && typeof channelProfile.presenter === "object" ? channelProfile.presenter : {};
  const modeId = String(requested.mode || presenterPolicy.defaultMode || "").trim();
  const mode = presenterPolicy.modes?.[modeId];
  if (!mode) throw new Error(`creative-director: unknown presenter mode ${modeId || "<empty>"}`);
  if (String(mode.productionState || "").toUpperCase() !== "ACTIVE") {
    throw new Error(`creative-director: presenter mode ${modeId} is ${mode.productionState || "not active"}; its production adapter must be installed and activated before use`);
  }
  const missing = (mode.requires || []).filter(required => {
    const relative = String(required).replace(/^presenter\./, "");
    const value = getPath(requested, relative);
    return value === undefined || value === null || value === "";
  });
  if (missing.length) throw new Error(`creative-director: presenter mode ${modeId} is missing ${missing.join(", ")}`);
  return {
    mode: modeId,
    maxRuntimeShare: finite(mode.maxRuntimeShare),
    rules: [...(mode.rules || [])],
    safeLayout: presenterPolicy.safeLayout || {},
    config: Object.fromEntries(Object.entries(requested).filter(([key]) => key !== "mode")),
  };
}

// One channel-look resolver shared by planning, evidence cards, bridge metadata and renderers.
// Domain strategies own the defaults; a channel may provide a complete lookProfile override for
// deliberate brand variants, but partial overrides are rejected so a new channel cannot silently
// inherit another channel's typography or canvas.
export function resolveLookProfile(root = process.cwd(), channelProfile = null) {
  const profileFile = path.join(root, "build", "intelligence", "channel_profile.json");
  const profile = channelProfile || json(profileFile);
  const strategiesFile = path.join(root, "build", "config", "domain_strategies.json");
  const strategies = json(strategiesFile);
  const aliases = strategies.aliases || {};
  const requested = normalizeAliasToken(profile.domain_strategy || profile.niche_id || strategies.defaultStrategy || "generic");
  const strategyId = aliases[requested] || requested;
  const domain = resolveDomainStrategy(root, { channelProfile: profile });
  const baseLook = profile.lookProfile || profile.look || domain.lookProfile;
  const overlayLook = domain.formatOverlay?.lookProfile;
  const look = {
    ...baseLook,
    ...(overlayLook || {}),
    ...(baseLook?.palette || overlayLook?.palette ? { palette: { ...(baseLook?.palette || {}), ...(overlayLook?.palette || {}) } } : {}),
    ...(baseLook?.typography || overlayLook?.typography ? { typography: { ...(baseLook?.typography || {}), ...(overlayLook?.typography || {}) } } : {}),
    ...(baseLook?.canvas || overlayLook?.canvas ? { canvas: { ...(baseLook?.canvas || {}), ...(overlayLook?.canvas || {}) } } : {}),
    ...(baseLook?.sonicIdentity || overlayLook?.sonicIdentity ? { sonicIdentity: { ...(baseLook?.sonicIdentity || {}), ...(overlayLook?.sonicIdentity || {}) } } : {}),
  };
  if (!look || typeof look !== "object") throw new Error(`creative-director: domain strategy ${strategyId} has no lookProfile`);
  const canvas = look.canvas || {};
  for (const key of ["width", "height", "fps"]) if (!(Number(canvas[key]) > 0)) throw new Error(`creative-director: lookProfile.canvas.${key} must be positive`);
  if (!String(canvas.aspect || "").trim()) throw new Error("creative-director: lookProfile.canvas.aspect is required");
  for (const key of ["brand", "grade", "captionStyle", "textureOverlay"]) if (!String(look[key] || "").trim()) throw new Error(`creative-director: lookProfile.${key} is required`);
  if (!look.palette || typeof look.palette !== "object") throw new Error("creative-director: lookProfile.palette is required");
  if (!look.typography || typeof look.typography !== "object") throw new Error("creative-director: lookProfile.typography is required");
  if (!Array.isArray(look.transitionPalette) || !look.transitionPalette.length) throw new Error("creative-director: lookProfile.transitionPalette must be non-empty");
  if (!Array.isArray(look.aslTargetBand) || look.aslTargetBand.length !== 2 || look.aslTargetBand.some(value => !(Number(value) > 0)) || Number(look.aslTargetBand[0]) > Number(look.aslTargetBand[1])) throw new Error("creative-director: lookProfile.aslTargetBand must be [min,max]");
  return {
    brand: String(look.brand),
    palette: { ...look.palette },
    typography: { ...look.typography },
    canvas: { width: Number(canvas.width), height: Number(canvas.height), fps: Number(canvas.fps), aspect: String(canvas.aspect) },
    grade: String(look.grade), grain: Number(look.grain || 0), vignette: Boolean(look.vignette),
    textureOverlay: String(look.textureOverlay), transitionPalette: [...look.transitionPalette],
    captionStyle: String(look.captionStyle), aslTargetBand: [Number(look.aslTargetBand[0]), Number(look.aslTargetBand[1])],
    sfxPalette: Array.isArray(look.sfxPalette) ? [...look.sfxPalette] : [],
    sonicIdentity: look.sonicIdentity && typeof look.sonicIdentity === "object" ? { ...look.sonicIdentity, descriptors: Array.isArray(look.sonicIdentity.descriptors) ? [...look.sonicIdentity.descriptors] : [] } : null,
    source: `domain_strategies.${strategyId}.lookProfile${domain.formatOverlayId ? `+formatOverlays.${domain.formatOverlayId}.lookProfile` : ""}`,
  };
}

export function resolveCreativeContract(root = process.cwd(), options = {}) {
  const defaultsFile = path.join(root, "build", "config", "creative_contract_defaults.json");
  if (!fs.existsSync(defaultsFile)) throw new Error("creative-director: missing build/config/creative_contract_defaults.json");
  const defaults = json(defaultsFile);
  const { file: registryFile, registry } = loadRegistry(root);
  const transitionPolicy = loadVersionedPolicy(root, "build/config/transition_policy.json", "transition policy");
  const audioPolicy = loadVersionedPolicy(root, "build/config/audio_event_policy.json", "audio-event policy");
  const narrativePolicy = loadVersionedPolicy(root, "build/config/narrative_intelligence.json", "narrative-intelligence policy");
  const presenterPolicy = loadVersionedPolicy(root, "build/config/presenter_modes.json", "presenter-mode policy");

  const channelProfileFile = options.channelProfilePath || path.join(root, "build", "intelligence", "channel_profile.json");
  const channelProfile = options.channelProfile || (fs.existsSync(channelProfileFile) ? json(channelProfileFile) : null);
  if (!channelProfile) throw new Error("creative-director: active build/intelligence/channel_profile.json is required");

  const entries = normalizeMix(root, channelProfile, registry);
  const look = resolveLookProfile(root, channelProfile);
  const domain = resolveDomainStrategy(root, { channelProfile });
  const dominant = [...entries].sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id))[0];
  const excerptPolicyFile = path.join(root, "build", "config", "credited_excerpt_policy.json");
  const excerptPolicy = fs.existsSync(excerptPolicyFile) ? json(excerptPolicyFile) : null;
  const presenter = resolvePresenter(channelProfile, presenterPolicy.policy);
  const adaptiveContract = resolveAdaptiveContract({
    root,
    channelProfile,
    profileEntries: entries,
    projectOverrides: options.projectOverrides || null,
    editDna: options.editDna || null,
    allowMissingChannelStandards: options.allowMissingChannelStandards === true,
  });

  const sectionInterrupts = Object.fromEntries(Object.entries(adaptiveContract.values.sections).map(([name, row]) => [name, row.visual.patternInterruptIntervalSec]));
  const contract = {
    version: 4,
    kind: "resolved-creative-contract",
    channel: {
      primaryNiche: channelProfile.primary_niche || null,
      nicheId: channelProfile.niche_id || null,
      domainStrategy: channelProfile.domain_strategy || null,
      format: channelProfile.format_id || channelProfile.format || null,
      audience: channelProfile.audience || null,
      editorial: channelProfile.editorial || null,
    },
    domainStrategy: {
      id: domain.id,
      youtube: domain.youtube,
      entityQueryPolicy: domain.entityQueryPolicy,
      sceneGrammar: domain.sceneGrammar,
      sourcing: { sourceCreditOverlay: domain.sourcing?.sourceCreditOverlay || null },
    },
    adaptiveContract,
    formatOverlay: domain.formatOverlay ? {
      id: domain.formatOverlayId,
      durationSec: domain.formatOverlay.durationSec || null,
      chapterCards: domain.formatOverlay.chapterCards || null,
      sound: domain.formatOverlay.sound || null,
      pacing: domain.formatOverlay.pacing || null,
    } : null,
    look,
    profiles: {
      dominant: dominant.id,
      mix: Object.fromEntries(entries.map((item) => [item.id, item.weight])),
      sources: Object.fromEntries(entries.map((item) => [item.id, {
        sha256: sha256File(item.file),
        path: path.relative(root, item.file).replaceAll("\\", "/"),
      }])),
    },
    pacing: {
      cutsPerMinute: adaptiveContract.values.sections.body.visual.cutsPerMinute,
      sectionContracts: Object.fromEntries(Object.entries(adaptiveContract.values.sections).map(([name, row]) => [name, row.visual])),
      sourceOfLimits: "adaptiveContract.values.sections.*.visual",
      takeoverHoldMaxSec: weightedScalar(entries, (p) => p.pacing?.takeoverHoldMax),
      brollSegmentMaxSec: weightedScalar(entries, (p) => p.pacing?.brollSegmentMax),
      dominantGuidance: dominant.profile.pacing?.breathingRoom || dominant.profile.pacing?.tension || null,
    },
    hook: {
      coldOpenMaxSec: adaptiveContract.values.sections.coldOpen.hook.coldOpenMaxSec,
      firstPayoffMaxSec: adaptiveContract.values.sections.hook.hook.firstPayoffMaxSec,
      allowedDevices: adaptiveContract.values.sections.hook.hook.allowedDevices,
      allowSotColdOpen: adaptiveContract.values.sections.coldOpen.hook.allowSotColdOpen,
      sectionContracts: Object.fromEntries(Object.entries(adaptiveContract.values.sections).map(([name, row]) => [name, row.hook])),
      device: adaptiveContract.values.sections.hook.hook.allowedDevices[0] || null,
      mustDeclare: narrativePolicy.policy.hook?.mustDeclare || [],
      forbidden: narrativePolicy.policy.hook?.forbid || [],
      rule: narrativePolicy.policy.hook?.rule || null,
    },
    retention: {
      patternInterruptEverySec: sectionInterrupts.body,
      sectionPatternInterruptEverySec: sectionInterrupts,
      openLoops: dominant.profile.retention?.openLoops || null,
      midRollReHook: dominant.profile.retention?.midRollReHook || null,
      outro: dominant.profile.retention?.outro || null,
      chapterRestartEverySec: adaptiveContract.values.sections.body.retention.chapterRestartEverySec,
      sectionContracts: Object.fromEntries(Object.entries(adaptiveContract.values.sections).map(([name, row]) => [name, row.retention])),
      rule: defaults.retention?.rule || null,
      narrative: {
        openLoops: narrativePolicy.policy.openLoops || {},
        payoff: narrativePolicy.policy.payoff || {},
        audienceFit: narrativePolicy.policy.audienceFit || {},
        chaptering: narrativePolicy.policy.chaptering || {},
        sensitiveContent: narrativePolicy.policy.sensitiveContent || {},
      },
    },
    transitions: {
      default: chooseAdaptiveTransition(adaptiveContract, "body", transitionPolicy.policy.default || defaults.transitions?.default || "hard-cut"),
      profileGuidance: dominant.profile.motionGrammar?.rules?.transitions || null,
      rule: defaults.transitions?.rule || null,
      families: transitionPolicy.policy.families || {},
      ceilings: {
        accentTransitionsPerMinute: Math.max(...Object.values(adaptiveContract.values.sections).map(row => row.transitions.maxPerMinute)),
        hardCutShareFloorNormal: Math.min(...Object.values(adaptiveContract.values.sections).map(row => row.transitions.hardCutShareMin)),
        sectionLimits: Object.fromEntries(Object.entries(adaptiveContract.values.sections).map(([name, row]) => [name, row.transitions])),
        sourceOfLimits: "adaptiveContract.values.sections.*.transitions",
      },
      hardRules: transitionPolicy.policy.hardRules || [],
      profileOverride: transitionPolicy.policy.profileOverride || null,
      sectionContracts: adaptiveContract.values.sections,
      sourceOfLimits: "adaptiveContract.values.sections.*.transitions",
    },
    motion: {
      allowedTreatments: uniq(entries.flatMap((item) => item.profile.motionGrammar?.treatments || [])),
      dominantRules: dominant.profile.motionGrammar?.rules || {},
    },
    foley: {
      densityPerMinute: adaptiveContract.values.sections.body.audio.sfxDensityPerMinute,
      character: dominant.profile.sfx?.character || null,
      avoid: uniq(entries.flatMap((item) => item.profile.sfx?.avoid || [])),
      rule: defaults.foley?.rule || null,
      categories: audioPolicy.policy.categories || {},
      ceilings: audioPolicy.policy.ceilings || {},
      ducking: audioPolicy.policy.ducking || {},
      hardRules: audioPolicy.policy.hardRules || [],
      sectionContracts: Object.fromEntries(Object.entries(adaptiveContract.values.sections).map(([name, row]) => [name, row.audio])),
      sourceOfLimits: "adaptiveContract.values.sections.*.audio",
    },
    presenter,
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
    safetyConstraints: uniq([
      ...profileSafety(entries),
      ...(transitionPolicy.policy.hardRules || []),
      ...(audioPolicy.policy.hardRules || []),
      ...(presenter.rules || []),
      narrativePolicy.policy.sensitiveContent?.rule || null,
    ]),
    provenance: {
      registry: { path: path.relative(root, registryFile).replaceAll("\\", "/"), sha256: sha256File(registryFile) },
      defaults: { path: path.relative(root, defaultsFile).replaceAll("\\", "/"), sha256: sha256File(defaultsFile) },
      transitionPolicy: policyRef(root, transitionPolicy),
      audioEventPolicy: policyRef(root, audioPolicy),
      narrativeIntelligence: policyRef(root, narrativePolicy),
      presenterModes: policyRef(root, presenterPolicy),
      channelProfile: options.channelProfile ? { path: null, sha256: crypto.createHash("sha256").update(JSON.stringify(channelProfile)).digest("hex") } : {
        path: path.relative(root, channelProfileFile).replaceAll("\\", "/"),
        sha256: sha256File(channelProfileFile),
      },
    },
  };

  contract.creativeIdentitySha256 = creativeIdentitySha256(contract);
  contract.contractSha256 = crypto.createHash("sha256").update(JSON.stringify(contract)).digest("hex");
  return contract;
}

export function writeCreativeContract(root = process.cwd(), outFile = path.join(root, "build", "creative_contract.json"), options = {}) {
  const contract = resolveCreativeContract(root, options);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(contract, null, 2)}\n`);
  return contract;
}

export function loadCreativeContract(root = process.cwd(), { resolveIfMissing = true } = {}) {
  const file = path.join(root, "build", "creative_contract.json");
  if (!fs.existsSync(file)) {
    if (!resolveIfMissing) throw new Error("creative-director: persisted build/creative_contract.json is required");
    return resolveCreativeContract(root);
  }
  const contract = json(file);
  if (Number(contract.version) < 3 || !contract.adaptiveContract?.contractSha256) {
    throw new Error("creative-director: persisted contract predates the adaptive production contract; rerun briefing to bind current policy");
  }
  const outer = { ...contract };
  delete outer.contractSha256;
  if (crypto.createHash("sha256").update(JSON.stringify(outer)).digest("hex") !== contract.contractSha256) {
    throw new Error("creative-director: persisted creative contract hash mismatch");
  }
  const adaptive = { ...contract.adaptiveContract };
  delete adaptive.contractSha256;
  if (crypto.createHash("sha256").update(JSON.stringify(adaptive)).digest("hex") !== contract.adaptiveContract.contractSha256) {
    throw new Error("creative-director: persisted adaptive contract hash mismatch");
  }
  const profile = path.join(root, "build", "intelligence", "channel_profile.json");
  if (contract.provenance?.channelProfile?.sha256 && fs.existsSync(profile) && sha256File(profile) !== contract.provenance.channelProfile.sha256) {
    throw new Error("creative-director: channel profile changed after contract lock; rerun briefing");
  }
  const lockedIdentity = creativeIdentitySha256(contract);
  if (contract.creativeIdentitySha256 && contract.creativeIdentitySha256 !== lockedIdentity) {
    throw new Error("creative-director: persisted creative identity hash mismatch");
  }
  const currentIdentity = creativeIdentitySha256(resolveCreativeContract(root));
  if (currentIdentity !== lockedIdentity) {
    throw new Error("creative-director: creative identity changed after contract lock; rerun briefing");
  }
  for (const [relative, expected] of Object.entries(contract.adaptiveContract.policyHashes || {})) {
    const source = path.resolve(root, relative);
    if (fs.existsSync(source) && sha256File(source) === expected) continue;
    // Schema-v3 locks included the entire domain-strategy file in adaptive policy
    // provenance. Keep them valid when the current creative projection is identical;
    // current sourcing policy is rebound by the S09 media-plan fingerprint.
    if (relative === "build/config/domain_strategies.json") continue;
    throw new Error(`creative-director: adaptive policy input changed after contract lock (${relative}); rerun briefing`);
  }
  return contract;
}

/** Current non-creative adaptive budgets are consumed from S09 onward and may
 * change without replacing the episode's persisted creative identity lock. */
// Null when the episode has no persisted creative lock yet (pure consumers that tolerated a missing contract before W196).
export function resolveCurrentAdaptiveContractIfLocked(root = process.cwd()) {
  return fs.existsSync(path.join(root, "build", "creative_contract.json")) ? resolveCurrentAdaptiveContract(root) : null;
}

export function resolveCurrentAdaptiveContract(root = process.cwd()) {
  loadCreativeContract(root);
  return resolveCreativeContract(root).adaptiveContract;
}
