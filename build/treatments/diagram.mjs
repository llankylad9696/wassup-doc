/**
 * Deterministic information-diagram treatment.
 *
 * The module deliberately emits an SVG fragment rather than a complete
 * composition.  The dispatcher places the returned fragment in its timed
 * HyperFrames host and supplies the already paused GSAP timeline.
 */

export const TREATMENT_ID = "diagram";

export const PARAMS_SCHEMA = {
  type: "object",
  required: ["variant"],
  properties: {
    variant: { type: "string", enum: ["depth-scale", "scale-ladder", "size-compare", "timeline", "cross-section"] },
    title: { type: "string", maxLength: 180 },
    anchorId: { type: "string", maxLength: 120 },
    damHeight: { type: "object" },
    waterLevel: { type: "object" },
    items: { type: "array", minItems: 1, maxItems: 48 },
    zones: { type: "array", minItems: 1, maxItems: 32 },
    markers: { type: "array", maxItems: 48 },
    events: { type: "array", minItems: 1, maxItems: 48 },
    scale: { type: "string", enum: ["linear", "log"] },
    unit: { type: "string", maxLength: 32 },
    baseUnit: { type: "string", maxLength: 32 },
    reference: { type: "object" },
  },
  additionalProperties: true,
};

const FALLBACK = {
  ink: "#F4F1EA",
  muted: "#AAB4BE",
  accent: "#62D6E8",
  accent2: "#FFB86B",
  panel: "#152331",
  panel2: "#203647",
  line: "#577084",
};

const UNIT_TO_METRES = new Map([
  ["nm", 1e-9], ["nanometre", 1e-9], ["nanometer", 1e-9],
  ["um", 1e-6], ["μm", 1e-6], ["micrometre", 1e-6], ["micrometer", 1e-6],
  ["mm", 1e-3], ["millimetre", 1e-3], ["millimeter", 1e-3],
  ["cm", 1e-2], ["centimetre", 1e-2], ["centimeter", 1e-2],
  ["m", 1], ["metre", 1], ["meter", 1],
  ["km", 1e3], ["kilometre", 1e3], ["kilometer", 1e3],
  ["in", 0.0254], ["inch", 0.0254], ["inches", 0.0254],
  ["ft", 0.3048], ["foot", 0.3048], ["feet", 0.3048],
  ["yd", 0.9144], ["yard", 0.9144], ["yards", 0.9144],
  ["mi", 1609.344], ["mile", 1609.344], ["miles", 1609.344],
]);

