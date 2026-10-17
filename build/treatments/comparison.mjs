/**
 * Deterministic comparison treatment fragments.
 *
 * The module deliberately does not resolve media or look profiles.  S09/S22
 * hand it immutable params and a resolved look; this function only serializes
 * those values into a seekable HyperFrames fragment.
 */

export const TREATMENT_ID = "comparison";

const VARIANTS = ["split", "grid", "before-after", "ranked-strip"];
const MIN_ITEMS = 2;
const MAX_ITEMS = 12;
const MAX_LABEL_LENGTH = 56;
const MAX_FACT_LENGTH = 72;
const MAX_TONE_LENGTH = 24;
const MAX_YEAR_LENGTH = 24;

export const PARAMS_SCHEMA = {
  type: "object",
  required: ["variant", "items"],
  additionalProperties: true,
  properties: {
    variant: { type: "string", enum: VARIANTS },
    items: {
      type: "array",
      minItems: MIN_ITEMS,
      maxItems: MAX_ITEMS,
      items: {
        type: "object",
        required: ["label", "media"],
        properties: {
          label: { type: "string", minLength: 1, maxLength: MAX_LABEL_LENGTH },
          media: {
            description: "Reviewed, rights-bound media reference with immutable source identity and sRGB display policy.",
            type: ["string", "object"],
            properties: {
              file: { type: "string", minLength: 1 },
              sha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
              rightsReceipt: { type: "string", pattern: "^[a-f0-9]{64}$" },
              colorSpace: { type: "string", const: "srgb" },
              pairId: { type: "string", minLength: 1 },
              subjectId: { type: "string", minLength: 1 },
              placeId: { type: "string", minLength: 1 },
              viewpointId: { type: "string", minLength: 1 },
              era: { type: "string", minLength: 1 },
              width: { type: "integer", minimum: 1 },
              height: { type: "integer", minimum: 1 },
            },
          },
          facts: {
            type: "array",
            maxItems: 3,
            items: { type: "string", minLength: 1, maxLength: MAX_FACT_LENGTH },
          },
          tone: { type: "string", maxLength: MAX_TONE_LENGTH },
          year: { type: ["string", "number"], maxLength: MAX_YEAR_LENGTH },
        },
      },
    },
    highlightIndex: { type: "integer", minimum: 0, maximum: MAX_ITEMS - 1 },
    currentIndex: { type: "integer", minimum: 0, maximum: MAX_ITEMS - 1 },
    transition: { type: "string", enum: ["wipe", "arrow"] },
    transitionDurationSec: { type: "number", minimum: 0.25, maximum: 0.8 },
    transitionEasing: { type: "string", const: "power3.inOut" },
  },
};

const isObject = (value) => Boolean(value && typeof value === "object" && !Array.isArray(value));
const text = (value) => String(value ?? "").trim();
const sha256 = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function mediaRef(value) {
  if (typeof value === "string") {
    const file = value.trim();
    return file ? { file } : null;
  }
  if (!isObject(value)) return null;
  const file = text(value.file || value.path || value.src);
  if (!file) return null;
  const hash = text(value.sha256 || value.fileSha256 || value.hash);
  return hash ? { file, sha256: hash } : { file };
}

function variantItemCountError(variant, count) {
  if (variant === "split" || variant === "before-after") {
    return count === 2 ? null : `${variant} requires exactly 2 items`;
  }
  if (count < MIN_ITEMS || count > MAX_ITEMS) {
    return `${variant} requires ${MIN_ITEMS}-${MAX_ITEMS} items`;
  }
  return null;
}

