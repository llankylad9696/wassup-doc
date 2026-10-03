/** Deterministic d3 + GSAP chart treatment. */
import * as d3 from "d3";
import { validateDataTreatmentParams, formatDataValue } from "./data_treatment_params.mjs";

export const TREATMENT_ID = "chart";

export const PARAMS_SCHEMA = {
  type: "object",
  allOf: [{ $ref: "../schemas/DataTreatmentParamsV1.schema.json" }],
  required: ["variant", "series", "source", "claimId", "locale", "numberFormat", "durationSec", "easing", "missingDataPolicy"],
  properties: {
    variant: { type: "string", enum: ["bar", "line", "donut", "stacked-bar"] },
    series: { type: "array", minItems: 1, maxItems: 48 },
    source: { type: "object" },
    claimId: { type: "string", minLength: 1 },
    locale: { type: "string", minLength: 2, maxLength: 35 },
    numberFormat: { type: "object" },
    durationSec: { type: "number", minimum: 0.5, maximum: 30 },
    easing: { type: "string" },
    missingDataPolicy: { type: "string", enum: ["error"] },
    sourceLine: { type: "string", minLength: 1, maxLength: 280 },
    title: { type: "string", maxLength: 180 },
    units: { type: "string", maxLength: 32 },
    highlightIndex: { type: "integer", minimum: 0 },
  },
  additionalProperties: true,
};

const FALLBACK = { ink: "#F4F1EA", muted: "#AAB4BE", accent: "#62D6E8", accent2: "#FFB86B", panel: "#152331", panel2: "#203647", line: "#577084" };
const text = (value) => String(value ?? "").trim();
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const esc = (value) => text(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const cssToken = (value, fallback) => {
  const candidate = text(value);
  return /^[a-zA-Z0-9#(),.%\s+\-/]+$/.test(candidate) ? candidate : fallback;
};
const cssAttr = (value) => text(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"');
const slug = (value) => text(value).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "beat";
const fmt = (value, params = {}) => finite(value) ? formatDataValue(value, params) : text(value);
const labelOf = (row, fallback = "") => text(row?.label ?? row?.name ?? row?.title ?? fallback);
const valueOf = (row) => {
  if (finite(row)) return Number(row);
  if (finite(row?.value)) return Number(row.value);
  if (finite(row?.amount)) return Number(row.amount);
  return null;
};
const paletteValue = (palette, keys, fallback) => {
  for (const key of keys) if (typeof palette?.[key] === "string" && palette[key].trim()) return cssToken(palette[key], fallback);
  return fallback;
};
const colorsFor = (look = {}) => {
  const p = look?.palette || {};
  const chart = Array.isArray(p.chart) ? p.chart : [];
  return [...chart.map((value) => cssToken(value, FALLBACK.accent)), paletteValue(p, ["accent", "primary", "highlight", "brand"], FALLBACK.accent), paletteValue(p, ["secondary", "warm", "gold"], FALLBACK.accent2), paletteValue(p, ["tertiary", "cool", "blue"], "#8DA9FF"), paletteValue(p, ["quaternary", "green"], "#8ED1A8")];
};
const theme = (look = {}) => {
  const p = look?.palette || {}, typography = look?.typography || {};
  return {
    ink: paletteValue(p, ["text", "foreground", "ink", "light"], FALLBACK.ink),
    muted: paletteValue(p, ["muted", "secondaryText", "textMuted"], FALLBACK.muted),
    panel: paletteValue(p, ["surface", "background", "deep", "navy"], FALLBACK.panel),
    panel2: paletteValue(p, ["surfaceAlt", "panel", "card"], FALLBACK.panel2),
    line: paletteValue(p, ["line", "border", "muted"], FALLBACK.line),
    displayFont: cssToken(typography.display || typography.heading || typography.fontFamily, "Arial, sans-serif"),
    bodyFont: cssToken(typography.body || typography.fontFamily, "Arial, sans-serif"),
  };
};

function validateRows(rows, label = "series") {
  const errors = [];
  if (!Array.isArray(rows) || rows.length < 1) return [`${label} must be a non-empty array`];
  if (rows.length > 48) errors.push(`${label} must contain at most 48 rows`);
  rows.forEach((row, index) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) { errors.push(`${label}[${index}] must be an object`); return; }
    if (!labelOf(row)) errors.push(`${label}[${index}].label is required`);
    if (!finite(valueOf(row))) errors.push(`${label}[${index}].value must be a finite number`);
  });
  return errors;
}

function normalizeStacked(series, segmentLabels = []) {
  // Accept category rows: {label, values:[{label,value}]} or {label, values:[n,n], segments:[...]};
  // also accept series rows: {label, values:[{label,value}, ...]}.
  return series.map((row, rowIndex) => {
    const raw = Array.isArray(row?.values) ? row.values : Array.isArray(row?.segments) ? row.segments : [];
    const segments = raw.map((part, index) => ({
      label: labelOf(part, text(row?.labels?.[index] ?? segmentLabels[index] ?? `Series ${index + 1}`)),
      value: finite(part) ? Number(part) : valueOf(part),
      unit: text(part?.unit || row?.unit),
    }));
    return { label: labelOf(row, `Category ${rowIndex + 1}`), segments };
  });
}

export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  errors.push(...validateDataTreatmentParams("chart", params).errors);
  const variants = PARAMS_SCHEMA.properties.variant.enum;
  if (!variants.includes(text(params.variant))) errors.push(`variant must be one of ${variants.join(", ")}`);
  const source = text(params.source?.sourceId);
  if (!source) errors.push("source.sourceId is required");
  if (params.highlightIndex !== undefined && (!Number.isInteger(params.highlightIndex) || params.highlightIndex < 0)) errors.push("highlightIndex must be a non-negative integer");
  if (text(params.variant) === "stacked-bar") {
    const segmentLabels = Array.isArray(params.segmentLabels) ? params.segmentLabels : (Array.isArray(params.categories) ? params.categories : (Array.isArray(params.labels) ? params.labels : []));
    const rows = normalizeStacked(Array.isArray(params.series) ? params.series : [], segmentLabels);
    if (!rows.length) errors.push("series must be a non-empty array");
    rows.forEach((row, rowIndex) => {
      if (!row.label) errors.push(`series[${rowIndex}].label is required`);
      if (!row.segments.length) errors.push(`series[${rowIndex}].values must be a non-empty array`);
      row.segments.forEach((segment, index) => {
        if (!segment.label) errors.push(`series[${rowIndex}].values[${index}].label is required`);
        if (!finite(segment.value) || segment.value < 0) errors.push(`series[${rowIndex}].values[${index}].value must be a non-negative number`);
      });
    });
  } else errors.push(...validateRows(params.series, "series"));
  return { valid: errors.length === 0, errors };
}

