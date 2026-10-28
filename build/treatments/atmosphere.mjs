// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — CSS filters in this treatment affect only overlay elements, never source media.
/**
 * Procedural, non-content atmosphere treatment.
 *
 * The renderer intentionally owns no clock and starts no animation loop.  The
 * exported frameState() is a pure function of the immutable params, beat id,
 * and time; the generated GSAP fragment only contains finite, seekable tweens.
 */
export const TREATMENT_ID = "atmosphere";

const EFFECT_IDS = ["grain", "vignette", "dust-scratches", "flicker", "light-leak", "paper-texture", "particles", "scanlines"];
export const EFFECT_CAPS = Object.freeze({
  grain: 0.30,
  vignette: 0.42,
  "dust-scratches": 0.20,
  flicker: 0.08,
  "light-leak": 0.22,
  "paper-texture": 0.16,
  particles: 0.16,
  scanlines: 0.12,
});

export const PARAMS_SCHEMA = {
  type: "object",
  required: ["seed"],
  properties: {
    seed: { type: ["string", "number"] },
    effects: { type: "object" },
    era: { type: "string", maxLength: 48 },
    style: { type: "string", maxLength: 48 },
    particleCount: { type: "integer", minimum: 1, maximum: 12 },
    density: { type: "number", minimum: 0, maximum: 1 },
  },
  additionalProperties: true,
};

