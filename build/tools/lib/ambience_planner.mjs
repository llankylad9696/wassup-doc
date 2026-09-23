/** Deterministic scene ambience planning.  This module chooses intent and a
 * source ladder; it never downloads or retains media. */
import crypto from "node:crypto";

export const AMBIENCE_ROLES = Object.freeze(["sub-bass-drone", "ocean-deep-sea", "river", "forest", "city", "machinery-industrial", "space-room-tone"]);
export const AMBIENCE_POLICY = Object.freeze({ minDb: -32, maxDb: -28, crossfadeSec: 0.3, cutGuardSec: 0.3, maxPerScene: 1, generatedFirst: true });
const text = value => String(value ?? "").trim();
const words = value => text(value).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

const ROLE_TERMS = Object.freeze({
  "ocean-deep-sea": ["ocean", "sea", "deep", "deep-sea", "underwater", "marine", "submarine", "abyss"],
  river: ["river", "stream", "waterfall", "water", "lake", "wetland"],
  forest: ["forest", "jungle", "woodland", "rainforest", "trees", "wildlife"],
  city: ["city", "urban", "street", "traffic", "metro", "downtown", "neon"],
  "machinery-industrial": ["factory", "industrial", "machine", "machinery", "steam", "engine", "mine", "plant", "railway"],
  "space-room-tone": ["space", "orbit", "planet", "nasa", "laboratory", "room", "archive", "museum"],
  "sub-bass-drone": ["tension", "threat", "reveal", "mystery", "drone", "deep", "history"],
});
const PALETTE_ALIASES = { ambience: "sub-bass-drone", "deep-sea": "ocean-deep-sea", ocean: "ocean-deep-sea", industrial: "machinery-industrial", machinery: "machinery-industrial", room: "space-room-tone" };

function contextText(scene = {}, { domainStrategy = null, look = null } = {}) {
  return [scene.location, scene.era, scene.entity, scene.entities, scene.subject, scene.narrativeRole, scene.chapter, scene.text, scene.description, domainStrategy?.id, domainStrategy?.name, look?.ambienceRole, look?.sfxPalette].flat().map(text).join(" ");
}

export function chooseAmbienceRole(scene = {}, options = {}) {
  const palette = options.look?.sfxPalette || scene.look?.sfxPalette;
  const requested = text(scene.ambienceRole || scene.ambience || scene.role || options.look?.ambienceRole).toLowerCase();
  if (AMBIENCE_ROLES.includes(requested)) return requested;
  const paletteTokens = (Array.isArray(palette) ? palette : Object.keys(palette || {})).map(token => PALETTE_ALIASES[text(token).toLowerCase()] || text(token).toLowerCase()).filter(value => AMBIENCE_ROLES.includes(value));
  if (paletteTokens.length) return paletteTokens[0];
  const haystack = new Set(words(contextText(scene, options)));
  let best = "sub-bass-drone", bestScore = 0;
  for (const role of AMBIENCE_ROLES) {
    const score = (ROLE_TERMS[role] || []).reduce((sum, term) => sum + (haystack.has(term) ? 1 : 0), 0);
    if (score > bestScore) { best = role; bestScore = score; }
  }
  return best;
}

export function ambienceQuery(role, scene = {}) {
  const hints = [scene.location, scene.era, scene.entity].map(text).filter(Boolean).join(" ");
  const base = { "sub-bass-drone": "deep sub bass drone ambience", "ocean-deep-sea": "deep sea ocean underwater ambience", river: "river flowing water ambience", forest: "forest woodland ambience", city: "city street urban room tone ambience", "machinery-industrial": "steam machinery industrial ambience", "space-room-tone": "space laboratory room tone ambience" }[role] || "room tone ambience";
  return `${base}${hints ? ` ${hints}` : ""}`.trim();
}

