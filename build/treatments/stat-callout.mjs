/**
 * Deterministic information-graphic treatment for facts that deserve a beat of
 * their own.  The module deliberately has no project imports: S23 can load it
 * as a small, self-contained HyperFrames sub-composition renderer.
 */

import {brandComponentAttributes} from "./brand_components.mjs";
import { validateDataTreatmentParams } from "./data_treatment_params.mjs";

export const TREATMENT_ID = "stat-callout";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — image grading is carried by the CLI-normalized data-color-grading attribute.
const mediaGradeAttribute=(grades,id)=>{const value=grades?.[id]||"";if(value&&(!/^data-color-grading="[^"]+"$/.test(value)))throw new TypeError(`normalized media grade ${id} is malformed`);return value;};

const VARIANTS = ["number", "date", "quote", "lower-third", "countdown-rank", "verdict"];

export const PARAMS_SCHEMA = {
  type: "object",
  allOf: [{
    if: { properties: { variant: { const: "number" } }, required: ["variant"] },
    then: { required: ["value", "locale", "sourceEvidence", "claimId", "durationSec", "easing", "missingDataPolicy"], anyOf: [{ required: ["unit"] }, { required: ["currency"] }, { required: ["suffix"] }], properties: { sourceEvidence: { $ref: "../schemas/DataTreatmentParamsV1.schema.json#/$defs/source" } } },
  }],
  required: ["variant"],
  additionalProperties: true,
  properties: {
    variant: { type: "string", enum: VARIANTS },
    value: { type: "number", minimum: -1e15, maximum: 1e15 },
    prefix: { type: "string", maxLength: 32 },
    suffix: { type: "string", maxLength: 96 },
    unit: { type: "string", maxLength: 32 },
    claimId: { type: "string", maxLength: 160 },
    sourceEvidence: { type: "object" },
    durationSec: { type: "number", minimum: 0.5, maximum: 30 },
    easing: { type: "string" },
    missingDataPolicy: { type: "string", enum: ["error"] },
    secondaryValue: { type: "number", minimum: -1e15, maximum: 1e15 },
    secondaryUnit: { type: "string", maxLength: 32 },
    locale: { type: "string", maxLength: 32 },
    decimals: { type: "number", minimum: 0, maximum: 6 },
    minimumFractionDigits: { type: "number", minimum: 0, maximum: 6 },
    maximumFractionDigits: { type: "number", minimum: 0, maximum: 6 },
    useGrouping: { type: "boolean" },
    currency: { type: "string", maxLength: 8 },
    numberLocale: { type: "string", maxLength: 32 },
    date: { type: "string", maxLength: 64 },
    dateText: { type: "string", maxLength: 128 },
    year: { type: "number", integer: true, minimum: 1, maximum: 9999 },
    month: { type: "number", integer: true, minimum: 1, maximum: 12 },
    day: { type: "number", integer: true, minimum: 1, maximum: 31 },
    text: { type: "string", maxLength: 1200 },
    quote: { type: "string", maxLength: 1200 },
    quoteText: { type: "string", maxLength: 1200 },
    attribution: { type: "string", maxLength: 240 },
    author: { type: "string", maxLength: 240 },
    name: { type: "string", maxLength: 160 },
    entityId: { type: "string", maxLength: 160 },
    startWordId: { type: "string", maxLength: 32 },
    endWordId: { type: "string", maxLength: 32 },
    wordStartMs: { type: "number", minimum: 0 },
    wordEndMs: { type: "number", minimum: 1 },
    title: { type: "string", maxLength: 240 },
    itemTitle: { type: "string", maxLength: 240 },
    label: { type: "string", maxLength: 240 },
    source: { type: "string", maxLength: 240 },
    sourceLabel: { type: "string", maxLength: 240 },
    rank: { type: "number", integer: true, minimum: 1, maximum: 999 },
    tone: { type: "string", enum: ["safe", "positive", "danger", "negative", "warning", "caution", "neutral", "signal"] },
    asset: { type: "object" },
    backgroundAsset: { type: "object" },
  },
};

const FALLBACK = {
  ink: "#0E1626",
  paper: "#FFFFFF",
  signal: "#FFC53D",
  muted: "#5B6472",
  danger: "#A13036",
  safe: "#227A50",
};

const text = (value) => (typeof value === "string" ? value : "");
const nonEmpty = (value) => text(value).trim().length > 0;
const finite = (value) => typeof value === "number" && Number.isFinite(value);

function htmlEscape(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function cssValue(value, fallback) {
  const candidate = String(value ?? "").replace(/[;{}<>`]/g, "").trim();
  return candidate || fallback;
}

function cssFont(value, fallback) {
  return cssValue(value, fallback).replaceAll("\"", "'");
}

function finiteInteger(value) {
  return finite(value) && Number.isInteger(value);
}

function variantErrors(params) {
  const errors = [];
  const variant = text(params?.variant).trim().toLowerCase();
  if (!VARIANTS.includes(variant)) {
    errors.push(`variant must be one of: ${VARIANTS.join(", ")}`);
    return errors;
  }
  if (variant === "number") {
    if (!finite(params.value)) errors.push("number variant requires a finite numeric value");
    if ((params.secondaryValue === undefined) !== (params.secondaryUnit === undefined)) errors.push("secondaryValue and secondaryUnit must be supplied together");
    if (params.decimals !== undefined && (!finiteInteger(params.decimals) || params.decimals < 0 || params.decimals > 6)) errors.push("decimals must be an integer from 0 to 6");
    for (const key of ["minimumFractionDigits", "maximumFractionDigits"]) {
      if (params[key] !== undefined && (!finiteInteger(params[key]) || params[key] < 0 || params[key] > 6)) errors.push(`${key} must be an integer from 0 to 6`);
    }
    if (params.minimumFractionDigits !== undefined && params.maximumFractionDigits !== undefined && params.minimumFractionDigits > params.maximumFractionDigits) errors.push("minimumFractionDigits cannot exceed maximumFractionDigits");
  } else if (variant === "date") {
    if (!nonEmpty(params.date) && !nonEmpty(params.dateText) && !(finiteInteger(params.year) && finiteInteger(params.month) && finiteInteger(params.day))) errors.push("date variant requires date, dateText, or year/month/day");
    if (params.dateText !== undefined && typeof params.dateText !== "string") errors.push("dateText must be a string");
  } else if (variant === "quote") {
    if (!nonEmpty(params.text) && !nonEmpty(params.quote) && !nonEmpty(params.quoteText)) errors.push("quote variant requires verbatim text");
    if (!nonEmpty(params.attribution) && !nonEmpty(params.author)) errors.push("quote variant requires attribution");
  } else if (variant === "lower-third") {
    const hasLabel = nonEmpty(params.label) || nonEmpty(params.source) || nonEmpty(params.sourceLabel);
    const hasName = nonEmpty(params.name);
    if (!hasLabel && !hasName) errors.push("lower-third variant requires label/source or name");
    if (hasName && params.title !== undefined && !nonEmpty(params.title)) errors.push("title must be non-empty when supplied");
    if (!nonEmpty(params.entityId)) errors.push("lower-third variant requires entityId");
    if (!nonEmpty(params.startWordId) || !nonEmpty(params.endWordId)) errors.push("lower-third variant requires aligned startWordId/endWordId");
    if (!finite(params.wordStartMs) || !finite(params.wordEndMs) || params.wordEndMs - params.wordStartMs < 1000) errors.push("lower-third variant requires at least 1000ms of readable word duration");
  } else if (variant === "countdown-rank") {
    if (!finiteInteger(params.rank) || params.rank < 1 || params.rank > 999) errors.push("countdown-rank requires an integer rank from 1 to 999");
    if (!nonEmpty(params.title) && !nonEmpty(params.itemTitle)) errors.push("countdown-rank requires item title");
  } else if (variant === "verdict") {
    if (!nonEmpty(params.label)) errors.push("verdict variant requires label");
    if (!nonEmpty(params.tone)) errors.push("verdict variant requires tone");
    else if (!["safe", "positive", "danger", "negative", "warning", "caution", "neutral", "signal"].includes(params.tone.toLowerCase())) errors.push("verdict tone is not supported");
  }
  return errors;
}

export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  errors.push(...variantErrors(params));
  if (params.variant === "number") {
    const linked = {
      ...params,
      source: params.sourceEvidence,
      durationSec: params.durationSec,
      locale: params.locale,
      numberFormat: {
        style: params.currency ? "currency" : "decimal",
        ...(params.currency ? { currency: String(params.currency).toUpperCase() } : {}),
        ...(params.decimals !== undefined ? { minimumFractionDigits: params.decimals, maximumFractionDigits: params.decimals } : {}),
        ...(params.minimumFractionDigits !== undefined ? { minimumFractionDigits: params.minimumFractionDigits } : {}),
        ...(params.maximumFractionDigits !== undefined ? { maximumFractionDigits: params.maximumFractionDigits } : {}),
        useGrouping: params.useGrouping !== false,
      },
      easing: params.easing,
      missingDataPolicy: params.missingDataPolicy,
    };
    errors.push(...validateDataTreatmentParams("stat-callout", linked, { requireTiming: false }).errors);
    if (!Number.isFinite(params.durationSec) || params.durationSec < 0.5 || params.durationSec > 30) errors.push("durationSec must be between 0.5 and 30 seconds");
    if (!params.easing) errors.push("easing is required for a numeric callout");
  }
  for (const [key, rule] of Object.entries(PARAMS_SCHEMA.properties)) {
    if (!(key in params) || params[key] === null || params[key] === undefined) continue;
    const value = params[key];
    if (rule.type === "string" && typeof value !== "string") errors.push(`${key} must be a string`);
    if (rule.type === "number" && !finite(value)) errors.push(`${key} must be a finite number`);
    if (rule.type === "number" && finite(value) && rule.integer && !Number.isInteger(value)) errors.push(`${key} must be an integer`);
    if (rule.minimum !== undefined && finite(value) && value < rule.minimum) errors.push(`${key} must be at least ${rule.minimum}`);
    if (rule.maximum !== undefined && finite(value) && value > rule.maximum) errors.push(`${key} must be at most ${rule.maximum}`);
    if (key === "currency" && typeof value === "string" && value.trim() && !/^[A-Za-z]{3}$/.test(value.trim())) errors.push("currency must be a three-letter ISO code");
    if (rule.type === "boolean" && typeof value !== "boolean") errors.push(`${key} must be a boolean`);
    if (rule.type === "object" && (!value || typeof value !== "object" || Array.isArray(value))) errors.push(`${key} must be an object`);
    if (typeof value === "string" && rule.maxLength && value.length > rule.maxLength) errors.push(`${key} exceeds ${rule.maxLength} characters`);
    if (rule.enum && typeof value === "string" && !rule.enum.includes(value.toLowerCase())) errors.push(`${key} must be one of: ${rule.enum.join(", ")}`);
  }
  return { valid: errors.length === 0, errors };
}

function safeLocale(value, fallback = "en-US") {
  const requested = nonEmpty(value) ? String(value).trim() : fallback;
  try { new Intl.NumberFormat(requested).format(1); return requested; } catch { return fallback; }
}

function numberFormatOptions(params) {
  const options = { useGrouping: params.useGrouping !== false };
  const decimals = params.decimals;
  if (decimals !== undefined) options.minimumFractionDigits = decimals, options.maximumFractionDigits = decimals;
  else {
    if (params.minimumFractionDigits !== undefined) options.minimumFractionDigits = params.minimumFractionDigits;
    if (params.maximumFractionDigits !== undefined) options.maximumFractionDigits = params.maximumFractionDigits;
  }
  if (/^[A-Za-z]{3}$/.test(text(params.currency).trim())) {
    options.style = "currency";
    options.currency = params.currency.toUpperCase();
  }
  return options;
}

function formatNumber(params, fallbackLocale) {
  const locale = safeLocale(params.locale || params.numberLocale, fallbackLocale);
  try { return new Intl.NumberFormat(locale, numberFormatOptions(params)).format(params.value); }
  catch { return new Intl.NumberFormat("en-US", numberFormatOptions({ ...params, currency: undefined })).format(params.value); }
}

function dateValue(params, fallbackLocale) {
  if (nonEmpty(params.dateText)) return params.dateText;
  let date;
  if (finiteInteger(params.year) && finiteInteger(params.month) && finiteInteger(params.day)) date = new Date(Date.UTC(params.year, params.month - 1, params.day));
  else {
    const candidate = String(params.date || "");
    date = /^\d{4}-\d{2}-\d{2}$/.test(candidate) ? new Date(`${candidate}T00:00:00Z`) : new Date(candidate);
  }
  if (Number.isNaN(date.getTime())) return String(params.date || "");
  const locale = safeLocale(params.locale, fallbackLocale);
  try {
    return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date).toUpperCase();
  } catch {
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date).toUpperCase();
  }
}

function resolvedMedia(media, params) {
  const candidate = media || params?.backgroundAsset || params?.asset || null;
  if (typeof candidate === "string" && candidate.trim()) return { file: candidate.trim() };
  if (!candidate || typeof candidate !== "object") return null;
  const file = candidate.file || candidate.path || candidate.src || candidate.url;
  if (!nonEmpty(file)) return null;
  return { file: String(file), sha256: candidate.sha256 || candidate.fileSha256 || undefined };
}

function paletteLook(look = {}) {
  const palette = look?.palette && typeof look.palette === "object" ? look.palette : {};
  const typography = look?.typography && typeof look.typography === "object" ? look.typography : {};
  return {
    ink: cssValue(palette.ink, FALLBACK.ink),
    paper: cssValue(palette.paper || palette.background, FALLBACK.paper),
    signal: cssValue(palette.signal || palette.accent, FALLBACK.signal),
    muted: cssValue(palette.muted, FALLBACK.muted),
    danger: cssValue(palette.danger || palette.red, FALLBACK.danger),
    safe: cssValue(palette.safe || palette.green, FALLBACK.safe),
    display: cssFont(typography.display, "Arial, sans-serif"),
    body: cssFont(typography.body || typography.display, "Arial, sans-serif"),
    texture: cssValue(look?.textureOverlay, "paper-grain"),
  };
}

function contentFor(params, fallbackLocale) {
  const variant = String(params.variant).trim().toLowerCase();
  if (variant === "number") {
    const formatted = formatNumber(params, fallbackLocale);
    const prefix = text(params.prefix);
    const suffix = `${text(params.unit)}${text(params.suffix)}`;
    const secondary = finite(params.secondaryValue) && text(params.secondaryUnit)
      ? `${formatNumber({...params, value: params.secondaryValue, unit: "", suffix: ""}, fallbackLocale)} ${text(params.secondaryUnit)}`
      : undefined;
    return { main: `${prefix}${formatted}${suffix}`, secondary, final: `${prefix}${formatted}${suffix}${secondary ? ` (${secondary})` : ""}`, kind: "number" };
  }
  if (variant === "date") return { main: dateValue(params, fallbackLocale), final: dateValue(params, fallbackLocale), kind: "date" };
  if (variant === "quote") { const quote = params.text || params.quote || params.quoteText; return { main: quote, secondary: params.attribution || params.author, final: quote, kind: "quote" }; }
  if (variant === "lower-third") { const label = params.name || params.label || params.source || params.sourceLabel; return { main: label, secondary: params.name ? params.title : undefined, final: label, kind: "lower-third" }; }
  if (variant === "countdown-rank") return { main: `#${params.rank}`, secondary: params.title || params.itemTitle, final: `#${params.rank}`, kind: "countdown-rank" };
  return { main: params.label, final: params.label, kind: "verdict" };
}

function semanticTone(params, look) {
  const tone = String(params.tone || "neutral").trim().toLowerCase();
  if (["safe", "positive"].includes(tone)) return look.safe;
  if (["danger", "negative"].includes(tone)) return look.danger;
  if (["warning", "caution", "signal"].includes(tone)) return look.signal;
  return look.muted;
}

function beatDuration(beat) {
  const duration = Number(beat?.durationSec);
  return Number.isFinite(duration) && duration > 0 ? duration : 1;
}

function jsString(value) { return JSON.stringify(String(value ?? "")); }

function cssSelectorValue(value) {
  return cssValue(value, "beat").replace(/[^a-zA-Z0-9_-]/g, (character) => `\\${character.codePointAt(0).toString(16)} `);
}

function timelineFor({ kind, beatId, duration, finalText, numberLocale, numberOptions, numberEasing = "power3.out", numberPrefix = "", numberSuffix = "" }) {
  const d = Math.max(0.05, duration);
  const intro = Math.min(0.48, d * 0.24);
  const settle = Math.min(0.62, d * 0.28);
  const revealStart = Math.min(d * 0.18, Math.max(0, d - settle));
  const finalAt = Math.max(0, d - 0.02);
  const selector = `.tr-stat-callout`;
  const base = `const trRoots=Array.from(document.querySelectorAll(${jsString(selector)}));const trRoot=trRoots.find((node)=>node.dataset.beat===${jsString(beatId)});if(trRoot){const trSurface=trRoot.querySelector('[data-role="surface"]');const trContent=trRoot.querySelector('[data-role="content"]');const trAccent=trRoot.querySelector('[data-role="accent"]');`;
  const entrance = `tl.fromTo(trSurface,{opacity:0},{opacity:1,duration:${intro.toFixed(4)},ease:"power3.out"},t0);tl.fromTo(trContent,{opacity:0,y:32,scale:0.96},{opacity:1,y:0,scale:1,duration:${settle.toFixed(4)},ease:"expo.out"},t0+${revealStart.toFixed(4)});tl.fromTo(trAccent,{scaleX:0,transformOrigin:"left center"},{scaleX:1,duration:${Math.min(0.4, d * 0.2).toFixed(4)},ease:"power3.out"},t0+${Math.min(d * 0.12, Math.max(0, d - 0.4)).toFixed(4)});`;
  if (kind === "number") {
    return `${base}${entrance}const trCounter=trRoot.querySelector('[data-role="counter"]');const trState={value:0};const trTarget=Number(trCounter?.dataset?.target||0);const trFinal=${jsString(finalText)};const trNumberFormat=new Intl.NumberFormat(${jsString(numberLocale||"en-US")},${JSON.stringify(numberOptions||{})});const trPrefix=${jsString(numberPrefix)};const trSuffix=${jsString(numberSuffix)};tl.set(trCounter,{textContent:trPrefix+trNumberFormat.format(0)+trSuffix},t0);tl.to(trState,{value:trTarget,duration:${Math.min(0.88, d * 0.58).toFixed(4)},ease:${JSON.stringify(numberEasing)},onUpdate:()=>{if(trCounter){trCounter.textContent=trPrefix+trNumberFormat.format(trState.value)+trSuffix;}},onComplete:()=>{if(trCounter)trCounter.textContent=trFinal;}},t0+${Math.min(d * 0.12, Math.max(0, d - 0.88)).toFixed(4)});tl.call(()=>{if(trCounter)trCounter.textContent=trFinal;},[],t0+${finalAt.toFixed(4)});}`;
  }
  if (kind === "date") {
    return `${base}${entrance}const trDate=trRoot.querySelector('[data-role="date"]');const trText=${jsString(finalText)};const trState={count:0};tl.to(trState,{count:trText.length,duration:${Math.min(0.82, d * 0.58).toFixed(4)},ease:"none",onUpdate:()=>{if(trDate)trDate.textContent=trText.slice(0,Math.floor(trState.count));},onComplete:()=>{if(trDate)trDate.textContent=trText;}},t0+${Math.min(d * 0.1, Math.max(0, d - 0.82)).toFixed(4)});tl.call(()=>{if(trDate)trDate.textContent=trText;},[],t0+${finalAt.toFixed(4)});}`;
  }
  return `${base}${entrance}tl.call(()=>{},[],t0+${finalAt.toFixed(4)});}`;
}

export function render({ params, look = {}, media = null, beat = {}, canvas = {}, context = {} } = {}) {
  const checked = validateParams(params);
  if (!checked.valid) throw new Error(`stat-callout: invalid params: ${checked.errors.join("; ")}`);
  const resolvedCanvas = { width: Number(canvas.width) > 0 ? Number(canvas.width) : Number(look?.canvas?.width) || 1920, height: Number(canvas.height) > 0 ? Number(canvas.height) : Number(look?.canvas?.height) || 1080 };
  const colors = paletteLook(look);
  const fallbackLocale = look?.locale || look?.channelLocale || look?.languageLocale || "en-US";
  const content = contentFor(params, fallbackLocale);
  const asset = resolvedMedia(media, params);
  const beatId = text(beat.id) || "beat";
  const duration = Number(params.durationSec) || beatDuration(beat);
  const toneColor = content.kind === "verdict" ? semanticTone(params, colors) : colors.signal;
  const mainText = content.main;
  const secondaryText = content.secondary;
  const mainRole = content.kind === "number" ? "counter" : content.kind === "date" ? "date" : "main";
  const mediaMarkup = asset
    ? `<img data-role="background" class="tr-stat-callout__media" ${mediaGradeAttribute(context.mediaTreatmentGrades,"stat-callout:media")} src="${htmlEscape(asset.file)}" alt="" />`
    : `<div data-role="background" class="tr-stat-callout__paper" data-texture="${htmlEscape(colors.texture)}"></div>`;
  const secondaryMarkup = secondaryText !== undefined && secondaryText !== null && text(secondaryText) !== ""
    ? `<div data-role="secondary">${htmlEscape(secondaryText)}</div>`
    : "";
  const targetAttr = content.kind === "number" ? ` data-target="${htmlEscape(params.value)}"` : "";
  const evidenceMarkup = content.kind === "number" || content.kind === "date"
    ? `<span data-role="evidence-text" aria-hidden="true" style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;">${htmlEscape(content.final)}</span>`
    : "";
  const mainMarkup = `<div data-role="${mainRole}"${targetAttr} data-final-text="${htmlEscape(content.final)}">${htmlEscape(mainText)}</div>${evidenceMarkup}`;
  const variantClass = `tr-stat-callout--${htmlEscape(content.kind)}`;
  const brandAttrs = content.kind === "lower-third" ? brandComponentAttributes("lower-third") : "";
  const lowerThirdAttrs = content.kind === "lower-third" ? ` data-entity-id="${htmlEscape(params.entityId)}" data-start-word-id="${htmlEscape(params.startWordId)}" data-end-word-id="${htmlEscape(params.endWordId)}" data-word-start-ms="${params.wordStartMs}" data-word-end-ms="${params.wordEndMs}"` : "";
  const html = `<div class="tr-stat-callout ${variantClass}" data-treatment="${TREATMENT_ID}" data-beat="${htmlEscape(beatId)}" data-variant="${htmlEscape(content.kind)}"${lowerThirdAttrs} ${brandAttrs} style="width:${resolvedCanvas.width}px;height:${resolvedCanvas.height}px;"><div data-role="surface" class="tr-stat-callout__surface">${mediaMarkup}<div class="tr-stat-callout__dim"></div><div data-role="accent" class="tr-stat-callout__accent"></div><div data-role="content" class="tr-stat-callout__content">${mainMarkup}${secondaryMarkup}</div></div></div>`;
  const beatSelector = cssSelectorValue(beatId);
  const css = `.tr-stat-callout[data-beat="${beatSelector}"]{position:absolute;inset:0;overflow:hidden;font-family:"${colors.body}";color:${colors.paper};isolation:isolate}.tr-stat-callout[data-beat="${beatSelector}"] .tr-stat-callout__surface{position:absolute;inset:0;overflow:hidden;background:${colors.ink}}.tr-stat-callout[data-beat="${beatSelector}"] [data-role="background"]{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.tr-stat-callout[data-beat="${beatSelector}"] .tr-stat-callout__media{transform:scale(1.03)}.tr-stat-callout[data-beat="${beatSelector}"] .tr-stat-callout__paper{position:absolute;inset:0;background:${colors.ink};background-image:radial-gradient(circle at 16% 12%,${colors.signal}22,transparent 36%),radial-gradient(circle at 86% 86%,${colors.paper}12,transparent 42%)}.tr-stat-callout[data-beat="${beatSelector}"] .tr-stat-callout__dim{position:absolute;inset:0;background:${colors.ink};opacity:${asset ? ".58" : ".12"}}.tr-stat-callout[data-beat="${beatSelector}"] .tr-stat-callout__accent{position:absolute;left:9%;top:18%;width:22%;height:10px;background:${toneColor};transform-origin:left center;border-radius:999px;box-shadow:0 0 28px ${toneColor}55}.tr-stat-callout[data-beat="${beatSelector}"] .tr-stat-callout__content{position:absolute;left:11%;right:11%;top:25%;display:flex;flex-direction:column;align-items:flex-start;gap:20px;transform-origin:left center;text-shadow:0 4px 24px ${colors.ink}99}.tr-stat-callout[data-beat="${beatSelector}"] [data-role="counter"],.tr-stat-callout[data-beat="${beatSelector}"] [data-role="date"],.tr-stat-callout[data-beat="${beatSelector}"] [data-role="main"]{font-family:"${colors.display}";font-weight:850;letter-spacing:-.045em;line-height:.96;font-size:clamp(72px,10vw,184px);color:${colors.paper};max-width:92%;overflow-wrap:anywhere}.tr-stat-callout[data-beat="${beatSelector}"] [data-role="secondary"]{font-family:"${colors.body}";font-size:clamp(24px,2.25vw,44px);font-weight:600;line-height:1.2;letter-spacing:.01em;color:${colors.paper};max-width:78%}.tr-stat-callout--quote[data-beat="${beatSelector}"] .tr-stat-callout__content{top:22%;max-width:74%;gap:28px}.tr-stat-callout--quote[data-beat="${beatSelector}"] [data-role="main"]{font-size:clamp(42px,5vw,94px);font-weight:700;line-height:1.08;letter-spacing:-.025em}.tr-stat-callout--lower-third[data-beat="${beatSelector}"] .tr-stat-callout__content{top:auto;bottom:13%;left:8%;right:8%;gap:8px;padding:24px 32px;background:${colors.ink}e8;border-left:8px solid ${toneColor}}.tr-stat-callout--lower-third[data-beat="${beatSelector}"] [data-role="main"]{font-size:clamp(36px,4vw,76px);letter-spacing:-.02em}.tr-stat-callout--lower-third[data-beat="${beatSelector}"] [data-role="secondary"]{font-size:clamp(22px,2vw,38px);color:${colors.muted}}.tr-stat-callout--countdown-rank[data-beat="${beatSelector}"] .tr-stat-callout__content{top:28%;left:12%;gap:24px}.tr-stat-callout--countdown-rank[data-beat="${beatSelector}"] [data-role="main"]{color:${toneColor};font-size:clamp(88px,12vw,220px)}.tr-stat-callout--countdown-rank[data-beat="${beatSelector}"] [data-role="secondary"]{font-size:clamp(30px,3.1vw,62px);font-weight:750}.tr-stat-callout--verdict[data-beat="${beatSelector}"] .tr-stat-callout__content{top:32%;left:12%;gap:0}.tr-stat-callout--verdict[data-beat="${beatSelector}"] [data-role="main"]{display:inline-flex;align-items:center;padding:24px 42px;border:8px solid ${toneColor};border-radius:18px;color:${toneColor};font-size:clamp(58px,7vw,132px);letter-spacing:.02em;line-height:1}`;
  const assets = asset ? [{ role: "background", file: asset.file, ...(asset.sha256 ? { sha256: asset.sha256 } : {}) }] : [];
  const timeline = timelineFor({ kind: content.kind, beatId, duration, finalText: content.final, numberLocale: content.kind === "number" ? safeLocale(params.locale || params.numberLocale, fallbackLocale) : undefined, numberOptions: content.kind === "number" ? numberFormatOptions(params) : undefined, numberEasing: params.easing || "power3.out", numberPrefix: content.kind === "number" ? text(params.prefix) : "", numberSuffix: content.kind === "number" ? `${text(params.unit)}${text(params.suffix)}` : "" });
  const expectText = [content.final];
  if (secondaryText !== undefined && secondaryText !== null && text(secondaryText) !== "") expectText.push(String(secondaryText));
  return { html, css, timeline, assets, qa: { expectText, expectElements: [`.tr-stat-callout[data-beat="${cssValue(beatId, "beat")}"]`, `[data-role="${mainRole}"]`, "[data-role=\"accent\"]"] } };
}