const text = (value) => String(value ?? "").trim();
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const esc = (value) => text(value)
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#39;");
const cssToken = (value, fallback) => {
  const candidate = text(value);
  return /^[a-zA-Z0-9#(),.%\s+\-/]+$/.test(candidate) ? candidate : fallback;
};
const cssAttr = (value) => text(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"');
const slug = (value) => text(value).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "beat";
const fmt = (value) => finite(value) ? new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value) : text(value);
const fmtWithUnit = (value, unit) => `${fmt(value)}${text(unit) ? ` ${text(unit)}` : ""}`;
const readNumber = (row, ...keys) => {
  for (const key of keys) if (finite(row?.[key])) return Number(row[key]);
  return null;
};
const readLabel = (row, fallback = "") => text(row?.label ?? row?.name ?? row?.title ?? fallback);
const paletteValue = (palette, keys, fallback) => {
  for (const key of keys) {
    const value = palette?.[key];
    if (typeof value === "string" && value.trim()) return cssToken(value, fallback);
  }
  return fallback;
};
const colorsFor = (look = {}) => {
  const p = look?.palette || {};
  const list = Array.isArray(p.chart) ? p.chart.filter((v) => typeof v === "string" && v.trim()) : [];
  return [
    ...list.map((v) => cssToken(v, FALLBACK.accent)),
    paletteValue(p, ["accent", "primary", "highlight", "brand"], FALLBACK.accent),
    paletteValue(p, ["secondary", "warm", "gold"], FALLBACK.accent2),
    paletteValue(p, ["tertiary", "cool", "blue"], "#8DA9FF"),
    paletteValue(p, ["quaternary", "green"], "#8ED1A8"),
  ];
};
const theme = (look = {}) => {
  const p = look?.palette || {};
  const typography = look?.typography || {};
  return {
    ink: paletteValue(p, ["text", "foreground", "ink", "light"], FALLBACK.ink),
    muted: paletteValue(p, ["muted", "secondaryText", "textMuted"], FALLBACK.muted),
    accent: paletteValue(p, ["accent", "primary", "highlight", "brand"], FALLBACK.accent),
    accent2: paletteValue(p, ["secondary", "warm", "gold"], FALLBACK.accent2),
    panel: paletteValue(p, ["surface", "background", "deep", "navy"], FALLBACK.panel),
    panel2: paletteValue(p, ["surfaceAlt", "panel", "card"], FALLBACK.panel2),
    line: paletteValue(p, ["line", "border", "muted"], FALLBACK.line),
    displayFont: cssToken(typography.display || typography.heading || typography.fontFamily, "Arial, sans-serif"),
    bodyFont: cssToken(typography.body || typography.fontFamily, "Arial, sans-serif"),
  };
};

function unitKey(value) {
  return text(value).toLowerCase().replace(/[²³]/g, "").replace(/\s+/g, "");
}

function conversionFactor(from, to) {
  const a = UNIT_TO_METRES.get(unitKey(from));
  const b = UNIT_TO_METRES.get(unitKey(to));
  return a && b ? a / b : null;
}

function validateArrayRows(rows, label, { requireLabel = true, requireValue = true } = {}) {
  const errors = [];
  if (!Array.isArray(rows) || rows.length < 1) {
    errors.push(`${label} must be a non-empty array`);
    return errors;
  }
  if (rows.length > 48) errors.push(`${label} must contain at most 48 rows`);
  rows.forEach((row, index) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      errors.push(`${label}[${index}] must be an object`);
      return;
    }
    if (requireLabel && !readLabel(row)) errors.push(`${label}[${index}].label is required`);
    if (requireValue && !finite(readNumber(row, "value", "size", "depth", "year", "date"))) {
      errors.push(`${label}[${index}] requires a finite numeric value`);
    }
  });
  return errors;
}

export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  const variant = text(params.variant);
  if (!PARAMS_SCHEMA.properties.variant.enum.includes(variant)) {
    errors.push(`variant must be one of ${PARAMS_SCHEMA.properties.variant.enum.join(", ")}`);
    return { valid: false, errors };
  }
  if (variant === "scale-ladder") {
    const rows = params.items;
    errors.push(...validateArrayRows(rows, "items"));
    const mode = text(params.scale || "linear");
    if (!["linear", "log"].includes(mode)) errors.push("scale must be linear or log");
    if (mode === "log" && Array.isArray(rows) && rows.some((row) => !(readNumber(row, "value") > 0))) errors.push("log scale values must be greater than zero");
  } else if (variant === "depth-scale") {
    const zones = params.zones || params.items;
    if (!Array.isArray(zones) || zones.length < 1) errors.push("zones must be a non-empty array");
    else zones.forEach((zone, index) => {
      const start = readNumber(zone, "depthStart", "start", "from");
      const end = readNumber(zone, "depthEnd", "end", "to");
      if (!readLabel(zone)) errors.push(`zones[${index}].label is required`);
      if (!finite(start) || !finite(end) || end < start) errors.push(`zones[${index}] requires depthStart <= depthEnd`);
    });
    if (params.markers !== undefined && !Array.isArray(params.markers)) errors.push("markers must be an array");
    (params.markers || []).forEach((marker, index) => {
      if (!readLabel(marker)) errors.push(`markers[${index}].label is required`);
      if (!finite(readNumber(marker, "depth", "value"))) errors.push(`markers[${index}] requires a numeric depth`);
    });
  } else if (variant === "size-compare") {
    const rows = params.items;
    if (!Array.isArray(rows) || rows.length < 1) errors.push("items must be a non-empty array");
    else rows.forEach((row, index) => {
      if (!readLabel(row)) errors.push(`items[${index}].label is required`);
      const value = readNumber(row, "size", "value");
      if (!(value > 0)) errors.push(`items[${index}].size must be greater than zero`);
      if (!UNIT_TO_METRES.has(unitKey(row.unit || params.baseUnit))) errors.push(`items[${index}].unit is unsupported or missing`);
    });
    if (params.reference !== undefined) {
      const ref = params.reference;
      if (!readLabel(ref, "reference")) errors.push("reference.label is required");
      if (!(readNumber(ref, "size", "value") > 0)) errors.push("reference.size must be greater than zero");
      if (!UNIT_TO_METRES.has(unitKey(ref.unit || params.baseUnit))) errors.push("reference.unit is unsupported or missing");
    }
  } else if (variant === "timeline") {
    const rows = params.events || params.items;
    if (!Array.isArray(rows) || rows.length < 1) errors.push("events must be a non-empty array");
    else rows.forEach((row, index) => {
      if (!readLabel(row)) errors.push(`events[${index}].label is required`);
      if (!finite(readNumber(row, "year", "date", "value"))) errors.push(`events[${index}].year must be numeric`);
    });
  } else if (variant === "cross-section") {
    if (!text(params.anchorId) || text(params.anchorId).length > 120) errors.push("anchorId is required and must be at most 120 characters");
    for (const key of ["damHeight", "waterLevel"]) {
      const row = params[key];
      if (!row || typeof row !== "object" || Array.isArray(row)) { errors.push(`${key} must be an evidence-bound measurement object`); continue; }
      if (!(readNumber(row, "value") > 0)) errors.push(`${key}.value must be greater than zero`);
      if (!UNIT_TO_METRES.has(unitKey(row.unit))) errors.push(`${key}.unit must be a supported measurement unit`);
      if (text(row.source).length < 3) errors.push(`${key}.source must identify the evidence source`);
    }
    const height = params.damHeight, level = params.waterLevel;
    if (height && level && finite(readNumber(height, "value")) && finite(readNumber(level, "value")) && UNIT_TO_METRES.has(unitKey(height.unit)) && UNIT_TO_METRES.has(unitKey(level.unit))) {
      const levelAtHeightUnit = Number(level.value) * conversionFactor(level.unit, height.unit);
      if (levelAtHeightUnit > Number(height.value)) errors.push("waterLevel cannot exceed damHeight");
    }
  }
  return { valid: errors.length === 0, errors };
}