const finite = (value) => typeof value === "number" && Number.isFinite(value);
const text = (value) => String(value ?? "").trim();
const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, Number(value) || 0));
const capIntensity = (id, value) => clamp(value, 0, EFFECT_CAPS[id] ?? 1);
const esc = (value) => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const cssToken = (value, fallback) => {
  const candidate = text(value).replace(/[;{}<>`]/g, "");
  return candidate || fallback;
};
const cssFont = (value, fallback) => cssToken(value, fallback).replaceAll('"', "'");
const selectorToken = (value) => text(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"') || "beat";
const jsString = (value) => JSON.stringify(String(value ?? ""));

// FNV-1a is small, stable across runtimes, and does not depend on process state.
function hashSeed(value) {
  let hash = 2166136261;
  for (const char of text(value)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function durationOf(beat) {
  const value = Number(beat?.durationSec);
  return finite(value) && value > 0 ? value : 1;
}

function effectValues(params = {}) {
  const values = Object.create(null);
  const nested = params.effects && typeof params.effects === "object" && !Array.isArray(params.effects) ? params.effects : {};
  for (const id of EFFECT_IDS) {
    const value = nested[id] ?? params[id];
    if (value !== undefined) values[id] = capIntensity(id, clamp(value));
  }
  return values;
}

function seedFor(params, beatId) {
  return hashSeed(`${text(params?.seed)}|${text(beatId)}`);
}

function particleSeeds(params, beatId, count) {
  const random = mulberry32(seedFor(params, beatId));
  return Array.from({ length: count }, (_, index) => ({
    index,
    x: random(),
    y: random(),
    radius: 1.2 + random() * 2.4,
    phase: random() * Math.PI * 2,
    drift: 0.35 + random() * 0.65,
  }));
}

/**
 * Return all visual state at time t.  It never mutates a seed or stores an
 * accumulator, so seek(8) then seek(2) is byte-identical to seek(2) directly.
 */
export function frameState({ params = {}, beat = {}, beatId = beat?.id, t = 0 } = {}) {
  const total = durationOf(beat);
  const time = clamp(Number(t) || 0, 0, total);
  const values = effectValues(params);
  const seed = seedFor(params, beatId || "beat");
  const phase = time * 2.1;
  const states = {};
  for (const id of EFFECT_IDS) {
    const intensity = values[id] || 0;
    states[id] = { intensity, enabled: intensity > 0 };
  }
  const grain = values.grain || 0;
  states.grain.opacity = grain * (0.84 + 0.16 * Math.sin(phase * 1.7 + (seed % 31)));
  states.grain.offsetX = Math.sin(phase * 0.73 + (seed % 17)) * grain * 3;
  states.grain.offsetY = Math.cos(phase * 0.61 + (seed % 23)) * grain * 3;
  const flicker = values.flicker || 0;
  states.flicker.opacity = flicker * (0.76 + 0.24 * Math.sin(phase * 3.2 + (seed % 29)));
  const leak = values["light-leak"] || 0;
  states["light-leak"].opacity = leak * (0.55 + 0.45 * Math.sin(phase * 0.7 + (seed % 13)) ** 2);
  states["light-leak"].x = 50 + 45 * Math.sin(phase * 0.32 + (seed % 11));
  const count = Math.max(1, Math.min(12, Math.round(Number(params.particleCount) || 7)));
  states.particles.items = particleSeeds(params, beatId || "beat", count).map((particle) => ({
    x: (particle.x + Math.sin(phase * particle.drift + particle.phase) * 0.035 + 1) % 1,
    y: (particle.y - (time * 0.018 * particle.drift) + Math.cos(phase * 0.6 + particle.phase) * 0.018 + 1) % 1,
    radius: particle.radius,
    opacity: (values.particles || 0) * (0.45 + 0.55 * ((Math.sin(phase * 0.8 + particle.phase) + 1) / 2)),
  }));
  states["dust-scratches"].offset = (Math.sin(phase * 0.47 + (seed % 7)) + 1) / 2;
  states["paper-texture"].offset = (Math.cos(phase * 0.22 + (seed % 19)) + 1) / 2;
  states.scanlines.offset = (time * 18 + (seed % 100)) % 100;
  return { t: time, seed, effects: states };
}

function resolvedCanvas(look, canvas) {
  const source = canvas && typeof canvas === "object" ? canvas : {};
  const fallback = look?.canvas || {};
  return {
    width: Number(source.width) > 0 ? Number(source.width) : Number(fallback.width) > 0 ? Number(fallback.width) : 1920,
    height: Number(source.height) > 0 ? Number(source.height) : Number(fallback.height) > 0 ? Number(fallback.height) : 1080,
  };
}

function colors(look = {}) {
  const palette = look?.palette || {};
  return {
    ink: cssToken(palette.ink || palette.brown || palette.navy, "#101827"),
    paper: cssToken(palette.paper || palette.cream || palette.white, "#F7F3EA"),
    signal: cssToken(palette.signal || palette.accent || palette.butter || palette.terra, "#FFC53D"),
    muted: cssToken(palette.muted || palette.brownmid || palette.slate, "#64748B"),
    display: cssFont(look?.typography?.display || look?.typography?.title, "Arial, sans-serif"),
  };
}

function filterSvg(id, seed, kind) {
  const frequency = kind === "paper" ? "0.018" : kind === "grain" ? "0.72" : "0.032";
  const octaves = kind === "grain" ? "2" : "3";
  return `<svg aria-hidden="true" data-role="${kind}-svg" class="atmosphere-svg" viewBox="0 0 100 100" preserveAspectRatio="none"><defs><filter id="${id}" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency="${frequency}" numOctaves="${octaves}" seed="${seed}" stitchTiles="stitch"/><feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 .72 0"/></filter></defs><rect width="100%" height="100%" filter="url(#${id})"/></svg>`;
}

function renderParticles(params, beatId, width, height) {
  const count = Math.max(1, Math.min(12, Math.round(Number(params.particleCount) || 7)));
  return particleSeeds(params, beatId, count).map((particle) => `<circle data-role="particle" data-index="${particle.index}" cx="${(particle.x * width).toFixed(2)}" cy="${(particle.y * height).toFixed(2)}" r="${particle.radius.toFixed(2)}" />`).join("");
}

function timelineFor({ beatId, duration, values, params }) {
  const selector = `.tr-atmosphere[data-beat="${selectorToken(beatId)}"]`;
  const intro = Math.min(0.36, duration * 0.18);
  const endFade = Math.min(0.28, duration * 0.14);
  const grain = values.grain || 0;
  const flicker = values.flicker || 0;
  const leak = values["light-leak"] || 0;
  const particles = values.particles || 0;
  const seed = seedFor(params, beatId);
  const lines = [`{const root=document.querySelector(${jsString(selector)});if(root){tl.fromTo(root,{opacity:0},{opacity:1,duration:${intro.toFixed(4)},ease:"power3.out"},t0);`];
  if (grain > 0) lines.push(`const grain=root.querySelector('[data-role="grain"]');if(grain){tl.fromTo(grain,{opacity:0,x:0,y:0},{opacity:${grain.toFixed(4)},x:${(grain * 3).toFixed(3)},y:${(-grain * 2).toFixed(3)},duration:${Math.min(0.3, duration).toFixed(4)},ease:"power2.out"},t0);tl.to(grain,{x:${(-grain * 3).toFixed(3)},y:${(grain * 2).toFixed(3)},duration:${Math.max(0, duration - intro).toFixed(4)},ease:"none"},t0+${intro.toFixed(4)});}`);
  if (flicker > 0) lines.push(`const flicker=root.querySelector('[data-role="flicker"]');if(flicker){tl.fromTo(flicker,{opacity:0},{opacity:${flicker.toFixed(4)},duration:${Math.min(0.22, duration).toFixed(4)},ease:"power2.out"},t0);tl.to(flicker,{opacity:${(flicker * 0.62).toFixed(4)},duration:${Math.max(0, duration - intro - endFade).toFixed(4)},ease:"sine.inOut"},t0+${intro.toFixed(4)});tl.to(flicker,{opacity:0,duration:${endFade.toFixed(4)},ease:"power2.in"},t0+${Math.max(0, duration - endFade).toFixed(4)});}`);
  if (leak > 0) lines.push(`const leak=root.querySelector('[data-role="light-leak"]');if(leak){tl.fromTo(leak,{opacity:0,x:-18},{opacity:${leak.toFixed(4)},x:0,duration:${Math.min(0.42, duration * 0.32).toFixed(4)},ease:"power3.out"},t0);tl.to(leak,{opacity:0,x:18,duration:${Math.min(0.5, duration * 0.42).toFixed(4)},ease:"power2.in"},t0+${Math.max(0, duration - Math.min(0.5, duration * 0.42)).toFixed(4)});}`);
  if (particles > 0) lines.push(`const motes=root.querySelector('[data-role="particles"]');if(motes){tl.fromTo(motes,{opacity:0},{opacity:${particles.toFixed(4)},duration:${Math.min(0.5, duration).toFixed(4)},ease:"power2.out"},t0);tl.to(motes,{opacity:${(particles * 0.78).toFixed(4)},duration:${Math.max(0, duration - intro - endFade).toFixed(4)},ease:"none"},t0+${intro.toFixed(4)});tl.to(motes,{opacity:0,duration:${endFade.toFixed(4)},ease:"power2.in"},t0+${Math.max(0, duration - endFade).toFixed(4)});}`);
  // A deterministic no-op seed marker makes the timeline's procedural identity inspectable.
  lines.push(`root.dataset.seed="${seed}";`);
  lines.push("}}");
  return lines.join("");
}

export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  const seed = params.seed;
  if (!((typeof seed === "string" && seed.trim()) || (finite(seed)))) errors.push("seed is required and must be a non-empty string or finite number");
  if (params.effects !== undefined && (!params.effects || typeof params.effects !== "object" || Array.isArray(params.effects))) errors.push("effects must be an object");
  const nested = params.effects && typeof params.effects === "object" && !Array.isArray(params.effects) ? params.effects : {};
  for (const id of EFFECT_IDS) {
    const value = nested[id] ?? params[id];
    if (value !== undefined && (!finite(value) || value < 0 || value > 1)) errors.push(`${id} intensity must be a finite number in 0..1`);
  }
  if (params.particleCount !== undefined && (!Number.isInteger(params.particleCount) || params.particleCount < 1 || params.particleCount > 12)) errors.push("particleCount must be an integer in 1..12");
  if (params.density !== undefined && (!finite(params.density) || params.density < 0 || params.density > 1)) errors.push("density must be a finite number in 0..1");
  for (const key of ["era", "style"]) if (params[key] !== undefined && (typeof params[key] !== "string" || params[key].length > 48)) errors.push(`${key} must be a string of at most 48 characters`);
  return { valid: errors.length === 0, errors };
}

export function render({ params = {}, look = {}, media = null, beat = {}, canvas = {} } = {}) {
  const checked = validateParams(params);
  if (!checked.valid) throw new Error(`atmosphere params invalid: ${checked.errors.join("; ")}`);
  const beatId = text(beat.id) || "beat";
  const duration = durationOf(beat);
  const resolved = resolvedCanvas(look, canvas);
  const values = effectValues(params);
  const palette = colors(look);
  const seed = seedFor(params, beatId);
  const id = `atmosphere-${seed}`;
  const children = [];
  if (values.grain > 0) children.push(`<div data-role="grain" class="atmosphere-grain">${filterSvg(`${id}-grain`, seed, "grain")}</div>`);
  if (values.vignette > 0) children.push(`<div data-role="vignette" class="atmosphere-vignette"></div>`);
  if (values["dust-scratches"] > 0) children.push(`<div data-role="dust-scratches" class="atmosphere-dust">${filterSvg(`${id}-dust`, seed ^ 0xA53, "dust")}</div>`);
  if (values.flicker > 0) children.push(`<div data-role="flicker" class="atmosphere-flicker"></div>`);
  if (values["light-leak"] > 0) children.push(`<div data-role="light-leak" class="atmosphere-light-leak"></div>`);
  if (values["paper-texture"] > 0) children.push(`<div data-role="paper-texture" class="atmosphere-paper">${filterSvg(`${id}-paper`, seed ^ 0x51F, "paper")}</div>`);
  if (values.particles > 0) children.push(`<svg data-role="particles" class="atmosphere-particles" viewBox="0 0 ${resolved.width} ${resolved.height}" preserveAspectRatio="none" aria-hidden="true">${renderParticles(params, beatId, resolved.width, resolved.height)}</svg>`);
  if (values.scanlines > 0) children.push(`<div data-role="scanlines" class="atmosphere-scanlines"></div>`);
  const selector = `.tr-atmosphere[data-beat="${selectorToken(beatId)}"]`;
  const css = `${selector}{position:absolute;inset:0;width:${resolved.width}px;height:${resolved.height}px;overflow:hidden;pointer-events:none;isolation:isolate;z-index:20;--tr-ink:${palette.ink};--tr-paper:${palette.paper};--tr-signal:${palette.signal};--tr-muted:${palette.muted};font-family:"${palette.display}"}${selector} .atmosphere-svg,${selector} .atmosphere-vignette,${selector} .atmosphere-dust,${selector} .atmosphere-flicker,${selector} .atmosphere-light-leak,${selector} .atmosphere-paper,${selector} .atmosphere-particles,${selector} .atmosphere-scanlines{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}${selector} .atmosphere-svg{display:block;mix-blend-mode:soft-light;opacity:1}${selector} .atmosphere-grain{position:absolute;inset:-3%;mix-blend-mode:soft-light;opacity:1;filter:contrast(1.18) brightness(1.14)}${selector} .atmosphere-vignette{background:radial-gradient(ellipse at center,transparent 35%,color-mix(in srgb,var(--tr-ink) 80%,transparent) 100%);mix-blend-mode:multiply}${selector} .atmosphere-dust{background:repeating-linear-gradient(97deg,transparent 0%,transparent 27%,rgba(255,255,255,.08) 27.3%,transparent 27.8%,transparent 57%,rgba(0,0,0,.1) 57.3%,transparent 58%);mix-blend-mode:screen;opacity:.75}${selector} .atmosphere-flicker{background:var(--tr-paper);mix-blend-mode:soft-light}${selector} .atmosphere-light-leak{inset:-20%;background:radial-gradient(ellipse at 15% 50%,color-mix(in srgb,var(--tr-signal) 80%,transparent),transparent 44%);mix-blend-mode:screen;filter:blur(18px);transform:translateX(-12%)}${selector} .atmosphere-paper{mix-blend-mode:multiply;opacity:.8;filter:sepia(.12) contrast(1.04)}${selector} .atmosphere-particles{overflow:visible;fill:var(--tr-paper);mix-blend-mode:screen;filter:drop-shadow(0 0 4px var(--tr-signal))}${selector} .atmosphere-particles [data-role="particle"]{transform-box:fill-box;transform-origin:center}${selector} .atmosphere-scanlines{background:repeating-linear-gradient(to bottom,rgba(0,0,0,.13) 0,rgba(0,0,0,.13) 1px,transparent 1px,transparent 5px);mix-blend-mode:multiply}`;
  return {
    html: `<div class="tr-atmosphere" data-treatment="${TREATMENT_ID}" data-beat="${esc(beatId)}" data-seed="${seed}" style="position:absolute;inset:0;width:${resolved.width}px;height:${resolved.height}px;overflow:hidden">${children.join("")}</div>`,
    css,
    timeline: timelineFor({ beatId, duration, values, params }),
    assets: [],
    qa: { expectText: [], expectElements: ["atmosphere", ...EFFECT_IDS.filter((id) => values[id] > 0)] },
  };
}

export { capIntensity };