function baseCss(selector, colors) {
  return `${selector}{position:absolute;inset:0;width:100%;height:100%;overflow:hidden;background:${colors.panel};color:${colors.ink};font-family:${colors.bodyFont};}\n` +
    `${selector} svg{display:block;width:100%;height:100%;}\n` +
    `${selector} .chart-title{font-family:${colors.displayFont};font-size:clamp(24px,3.2vw,58px);font-weight:800;letter-spacing:.015em;fill:${colors.ink};}\n` +
    `${selector} .chart-label{font-size:clamp(17px,1.45vw,30px);font-weight:650;fill:${colors.ink};}\n` +
    `${selector} .chart-value{font-family:${colors.displayFont};font-size:clamp(17px,1.35vw,28px);font-weight:750;fill:${colors.ink};}\n` +
    `${selector} .chart-muted{font-size:clamp(15px,1.15vw,24px);fill:${colors.muted};}\n` +
    `${selector} .chart-axis{stroke:${colors.line};stroke-width:3;vector-effect:non-scaling-stroke;}\n` +
    `${selector} .chart-grid{stroke:${colors.line};stroke-width:1;opacity:.55;vector-effect:non-scaling-stroke;}\n` +
    `${selector} .chart-source{font-size:clamp(15px,1.15vw,24px);fill:${colors.muted};}\n` +
    `${selector} .chart-mark{vector-effect:non-scaling-stroke;}`;
}

