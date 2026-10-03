import {
  baseMapCss, beatDuration, cssAttr, escapeHtml, interpolateCamera, mapAssets, mapRootMarkup,
  mapRuntimeTimeline, mapTheme, resolvedCanvas, slug, stringValue, validateMapAssets, validateMapDataContract,
  validateZoomInBounds, validCoordinate,
} from "./map-common.mjs";

export const TREATMENT_ID = "map-locator";
export const PARAMS_SCHEMA = {
  type: "object",
  required: ["pmtilesFile", "pmtilesSha256", "styleFile", "styleSha256", "spriteJsonFile", "spriteJsonSha256", "spritePngFile", "spritePngSha256", "glyphFontFile", "glyphFontSha256", "attribution", "coordinateCrs", "geodataBinding", "fallbackBehavior", "zoomBounds", "label", "wideCamera", "targetCamera"],
  properties: {
    pmtilesFile: { type: "string", minLength: 1 }, pmtilesSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    styleFile: { type: "string", minLength: 1 }, styleSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    spriteJsonFile: { type: "string", minLength: 1 }, spriteJsonSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    spritePngFile: { type: "string", minLength: 1 }, spritePngSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    glyphFontFile: { type: "string", minLength: 1 }, glyphFontSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    attribution: { type: "string", minLength: 1, maxLength: 180 }, title: { type: "string", maxLength: 120 }, label: { type: "string", minLength: 1, maxLength: 80 },
    coordinateCrs: { type: "string", const: "OGC:CRS84" },
    geodataBinding: { type: "object", required: ["bundleFile", "sha256"], properties: { bundleFile: { type: "string", minLength: 1 }, sha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" } }, additionalProperties: true },
    fallbackBehavior: { type: "string", const: "BLOCK" },
    zoomBounds: { type: "object", required: ["minZoom", "maxZoom"], properties: { minZoom: { type: "number", minimum: 0, maximum: 16 }, maxZoom: { type: "number", minimum: 0, maximum: 16 } }, additionalProperties: false },
    wideCamera: { type: "object" }, targetCamera: { type: "object" }, regionRing: { type: "array", minItems: 4, maxItems: 256 },
  },
  additionalProperties: true,
};

function validateCamera(camera, label, errors, zoomBounds) {
  if (!camera || typeof camera !== "object" || Array.isArray(camera)) { errors.push(`${label} must be an object`); return; }
  validCoordinate(camera.center, `${label}.center`, errors);
  const zoom = camera.zoom;
  if (typeof zoom !== "number" || !Number.isFinite(zoom) || zoom < 0 || zoom > 16) errors.push(`${label}.zoom must be within [0,16]`);
  if (zoomBounds && Number.isFinite(zoomBounds.minZoom) && Number.isFinite(zoomBounds.maxZoom)) validateZoomInBounds(zoom, zoomBounds, errors, `${label}.zoom`);
  for (const key of ["bearing", "pitch"]) if (camera[key] !== undefined && (typeof camera[key] !== "number" || !Number.isFinite(camera[key]))) errors.push(`${label}.${key} must be finite`);
  if (camera.pitch !== undefined && (camera.pitch < 0 || camera.pitch > 70)) errors.push(`${label}.pitch must be within [0,70]`);
}

export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  validateMapAssets(params, errors);
  validateMapDataContract(params, errors);
  stringValue(params.attribution, "attribution", errors, 180);
  stringValue(params.label, "label", errors, 80);
  if (params.title !== undefined && String(params.title).length > 120) errors.push("title must be at most 120 characters");
  validateCamera(params.wideCamera, "wideCamera", errors, params.zoomBounds);
  validateCamera(params.targetCamera, "targetCamera", errors, params.zoomBounds);
  if (params.regionRing !== undefined) {
    if (!Array.isArray(params.regionRing) || params.regionRing.length < 4 || params.regionRing.length > 256) errors.push("regionRing must contain 4-256 coordinates");
    else {
      params.regionRing.forEach((coordinate, index) => validCoordinate(coordinate, `regionRing[${index}]`, errors));
      const first = params.regionRing[0], last = params.regionRing.at(-1);
      if (Array.isArray(first) && Array.isArray(last) && (Number(first[0]) !== Number(last[0]) || Number(first[1]) !== Number(last[1]))) errors.push("regionRing must be closed");
    }
  }
  return { valid: errors.length === 0, errors };
}

export function locatorCameraAt(params, progress) {
  return interpolateCamera(params.wideCamera, params.targetCamera, progress);
}

export function render({ params, look = {}, beat = {}, canvas = {} } = {}) {
  const checked = validateParams(params);
  if (!checked.valid) throw new Error(`map-locator: invalid params: ${checked.errors.join("; ")}`);
  const duration = beatDuration(beat), beatId = String(beat.id || "beat"), key = slug(beatId), rootId = `map-locator-${key}`;
  const size = resolvedCanvas(look, canvas), theme = mapTheme(look), selector = `.tr-map-locator[data-beat="${cssAttr(beatId)}"]`;
  const body = `<div data-role="map-pin" aria-hidden="true"></div><div data-role="map-label">${escapeHtml(params.label)}</div>`;
  const html = mapRootMarkup({ treatmentId: TREATMENT_ID, beatId, rootId, title: params.title, attribution: params.attribution, width: size.width, height: size.height, body });
  const reveal = Math.min(.5, Math.max(.01, duration * .18), duration * .5);
  const pin = JSON.stringify(`${selector} [data-role="map-pin"]`);
  const pulseDuration = Math.min(.14, duration * .08);
  const pulseAt = Math.max(reveal, duration - pulseDuration * 2);
  const timeline = `tl.fromTo(${pin},{opacity:0,scale:.35,y:-30},{opacity:1,scale:1,y:0,duration:${reveal.toFixed(4)},ease:"back.out(1.7)"},t0);` +
    `tl.to(${pin},{scale:1.2,duration:${pulseDuration.toFixed(4)},ease:"power1.out",yoyo:true,repeat:1},t0+${pulseAt.toFixed(4)});` +
    `tl.fromTo(${JSON.stringify(`${selector} [data-role="map-label"]`)},{opacity:0,x:18},{opacity:1,x:0,duration:${reveal.toFixed(4)},ease:"power3.out"},t0+${Math.min(.12, duration * .08).toFixed(4)});` +
    mapRuntimeTimeline({ selector, rootId, mode: "locator", duration, params, theme });
  return {
    html,
    css: baseMapCss({ selector, theme, width: size.width, height: size.height }),
    timeline,
    assets: mapAssets(params),
    qa: { expectText: [...new Set([params.title, params.label, params.attribution].filter(Boolean).map(String))], expectElements: ["map", "map-pin", "map-label", "map-attribution"] },
  };
}