function baseCss(selector, colors) {
  return `${selector}{position:absolute;inset:0;width:100%;height:100%;overflow:hidden;background:${colors.panel};color:${colors.ink};font-family:${colors.bodyFont};}\n` +
    `${selector} svg{display:block;width:100%;height:100%;}\n` +
    `${selector} .diagram-title{font-family:${colors.displayFont};font-size:clamp(24px,3.2vw,58px);font-weight:800;letter-spacing:.015em;fill:${colors.ink};}\n` +
    `${selector} .diagram-label{font-size:clamp(36px,1.95vw,44px);font-weight:650;fill:${colors.ink};}\n` +
    `${selector} .diagram-muted{font-size:clamp(34px,1.8vw,40px);fill:${colors.muted};}\n` +
    `${selector} .diagram-value{font-family:${colors.displayFont};font-size:clamp(34px,1.85vw,42px);font-weight:750;fill:${colors.ink};}\n` +
    `${selector} .diagram-axis{stroke:${colors.line};stroke-width:3;vector-effect:non-scaling-stroke;}\n` +
    `${selector} .diagram-grid{stroke:${colors.line};stroke-width:1;opacity:.55;vector-effect:non-scaling-stroke;}\n` +
    `${selector} .diagram-marker{stroke:${colors.accent};stroke-width:4;vector-effect:non-scaling-stroke;}\n` +
    `${selector} .diagram-item{transform-box:fill-box;transform-origin:center;}`;
}

function svgStart(width, height, title, colors) {
  const titleMarkup = title ? `<text class="diagram-title" x="90" y="84">${esc(title)}</text>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title || "diagram")}"><rect width="${width}" height="${height}" fill="${colors.panel}"/>${titleMarkup}`;
}

function svgEnd() { return "</svg>"; }

function timelineFor(id, durationSec, selectors, pan = null, progress = null) {
  const duration = finite(durationSec) && durationSec > 0 ? durationSec : 1;
  const count = selectors.length;
  const animation = Math.min(0.42, Math.max(0.0001, duration * 0.18));
  const spread = Math.max(0, duration * 0.97 - animation);
  const lines = [];
  if (pan) lines.push(`tl.fromTo('#${id}-${pan.name}',{${pan.axis}:0},{${pan.axis}:${Number(pan.to).toFixed(3)},duration:${Math.min(duration, Math.max(0.01, duration * 0.96)).toFixed(3)},ease:'power1.inOut'},t0 + 0);`);
  if (progress) lines.push(`tl.fromTo('#${id}-${progress.name}',{attr:{${progress.attribute}:0}},{attr:{${progress.attribute}:${Number(progress.to).toFixed(3)}},duration:${Math.min(duration, Math.max(0.01, duration * 0.96)).toFixed(3)},ease:'power1.inOut'},t0 + 0);`);
  selectors.forEach((selector, index) => {
    const at = count <= 1 ? 0 : (spread * index) / (count - 1);
    lines.push(`tl.fromTo('${selector}',{opacity:0,y:18},{opacity:1,y:0,duration:${animation.toFixed(3)},ease:'power3.out'},t0 + ${at.toFixed(3)});`);
  });
  return lines.join("\n");
}

