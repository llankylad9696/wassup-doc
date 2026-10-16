import {
  baseMapCss, beatDuration, cssAttr, escapeHtml, interpolateCamera, mapAssets, mapRootMarkup,
  mapRuntimeTimeline, mapTheme, resolvedCanvas, slug, stringValue, text, validateMapAssets, validateMapDataContract,
  validateSha256, validateZoomInBounds, validCoordinate,
} from "./map-common.mjs";

export const TREATMENT_ID = "map-choropleth";
function parseColor(color) {
  const value = String(color).trim(), hex = value.match(/^#([0-9a-f]{6})$/i), rgb = value.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i);
  if (hex) return [0,2,4].map(i => Number.parseInt(hex[1].slice(i,i+2),16));
  if (rgb) return rgb.slice(1).map(Number);
  throw new Error(`map-choropleth: unsupported theme colour ${value}`);
}
const linear = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
const srgb = c => c <= .0031308 ? 12.92*c : 1.055*(c ** (1/2.4))-.055;
function mixColor(a,b,t) { return `#${parseColor(a).map((v,i)=>Math.round(255*srgb(linear(v/255)*(1-t)+linear(parseColor(b)[i]/255)*t)).toString(16).padStart(2,"0")).join("").toUpperCase()}`; }
export function regionColorForValue(value, low, high, theme) {
  if (![value,low,high].every(Number.isFinite) || high < low) throw new Error("map-choropleth: invalid colour domain");
  for (const stop of [theme?.land, theme?.accent, theme?.accent2]) parseColor(stop);
  if (high === low) return theme.accent;
  const middle = (low + high) / 2, v = Math.max(low,Math.min(high,value));
  // The first valued region must be visibly filled; bare land is the no-data cue.
  return v <= middle ? mixColor(theme.land,theme.accent,.65+.35*(v-low)/(middle-low)) : mixColor(theme.accent,theme.accent2,(v-middle)/(high-middle));
}
export function regionFillExpression(params, theme, low, high) {
  const pairs=[],seen=new Set();
  for(const row of params.regions){const id=String(row.id).trim().toLowerCase();if(!id||seen.has(id))throw new Error("map-choropleth: duplicate or empty normalized region id");seen.add(id);pairs.push(id,regionColorForValue(Number(row.value),low,high,theme));}
  return ["match",["downcase",["to-string",["coalesce",["get",params.regionIdProperty],["id"],""]]],...pairs,"rgba(0,0,0,0)"];
}

export const PARAMS_SCHEMA = {
  type: "object",
  required: ["pmtilesFile", "pmtilesSha256", "styleFile", "styleSha256", "spriteJsonFile", "spriteJsonSha256", "spritePngFile", "spritePngSha256", "glyphFontFile", "glyphFontSha256", "attribution", "coordinateCrs", "geodataBinding", "fallbackBehavior", "zoomBounds", "regionsGeoJsonFile", "regionsGeoJsonSha256", "regionIdProperty", "regions", "legendTitle", "sourceLine", "wideCamera", "targetCamera"],
  properties: {
    pmtilesFile: { type: "string", minLength: 1 }, pmtilesSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    styleFile: { type: "string", minLength: 1 }, styleSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    spriteJsonFile: { type: "string", minLength: 1 }, spriteJsonSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    spritePngFile: { type: "string", minLength: 1 }, spritePngSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    glyphFontFile: { type: "string", minLength: 1 }, glyphFontSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    attribution: { type: "string", minLength: 1, maxLength: 180 }, title: { type: "string", maxLength: 120 },
    coordinateCrs: { type: "string", const: "OGC:CRS84" },
    geodataBinding: { type: "object", required: ["bundleFile", "sha256"], properties: { bundleFile: { type: "string", minLength: 1 }, sha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" } }, additionalProperties: true },
    fallbackBehavior: { type: "string", const: "BLOCK" },
    zoomBounds: { type: "object", required: ["minZoom", "maxZoom"], properties: { minZoom: { type: "number", minimum: 0, maximum: 16 }, maxZoom: { type: "number", minimum: 0, maximum: 16 } }, additionalProperties: false },
    regionsGeoJsonFile: { type: "string", minLength: 1 }, regionsGeoJsonSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" }, regionIdProperty: { type: "string", minLength: 1, maxLength: 80 },
    regions: { type: "array", minItems: 1, maxItems: 96 }, legendTitle: { type: "string", minLength: 1, maxLength: 100 }, sourceLine: { type: "string", minLength: 1, maxLength: 240 },
    wideCamera: { type: "object" }, targetCamera: { type: "object" },
  },
  additionalProperties: true,
};

function validateCamera(camera, label, errors, zoomBounds) {
  if (!camera || typeof camera !== "object" || Array.isArray(camera)) { errors.push(`${label} must be an object`); return; }
  validCoordinate(camera.center, `${label}.center`, errors);
  const zoom = camera.zoom, pitch = camera.pitch ?? 0;
  if (typeof zoom !== "number" || !Number.isFinite(zoom) || zoom < 0 || zoom > 16) errors.push(`${label}.zoom must be within [0,16]`);
  if (zoomBounds && Number.isFinite(zoomBounds.minZoom) && Number.isFinite(zoomBounds.maxZoom)) validateZoomInBounds(zoom, zoomBounds, errors, `${label}.zoom`);
  if (typeof pitch !== "number" || !Number.isFinite(pitch) || pitch < 0 || pitch > 70) errors.push(`${label}.pitch must be within [0,70]`);
}

export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  validateMapAssets(params, errors);
  validateMapDataContract(params, errors);
  stringValue(params.attribution, "attribution", errors, 180);
  stringValue(params.regionIdProperty, "regionIdProperty", errors, 80);
  stringValue(params.legendTitle, "legendTitle", errors, 100);
  stringValue(params.sourceLine, "sourceLine", errors, 240);
  if (params.title !== undefined && String(params.title).length > 120) errors.push("title must be at most 120 characters");
  const file = text(params.regionsGeoJsonFile);
  if (!file) errors.push("regionsGeoJsonFile is required");
  else if (/^(?:[a-z]+:|\/|\\)/i.test(file) || file.split(/[\\/]/).includes("..")) errors.push("regionsGeoJsonFile must be a safe project-relative file");
  validateSha256(params.regionsGeoJsonSha256, "regionsGeoJsonSha256", errors);
  if (!Array.isArray(params.regions) || params.regions.length < 1 || params.regions.length > 96) errors.push("regions must contain 1-96 rows");
  else {
    const ids = new Set();
    params.regions.forEach((row, index) => {
      const id = text(row?.id);
      if (!id) errors.push(`regions[${index}].id is required`);
      else if (ids.has(id.trim().toLowerCase())) errors.push(`regions[${index}].id is duplicated`);
      ids.add(id.trim().toLowerCase());
      stringValue(row?.label, `regions[${index}].label`, errors, 80);
      if (typeof row?.value !== "number" || !Number.isFinite(row.value)) errors.push(`regions[${index}].value must be finite`);
    });
  }
  validateCamera(params.wideCamera, "wideCamera", errors, params.zoomBounds);
  validateCamera(params.targetCamera, "targetCamera", errors, params.zoomBounds);
  return { valid: errors.length === 0, errors };
}

export function choroplethCameraAt(params, progress) {
  return interpolateCamera(params.wideCamera, params.targetCamera, progress);
}

export function render({ params, look = {}, beat = {}, canvas = {} } = {}) {
  const checked = validateParams(params);
  if (!checked.valid) throw new Error(`map-choropleth: invalid params: ${checked.errors.join("; ")}`);
  const duration = beatDuration(beat), beatId = text(beat.id) || "beat", key = slug(beatId), rootId = `map-choropleth-${key}`;
  const size = resolvedCanvas(look, canvas), theme = mapTheme(look), selector = `.tr-map-choropleth[data-beat="${cssAttr(beatId)}"]`;
  const sorted = [...params.regions].sort((a, b) => Number(b.value) - Number(a.value) || String(a.id).localeCompare(String(b.id)));
  const values = sorted.map((row) => Number(row.value)), low = Math.min(...values), high = Math.max(...values);
  const body = `<div data-role="choropleth-legend"><div data-role="legend-title">${escapeHtml(params.legendTitle)}</div>${sorted.map((row, index) => `<div data-role="legend-row" data-index="${index}"><span data-role="legend-swatch" style="background:${regionColorForValue(Number(row.value),low,high,theme)}"></span><span>${escapeHtml(row.label)}</span><strong>${escapeHtml(row.value)}</strong></div>`).join("")}<div data-role="source-line">${escapeHtml(params.sourceLine)}</div></div>`;
  const html = mapRootMarkup({ treatmentId: TREATMENT_ID, beatId, rootId, title: params.title, attribution: params.attribution, width: size.width, height: size.height, body });
  const extraCss = `${selector} [data-role="choropleth-legend"]{position:absolute;right:64px;top:64px;width:430px;padding:26px 28px;background:${theme.panel}f0;border-top:7px solid ${theme.accent};color:${theme.text};z-index:8;box-shadow:0 20px 55px #0008}` +
    `${selector} [data-role="legend-title"]{font-family:${theme.displayFont};font-size:31px;font-weight:820;line-height:1.08;margin-bottom:18px}` +
    `${selector} [data-role="legend-row"]{display:grid;grid-template-columns:18px 1fr auto;align-items:center;gap:13px;min-height:38px;font-size:22px}` +
    `${selector} [data-role="legend-swatch"]{display:block;width:16px;height:16px;border-radius:3px;box-shadow:0 0 0 1px ${theme.text}55}` +
    `${selector} [data-role="legend-row"] strong{font-family:${theme.displayFont};font-weight:800;color:${theme.accent}}` +
    `${selector} [data-role="source-line"]{margin-top:18px;padding-top:15px;border-top:1px solid ${theme.muted}77;color:${theme.muted};font-size:18px;line-height:1.25}`;
  const reveal = Math.min(.35, Math.max(.01, duration * .1), duration * .4);
  const runtimeParams = {...params, __regionValueFillExpression: regionFillExpression(params, theme, low, high)};
  const timeline = `tl.fromTo(${JSON.stringify(`${selector} [data-role="choropleth-legend"]`)},{opacity:0,x:42},{opacity:1,x:0,duration:${Math.min(.5, duration * .18).toFixed(4)},ease:"power3.out"},t0+${Math.min(.18, duration * .08).toFixed(4)});` + sorted.map((_, index) => `tl.fromTo(${JSON.stringify(`${selector} [data-role="legend-row"][data-index="${index}"]`)},{opacity:0,x:18},{opacity:1,x:0,duration:${reveal.toFixed(4)},ease:"power3.out"},t0+${Math.min(.34 + index * .07, Math.max(0, duration - reveal)).toFixed(4)});`).join("") +
    mapRuntimeTimeline({ selector, rootId, mode: "choropleth", duration, params: runtimeParams, theme });
  return {
    html,
    css: baseMapCss({ selector, theme, width: size.width, height: size.height }) + extraCss,
    timeline,
    assets: mapAssets(params, [["regions-geojson", params.regionsGeoJsonFile, params.regionsGeoJsonSha256]]),
    qa: { expectText: [...new Set([params.title, params.legendTitle, params.sourceLine, ...params.regions.flatMap((row) => [String(row.label), String(row.value)]), params.attribution].filter(Boolean))], expectElements: ["map", "choropleth-legend", "legend-row", "source-line", "map-attribution"] },
  };
}
