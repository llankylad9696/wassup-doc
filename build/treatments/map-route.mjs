import {
  baseMapCss, beatDuration, clamp, cssAttr, escapeHtml, interpolateLongitude, mapAssets,
  mapRootMarkup, mapRuntimeTimeline, mapTheme, resolvedCanvas, slug, stringValue, text,
  validateMapAssets, validateMapDataContract, validateZoomInBounds, validCoordinate,
} from "./map-common.mjs";

export const TREATMENT_ID = "map-route";
export const PARAMS_SCHEMA = {
  type: "object",
  required: ["pmtilesFile", "pmtilesSha256", "styleFile", "styleSha256", "spriteJsonFile", "spriteJsonSha256", "spritePngFile", "spritePngSha256", "glyphFontFile", "glyphFontSha256", "attribution", "coordinateCrs", "geodataBinding", "fallbackBehavior", "zoomBounds", "coordinates", "startLabel", "endLabel", "zoom"],
  properties: {
    pmtilesFile: { type: "string", minLength: 1 }, pmtilesSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    styleFile: { type: "string", minLength: 1 }, styleSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    spriteJsonFile: { type: "string", minLength: 1 }, spriteJsonSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    spritePngFile: { type: "string", minLength: 1 }, spritePngSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    glyphFontFile: { type: "string", minLength: 1 }, glyphFontSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
    attribution: { type: "string", minLength: 1, maxLength: 180 }, title: { type: "string", maxLength: 120 },
    coordinates: { type: "array", minItems: 2, maxItems: 128 }, startLabel: { type: "string", minLength: 1, maxLength: 60 }, endLabel: { type: "string", minLength: 1, maxLength: 60 },
    coordinateCrs: { type: "string", const: "OGC:CRS84" },
    geodataBinding: { type: "object", required: ["bundleFile", "sha256"], properties: { bundleFile: { type: "string", minLength: 1 }, sha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" } }, additionalProperties: true },
    fallbackBehavior: { type: "string", const: "BLOCK" },
    zoomBounds: { type: "object", required: ["minZoom", "maxZoom"], properties: { minZoom: { type: "number", minimum: 0, maximum: 16 }, maxZoom: { type: "number", minimum: 0, maximum: 16 } }, additionalProperties: false },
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

function addNormalRouteLabelCandidates(timeline) {
  const anchor = "candidates=[];for(let gap=34;gap<=202;gap+=24)";
  const withNormals = "candidates=[];const nearest=line.reduce((best,point,index)=>{const distance=Math.hypot(point[0]-anchor.x,point[1]-anchor.y);return distance<best.distance?{index,distance}:best;},{index:0,distance:Infinity}).index,before=line[Math.max(0,nearest-1)]||line[nearest],after=line[Math.min(line.length-1,nearest+1)]||line[nearest],dx=after[0]-before[0],dy=after[1]-before[1],length=Math.hypot(dx,dy)||1,nx=-dy/length,ny=dx/length;for(let normalGap=34;normalGap<=202;normalGap+=24){for(const sign of [1,-1]){const centerX=anchor.x+nx*normalGap*sign,centerY=anchor.y+ny*normalGap*sign,rect={left:centerX-boxWidth/2,top:centerY-boxHeight/2,right:centerX+boxWidth/2,bottom:centerY+boxHeight/2},key=\"normal:\"+sign+\":\"+normalGap;candidates.push({rect,key});}}for(let gap=34;gap<=202;gap+=24)";
  if (!timeline.includes(anchor)) throw new Error("map-route runtime is missing its route-label candidate insertion point");
  return timeline.replace(anchor, withNormals);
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
  const bounds = params.zoomBounds || { minZoom: 0, maxZoom: 16 };
  return { center: route.coordinate, zoom: clamp(Number(params.zoom) - .65, Number(bounds.minZoom), Number(bounds.maxZoom)), bearing: Number.isFinite(bearing) ? bearing : 0, pitch: Number(params.pitch || 36) };
}

export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  validateMapAssets(params, errors);
  validateMapDataContract(params, errors);
  stringValue(params.attribution, "attribution", errors, 180);
  stringValue(params.startLabel, "startLabel", errors, 60);
  stringValue(params.endLabel, "endLabel", errors, 60);
  if (params.title !== undefined && String(params.title).length > 120) errors.push("title must be at most 120 characters");
  if (!Array.isArray(params.coordinates) || params.coordinates.length < 2 || params.coordinates.length > 128) errors.push("coordinates must contain 2-128 points");
  else {
    params.coordinates.forEach((coordinate, index) => validCoordinate(coordinate, `coordinates[${index}]`, errors));
    for (let index = 1; index < params.coordinates.length; index += 1) {
      const prior = params.coordinates[index - 1], current = params.coordinates[index];
      if (Array.isArray(prior) && Array.isArray(current) && prior.length === 2 && current.length === 2 && prior[0] === current[0] && prior[1] === current[1]) errors.push(`coordinates[${index}] duplicates the preceding route point`);
    }
  }
  const zoom = params.zoom, pitch = params.pitch ?? 36;
  if (typeof zoom !== "number" || !Number.isFinite(zoom) || zoom < 0 || zoom > 16) errors.push("zoom must be within [0,16]");
  if (params.zoomBounds && typeof params.zoomBounds === "object" && Number.isFinite(params.zoomBounds.minZoom) && Number.isFinite(params.zoomBounds.maxZoom)) validateZoomInBounds(params.zoom, params.zoomBounds, errors, "zoom");
  if (typeof pitch !== "number" || !Number.isFinite(pitch) || pitch < 0 || pitch > 70) errors.push("pitch must be within [0,70]");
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
  const leaders = `<svg data-role="map-route-label-leaders" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}" aria-hidden="true">${labels.map((_, index) => `<line data-role="map-route-label-leader" data-index="${index}" x1="0" y1="0" x2="0" y2="0"/>`).join("")}</svg>`;
  const body = leaders + labels.map((row, index) => `<div data-role="map-waypoint" data-kind="${row.kind}" data-coordinate="${escapeHtml(JSON.stringify(row.coordinate))}" data-index="${index}">${escapeHtml(row.label)}</div>`).join("");
  const html = mapRootMarkup({ treatmentId: TREATMENT_ID, beatId, rootId, title: params.title, attribution: params.attribution, width: size.width, height: size.height, body });
  const reveal = Math.min(.42, Math.max(.01, duration * .14), duration * .45);
  const routeRuntime = addNormalRouteLabelCandidates(mapRuntimeTimeline({ selector, rootId, mode: "route", duration, params, theme }));
  const timeline = labels.map((_, index) => `tl.fromTo(${JSON.stringify(`${selector} [data-role="map-waypoint"][data-index="${index}"]`)},{opacity:1,scale:.85},{opacity:1,scale:1,duration:${reveal.toFixed(4)},ease:"power3.out"},t0);`).join("") + routeRuntime;
  return {
    html,
    css: baseMapCss({ selector, theme, width: size.width, height: size.height }),
    timeline,
    assets: mapAssets(params),
    qa: { expectText: [...new Set([params.title, params.startLabel, params.endLabel, ...(params.waypoints || []).map((row) => row.label), params.attribution].filter(Boolean).map(String))], expectElements: ["map", "map-waypoint", "map-attribution"] },
  };
}