function assetsFrom(media, rows = []) {
  const assets = [];
  const add = (file, role, sha256) => {
    const normalized = text(file);
    if (!normalized || assets.some((asset) => asset.file === normalized)) return;
    assets.push({ role, file: normalized, ...(text(sha256) ? { sha256: text(sha256) } : {}) });
  };
  if (Array.isArray(media)) media.forEach((entry) => add(entry?.file, "media", entry?.sha256));
  else if (media && typeof media === "object") add(media.file, "media", media.sha256);
  rows.forEach((row) => add(row?.file, "diagram-item", row?.sha256));
  return assets;
}

function renderScaleLadder(params, look, canvas, beat, id) {
  const colors = theme(look);
  const rows = params.items;
  const values = rows.map((row) => readNumber(row, "value"));
  const mode = text(params.scale || "linear");
  let min = finite(params.min) ? Number(params.min) : Math.min(...values);
  let max = finite(params.max) ? Number(params.max) : Math.max(...values);
  if (mode === "log") min = Math.max(Number.MIN_VALUE, min);
  if (min === max) { min = mode === "log" ? min / 10 : min - 1; max = mode === "log" ? max * 10 : max + 1; }
  const x0 = 170, x1 = canvas.width - 170, y = canvas.height * 0.56;
  const map = mode === "log"
    ? (value) => x0 + (Math.log(value) - Math.log(min)) / (Math.log(max) - Math.log(min)) * (x1 - x0)
    : (value) => x0 + (value - min) / (max - min) * (x1 - x0);
  const ticks = mode === "log" ? [1, 2, 5].flatMap((factor) => {
    const startPow = Math.floor(Math.log10(min));
    const endPow = Math.ceil(Math.log10(max));
    const out = [];
    for (let power = startPow; power <= endPow; power += 1) { const value = factor * 10 ** power; if (value >= min && value <= max) out.push(value); }
    return out;
  }) : Array.from({ length: 6 }, (_, index) => min + ((max - min) * index) / 5);
  const tickMarkup = ticks.map((value) => {
    const x = map(value);
    return `<g class="diagram-tick"><line class="diagram-axis" x1="${x.toFixed(3)}" y1="${y - 18}" x2="${x.toFixed(3)}" y2="${y + 18}"/><text class="diagram-muted" x="${x.toFixed(3)}" y="${y + 58}" text-anchor="middle">${esc(fmt(value))}</text></g>`;
  }).join("");
  const itemMarkup = rows.map((row, index) => {
    const value = values[index], x = map(value), above = index % 2 === 0;
    const labelY = above ? y - 84 - (index % 3) * 52 : y + 126 + (index % 3) * 52;
    const valueText = fmtWithUnit(value, row.unit || params.unit);
    return `<g id="${id}-item-${index}" class="diagram-item" data-diagram-item="${index}" data-value="${value}" data-position="${x.toFixed(6)}"><circle cx="${x.toFixed(3)}" cy="${y}" r="12" fill="${index % 2 ? colors.accent2 : colors.accent}"/><line class="diagram-marker" x1="${x.toFixed(3)}" y1="${y}" x2="${x.toFixed(3)}" y2="${(above ? labelY + 12 : labelY - 44).toFixed(3)}"/><text class="diagram-label" x="${x.toFixed(3)}" y="${labelY.toFixed(3)}" text-anchor="middle">${esc(readLabel(row))}</text><text class="diagram-value" x="${x.toFixed(3)}" y="${(above ? labelY - 46 : labelY + 48).toFixed(3)}" text-anchor="middle">${esc(valueText)}</text></g>`;
  }).join("");
  const progress = `<rect id="${id}-ladder-progress" x="${x0}" y="${(y - 5).toFixed(3)}" width="0" height="10" rx="5" fill="${esc(colors.accent2)}"/>`;
  const svg = `${svgStart(canvas.width, canvas.height, params.title, colors)}<g id="${id}-ladder"><line class="diagram-axis" x1="${x0}" y1="${y}" x2="${x1}" y2="${y}"/>${progress}${tickMarkup}${itemMarkup}</g>${svgEnd()}`;
  return { svg, selectors: rows.map((_, index) => `#${id}-item-${index}`), progress: { name: "ladder-progress", attribute: "width", to: x1 - x0 }, assets: [], qa: rows.flatMap((row, index) => [readLabel(row), fmtWithUnit(values[index], row.unit || params.unit)]) };
}