function svgStart(width, height, title, colors) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title || "chart")}"><rect width="${width}" height="${height}" fill="${colors.panel}"/>${title ? `<text class="chart-title" x="90" y="84">${esc(title)}</text>` : ""}`;
}
function svgEnd(source, width, height, colors) {
  return `<text class="chart-source" x="90" y="${height - 48}">Source: ${esc(source)}</text></svg>`;
}
function chartArea(width, height) { return { left: 170, right: width - 110, top: 150, bottom: height - 180, width: width - 280, height: height - 330 }; }
function ticksMarkup(scale, axis, colors, format = fmt, crossRange = null) {
  const cross = Array.isArray(crossRange) && crossRange.length === 2 ? crossRange : scale.range();
  return scale.ticks(5).map((value) => {
    const position = scale(value);
    if (axis === "y") return `<g><line class="chart-grid" x1="${cross[0]}" y1="${position.toFixed(3)}" x2="${cross[1]}" y2="${position.toFixed(3)}"/><text class="chart-muted" x="${cross[0] - 24}" y="${(position + 8).toFixed(3)}" text-anchor="end">${esc(format(value))}</text></g>`;
    return `<g><line class="chart-grid" x1="${position.toFixed(3)}" y1="${cross[0]}" x2="${position.toFixed(3)}" y2="${cross[1]}"/><text class="chart-muted" x="${position.toFixed(3)}" y="${cross[1] + 42}" text-anchor="middle">${esc(format(value))}</text></g>`;
  }).join("");
}
function labelTicks(labels, xScale, y, colors) {
  return labels.map((label, index) => `<text class="chart-label" x="${xScale(label).toFixed(3)}" y="${y}" text-anchor="middle">${esc(label)}</text>`).join("");
}
function timelineFor(durationSec, selectors, mode = "reveal", easing = "power3.out") {
  const duration = finite(durationSec) && durationSec > 0 ? durationSec : 1;
  const count = selectors.length;
  const animation = Math.min(.48, Math.max(.0001, duration * .18));
  // The 90% qualification sample is the final-state frame. Finish all
  // staggered marks and paired labels before that sample.
  const spread = Math.max(0, duration * .88 - animation);
  if (!selectors.length) return "";
  return selectors.map((selector, index) => {
    const at = count <= 1 ? 0 : spread * index / (count - 1);
    const remaining = Math.max(0.0001, duration - at);
    if (mode === "line") return `tl.fromTo('${selector}',{strokeDashoffset:1},{strokeDashoffset:0,duration:${Math.min(remaining, Math.max(.0001, duration * .66)).toFixed(4)},ease:${JSON.stringify(easing)}},t0 + ${at.toFixed(4)});`;
    if (mode === "bar") {
      const barDuration = Math.min(remaining, animation);
      const labelSelector = selector.replace(/ rect$/, " text.chart-value");
      return `tl.fromTo('${selector}',{attr:{height:0}},{attr:{height:parseFloat(document.querySelector('${selector}').dataset.finalHeight),y:parseFloat(document.querySelector('${selector}').dataset.finalY)},duration:${barDuration.toFixed(4)},ease:${JSON.stringify(easing)}},t0 + ${at.toFixed(4)});` +
        `tl.fromTo('${labelSelector}',{opacity:0,y:8},{opacity:1,y:0,duration:${Math.min(.2, Math.max(.0001, barDuration * .35)).toFixed(4)},ease:'power2.out'},t0 + ${(at + barDuration * .65).toFixed(4)});`;
    }
    return `tl.fromTo('${selector}',{opacity:0,scale:.82},{opacity:1,scale:1,duration:${Math.min(remaining, animation).toFixed(4)},ease:${JSON.stringify(easing)}},t0 + ${at.toFixed(4)});`;
  }).join("\n");
}

