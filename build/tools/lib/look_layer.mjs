/** Resolve deterministic channel atmosphere effects and media-only grade. */
import { resolveLookProfile } from "./creative_director.mjs";

const EFFECT_ORDER = ["grain", "vignette", "dust-scratches", "flicker", "light-leak", "paper-texture", "particles", "scanlines"];
const CAPS = Object.freeze({ grain: 0.30, vignette: 0.42, "dust-scratches": 0.20, flicker: 0.08, "light-leak": 0.22, "paper-texture": 0.16, particles: 0.16, scanlines: 0.12 });
const text = (value) => String(value ?? "").trim();
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const clamp = (value) => Math.max(0, Math.min(1, Number(value) || 0));
const cap = (id, value) => Math.min(CAPS[id] ?? 1, clamp(value));
const normalize = (value) => text(value).toLowerCase().replace(/[_\s]+/g, "-");

function hints(beat = {}, treatmentParams = {}) {
  const values = [
    beat.id, beat.intent, beat.visualIntent, beat.productionClass, beat.mediaType,
    beat.treatmentId, beat.treatment, beat.era, treatmentParams.era, treatmentParams.style,
  ].map(normalize).filter(Boolean);
  return new Set(values);
}

function evidenceBeat(beat = {}, treatmentParams = {}) {
  const fields = [beat.treatmentId, beat.treatment, beat.productionClass, beat.mediaType, beat.sourceType, beat.intent, treatmentParams.treatmentId, treatmentParams.mediaType];
  return fields.some((value) => /evidence-card|source-document|document|evidence|proof/.test(normalize(value))) || treatmentParams.evidence === true || treatmentParams.isEvidence === true;
}

/** CSS filter for the resolved look. It is deliberately applied by gen to media only. */
export function gradeToCssFilter(grade) {
  const key = normalize(grade);
  const filters = {
    "neutral-documentary": "saturate(1) contrast(1) brightness(1)",
    "warm-paper": "sepia(.10) saturate(1.08) contrast(1.03) brightness(1.01)",
    "deep-blue-teal": "saturate(1.12) contrast(1.06) brightness(.96) hue-rotate(164deg)",
    "monochrome-archival-warm-modern": "grayscale(.55) sepia(.22) saturate(.82) contrast(1.08) brightness(1.01)",
  };
  return filters[key] || "saturate(1) contrast(1) brightness(1)";
}

function parseCall(input, beatArg = {}, optionsArg = {}, treatmentParamsArg = {}) {
  if (typeof input === "string") {
    const root = input;
    const channelProfile = beatArg && typeof beatArg === "object" && !Array.isArray(beatArg) ? beatArg : null;
    const beat = optionsArg && typeof optionsArg === "object" ? optionsArg : {};
    return { look: resolveLookProfile(root, channelProfile), beat, treatmentParams: treatmentParamsArg && typeof treatmentParamsArg === "object" ? treatmentParamsArg : (beat.treatmentParams || beat.params || {}) };
  }
  if (input?.look && typeof input.look === "object") return { look: input.look, beat: input.beat || {}, treatmentParams: input.treatmentParams || input.params || {} };
  if (input?.root) return { look: resolveLookProfile(input.root, input.channelProfile || null), beat: input.beat || {}, treatmentParams: input.treatmentParams || input.params || {} };
  return { look: input || {}, beat: beatArg || {}, treatmentParams: treatmentParamsArg && typeof treatmentParamsArg === "object" ? treatmentParamsArg : (optionsArg || {}) };
}

/**
 * Resolve atmosphere for either resolveLookProfile output or (root, channelProfile,
 * beat) inputs.  The result is serializable and safe to bind into render_plan.
 */
export function resolveLookLayer(input = {}, beatArg = {}, optionsArg = {}, treatmentParamsArg = {}) {
  const { look = {}, beat = {}, treatmentParams = {} } = parseCall(input, beatArg, optionsArg, treatmentParamsArg);
  const requested = treatmentParams.effects && typeof treatmentParams.effects === "object" ? treatmentParams.effects : {};
  const values = Object.create(null);
  const set = (id, value) => { if (finite(value) || typeof value === "boolean") values[id] = cap(id, typeof value === "boolean" ? (value ? 0.34 : 0) : value); };
  if (finite(look.grain)) set("grain", look.grain);
  if (look.vignette) set("vignette", 0.34);
  const texture = normalize(look.textureOverlay);
  if (texture.includes("dust") || texture.includes("particle")) { set("particles", 0.13); set("dust-scratches", 0.06); }
  if (texture.includes("paper") || texture.includes("film-grain")) { set("paper-texture", 0.12); set("dust-scratches", 0.10); }
  if (normalize(look.grade).includes("warm-paper")) set("light-leak", 0.08);
  const allHints = hints(beat, treatmentParams);
  if ([...allHints].some((value) => /archiv|histor|paper|film|newspaper|retro/.test(value))) { set("dust-scratches", Math.max(values["dust-scratches"] || 0, 0.10)); set("flicker", 0.035); }
  if ([...allHints].some((value) => /space|cosmic|mote|ember|particle/.test(value))) set("particles", Math.max(values.particles || 0, 0.12));
  if ([...allHints].some((value) => /crt|scanline|retro/.test(value))) set("scanlines", 0.06);
  for (const id of EFFECT_ORDER) if (requested[id] !== undefined) set(id, requested[id]);
  for (const id of EFFECT_ORDER) if (treatmentParams[id] !== undefined) set(id, treatmentParams[id]);
  const seed = treatmentParams.seed ?? beat.id ?? `${look.brand || "look"}`;
  const effects = EFFECT_ORDER.filter((id) => (values[id] || 0) > 0).map((id) => ({ id, intensity: Number(values[id].toFixed(4)), params: { seed: String(seed), ...(id === "particles" ? { count: Math.max(1, Math.min(12, Number(treatmentParams.particleCount) || 7)) } : {}) } }));
  return {
    effects,
    grade: evidenceBeat(beat, treatmentParams) ? null : gradeToCssFilter(look.grade),
    gradeId: evidenceBeat(beat, treatmentParams) ? null : text(look.grade) || null,
    gradeTarget: "media",
    source: look.source || null,
  };
}

export function resolveLookLayerForBeat(root, channelProfile, beat = {}, treatmentParams = {}) {
  return resolveLookLayer(root, channelProfile, beat, treatmentParams);
}

export const resolveAtmosphereEffects = resolveLookLayer;
export { CAPS as EFFECT_CAPS };