function renderDepthScale(params, look, canvas, beat, id) {
  const colors = theme(look);
  const zones = params.zones || params.items;
  const markers = Array.isArray(params.markers) ? params.markers : [];
  const maxDepth = Math.max(...zones.map((zone) => readNumber(zone, "depthEnd", "end", "to")), ...markers.map((marker) => readNumber(marker, "depth", "value") || 0), 1);
  const y0 = 142, y1 = canvas.height - 90, x0 = 220, x1 = canvas.width - 260;
  const yFor = (depth) => y0 + (depth / maxDepth) * (y1 - y0);
  const zoneMarkup = zones.map((zone, index) => {
    const start = readNumber(zone, "depthStart", "start", "from"), end = readNumber(zone, "depthEnd", "end", "to");
    const top = yFor(start), height = Math.max(2, yFor(end) - top);
    // Zone fills are a restrained alternation from the resolved look; params may
    // supply labels and measurements, never an out-of-brand CSS color.
    const color = index % 2 ? colors.panel2 : colors.accent;
    return `<g id="${id}-zone-${index}" class="diagram-item" data-diagram-zone="${index}" data-depth-start="${start}" data-depth-end="${end}"><rect x="${x0}" y="${top.toFixed(3)}" width="${(x1 - x0).toFixed(3)}" height="${height.toFixed(3)}" fill="${esc(cssToken(color, colors.panel2))}" opacity=".75"/><text class="diagram-label" x="${x0 + 32}" y="${(top + Math.min(height / 2 + 10, 44)).toFixed(3)}">${esc(readLabel(zone))}</text><text class="diagram-muted" x="${x1 - 26}" y="${(top + Math.min(height / 2 + 8, 40)).toFixed(3)}" text-anchor="end">${esc(fmtWithUnit(end, zone.unit || params.unit))}</text></g>`;
  }).join("");
  const markerMarkup = markers.map((marker, index) => {
    const depth = readNumber(marker, "depth", "value"), y = yFor(depth);
    const markerValue = finite(marker.value) && marker.depth !== marker.value ? ` ${fmtWithUnit(marker.value, marker.unit || params.unit)}` : "";
    return `<g id="${id}-marker-${index}" class="diagram-item" data-diagram-marker="${index}" data-depth="${depth}" data-position="${y.toFixed(6)}"><line class="diagram-marker" x1="${x0 - 28}" y1="${y.toFixed(3)}" x2="${x1 + 20}" y2="${y.toFixed(3)}"/><circle cx="${x0 - 28}" cy="${y.toFixed(3)}" r="10" fill="${colors.accent2}"/><text class="diagram-label" x="${x0 - 50}" y="${(y - 18).toFixed(3)}" text-anchor="end">${esc(readLabel(marker))}</text>${markerValue ? `<text class="diagram-value" x="${x1 + 36}" y="${(y + 10).toFixed(3)}">${esc(markerValue.trim())}</text>` : ""}</g>`;
  }).join("");
  const ruler = Array.from({ length: 6 }, (_, index) => {
    const depth = (maxDepth * index) / 5, y = yFor(depth);
    return `<g><line class="diagram-grid" x1="${x0}" y1="${y.toFixed(3)}" x2="${x1}" y2="${y.toFixed(3)}"/><text class="diagram-muted" x="${x0 - 44}" y="${(y + 8).toFixed(3)}" text-anchor="end">${esc(fmtWithUnit(depth, params.unit))}</text></g>`;
  }).join("");
  const svg = `${svgStart(canvas.width, canvas.height, params.title, colors)}<g id="${id}-depth-viewport">${ruler}${zoneMarkup}${markerMarkup}</g>${svgEnd()}`;
  const selectors = [...zones.map((_, index) => `#${id}-zone-${index}`), ...markers.map((_, index) => `#${id}-marker-${index}`)];
  // Keep the shallow-zone label below the title-safe area for every sampled frame.
  return { svg, selectors, pan: { name: "depth-viewport", axis: "y", to: -24 }, assets: [], qa: [...zones.flatMap((zone) => [readLabel(zone), fmtWithUnit(readNumber(zone, "depthStart", "start", "from"), zone.unit || params.unit), fmtWithUnit(readNumber(zone, "depthEnd", "end", "to"), zone.unit || params.unit)]), ...markers.flatMap((marker) => [readLabel(marker), ...(finite(marker.value) ? [fmtWithUnit(marker.value, marker.unit || params.unit)] : [])])] };
}