function renderBar(params, look, canvas, id, colors, source) {
  const fmt = value => formatDataValue(value, params);
  const rows = params.series;
  const values = rows.map(valueOf), labels = rows.map((row, index) => labelOf(row, `Item ${index + 1}`));
  const area = chartArea(canvas.width, canvas.height), max = Math.max(0, ...values), min = Math.min(0, ...values), yScale = d3.scaleLinear().domain([min, max || 1]).nice().range([area.bottom, area.top]), xScale = d3.scaleBand().domain(labels).range([area.left, area.right]).padding(.24);
  const zeroY = yScale(0);
  const highlight = Number.isInteger(params.highlightIndex) ? params.highlightIndex : -1;
  const grid = ticksMarkup(yScale, "y", colors, fmt, [area.left, area.right]);
  const bars = rows.map((row, index) => {
    const x = xScale(labels[index]), width = xScale.bandwidth(), valueY = yScale(values[index]), y = Math.min(valueY, zeroY), height = Math.abs(zeroY - valueY);
    const fill = index === highlight ? colorsFor(look)[1] : colorsFor(look)[index % colorsFor(look).length];
    return `<g id="${id}-bar-${index}" data-chart-item="${index}" data-value="${values[index]}" data-final-height="${height.toFixed(6)}" data-final-y="${y.toFixed(6)}"><rect class="chart-mark" x="${x.toFixed(3)}" y="${zeroY.toFixed(3)}" width="${width.toFixed(3)}" height="0" fill="${fill}" data-final-height="${height.toFixed(6)}" data-final-y="${y.toFixed(6)}"/><text class="chart-value" x="${(x + width / 2).toFixed(3)}" y="${(y - 18).toFixed(3)}" text-anchor="middle">${esc(`${fmt(values[index])}${text(row.unit || params.units) ? ` ${text(row.unit || params.units)}` : ""}`)}</text></g>`;
  }).join("");
  const svg = `${svgStart(canvas.width, canvas.height, params.title, colors)}<g id="${id}-plot"><line class="chart-axis" x1="${area.left}" y1="${area.bottom}" x2="${area.right}" y2="${area.bottom}"/><line class="chart-axis" x1="${area.left}" y1="${area.top}" x2="${area.left}" y2="${area.bottom}"/>${grid}${bars}${labelTicks(labels, xScale, area.bottom + 78, colors)}</g>${svgEnd(source, canvas.width, canvas.height, colors)}`;
  return { svg, selectors: rows.map((_, index) => `#${id}-bar-${index} rect`), timelineMode: "bar", qa: rows.flatMap((row, index) => [labelOf(row, `Item ${index + 1}`), `${fmt(values[index])}${text(row.unit || params.units) ? ` ${text(row.unit || params.units)}` : ""}`]) };
}

function renderLine(params, look, canvas, id, colors, source) {
  const fmt = value => formatDataValue(value, params);
  const rows = params.series;
  const values = rows.map(valueOf), labels = rows.map((row, index) => labelOf(row, `Item ${index + 1}`));
  const area = chartArea(canvas.width, canvas.height), max = Math.max(0, ...values), min = Math.min(0, ...values), yScale = d3.scaleLinear().domain([min, max || 1]).nice().range([area.bottom, area.top]), xScale = d3.scalePoint().domain(labels).range([area.left, area.right]).padding(.35);
  const points = rows.map((row, index) => [xScale(labels[index]), yScale(values[index])]);
  const linePath = d3.line().x((point) => point[0]).y((point) => point[1])(points) || "";
  const highlight = Number.isInteger(params.highlightIndex) ? params.highlightIndex : -1;
  const dots = rows.map((row, index) => `<g id="${id}-point-${index}" data-chart-item="${index}" data-value="${values[index]}"><circle cx="${points[index][0].toFixed(3)}" cy="${points[index][1].toFixed(3)}" r="${index === highlight ? 13 : 9}" fill="${index === highlight ? colorsFor(look)[1] : colorsFor(look)[0]}"/><text class="chart-value" x="${points[index][0].toFixed(3)}" y="${(points[index][1] - 22).toFixed(3)}" text-anchor="middle">${esc(`${fmt(values[index])}${text(row.unit || params.units) ? ` ${text(row.unit || params.units)}` : ""}`)}</text></g>`).join("");
  // SVG pathLength normalizes the complete polyline to one dash. The previous text-length
  // estimate could be shorter than the geometric path, producing repeated broken segments even
  // when strokeDashoffset reached zero.
  const svg = `${svgStart(canvas.width, canvas.height, params.title, colors)}<g id="${id}-plot"><line class="chart-axis" x1="${area.left}" y1="${area.bottom}" x2="${area.right}" y2="${area.bottom}"/><line class="chart-axis" x1="${area.left}" y1="${area.top}" x2="${area.left}" y2="${area.bottom}"/>${ticksMarkup(yScale, "y", colors, fmt, [area.left, area.right])}<path id="${id}-line-path" d="${linePath}" pathLength="1" fill="none" stroke="${colorsFor(look)[0]}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1" stroke-dashoffset="1" data-path-length="1"/>${dots}${labelTicks(labels, xScale, area.bottom + 78, colors)}</g>${svgEnd(source, canvas.width, canvas.height, colors)}`;
  return { svg, selectors: [`#${id}-line-path`], timelineMode: "line", qa: rows.flatMap((row, index) => [labelOf(row, `Item ${index + 1}`), `${fmt(values[index])}${text(row.unit || params.units) ? ` ${text(row.unit || params.units)}` : ""}`]) };
}