export function planAmbienceBed(scene = {}, { sceneIndex = 0, chapterId = null, domainStrategy = null, look = null, durationSec = null, sourcePolicy = {} } = {}) {
  const role = chooseAmbienceRole(scene, { domainStrategy, look });
  const startSec = Number(scene.startSec ?? scene.start ?? 0);
  const endCandidate = Number(scene.endSec ?? scene.end);
  const duration = durationSec !== null && durationSec !== undefined && Number.isFinite(Number(durationSec)) ? Number(durationSec) : Number.isFinite(endCandidate) ? endCandidate - startSec : Number(scene.durationSec ?? scene.duration ?? 0);
  const safeDuration = Math.max(0, duration);
  const crossfadeSec = clamp(Number(sourcePolicy.crossfadeSec ?? AMBIENCE_POLICY.crossfadeSec), 0, Math.min(2, safeDuration / 2 || 0));
  const levelDb = clamp(Number(scene.ambienceDb ?? look?.ambienceDb ?? -30), AMBIENCE_POLICY.minDb, AMBIENCE_POLICY.maxDb);
  return {
    schemaVersion: 1, id: text(scene.id || scene.sceneId || chapterId || `scene-${sceneIndex + 1}`), sceneIndex, chapterId: text(chapterId || scene.chapterId) || null, role,
    query: ambienceQuery(role, scene), startSec: Math.max(0, startSec), endSec: Math.max(startSec, startSec + safeDuration), durationSec: safeDuration,
    levelDb, crossfadeSec, cutGuardSec: AMBIENCE_POLICY.cutGuardSec, loop: true, sourceChain: ["ai33-reviewed-generated", "approved-channel-kit", "installed-dependency-pixabay", "openverse-audio-cc0-pdm", "freesound-cc0"],
    sourcePolicy: { openverseLicenses: sourcePolicy.openverseLicenses || ["cc0", "pdm"], generatedFirst: true },
    installedDependency: "hyperframes-pixabay-sfx-when-present",
    boundaryRule: "crossfade before first/last 300ms; never hard-overlay scene cuts",
  };
}

export function planAmbienceBeds(scenes = [], options = {}) {
  const rows = (Array.isArray(scenes) ? scenes : []).map((scene, index) => planAmbienceBed(scene, { ...options, sceneIndex: index, chapterId: options.chapterId || scene?.chapterId }));
  return { schemaVersion: 1, policy: { ...AMBIENCE_POLICY }, beds: rows, planSha256: hash(rows) };
}

/** Resolve only the next eligible source. Resolvers return a reviewed row or null. */
export async function resolveAmbienceSource(plan, { channelKit = null, installedDependency = null, openverse = null, freesound = null, generated = null } = {}) {
  const attempts = [
    ["ai33-reviewed-generated", generated], ["approved-channel-kit", channelKit], ["installed-dependency-pixabay", installedDependency], ["openverse-audio-cc0-pdm", openverse], ["freesound-cc0", freesound],
  ];
  for (const [source, resolver] of attempts) {
    if (typeof resolver !== "function") continue;
    const value = await resolver(plan);
    const approved = value && (value.approved === true || value.reviewed === true || ["approved", "selected-reviewed", "selected-owned"].includes(String(value.status || "").toLowerCase()) || value.review?.approved === true || String(value.review?.status || "").toLowerCase() === "approved");
    if (value && !approved) continue;
    if (value && value.license && !["cc0", "pdm", "pixabay-content-license", "generated", "owned", "user-owned", "user_owned"].includes(String(value.license).toLowerCase()) && source !== "ai33-reviewed-generated") continue;
    if (value) return { ...value, source, role: plan.role, recipe: { source, query: plan.query, role: plan.role, providerId: value.providerId || null, sha256: value.sha256 || value.fileSha256 || null } };
  }
  return { source: "unresolved", role: plan.role, query: plan.query, status: "deferred-source-miss" };
}

export const chooseRole = chooseAmbienceRole;
export const buildAmbiencePlan = planAmbienceBeds;