function renderSizeCompare(params, look, canvas, beat, id) {
  const colors = theme(look);
  const rows = [...params.items];
  if (params.reference) rows.push({ ...params.reference, _reference: true });
  const baseUnit = text(params.baseUnit || rows[0]?.unit);
  const normalized = rows.map((row) => {
    const value = readNumber(row, "size", "value");
    const unit = text(row.unit || baseUnit);
    const factor = conversionFactor(unit, baseUnit);
    return { row, value, unit, converted: value * factor, factor };
  });
  const maxValue = Math.max(...normalized.map((item) => item.converted));
  const x0 = 170, x1 = canvas.width - 140, top = 166, bottom = canvas.height - 140;
  const slot = (bottom - top) / normalized.length;
  const maxWidth = x1 - x0;
  const markup = normalized.map((item, index) => {
    const y = top + slot * index + slot * 0.5;
    const width = maxWidth * item.converted / maxValue;
    const height = Math.max(16, Math.min(74, slot * 0.52));
    const ratio = item.converted / maxValue;
    const label = readLabel(item.row, item.row._reference ? "reference" : `item ${index + 1}`);
    const valueText = fmtWithUnit(item.value, item.unit);
    const file = text(item.row.file);
    const shape = file
      ? `<image href="${esc(file)}" x="${x0}" y="${(y - height / 2).toFixed(3)}" width="${Math.max(1, width).toFixed(3)}" height="${height.toFixed(3)}" preserveAspectRatio="xMinYMid meet"/>`
      : `<rect x="${x0}" y="${(y - height / 2).toFixed(3)}" width="${Math.max(1, width).toFixed(3)}" height="${height.toFixed(3)}" rx="${(height / 2).toFixed(3)}" fill="${index % 2 ? colors.accent2 : colors.accent}"/>`;
    return `<g id="${id}-item-${index}" class="diagram-item" data-diagram-item="${index}" data-physical-size="${item.converted}" data-size-ratio="${ratio}" data-width="${width}">${shape}<text class="diagram-label" x="${x0 - 28}" y="${(y + 9).toFixed(3)}" text-anchor="end">${esc(label)}</text><text class="diagram-value" x="${(x0 + width + 24).toFixed(3)}" y="${(y + 9).toFixed(3)}">${esc(valueText)}</text></g>`;
  }).join("");
  const svg = `${svgStart(canvas.width, canvas.height, params.title, colors)}<g id="${id}-size-compare"><line class="diagram-axis" x1="${x0}" y1="${top - slot * .35}" x2="${x0}" y2="${bottom + slot * .35}"/><text class="diagram-muted" x="${x0}" y="${bottom + slot * .35 + 34}">${esc(`relative width in ${baseUnit}`)}</text>${markup}</g>${svgEnd()}`;
  return { svg, selectors: normalized.map((_, index) => `#${id}-item-${index}`), assets: assetsFrom(null, rows), qa: normalized.flatMap((item) => [readLabel(item.row), fmtWithUnit(item.value, item.unit)]) };
}

const METRIC_IMPERIAL_PAIR = new Map([["m", "ft"], ["metre", "ft"], ["meter", "ft"], ["ft", "m"], ["foot", "m"], ["feet", "m"], ["km", "mi"], ["kilometre", "mi"], ["kilometer", "mi"], ["mi", "km"], ["mile", "km"], ["miles", "km"]]);
function dualUnitText(row) {
  const value = Number(row.value), unit = text(row.unit), pairedUnit = METRIC_IMPERIAL_PAIR.get(unitKey(unit));
  const factor = pairedUnit ? conversionFactor(unit, pairedUnit) : null;
  return factor ? `${fmt(value)} ${unit} / ${fmt(value * factor)} ${pairedUnit}` : fmtWithUnit(value, unit);
}