function renderDonut(params, look, canvas, id, colors, source) {
  const fmt = value => formatDataValue(value, params);
  const rows = params.series, values = rows.map(valueOf), labels = rows.map((row, index) => labelOf(row, `Item ${index + 1}`));
  const total = values.reduce((sum, value) => sum + Math.max(0, value), 0) || 1;
  const cx = canvas.width * .43, cy = canvas.height * .51, radius = Math.min(canvas.width, canvas.height) * .27, inner = radius * .58;
  const pie = d3.pie().sort(null).value((value) => Math.max(0, value))(values);
  const arc = d3.arc().innerRadius(inner).outerRadius(radius);
  const highlight = Number.isInteger(params.highlightIndex) ? params.highlightIndex : -1;
  const palette = colorsFor(look);
  const slices = pie.map((part, index) => `<path id="${id}-slice-${index}" data-chart-item="${index}" data-value="${values[index]}" d="${arc(part)}" transform="translate(${cx.toFixed(3)} ${cy.toFixed(3)})" fill="${index === highlight ? palette[1] : palette[index % palette.length]}" stroke="${colors.panel2}" stroke-width="5" class="chart-mark"/><text class="chart-label" x="${(canvas.width * .72).toFixed(3)}" y="${(190 + index * 55).toFixed(3)}"><tspan fill="${index === highlight ? palette[1] : colors.ink}">${esc(labels[index])}</tspan><tspan class="chart-value" dx="16">${esc(`${fmt(values[index])}${text(rows[index].unit || params.units) ? ` ${text(rows[index].unit || params.units)}` : ""} (${fmt(values[index] / total * 100)}%)`)}</tspan></text>`).join("");
  const svg = `${svgStart(canvas.width, canvas.height, params.title, colors)}<g id="${id}-donut">${slices}<text class="chart-value" x="${cx.toFixed(3)}" y="${(cy + 8).toFixed(3)}" text-anchor="middle">${esc(`${fmt(total)}${text(params.units) ? ` ${text(params.units)}` : ""}`)}</text></g>${svgEnd(source, canvas.width, canvas.height, colors)}`;
  return { svg, selectors: rows.map((_, index) => `#${id}-slice-${index}`), timelineMode: "donut", qa: rows.flatMap((row, index) => [labels[index], fmt(values[index]), `${fmt(values[index] / total * 100)}%`]) };
}