/** Validate the immutable treatmentParams envelope before rendering. */
export function validateParams(params, input = {}) {
  const errors = [];
  if (!isObject(params)) return { valid: false, errors: ["params must be an object"] };

  const variant = text(params.variant);
  if (!VARIANTS.includes(variant)) errors.push(`variant must be one of: ${VARIANTS.join(", ")}`);

  if (!Array.isArray(params.items)) {
    errors.push("items must be an array");
  } else {
    const countError = variantItemCountError(variant, params.items.length);
    if (countError) errors.push(countError);
    if (params.items.length > MAX_ITEMS) errors.push(`items must contain at most ${MAX_ITEMS} items`);
    params.items.forEach((item, index) => {
      const prefix = `items[${index}]`;
      if (!isObject(item)) {
        errors.push(`${prefix} must be an object`);
        return;
      }
      const label = text(item.label);
      if (!label) errors.push(`${prefix}.label is required`);
      else if (label.length > MAX_LABEL_LENGTH) errors.push(`${prefix}.label exceeds ${MAX_LABEL_LENGTH} characters`);
      if (/\r|\n/.test(label)) errors.push(`${prefix}.label must be a single paragraph`);

      const ref = mediaRef(item.media);
      if (!ref) errors.push(`${prefix}.media must contain a reviewed media file`);
      if (!sha256(ref?.sha256)) errors.push(`${prefix}.media.sha256 must bind the source bytes`);
      if (!sha256(item.media?.rightsReceipt)) errors.push(`${prefix}.media.rightsReceipt must bind the source rights evidence`);

      if (item.facts !== undefined && !Array.isArray(item.facts)) {
        errors.push(`${prefix}.facts must be an array`);
      } else if (Array.isArray(item.facts)) {
        if (item.facts.length > 3) errors.push(`${prefix}.facts must contain at most 3 facts`);
        item.facts.forEach((fact, factIndex) => {
          const value = text(fact);
          if (!value) errors.push(`${prefix}.facts[${factIndex}] must be non-empty`);
          else if (value.length > MAX_FACT_LENGTH) {
            errors.push(`${prefix}.facts[${factIndex}] exceeds ${MAX_FACT_LENGTH} characters`);
          }
          if (/\r|\n/.test(value)) errors.push(`${prefix}.facts[${factIndex}] must be a single paragraph`);
        });
      }

      if (item.tone !== undefined && text(item.tone).length > MAX_TONE_LENGTH) {
        errors.push(`${prefix}.tone exceeds ${MAX_TONE_LENGTH} characters`);
      }
      if (item.year !== undefined) {
        const year = text(item.year);
        if (!year || year.length > MAX_YEAR_LENGTH) errors.push(`${prefix}.year must be at most ${MAX_YEAR_LENGTH} characters`);
        if (/\r|\n/.test(year)) errors.push(`${prefix}.year must be a single paragraph`);
      }
    });
  }

  for (const key of ["highlightIndex", "currentIndex"]) {
    if (params[key] === undefined) continue;
    if (!Number.isInteger(params[key])) errors.push(`${key} must be an integer`);
    else if (params[key] < 0 || params[key] >= (Array.isArray(params.items) ? params.items.length : MAX_ITEMS)) {
      errors.push(`${key} must reference an item`);
    }
  }
  if (params.transition !== undefined && !["wipe", "arrow"].includes(text(params.transition))) {
    errors.push("transition must be wipe or arrow");
  }
  if (["split", "before-after"].includes(variant) && Array.isArray(params.items) && params.items.length === 2) {
    const [left, right] = params.items.map(item => item?.media);
    const mediaRows = [left, right];
    for (const [index, media] of mediaRows.entries()) {
      const prefix = `items[${index}].media`;
      if (!isObject(media)) {
        errors.push(`${prefix} must carry pair comparison metadata`);
        continue;
      }
      for (const key of ["pairId", "subjectId", "era"]) if (!text(media[key])) errors.push(`${prefix}.${key} is required for a comparable pair`);
      if (media.colorSpace !== "srgb") errors.push(`${prefix}.colorSpace must be srgb for browser comparison rendering`);
      if (!Number.isInteger(media.width) || media.width <= 0 || !Number.isInteger(media.height) || media.height <= 0) errors.push(`${prefix}.width and height must be measured positive integers`);
    }
    if (isObject(left) && isObject(right)) {
      if (left.pairId !== right.pairId) errors.push("paired comparison media must share one pairId");
      const leftAspect = Number(left.width) / Number(left.height), rightAspect = Number(right.width) / Number(right.height);
      if (!(leftAspect > 0) || !(rightAspect > 0) || Math.abs(leftAspect - rightAspect) > 0.01) errors.push("paired comparison media must have comparable aspect dimensions");
      if (variant === "before-after") {
        for (const key of ["subjectId", "placeId", "viewpointId"]) {
          if (!text(left[key]) || !text(right[key]) || left[key] !== right[key]) errors.push(`before-after media must share the same ${key}`);
        }
        if (!text(left.placeId) || !text(left.viewpointId)) errors.push("before-after media requires verified place and camera viewpoint identity");
        if (!text(left.era) || !text(right.era) || left.era === right.era) errors.push("before-after media must bind two distinct eras");
        if (!Number.isFinite(params.transitionDurationSec) || params.transitionDurationSec < 0.25 || params.transitionDurationSec > 0.8) errors.push("transitionDurationSec must stay between 0.25 and 0.8 seconds");
        if (params.transitionEasing !== "power3.inOut") errors.push("transitionEasing must use the qualified power3.inOut easing");
        const beatDuration = Number(input?.beat?.durationSec);
        if (Number.isFinite(beatDuration) && params.transitionDurationSec > beatDuration) errors.push("transition duration cannot exceed its beat duration");
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function selectorToken(value, fallback = "beat") {
  const token = String(value ?? "").replace(/[^a-zA-Z0-9_-]/g, "_");
  return token || fallback;
}

function cssToken(value, fallback) {
  const candidate = text(value);
  // Look values are expected to be colour tokens or font names.  Rejecting
  // delimiters here keeps a malformed profile from escaping the style block.
  return /^[a-zA-Z0-9#(),.%\s+\-/]+$/.test(candidate) ? candidate : fallback;
}

function paletteValue(look, keys, fallback) {
  const palette = isObject(look?.palette) ? look.palette : {};
  for (const key of keys) {
    const candidate = text(palette[key]);
    if (candidate) return cssToken(candidate, fallback);
  }
  return fallback;
}

function fontValue(look, keys, fallback) {
  const typography = isObject(look?.typography) ? look.typography : {};
  for (const key of keys) {
    const candidate = text(typography[key]);
    if (candidate) return cssToken(candidate, fallback);
  }
  return fallback;
}

function orientationFor(canvas) {
  const width = Number(canvas?.width);
  const height = Number(canvas?.height);
  return Number.isFinite(width) && Number.isFinite(height) && height > width ? "portrait" : "landscape";
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function fitDuration(beat) {
  const duration = Number(beat?.durationSec);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("comparison render requires beat.durationSec > 0");
  return duration;
}

function itemMarkup(item, index, { variant, highlightIndex, orientation }) {
  const ref = mediaRef(item.media);
  const label = escapeHtml(text(item.label));
  const tone = escapeHtml(text(item.tone || "neutral"));
  const facts = Array.isArray(item.facts) ? item.facts : [];
  const media = `<div class="comparison-image-frame"><img class="comparison-image" data-role="image" src="${escapeHtml(ref.file)}" alt="" /></div>`;
  const factsMarkup = facts.length
    ? `<ul class="comparison-facts">${facts.map((fact) => `<li>${escapeHtml(text(fact))}</li>`).join("")}</ul>`
    : "";
  const highlight = highlightIndex === index ? " comparison-card--highlight" : "";
  const year = item.year === undefined ? "" : `<span class="comparison-year">${escapeHtml(text(item.year))}</span>`;
  const rank = variant === "ranked-strip" ? `<span class="comparison-rank" aria-hidden="true">${index + 1}</span>` : "";
  return `<article class="comparison-card${highlight}" data-index="${index}" data-tone="${tone}">${rank}${media}<div class="comparison-copy"><div class="comparison-label">${label}</div>${year}${factsMarkup}</div></article>`;
}

function beforeAfterMarkup(items, orientation) {
  const before = items[0];
  const after = items[1];
  const beforeRef = mediaRef(before.media);
  const afterRef = mediaRef(after.media);
  const beforeYear = before.year === undefined ? "" : `<span class="comparison-year">${escapeHtml(text(before.year))}</span>`;
  const afterYear = after.year === undefined ? "" : `<span class="comparison-year">${escapeHtml(text(after.year))}</span>`;
  return `<div class="comparison-before-after" data-orientation="${orientation}">
    <div class="comparison-before-after-stage">
      <img class="comparison-image comparison-before-image" data-role="before-image" src="${escapeHtml(beforeRef.file)}" alt="" />
      <img class="comparison-image comparison-after-image" data-role="after-image" src="${escapeHtml(afterRef.file)}" alt="" />
      <span class="comparison-pane-header comparison-pane-header--before" data-role="pane-header-before">${escapeHtml(text(before.label))}</span>
      <span class="comparison-pane-header comparison-pane-header--after" data-role="pane-header-after">${escapeHtml(text(after.label))}</span>
      <span class="comparison-wipe" data-role="wipe" aria-hidden="true"></span>
      <span class="comparison-wipe-arrow" data-role="wipe-arrow" aria-hidden="true"></span>
    </div>
    <div class="comparison-before-after-captions">
      <div class="comparison-card comparison-card--before" data-index="0"><div class="comparison-copy"><div class="comparison-label">${escapeHtml(text(before.label))}</div>${beforeYear}${(before.facts || []).length ? `<ul class="comparison-facts">${before.facts.map((fact) => `<li>${escapeHtml(text(fact))}</li>`).join("")}</ul>` : ""}</div></div>
      <div class="comparison-card comparison-card--after" data-index="1"><div class="comparison-copy"><div class="comparison-label">${escapeHtml(text(after.label))}</div>${afterYear}${(after.facts || []).length ? `<ul class="comparison-facts">${after.facts.map((fact) => `<li>${escapeHtml(text(fact))}</li>`).join("")}</ul>` : ""}</div></div>
    </div>
  </div>`;
}

function buildCss({ beatKey, orientation, variant, width, height, look }) {
  const ink = paletteValue(look, ["ink", "brown"], "#0E1626");
  const paper = paletteValue(look, ["paper", "cream", "white"], "#FFFFFF");
  const accent = paletteValue(look, ["signal", "butter", "accent"], "#FFC53D");
  const muted = paletteValue(look, ["muted", "brownmid"], "#5B6472");
  const danger = paletteValue(look, ["danger", "red", "terra"], accent);
  const safe = paletteValue(look, ["safe", "green"], accent);
  const display = fontValue(look, ["display", "title"], "Arial");
  const body = fontValue(look, ["body"], display);
  const selector = `.tr-comparison[data-beat="${beatKey}"]`;
  const cols = variant === "split" && orientation === "portrait"
    ? "1fr"
    : variant === "grid"
    ? orientation === "portrait"
      ? "repeat(2,minmax(0,1fr))"
      : "repeat(auto-fit,minmax(min(30%,340px),1fr))"
    : "repeat(2,minmax(0,1fr))";
  return `${selector}{--cmp-ink:${ink};--cmp-paper:${paper};--cmp-accent:${accent};--cmp-muted:${muted};--cmp-danger:${danger};--cmp-safe:${safe};--cmp-display:'${display}';--cmp-body:'${body}';position:absolute;inset:0;width:${width}px;height:${height}px;overflow:hidden;background:var(--cmp-ink);color:var(--cmp-paper);font-family:var(--cmp-body);}
${selector} .comparison-surface{position:absolute;inset:0;padding:${orientation === "portrait" ? "5.5% 6%" : "5% 6%"};display:flex;flex-direction:column;gap:${orientation === "portrait" ? "3.5%" : "2.5%"};box-sizing:border-box;background:linear-gradient(140deg,var(--cmp-ink),color-mix(in srgb,var(--cmp-ink) 78%,var(--cmp-accent)));}
${selector} .comparison-grid,${selector} .comparison-split,${selector} .comparison-ranked{display:grid;grid-template-columns:${cols};gap:${orientation === "portrait" ? "3.25%" : "2.2%"};min-height:0;flex:1;align-content:center;}
${selector} .comparison-ranked{display:flex;flex-direction:${orientation === "portrait" ? "column" : "row"};gap:${orientation === "portrait" ? "1.4%" : "1.2%"};justify-content:center;}
${selector} .comparison-ranked .comparison-card{flex:1 1 0;min-width:0;}
${selector} .comparison-card{position:relative;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden;border:1px solid color-mix(in srgb,var(--cmp-paper) 28%,transparent);border-radius:${orientation === "portrait" ? "18px" : "16px"};background:color-mix(in srgb,var(--cmp-ink) 68%,var(--cmp-paper));box-shadow:0 18px 42px color-mix(in srgb,var(--cmp-ink) 45%,transparent);opacity:1;}
${selector} .comparison-card--highlight{border-color:var(--cmp-accent);box-shadow:0 0 0 2px var(--cmp-accent),0 18px 50px color-mix(in srgb,var(--cmp-accent) 22%,transparent);}
${selector} .comparison-ranked .comparison-card{flex-direction:row;align-items:center;min-height:${orientation === "portrait" ? "72px" : "178px"};padding:${orientation === "portrait" ? "10px 14px" : "12px 16px"};}
${selector} .comparison-ranked .comparison-image-frame{width:${orientation === "portrait" ? "72px" : "34%"};height:100%;flex:0 0 auto;border-radius:10px;}
${selector} .comparison-ranked .comparison-copy{padding:${orientation === "portrait" ? "0 0 0 12px" : "0 0 0 14px"};}
${selector} .comparison-image-frame{position:relative;min-height:${orientation === "portrait" ? "32%" : "38%"};overflow:hidden;background:color-mix(in srgb,var(--cmp-ink) 72%,var(--cmp-paper));}
${selector} .comparison-image{display:block;width:100%;height:100%;min-height:100%;object-fit:cover;transform-origin:center;}
${selector} .comparison-copy{padding:${orientation === "portrait" ? "12px 14px 16px" : "14px 18px 18px"};min-height:0;}
${selector} .comparison-label{font-family:var(--cmp-display);font-size:clamp(17px,2.2vw,40px);font-weight:800;line-height:1.14;letter-spacing:-.025em;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;flex-shrink:0;padding-bottom:.08em;}
${selector} .comparison-year{display:block;margin-top:5px;color:var(--cmp-accent);font-family:var(--cmp-display);font-size:clamp(34px,1.8vw,38px);font-weight:700;letter-spacing:.08em;text-transform:uppercase;}
${selector} .comparison-facts{list-style:none;margin:${orientation === "portrait" ? "10px 0 0" : "12px 0 0"};padding:0;display:grid;gap:5px;color:color-mix(in srgb,var(--cmp-paper) 78%,var(--cmp-muted));font-size:clamp(34px,1.8vw,38px);line-height:1.18;}
${selector} .comparison-facts li{position:relative;padding-left:14px;overflow-wrap:anywhere;}
${selector} .comparison-facts li::before{content:"";position:absolute;left:0;top:.48em;width:5px;height:5px;border-radius:50%;background:var(--cmp-accent);}
${selector} .comparison-divider{position:absolute;z-index:4;${orientation === "portrait" ? "left:6%;right:6%;top:50%;width:auto;height:3px;transform-origin:left center;background:linear-gradient(90deg,var(--cmp-accent),var(--cmp-paper),var(--cmp-accent));" : "top:6%;bottom:6%;left:50%;width:3px;transform-origin:center bottom;background:linear-gradient(var(--cmp-accent),var(--cmp-paper),var(--cmp-accent));"}box-shadow:0 0 18px color-mix(in srgb,var(--cmp-accent) 60%,transparent);}
${selector} .comparison-rank{display:grid;place-items:center;flex:0 0 auto;width:${orientation === "portrait" ? "42px" : "54px"};height:${orientation === "portrait" ? "42px" : "54px"};border-radius:50%;background:var(--cmp-accent);color:var(--cmp-ink);font-family:var(--cmp-display);font-size:clamp(18px,2vw,34px);font-weight:900;}
${selector} .comparison-before-after{position:absolute;inset:0;display:flex;flex-direction:column;gap:${orientation === "portrait" ? "2.5%" : "2%"};}
${selector} .comparison-before-after-stage{position:relative;flex:1;min-height:0;overflow:hidden;border-radius:${orientation === "portrait" ? "18px" : "16px"};background:var(--cmp-ink);box-shadow:0 18px 50px color-mix(in srgb,var(--cmp-ink) 44%,transparent);}
${selector} .comparison-before-after-stage .comparison-image{position:absolute;inset:0;object-fit:cover;}
${selector} .comparison-after-image{clip-path:inset(0 100% 0 0);}
${selector} .comparison-pane-header{position:absolute;z-index:7;top:14%;max-width:42%;padding:8px 14px;border-radius:6px;background:color-mix(in srgb,var(--cmp-ink) 92%,transparent);color:var(--cmp-paper);font-family:var(--cmp-display);font-size:clamp(34px,1.85vw,40px);font-weight:800;line-height:1.1;letter-spacing:.04em;text-transform:uppercase;text-shadow:0 2px 10px var(--cmp-ink);pointer-events:none;}
${selector} .comparison-pane-header--before{left:3%;}
${selector} .comparison-pane-header--after{right:3%;text-align:right;}
${selector} .comparison-wipe{position:absolute;z-index:5;top:0;bottom:0;left:0;width:4px;background:var(--cmp-accent);box-shadow:0 0 22px color-mix(in srgb,var(--cmp-accent) 70%,transparent);}
${selector} .comparison-wipe-arrow{position:absolute;z-index:6;top:50%;left:0;width:28px;height:28px;border-top:3px solid var(--cmp-accent);border-right:3px solid var(--cmp-accent);transform:translate(-50%,-50%) rotate(45deg);}
${selector} .comparison-before-after-captions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:${orientation === "portrait" ? "3%" : "2%"};flex:0 0 ${orientation === "portrait" ? "22%" : "24%"};min-height:0;}
${selector} .comparison-before-after-captions .comparison-card{min-height:0;}
${selector} .comparison-before-after-captions .comparison-image-frame{display:none;}
${selector} .comparison-before-after-captions .comparison-copy{padding:${orientation === "portrait" ? "12px" : "14px 18px"};}
${selector}[data-orientation="portrait"] .comparison-surface{padding-top:6%;padding-bottom:6%;}
${selector}[data-variant="ranked-strip"] .comparison-surface{gap:0;}
${selector}[data-variant="ranked-strip"] .comparison-copy{padding-top:0;padding-bottom:0;}
${selector} .comparison-tone-safe{border-color:var(--cmp-safe);}
${selector} .comparison-tone-danger{border-color:var(--cmp-danger);}
@media (max-width:700px){${selector} .comparison-label{font-size:clamp(15px,3.4vw,25px)}${selector} .comparison-facts{font-size:clamp(11px,2.2vw,17px)}}`;
}

function buildTimeline({ beatKey, variant, itemCount, orientation, duration, transition, transitionDurationSec, transitionEasing }) {
  const root = `.tr-comparison[data-beat="${beatKey}"]`;
  // Every duration is a fraction of the beat, so even a short diagnostic beat
  // cannot receive a tween that extends past its own render window.
  const cardEnter = Math.min(0.48, duration * 0.18);
  const fade = Math.min(0.28, duration * 0.1);
  const available = Math.max(0, duration - cardEnter - fade);
  const stagger = itemCount > 1 ? Math.min(0.14, available / (itemCount - 1)) : 0;
  const lines = [];
  for (let index = 0; index < itemCount; index += 1) {
    const offset = Math.min(available, Math.min(duration * 0.02, available) + index * stagger);
    const selector = `${root} .comparison-card[data-index="${index}"]`;
    const travel = orientation === "portrait" ? 18 : 24;
    lines.push(`tl.fromTo('${selector}', {opacity:0, y:${travel}, scale:0.97}, {opacity:1, y:0, scale:1, duration:${cardEnter.toFixed(4)}, ease:'power3.out'}, t0 + ${offset.toFixed(4)});`);
    lines.push(`tl.fromTo('${selector} .comparison-image', {scale:1.02}, {scale:1.08, duration:${Math.max(0.001, duration - offset).toFixed(4)}, ease:'none'}, t0 + ${offset.toFixed(4)});`);
  }
  if (variant === "split") {
    const dividerStart = Math.min(duration * 0.05, Math.max(0, duration - duration * 0.22));
    const dividerDuration = Math.min(0.6, Math.max(0.001, duration * 0.22));
    lines.push(`tl.fromTo('${root} .comparison-divider', {scaleY:0}, {scaleY:1, duration:${dividerDuration.toFixed(4)}, ease:'expo.out'}, t0 + ${dividerStart.toFixed(4)});`);
  }
  if (variant === "before-after") {
    const wipeDuration = transitionDurationSec;
    const wipeStart = Math.min(duration * 0.14, Math.max(0, duration - wipeDuration));
    const mode = transition === "arrow" ? "arrow" : "wipe";
    if (mode === "arrow") {
      lines.push(`tl.fromTo('${root} .comparison-after-image', {clipPath:'inset(0 100% 0 0)'}, {clipPath:'inset(0 0% 0 0)', duration:${wipeDuration.toFixed(4)}, ease:'${transitionEasing}'}, t0 + ${wipeStart.toFixed(4)});`);
      lines.push(`tl.fromTo('${root} .comparison-wipe-arrow', {x:0, opacity:0}, {x:${orientation === "portrait" ? 0 : 760}, opacity:1, duration:${wipeDuration.toFixed(4)}, ease:'${transitionEasing}'}, t0 + ${wipeStart.toFixed(4)});`);
    } else {
      lines.push(`tl.fromTo('${root} .comparison-after-image', {clipPath:'inset(0 100% 0 0)'}, {clipPath:'inset(0 0% 0 0)', duration:${wipeDuration.toFixed(4)}, ease:'${transitionEasing}'}, t0 + ${wipeStart.toFixed(4)});`);
      lines.push(`tl.fromTo('${root} .comparison-wipe', {x:0}, {x:${orientation === "portrait" ? 0 : 760}, duration:${wipeDuration.toFixed(4)}, ease:'${transitionEasing}'}, t0 + ${wipeStart.toFixed(4)});`);
    }
  }
  lines.push(`tl.to('${root}', {opacity:0, duration:${fade.toFixed(4)}, ease:'power2.in'}, t0 + ${(duration - fade).toFixed(4)});`);
  return lines.join("\n");
}

function qaText(params) {
  const result = [];
  for (const item of params.items) {
    result.push(text(item.label));
    if (Array.isArray(item.facts)) result.push(...item.facts.map(text));
    if (item.year !== undefined) result.push(text(item.year));
  }
  return [...new Set(result.filter(Boolean))];
}

function makeAssets(params, variant) {
  return params.items.map((item, index) => {
    const ref = mediaRef(item.media);
    const role = variant === "split" ? (index === 0 ? "A" : "B")
      : variant === "before-after" ? (index === 0 ? "before" : "after")
        : `item-${index}`;
    return { role, file: ref.file, sha256: ref.sha256, rightsReceipt: item.media?.rightsReceipt };
  });
}

/** Render one self-contained HyperFrames-compatible comparison fragment. */
export function render({ params, look = {}, media: _media = null, beat = {}, canvas = {} } = {}) {
  const validation = validateParams(params, { beat });
  if (!validation.valid) throw new Error(`comparison params invalid: ${validation.errors.join("; ")}`);
  const duration = fitDuration(beat);
  const width = Number(canvas.width) > 0 ? Number(canvas.width) : Number(look?.canvas?.width) || 1920;
  const height = Number(canvas.height) > 0 ? Number(canvas.height) : Number(look?.canvas?.height) || 1080;
  const orientation = orientationFor({ width, height });
  const variant = text(params.variant);
  const beatId = text(beat.id) || "beat";
  const beatKey = selectorToken(beatId, "beat");
  const highlightIndex = variant === "ranked-strip"
    ? (params.currentIndex ?? params.highlightIndex ?? 0)
    : (params.highlightIndex ?? -1);

  let body;
  if (variant === "before-after") {
    body = beforeAfterMarkup(params.items, orientation);
  } else {
    const cards = params.items.map((item, index) => itemMarkup(item, index, {
      variant,
      highlightIndex,
      orientation,
    })).join("");
    const containerClass = variant === "split" ? "comparison-split"
      : variant === "grid" ? "comparison-grid" : "comparison-ranked";
    const divider = variant === "split" ? `<span class="comparison-divider" data-role="divider" aria-hidden="true"></span>` : "";
    body = `<div class="${containerClass}">${cards}${divider}</div>`;
  }
  const html = `<div class="tr-comparison" data-treatment="comparison" data-beat="${escapeHtml(beatKey)}" data-beat-id="${escapeHtml(beatId)}" data-variant="${escapeHtml(variant)}" data-orientation="${orientation}" style="position:absolute;inset:0;width:${width}px;height:${height}px;overflow:hidden;"><div class="comparison-surface">${body}</div></div>`;
  const css = buildCss({ beatKey, orientation, variant, width, height, look });
  const timeline = buildTimeline({
    beatKey,
    variant,
    itemCount: params.items.length,
    orientation,
    duration,
    transition: text(params.transition || "wipe"),
    transitionDurationSec: params.transitionDurationSec,
    transitionEasing: params.transitionEasing,
  });
  return {
    html,
    css,
    timeline,
    assets: makeAssets(params, variant),
    qa: {
      expectText: qaText(params),
      expectElements: variant === "split"
        ? ["comparison-card", "comparison-divider"]
        : variant === "grid"
          ? ["comparison-card", "comparison-grid"]
          : variant === "before-after"
            ? ["comparison-before-image", "comparison-after-image", "comparison-wipe"]
            : ["comparison-card", "comparison-rank"],
    },
  };
}