function renderCrossSection(params, look, canvas, beat, id) {
  const colors = theme(look), height = params.damHeight, water = params.waterLevel;
  const xLeft = canvas.width * .19, xDam = canvas.width * .48, xRight = canvas.width * .62;
  const yTop = canvas.height * .22, yBase = canvas.height * .78, wallHeight = yBase - yTop;
  const waterRatio = Math.max(0, Math.min(1, Number(water.value) * conversionFactor(water.unit, height.unit) / Number(height.value)));
  const yWater = yBase - wallHeight * waterRatio;
  const wall = `${xDam},${yBase} ${xDam + canvas.width * .105},${yTop} ${xDam + canvas.width * .145},${yTop} ${xDam + canvas.width * .215},${yBase}`;
  const idAttr = esc(params.anchorId);
  const svg = `${svgStart(canvas.width, canvas.height, params.title || "Dam water level", colors)}<g data-anchor-id="${idAttr}" data-anchor-variant="dam-cross-section">
    <path d="M ${xLeft} ${yWater} L ${xDam + canvas.width * .105} ${yWater} L ${xDam + canvas.width * .145} ${yBase} L ${xLeft} ${yBase} Z" fill="${esc(colors.accent)}" opacity=".34"/>
    <line class="diagram-grid" x1="${xLeft}" y1="${yWater}" x2="${xDam + canvas.width * .105}" y2="${yWater}"/>
    <polygon id="${id}-dam-wall" class="diagram-item" points="${wall}" fill="${esc(colors.panel2)}" stroke="${esc(colors.line)}" stroke-width="5"/>
    <line id="${id}-water-gauge" class="diagram-marker diagram-item" x1="${xDam + canvas.width * .18}" y1="${yTop}" x2="${xDam + canvas.width * .18}" y2="${yBase}"/>
    <line class="diagram-marker" x1="${xDam + canvas.width * .155}" y1="${yWater}" x2="${xDam + canvas.width * .205}" y2="${yWater}"/>
    <text class="diagram-label" x="${xLeft}" y="${yWater - 20}">Water level ${esc(dualUnitText(water))}</text>
    <text class="diagram-label" x="${xDam + canvas.width * .28}" y="${(yTop + yBase) / 2}">Dam height ${esc(dualUnitText(height))}</text>
    <text class="diagram-muted" x="${xLeft}" y="${yBase + 58}">Schematic — not to scale</text>
    <text class="diagram-muted" x="${xLeft}" y="${yTop + 40}">SOURCE: ${esc(water.source)}</text>
  </g>${svgEnd()}`;
  const labels = [params.title || "Dam water level", `Water level ${dualUnitText(water)}`, `Dam height ${dualUnitText(height)}`, water.source, height.source, "Schematic — not to scale"];
  return {svg, selectors: [`#${id}-dam-wall`, `#${id}-water-gauge`], assets: [], qa: labels};
}