function renderStacked(params, look, canvas, id, colors, source) {
  const fmt = value => formatDataValue(value, params);
  const segmentLabels = Array.isArray(params.segmentLabels) ? params.segmentLabels : (Array.isArray(params.categories) ? params.categories : (Array.isArray(params.labels) ? params.labels : []));
  const rows = normalizeStacked(params.series, segmentLabels), palette = colorsFor(look), area = chartArea(canvas.width, canvas.height);
  const max = Math.max(0, ...rows.map((row) => row.segments.reduce((sum, segment) => sum + segment.value, 0))) || 1;
  const yScale = d3.scaleBand().domain(rows.map((row, index) => labelOf(row, `Category ${index + 1}`))).range([area.top, area.bottom]).padding(.28);
  const xScale = d3.scaleLinear().domain([0, max]).nice().range([area.left, area.right]);
  let globalIndex = 0;
  const bars = rows.map((row, rowIndex) => {
    let cursor = 0;
    const y = yScale(labelOf(row, `Category ${rowIndex + 1}`)), height = yScale.bandwidth();
    return row.segments.map((segment, segmentIndex) => {
      const x = xScale(cursor), width = xScale(cursor + segment.value) - xScale(cursor), index = globalIndex++;
      const fill = index === params.highlightIndex ? palette[1] : palette[segmentIndex % palette.length];
      cursor += segment.value;
      return `<g id="${id}-segment-${index}" data-chart-item="${index}" data-category="${rowIndex}" data-value="${segment.value}"><rect class="chart-mark" x="${x.toFixed(3)}" y="${y.toFixed(3)}" width="${Math.max(0, width).toFixed(3)}" height="${height.toFixed(3)}" fill="${fill}"/><text class="chart-value" x="${(x + width / 2).toFixed(3)}" y="${(y + height / 2 + 9).toFixed(3)}" text-anchor="middle">${esc(`${fmt(segment.value)}${text(segment.unit || params.units) ? ` ${text(segment.unit || params.units)}` : ""}`)}</text><text class="chart-segment-label chart-muted" x="${(x + width / 2).toFixed(3)}" y="${(y + height / 2 - 18).toFixed(3)}" text-anchor="middle">${esc(segment.label)}</text></g>`;
    }).join("");
  }).join("");
  const labels = rows.map((row, index) => labelOf(row, `Category ${index + 1}`));
  const svg = `${svgStart(canvas.width, canvas.height, params.title, colors)}<g id="${id}-plot"><line class="chart-axis" x1="${area.left}" y1="${area.bottom}" x2="${area.right}" y2="${area.bottom}"/><line class="chart-axis" x1="${area.left}" y1="${area.top}" x2="${area.left}" y2="${area.bottom}"/>${ticksMarkup(xScale, "x", colors, fmt, [area.top, area.bottom])}${bars}${labels.map((label, index) => `<text class="chart-label" x="${area.left - 24}" y="${(yScale(label) + yScale.bandwidth() / 2 + 9).toFixed(3)}" text-anchor="end">${esc(label)}</text>`).join("")}</g>${svgEnd(source, canvas.width, canvas.height, colors)}`;
  const segmentCount = rows.reduce((sum, row) => sum + row.segments.length, 0);
  return { svg, selectors: Array.from({ length: segmentCount }, (_, index) => `#${id}-segment-${index}`), timelineMode: "donut", qa: rows.flatMap((row) => [labelOf(row), ...row.segments.flatMap((segment) => [segment.label, fmt(segment.value)])]) };
}

export function render({ params, look = {}, media = null, beat = {}, canvas = {} } = {}) {
  const checked = validateParams(params);
  if (!checked.valid) throw new Error(`chart: invalid params: ${checked.errors.join("; ")}`);
  if (!(Number(params.durationSec) > 0)) throw new Error("chart: durationSec must be greater than zero");
  const resolvedCanvas = { width: Number(canvas.width) > 0 ? Number(canvas.width) : Number(look?.canvas?.width) || 1920, height: Number(canvas.height) > 0 ? Number(canvas.height) : Number(look?.canvas?.height) || 1080, fps: Number(canvas.fps) > 0 ? Number(canvas.fps) : Number(look?.canvas?.fps) || 30 };
  const beatId = text(beat.id || "beat"), id = `chart-${slug(beatId)}`, colors = theme(look), source = text(params.source?.sourceId);
  const scene = params.variant === "bar" ? renderBar(params, look, resolvedCanvas, id, colors, source)
    : params.variant === "line" ? renderLine(params, look, resolvedCanvas, id, colors, source)
      : params.variant === "donut" ? renderDonut(params, look, resolvedCanvas, id, colors, source)
        : renderStacked(params, look, resolvedCanvas, id, colors, source);
  const selector = `.tr-chart[data-beat="${cssAttr(beatId)}"]`;
  const html = `<div class="tr-chart" data-treatment="chart" data-beat="${esc(beatId)}" data-variant="${esc(params.variant)}" data-width="${resolvedCanvas.width}" data-height="${resolvedCanvas.height}" style="position:absolute;inset:0;width:${resolvedCanvas.width}px;height:${resolvedCanvas.height}px;">${scene.svg}</div>`;
  const mediaAssets = [];
  const addMedia = (entry) => { const file = text(entry?.file); if (file && !mediaAssets.some((asset) => asset.file === file)) mediaAssets.push({ role: "media", file, ...(text(entry?.sha256) ? { sha256: text(entry.sha256) } : {}) }); };
  if (Array.isArray(media)) media.forEach(addMedia); else if (media && typeof media === "object") addMedia(media);
  return { html, css: baseCss(selector, colors), timeline: timelineFor(params.durationSec, scene.selectors, scene.timelineMode, params.easing), assets: mediaAssets, qa: { expectText: [...new Set([...scene.qa, source])], expectElements: ["svg", ...scene.selectors.map((value) => value.replace(/^#/, "")), "chart-source"] } };
}
