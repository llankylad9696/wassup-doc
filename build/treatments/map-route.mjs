import {
  baseMapCss, beatDuration, clamp, cssAttr, escapeHtml, interpolateLongitude, mapAssets,
  mapRootMarkup, mapRuntimeTimeline, mapTheme, resolvedCanvas, slug, stringValue, text,
  validateMapAssets, validCoordinate,
} from "./map-common.mjs";

export const TREATMENT_ID = "map-route";
export const PARAMS_SCHEMA = {
  type: "object",
  required: ["pmtilesFile", "styleFile", "spriteJsonFile", "spritePngFile", "glyphFontFile", "attribution", "coordinates", "startLabel", "endLabel", "zoom"],
  properties: {
    pmtilesFile: { type: "string", minLength: 1 }, styleFile: { type: "string", minLength: 1 },
    spriteJsonFile: { type: "string", minLength: 1 }, spritePngFile: { type: "string", minLength: 1 }, glyphFontFile: { type: "string", minLength: 1 },
    attribution: { type: "string", minLength: 1, maxLength: 180 }, title: { type: "string", maxLength: 120 },
    coordinates: { type: "array", minItems: 2, maxItems: 128 }, startLabel: { type: "string", minLength: 1, maxLength: 60 }, endLabel: { type: "string", minLength: 1, maxLength: 60 },
    waypoints: { type: "array", maxItems: 24 }, zoom: { type: "number", minimum: 0, maximum: 16 }, pitch: { type: "number", minimum: 0, maximum: 70 },
  },
  additionalProperties: true,
};

function angularDistance(a, b) {
  const radians = Math.PI / 180, latA = a[1] * radians, latB = b[1] * radians;
  const dLat = (b[1] - a[1]) * radians, dLon = (((b[0] - a[0] + 540) % 360) - 180) * radians;
  const haversine = Math.sin(dLat / 2) ** 2 + Math.cos(latA) * Math.cos(latB) * Math.sin(dLon / 2) ** 2;
  return 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(Math.max(0, 1 - haversine)));
}

export function interpolateRoute(coordinates, progress) {
  const points = coordinates.map((point) => point.map(Number));
  if (points.length === 1) return { coordinate: points[0], segment: 0, prefix: [points[0]] };
  const lengths = points.slice(1).map((point, index) => angularDistance(points[index], point));
  const total = lengths.reduce((sum, value) => sum + value, 0);
  const target = clamp(Number(progress), 0, 1) * (total || 1);
  let walked = 0;
  for (let index = 0; index < lengths.length; index += 1) {
    const next = walked + lengths[index];
    if (target <= next || index === lengths.length - 1) {
      const amount = lengths[index] > 0 ? (target - walked) / lengths[index] : 0;
      const coordinate = [interpolateLongitude(points[index][0], points[index + 1][0], amount), points[index][1] + (points[index + 1][1] - points[index][1]) * amount];
      return { coordinate, segment: index, prefix: [...points.slice(0, index + 1), coordinate] };
    }
    walked = next;
  }
  return { coordinate: points.at(-1), segment: points.length - 2, prefix: points };
}

export function routeCameraAt(params, progress) {
  const route = interpolateRoute(params.coordinates, progress);
  const previous = route.prefix[Math.max(0, route.prefix.length - 2)] || route.coordinate;
  const longitudeDelta = ((Number(route.coordinate[0]) - Number(previous[0]) + 540) % 360) - 180;
  const bearing = Math.atan2(longitudeDelta, route.coordinate[1] - previous[1]) * 180 / Math.PI;
  return { center: route.coordinate, zoom: Number(params.zoom), bearing: Number.isFinite(bearing) ? bearing : 0, pitch: Number(params.pitch || 36) };
}

export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  validateMapAssets(params, errors);
  stringValue(params.attribution, "attribution", errors, 180);
  stringValue(params.startLabel, "startLabel", errors, 60);
  stringValue(params.endLabel, "endLabel", errors, 60);
  if (params.title !== undefined && String(params.title).length > 120) errors.push("title must be at most 120 characters");
  if (!Array.isArray(params.coordinates) || params.coordinates.length < 2 || params.coordinates.length > 128) errors.push("coordinates must contain 2-128 points");
  else params.coordinates.forEach((coordinate, index) => validCoordinate(coordinate, `coordinates[${index}]`, errors));
  const zoom = Number(params.zoom), pitch = Number(params.pitch ?? 36);
  if (!Number.isFinite(zoom) || zoom < 0 || zoom > 16) errors.push("zoom must be within [0,16]");
  if (!Number.isFinite(pitch) || pitch < 0 || pitch > 70) errors.push("pitch must be within [0,70]");
  if (params.waypoints !== undefined) {
    if (!Array.isArray(params.waypoints) || params.waypoints.length > 24) errors.push("waypoints must contain at most 24 rows");
    else params.waypoints.forEach((row, index) => {
      if (!row || typeof row !== "object" || !Number.isInteger(row.index) || row.index < 0 || row.index >= (params.coordinates?.length || 0)) errors.push(`waypoints[${index}].index is invalid`);
      stringValue(row?.label, `waypoints[${index}].label`, errors, 60);
    });
  }
  return { valid: errors.length === 0, errors };
}

export function render({ params, look = {}, beat = {}, canvas = {} } = {}) {
  const checked = validateParams(params);
  if (!checked.valid) throw new Error(`map-route: invalid params: ${checked.errors.join("; ")}`);
  const duration = beatDuration(beat), beatId = text(beat.id) || "beat", key = slug(beatId), rootId = `map-route-${key}`;
  const size = resolvedCanvas(look, canvas), theme = mapTheme(look), selector = `.tr-map-route[data-beat="${cssAttr(beatId)}"]`;
  const labels = [
    { coordinate: params.coordinates[0], label: params.startLabel, kind: "start" },
    ...(params.waypoints || []).map((row) => ({ coordinate: params.coordinates[row.index], label: row.label, kind: "waypoint" })),
    { coordinate: params.coordinates.at(-1), label: params.endLabel, kind: "end" },
  ];
  const body = labels.map((row, index) => `<div data-role="map-waypoint" data-kind="${row.kind}" data-coordinate="${escapeHtml(JSON.stringify(row.coordinate))}" data-index="${index}">${escapeHtml(row.label)}</div>`).join("");
  const html = mapRootMarkup({ treatmentId: TREATMENT_ID, beatId, rootId, title: params.title, attribution: params.attribution, width: size.width, height: size.height, body });
  const reveal = Math.min(.42, Math.max(.01, duration * .14), duration * .45);
  const timeline = labels.map((_, index) => `tl.fromTo(${JSON.stringify(`${selector} [data-role="map-waypoint"][data-index="${index}"]`)},{opacity:0,scale:.85},{opacity:1,scale:1,duration:${reveal.toFixed(4)},ease:"power3.out"},t0+${Math.min(duration * .12 + index * .08, Math.max(0, duration - reveal)).toFixed(4)});`).join("") +
    mapRuntimeTimeline({ selector, rootId, mode: "route", duration, params, theme });
  return {
    html,
    css: baseMapCss({ selector, theme, width: size.width, height: size.height }),
    timeline,
    assets: mapAssets(params),
    qa: { expectText: [...new Set([params.title, params.startLabel, params.endLabel, ...(params.waypoints || []).map((row) => row.label), params.attribution].filter(Boolean).map(String))], expectElements: ["map", "map-waypoint", "map-attribution"] },
  };
}