// Axis years sit below the deepest staggered event label (y + 104 + 2*52 + 48): at y + 196 they collided with a below-axis event value.
function renderTimeline(params, look, canvas, beat, id) {
  const colors = theme(look);
  const rows = params.events || params.items;
  const years = rows.map((row) => readNumber(row, "year", "date", "value"));
  let min = Math.min(...years), max = Math.max(...years);
  if (min === max) { min -= 1; max += 1; }
  const x0 = 150, x1 = canvas.width - 150, y = canvas.height * .56;
  const xFor = (year) => x0 + (year - min) / (max - min) * (x1 - x0);
  const ticks = Array.from({ length: Math.min(7, Math.max(3, rows.length + 1)) }, (_, index) => min + (max - min) * index / (Math.min(7, Math.max(3, rows.length + 1)) - 1));
  const tickMarkup = ticks.map((year) => {
    const x = xFor(year);
    return `<g><line class="diagram-grid" x1="${x.toFixed(3)}" y1="${y - 150}" x2="${x.toFixed(3)}" y2="${y + 150}"/><text class="diagram-muted" x="${x.toFixed(3)}" y="${y + 300}" text-anchor="middle">${esc(fmt(year))}</text></g>`;
  }).join("");
  const eventMarkup = rows.map((row, index) => {
    const year = years[index], x = xFor(year), above = index % 2 === 0;
    const labelY = above ? y - 92 - (index % 3) * 52 : y + 104 + (index % 3) * 52;
    const yearLabel = text(row.yearLabel || row.dateLabel || row.displayDate || row.year);
    return `<g id="${id}-event-${index}" class="diagram-item" data-diagram-event="${index}" data-year="${year}" data-position="${x.toFixed(6)}"><circle cx="${x.toFixed(3)}" cy="${y}" r="13" fill="${index % 2 ? colors.accent2 : colors.accent}"/><line class="diagram-marker" x1="${x.toFixed(3)}" y1="${y}" x2="${x.toFixed(3)}" y2="${(above ? labelY + 12 : labelY - 44).toFixed(3)}"/><text class="diagram-label" x="${x.toFixed(3)}" y="${labelY.toFixed(3)}" text-anchor="middle">${esc(readLabel(row))}</text><text class="diagram-value" x="${x.toFixed(3)}" y="${(above ? labelY - 46 : labelY + 48).toFixed(3)}" text-anchor="middle">${esc(yearLabel)}</text></g>`;
  }).join("");
  const svg = `${svgStart(canvas.width, canvas.height, params.title, colors)}<g id="${id}-timeline-viewport"><line class="diagram-axis" x1="${x0}" y1="${y}" x2="${x1}" y2="${y}"/><rect id="${id}-timeline-progress" x="${x0}" y="${y - 8}" width="0" height="16" rx="8" fill="${colors.accent2}"/>${tickMarkup}${eventMarkup}</g>${svgEnd()}`;
  const selectors = rows.map((_, index) => `#${id}-event-${index}`);
  return { svg, selectors, progress: { name: "timeline-progress", attribute: "width", to: x1 - x0 }, assets: [], qa: rows.flatMap((row, index) => [readLabel(row), text(row.yearLabel || row.dateLabel || row.displayDate || row.year)]) };
}

export function render({ params, look = {}, media = null, beat = {}, canvas = {} } = {}) {
  const checked = validateParams(params);
  if (!checked.valid) throw new Error(`diagram: invalid params: ${checked.errors.join("; ")}`);
  if (!(Number(beat.durationSec) > 0)) throw new Error("diagram: beat.durationSec must be greater than zero");
  const resolvedCanvas = { width: Number(canvas.width) > 0 ? Number(canvas.width) : Number(look?.canvas?.width) || 1920, height: Number(canvas.height) > 0 ? Number(canvas.height) : Number(look?.canvas?.height) || 1080, fps: Number(canvas.fps) > 0 ? Number(canvas.fps) : Number(look?.canvas?.fps) || 30 };
  const beatId = text(beat.id || "beat");
  const id = `diagram-${slug(beatId)}`;
  const variant = params.variant;
  const scene = variant === "cross-section" ? renderCrossSection(params, look, resolvedCanvas, beat, id)
    : variant === "scale-ladder" ? renderScaleLadder(params, look, resolvedCanvas, beat, id)
    : variant === "depth-scale" ? renderDepthScale(params, look, resolvedCanvas, beat, id)
      : variant === "size-compare" ? renderSizeCompare(params, look, resolvedCanvas, beat, id)
        : renderTimeline(params, look, resolvedCanvas, beat, id);
  const colors = theme(look);
  const selector = `.tr-diagram[data-beat="${cssAttr(beatId)}"]`;
  const html = `<div class="tr-diagram" data-treatment="diagram" data-beat="${esc(beatId)}" data-variant="${esc(variant)}" data-width="${resolvedCanvas.width}" data-height="${resolvedCanvas.height}" style="position:absolute;inset:0;width:${resolvedCanvas.width}px;height:${resolvedCanvas.height}px;">${scene.svg}</div>`;
  return {
    html,
    css: baseCss(selector, colors),
    timeline: timelineFor(id, Number(beat.durationSec), scene.selectors, scene.pan, scene.progress),
    assets: [...assetsFrom(media), ...scene.assets.filter((asset) => !assetsFrom(media).some((other) => other.file === asset.file))],
    qa: { expectText: [...new Set(scene.qa.filter((value) => text(value)))], expectElements: ["svg", ...scene.selectors.map((selectorValue) => selectorValue.slice(1))] },
  };
}
