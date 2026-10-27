export const OSM_ATTRIBUTION = "© OpenStreetMap contributors, Protomaps";

import {brandComponentAttributes} from "./brand_components.mjs";

const FALLBACK = Object.freeze({
  background: "#101827", land: "#263B4A", water: "#173B59", road: "#B6C7D1",
  accent: "#62D6E8", accent2: "#FFB86B", text: "#F4F1EA", muted: "#AAB4BE",
  panel: "#152331", displayFont: "Arial, sans-serif", bodyFont: "Arial, sans-serif",
});
const text = (value) => String(value ?? "").trim();
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const MAP_COORDINATE_CRS = "OGC:CRS84";
const ROUTE_STROKE_WIDTH_PX = 26;
// Provide a rasterization and reprojection margin above the required 16px floor.
const ROUTE_LABEL_CLEARANCE_PX = 64;
const SHA256_PATTERN = /^[a-f0-9]{64}$/i;
export const escapeHtml = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
export const cssAttr = (value) => String(value ?? "").replaceAll("\\", "\\\\").replaceAll('"', '\\"');
export const slug = (value) => text(value).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "beat";
const cssToken = (value, fallback) => {
  const candidate = text(value).replace(/[;{}<>`]/g, "");
  return candidate || fallback;
};

function paletteValue(palette, keys, fallback) {
  for (const key of keys) if (text(palette?.[key])) return cssToken(palette[key], fallback);
  return fallback;
}

export function mapTheme(look = {}) {
  const palette = look?.palette || {}, typography = look?.typography || {};
  return {
    background: paletteValue(palette, ["background", "ink", "navy", "deep"], FALLBACK.background),
    land: paletteValue(palette, ["surfaceAlt", "panel", "land", "brownmid"], FALLBACK.land),
    water: paletteValue(palette, ["water", "blue", "cool", "background"], FALLBACK.water),
    road: paletteValue(palette, ["line", "border", "muted", "paper"], FALLBACK.road),
    accent: paletteValue(palette, ["signal", "accent", "highlight", "butter"], FALLBACK.accent),
    accent2: paletteValue(palette, ["secondary", "danger", "terra", "warm"], FALLBACK.accent2),
    text: paletteValue(palette, ["text", "paper", "white", "cream"], FALLBACK.text),
    muted: paletteValue(palette, ["muted", "secondaryText", "brownmid"], FALLBACK.muted),
    panel: paletteValue(palette, ["surface", "panel", "ink", "brown"], FALLBACK.panel),
    displayFont: cssToken(typography.display || typography.heading || typography.fontFamily, FALLBACK.displayFont),
    bodyFont: cssToken(typography.body || typography.fontFamily || typography.display, FALLBACK.bodyFont),
  };
}

export function resolvedCanvas(look = {}, canvas = {}) {
  return {
    width: Number(canvas.width) > 0 ? Number(canvas.width) : Number(look?.canvas?.width) || 1920,
    height: Number(canvas.height) > 0 ? Number(canvas.height) : Number(look?.canvas?.height) || 1080,
    fps: Number(canvas.fps) > 0 ? Number(canvas.fps) : Number(look?.canvas?.fps) || 30,
  };
}

export function validCoordinate(value, label, errors) {
  if (!Array.isArray(value) || value.length !== 2 || value.some((part) => !finite(part))) {
    errors.push(`${label} must be [longitude,latitude]`);
    return false;
  }
  const [longitude, latitude] = value;
  if (longitude < -180 || longitude > 180 || latitude < -85.05112878 || latitude > 85.05112878) {
    errors.push(`${label} is outside Web Mercator bounds`);
    return false;
  }
  return true;
}

export function validGeographicCoordinate(value, label, errors) {
  if (!Array.isArray(value) || value.length !== 2 || value.some((part) => !finite(part))) {
    errors.push(`${label} must be [longitude,latitude]`);
    return false;
  }
  const [longitude, latitude] = value;
  if (longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
    errors.push(`${label} is outside CRS84 coordinate bounds`);
    return false;
  }
  return true;
}

export function validateCoordinateCrs(value, errors, label = "coordinateCrs") {
  if (value !== MAP_COORDINATE_CRS) errors.push(`${label} must be ${MAP_COORDINATE_CRS} (longitude,latitude)`);
}

export function validateSha256(value, label, errors) {
  if (typeof value !== "string" || !SHA256_PATTERN.test(value)) errors.push(`${label} must be a SHA-256 hex digest`);
}

export function validateGeodataBinding(value, errors) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    errors.push("geodataBinding is required and must be an object");
    return;
  }
  const file = text(value.bundleFile || value.file || value.manifestFile);
  if (!file) errors.push("geodataBinding.bundleFile is required");
  else if (/^(?:[a-z]+:|\/|\\)/i.test(file) || file.split(/[\\/]/).includes("..")) errors.push("geodataBinding.bundleFile must be a safe project-relative file");
  validateSha256(value.sha256 || value.manifestSha256 || value.bundleSha256, "geodataBinding.sha256", errors);
}

export function validateZoomBounds(value, errors, label = "zoomBounds") {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    errors.push(`${label} must be an object with minZoom and maxZoom`);
    return false;
  }
  const { minZoom, maxZoom } = value;
  if (!finite(minZoom) || !finite(maxZoom) || minZoom < 0 || maxZoom > 16 || minZoom > maxZoom) {
    errors.push(`${label} must be ordered numeric bounds within [0,16]`);
    return false;
  }
  return true;
}

export function validateZoomInBounds(value, bounds, errors, label) {
  if (!finite(value)) {
    errors.push(`${label} must be a finite number`);
    return;
  }
  if (value < bounds.minZoom || value > bounds.maxZoom) errors.push(`${label} must be within zoomBounds [${bounds.minZoom},${bounds.maxZoom}]`);
}

export function validateFallbackBehavior(value, errors) {
  if (value !== "BLOCK") errors.push("fallbackBehavior must be BLOCK so unknown geographic data is not rendered");
}

export function validBounds(value, label, errors) {
  if (!Array.isArray(value) || value.length !== 4 || value.some((part) => !finite(part))) {
    errors.push(`${label} must be [west,south,east,north]`);
    return false;
  }
  const [west, south, east, north] = value;
  if (west < -180 || west > 180 || east < -180 || east > 180 || south < -85.05112878 || north > 85.05112878 || south >= north) {
    errors.push(`${label} is outside Web Mercator bounds or unordered`);
    return false;
  }
  return true;
}

export function validateMapAssets(params, errors) {
  const assetHashes = {
    pmtilesFile: "pmtilesSha256", styleFile: "styleSha256", spriteJsonFile: "spriteJsonSha256",
    spritePngFile: "spritePngSha256", glyphFontFile: "glyphFontSha256",
  };
  for (const key of Object.keys(assetHashes)) {
    const value = text(params?.[key]);
    if (!value) errors.push(`${key} is required`);
    else if (/^(?:[a-z]+:|\/|\\)/i.test(value) || value.split(/[\\/]/).includes("..")) errors.push(`${key} must be a safe project-relative file`);
    validateSha256(params?.[assetHashes[key]], assetHashes[key], errors);
  }
  if (params?.worldGeoJsonFile !== undefined) {
    const value = text(params.worldGeoJsonFile);
    if (!value) errors.push("worldGeoJsonFile must be a non-empty project-relative file");
    else if (/^(?:[a-z]+:|\/|\\)/i.test(value) || value.split(/[\\/]/).includes("..")) errors.push("worldGeoJsonFile must be a safe project-relative file");
    validateSha256(params.worldGeoJsonSha256, "worldGeoJsonSha256", errors);
  }
  if (!text(params?.attribution)) errors.push("attribution is required");
}

export function validateMapDataContract(params, errors) {
  validateCoordinateCrs(params?.coordinateCrs, errors);
  validateGeodataBinding(params?.geodataBinding, errors);
  validateFallbackBehavior(params?.fallbackBehavior, errors);
  return validateZoomBounds(params?.zoomBounds, errors);
}

export function mapAssets(params, extra = []) {
  const rows = [
    ["pmtiles", params.pmtilesFile, params.pmtilesSha256],
    ["style", params.styleFile, params.styleSha256],
    ["sprite-json", params.spriteJsonFile, params.spriteJsonSha256],
    ["sprite-image", params.spritePngFile, params.spritePngSha256],
    ["glyph-font", params.glyphFontFile, params.glyphFontSha256],
    ["world-geojson", params.worldGeoJsonFile, params.worldGeoJsonSha256],
    ["geodata-binding", params.geodataBinding?.bundleFile || params.geodataBinding?.file || params.geodataBinding?.manifestFile, params.geodataBinding?.sha256 || params.geodataBinding?.manifestSha256 || params.geodataBinding?.bundleSha256],
    ...extra,
  ];
  return rows.filter(([, file]) => text(file)).map(([role, file, hash]) => ({ role, file: text(file), ...(text(hash) ? { sha256: text(hash).toLowerCase() } : {}) }));
}

function shortestDelta(from, to, period) {
  return ((to - from + period / 2) % period + period) % period - period / 2;
}

export function interpolateLongitude(from, to, progress) {
  const value = Number(from) + shortestDelta(Number(from), Number(to), 360) * clamp(Number(progress), 0, 1);
  return ((value + 540) % 360) - 180;
}

export function interpolateCamera(from, to, progress) {
  const p = clamp(Number(progress), 0, 1);
  const eased = 1 - (1 - p) ** 3;
  const a = from || {}, b = to || {};
  const ac = Array.isArray(a.center) ? a.center : [0, 0], bc = Array.isArray(b.center) ? b.center : ac;
  return {
    center: [interpolateLongitude(ac[0], bc[0], eased), Number(ac[1]) + (Number(bc[1]) - Number(ac[1])) * eased],
    zoom: Number(a.zoom ?? 2) + (Number(b.zoom ?? a.zoom ?? 2) - Number(a.zoom ?? 2)) * eased,
    bearing: Number(a.bearing ?? 0) + shortestDelta(Number(a.bearing ?? 0), Number(b.bearing ?? a.bearing ?? 0), 360) * eased,
    pitch: Number(a.pitch ?? 0) + (Number(b.pitch ?? a.pitch ?? 0) - Number(a.pitch ?? 0)) * eased,
  };
}

export function baseMapCss({ selector, theme, width, height }) {
  return `${selector}{position:absolute;inset:0;width:${width}px;height:${height}px;overflow:hidden;background:${theme.background};color:${theme.text};font-family:${theme.bodyFont};isolation:isolate}` +
    `${selector} [data-role="map"]{position:absolute;inset:0;width:100%;height:100%;background:${theme.water}}` +
    `${selector} .maplibregl-canvas{outline:none}` +
    `${selector} [data-role="map-snapshot"]{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1}` +
    `${selector} [data-role="map-vignette"]{position:absolute;inset:0;pointer-events:none;background:radial-gradient(circle at 50% 45%,transparent 40%,${theme.background}66 100%);z-index:3}` +
    `${selector} [data-role="map-title"]{position:absolute;left:72px;top:64px;max-width:940px;padding:20px 28px;border-left:7px solid ${theme.accent};background:${theme.panel}e8;color:${theme.text};font-family:${theme.displayFont};font-size:64px;font-weight:820;line-height:1.04;letter-spacing:.01em;z-index:8;box-shadow:0 18px 50px #0007}` +
    `${selector} [data-role="map-attribution"]{position:absolute;right:34px;bottom:24px;max-width:820px;padding:10px 16px;background:${theme.panel}e6;color:${theme.muted};font-family:${theme.bodyFont};font-size:44px;font-weight:600;line-height:1.2;text-align:right;z-index:10}` +
    `${selector} [data-role="map-pin"]{position:absolute;width:34px;height:34px;margin:-17px 0 0 -17px;border:7px solid ${theme.text};border-radius:50%;background:${theme.accent2};box-shadow:0 0 0 9px ${theme.accent2}55,0 12px 30px #0009;z-index:7;will-change:transform}` +
    `${selector} [data-role="map-route-label-leaders"]{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:7}` +
    `${selector} [data-role="map-route-label-leader"]{stroke:${theme.accent2};stroke-width:4;stroke-linecap:round;opacity:.92;vector-effect:non-scaling-stroke;filter:drop-shadow(0 1px 3px #0009);visibility:hidden}` +
    `${selector} [data-role="map-label"],${selector} [data-role="map-waypoint"]{position:absolute;max-width:620px;padding:14px 20px;background:${theme.panel}ee;border-left:5px solid ${theme.accent};border-radius:7px;color:${theme.text};font-family:${theme.displayFont};font-size:48px;font-weight:760;line-height:1.08;white-space:normal;box-shadow:0 12px 34px #0008;z-index:8;will-change:transform}`;
}

function lifecycleTimeline(selector, duration) {
  const intro = Math.min(0.55, Math.max(0.01, duration * 0.18), duration * 0.48);
  const outro = Math.min(0.35, Math.max(0.01, duration * 0.12), duration * 0.32);
  const outroAt = Math.max(0, duration - outro);
  return `tl.fromTo(${JSON.stringify(`${selector} [data-role="map-title"]`)},{opacity:0,y:-28},{opacity:1,y:0,duration:${intro.toFixed(4)},ease:"power3.out"},t0);` +
    `tl.fromTo(${JSON.stringify(`${selector} [data-role="map-attribution"]`)},{opacity:0,y:14},{opacity:1,y:0,duration:${Math.min(intro, .38).toFixed(4)},ease:"power3.out"},t0+${Math.min(intro * .35, outroAt).toFixed(4)});` +
    `tl.to(${JSON.stringify(selector)},{opacity:0,duration:${outro.toFixed(4)},ease:"power2.in"},t0+${outroAt.toFixed(4)});`;
}

export function layoutRouteLabels({ line, labels, width, height, reservedRects = [], strokeWidth = 26, clearance = 64 }) {
  const fail = () => { throw new Error("MAP_ROUTE_LABEL_LAYOUT_UNSAFE: invalid or unsatisfiable route label layout"); };
  const positive = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
  if (!positive(width) || !positive(height) || !positive(strokeWidth) || !positive(clearance) || !Array.isArray(line) || line.length < 2 || !Array.isArray(labels) || !labels.length || !Array.isArray(reservedRects)) fail();
  if (line.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) || line.every((p) => p[0] === line[0][0] && p[1] === line[0][1])) fail();
  const ids = new Set();
  for (const label of labels) {
    if (!label || !Number.isInteger(label.index) || ids.has(label.index) || !Number.isInteger(label.anchorIndex) || label.anchorIndex < 0 || label.anchorIndex >= line.length || !positive(label.width) || !positive(label.height)) fail();
    ids.add(label.index);
  }
  const validRect = (r) => r && [r.left, r.top, r.right, r.bottom].every(Number.isFinite) && r.right >= r.left && r.bottom >= r.top;
  if (reservedRects.some((r) => !validRect(r))) fail();
  const pointRect = (p, r) => Math.hypot(Math.max(r.left - p[0], 0, p[0] - r.right), Math.max(r.top - p[1], 0, p[1] - r.bottom));
  const pointSegment = (p, a, b) => { const dx=b[0]-a[0],dy=b[1]-a[1],d=dx*dx+dy*dy;if(!d)return Math.hypot(p[0]-a[0],p[1]-a[1]);const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/d));return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy); };
  const orient = (a,b,c) => { const v=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);return Math.abs(v)<1e-7?0:v>0?1:-1; };
  const on = (a,b,p) => p[0]>=Math.min(a[0],b[0])-1e-7&&p[0]<=Math.max(a[0],b[0])+1e-7&&p[1]>=Math.min(a[1],b[1])-1e-7&&p[1]<=Math.max(a[1],b[1])+1e-7;
  const intersects = (a,b,c,d) => { const x=orient(a,b,c),y=orient(a,b,d),z=orient(c,d,a),w=orient(c,d,b);return x*y<0&&z*w<0||x===0&&on(a,b,c)||y===0&&on(a,b,d)||z===0&&on(c,d,a)||w===0&&on(c,d,b); };
  const segRect = (a,b,r) => { const corners=[[r.left,r.top],[r.right,r.top],[r.right,r.bottom],[r.left,r.bottom]];if(pointRect(a,r)===0||pointRect(b,r)===0||corners.some((p,i)=>intersects(a,b,p,corners[(i+1)%4])))return 0;return Math.min(pointRect(a,r),pointRect(b,r),...corners.map((p)=>pointSegment(p,a,b))); };
  const routeRect = (r) => Math.min(...line.slice(1).map((p,i)=>segRect(line[i],p,r)));
  const boxGap = (a,b,gap=8) => !(a.left < b.right+gap && a.right > b.left-gap && a.top < b.bottom+gap && a.bottom > b.top-gap);
  const edgeIntersection = (a,n,r) => { const t=[];if(n[0]){t.push((r.left-a[0])/n[0],(r.right-a[0])/n[0]);}if(n[1]){t.push((r.top-a[1])/n[1],(r.bottom-a[1])/n[1]);}const good=t.filter(v=>v>0).sort((x,y)=>x-y);for(const v of good){const x=a[0]+n[0]*v,y=a[1]+n[1]*v;if(x>=r.left-1e-6&&x<=r.right+1e-6&&y>=r.top-1e-6&&y<=r.bottom+1e-6)return[x,y];}return null; };
  const occupied=[];const output=[];
  for(const label of labels){const anchor=line[label.anchorIndex];let tangent=null;
    if(label.anchorIndex===0){for(let i=1;i<line.length&&!tangent;i++){const dx=line[i][0]-anchor[0],dy=line[i][1]-anchor[1];if(Math.hypot(dx,dy)>1e-9)tangent=[dx,dy];}}
    else if(label.anchorIndex===line.length-1){for(let i=line.length-2;i>=0&&!tangent;i--){const dx=anchor[0]-line[i][0],dy=anchor[1]-line[i][1];if(Math.hypot(dx,dy)>1e-9)tangent=[dx,dy];}}
    else {let p=label.anchorIndex-1,q=label.anchorIndex+1;while(p>=0&&Math.hypot(line[label.anchorIndex][0]-line[p][0],line[label.anchorIndex][1]-line[p][1])<1e-9)p--;while(q<line.length&&Math.hypot(line[q][0]-line[label.anchorIndex][0],line[q][1]-line[label.anchorIndex][1])<1e-9)q++;if(p>=0&&q<line.length)tangent=[line[q][0]-line[p][0],line[q][1]-line[p][1]];if(!tangent||Math.hypot(...tangent)<1e-9){tangent=null;for(let i=label.anchorIndex+1;i<line.length&&!tangent;i++){const d=[line[i][0]-anchor[0],line[i][1]-anchor[1]];if(Math.hypot(...d)>1e-9)tangent=d;}}}
    if(!tangent||Math.hypot(...tangent)<1e-9)fail();const length=Math.hypot(...tangent),normal=[-tangent[1]/length,tangent[0]/length],start=Math.abs(normal[0])*label.width/2+Math.abs(normal[1])*label.height/2+strokeWidth/2+clearance;let selected=null;
    for(let distance=start;distance<=2*Math.hypot(width,height)+1e-8&&!selected;distance+=24)for(const sign of [1,-1]){const center=[anchor[0]+normal[0]*distance*sign,anchor[1]+normal[1]*distance*sign],rect={left:center[0]-label.width/2,top:center[1]-label.height/2,right:center[0]+label.width/2,bottom:center[1]+label.height/2};if(rect.left<24||rect.top<24||rect.right>width-24||rect.bottom>height-24||routeRect(rect)-strokeWidth/2<clearance||reservedRects.some(r=>!boxGap(rect,r))||occupied.some(r=>!boxGap(rect,r)))continue;const direction=[normal[0]*sign,normal[1]*sign],leaderEnd=edgeIntersection(anchor,direction,rect);if(!leaderEnd)continue;selected={index:label.index,rect,anchor:[...anchor],normal,leaderEnd,placementKey:"normal:"+sign+":"+distance,clearance:routeRect(rect)-strokeWidth/2};break;}
    if(!selected)fail();occupied.push(selected.rect);output.push(selected);
  }
  return output;
}

/** Browser source installed inside the host GSAP timeline. All resource URLs are local-only. */
export function mapRuntimeTimeline({ selector, rootId, mode, duration, params, theme }) {
  // At country scale, a narrow coastline inlet can fall within the extract probe's pixel averaging window.
  // Overlap the choropleth fill edge by four pixels while retaining the unsimplified source and basemap roads.
  // Emit this addition only for choropleth so locator and route timelines remain byte-identical.
  const choroplethEdgeLayer = mode === "choropleth" ? 'const roadIndex=styleLayers.findIndex(layer=>layer.id==="map-roads"),edgeBefore=styleLayers.slice(roadIndex+1).find(layer=>layer.type==="symbol")?.id;map.addLayer({id:"wd-choropleth-edge",type:"line",source:"wd-choropleth",layout:{"line-join":"round","line-cap":"round"},paint:{"line-color":fill,"line-width":8,"line-opacity":1}},edgeBefore);if(!map.getLayer("wd-choropleth-edge"))throw new Error("choropleth edge layer missing after add");' : "";
  const data = JSON.stringify({ rootId, mode, duration, params, theme }).replaceAll("</", "<\\/");
  return `${lifecycleTimeline(selector, duration)}
  {const __wdData=${data};const __wdRoot=document.getElementById(__wdData.rootId);if(__wdRoot){
    const __wdLocal=(file)=>{const raw=String(file||"");if(!raw||/^(?:https?:|data:|blob:|file:|\\/\\/|[A-Za-z]:[\\\\/])/i.test(raw)||raw.split(/[\\\\/]/).includes(".."))throw new Error("map treatment requires a local project-relative asset");const url=new URL(raw,document.baseURI);if(url.origin!==document.location.origin)throw new Error("map treatment blocked non-local asset origin");return url.href;};
    const __wdJson=async(file)=>{const response=await fetch(__wdLocal(file),{credentials:"same-origin"});if(!response.ok)throw new Error("local map asset failed: "+response.status);return response.json();};
    const __wdClamp=(v,a,b)=>Math.max(a,Math.min(b,v));const __wdLon=(a,b,p)=>{const d=((b-a+540)%360)-180;return ((a+d*p+540)%360)-180;};
    const __wdCamera=(a,b,p)=>{const t=__wdClamp(p,0,1),q=t*t*(3-2*t),ac=a.center||[0,0],bc=b.center||ac,bd=((Number(b.bearing||0)-Number(a.bearing||0)+540)%360)-180;return{center:[__wdLon(Number(ac[0]),Number(bc[0]),q),Number(ac[1])+(Number(bc[1])-Number(ac[1]))*q],zoom:Number(a.zoom??2)+(Number(b.zoom??a.zoom??2)-Number(a.zoom??2))*q,bearing:Number(a.bearing||0)+bd*q,pitch:Number(a.pitch||0)+(Number(b.pitch||a.pitch||0)-Number(a.pitch||0))*q};};
    const __wdDist=(a,b)=>{const r=Math.PI/180,p1=a[1]*r,p2=b[1]*r,dp=(b[1]-a[1])*r,dl=(((b[0]-a[0]+540)%360)-180)*r,h=Math.sin(dp/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;return 2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));};
      const __wdPoint=(points,p)=>{if(points.length===1)return{coordinate:points[0],segment:0,prefix:[points[0]]};const lengths=[],total=points.slice(1).reduce((sum,point,i)=>{const value=__wdDist(points[i],point);lengths.push(value);return sum+value;},0),target=__wdClamp(p,0,1)*(total||1);let walked=0;for(let i=0;i<lengths.length;i+=1){const next=walked+lengths[i];if(target<=next||i===lengths.length-1){const q=lengths[i]>0?(target-walked)/lengths[i]:0,coord=[__wdLon(points[i][0],points[i+1][0],q),points[i][1]+(points[i+1][1]-points[i][1])*q];return{coordinate:coord,segment:i,prefix:[...points.slice(0,i+1),coord]};}walked=next;}return{coordinate:points.at(-1),segment:points.length-2,prefix:points};};
    const __wdAcquireRealRaf=()=>{const clock=window.__HF_VIRTUAL_TIME__,__wdRaf="request"+"AnimationFrame",__wdCancel="cancel"+"AnimationFrame";if(typeof clock?.["original"+__wdRaf[0].toUpperCase()+__wdRaf.slice(1)]!=="function")return()=>{};const lease=window.__wdRealRafLease||(window.__wdRealRafLease={count:0,raf:null,cancel:null});if(lease.count++===0){lease.raf=window[__wdRaf];lease.cancel=window[__wdCancel];lease.date=window.Date;lease.perfNow=Object.getOwnPropertyDescriptor(window.performance,"now");window[__wdRaf]=clock["original"+__wdRaf[0].toUpperCase()+__wdRaf.slice(1)];window[__wdCancel]=clock["originalCancelAnimationFrame"]||lease.cancel;const realDate=window.Date.prototype.constructor;if(realDate!==window.Date&&typeof realDate["now"]==="function")window.Date=realDate;const realNow=Object.getPrototypeOf(window.performance)?.now;if(typeof realNow==="function")Object.defineProperty(window.performance,"now",{configurable:true,value:realNow.bind(window.performance)});}let released=false;return()=>{if(released)return;released=true;lease.count=Math.max(0,lease.count-1);if(lease.count===0){window[__wdRaf]=lease.raf;window[__wdCancel]=lease.cancel;window.Date=lease.date;if(lease.perfNow)Object.defineProperty(window.performance,"now",lease.perfNow);else delete window.performance.now;}};};
    const __wdIdle=(map,action,requirePaint=false)=>new Promise((resolve,reject)=>{let done=false,timer=0,quietTimer=0,paintCount=0;const release=__wdAcquireRealRaf(),clock=window.__HF_VIRTUAL_TIME__,setRealTimeout=clock?.["originalSetTimeout"]||window.setTimeout.bind(window),clearRealTimeout=clock?.["originalClearTimeout"]||window.clearTimeout.bind(window);const cleanup=()=>{map.off("idle",onIdle);map.off("render",onRender);map.off("error",onError);if(timer)clearRealTimeout(timer);if(quietTimer)clearRealTimeout(quietTimer);release();};const finish=()=>{if(done)return;done=true;cleanup();resolve();};const fail=error=>{if(done)return;done=true;cleanup();reject(error);};const scheduleFinish=()=>{if(quietTimer)clearRealTimeout(quietTimer);quietTimer=setRealTimeout(()=>{if(requirePaint&&paintCount<2){map.triggerRepaint();scheduleFinish();return;}if(typeof map.areTilesLoaded==="function"&&!map.areTilesLoaded()){scheduleFinish();return;}finish();},300);},onIdle=scheduleFinish,onRender=()=>{paintCount++;scheduleFinish();},onError=event=>fail(event.error||new Error("map treatment render failed"));map.on("idle",onIdle);map.on("render",onRender);map.on("error",onError);timer=setRealTimeout(()=>fail(new Error("map treatment render did not settle within 15s")),15000);try{action();map.triggerRepaint();scheduleFinish();}catch(error){fail(error);}});
    const __wdInitRelease=__wdAcquireRealRaf();const __wdReady=(async()=>{try{if(document.fonts?.ready)await document.fonts.ready;const vendor=window.__WD_TREATMENT_VENDOR_URLS||{};const maplibregl=window.maplibregl||(vendor.maplibre?await import(vendor.maplibre):await import("./assets/vendor/maplibre-gl.mjs"));if(vendor.maplibreWorker&&maplibregl.setWorkerUrl)maplibregl.setWorkerUrl(vendor.maplibreWorker);const pmtiles=window.pmtiles;if(!pmtiles?.Protocol)throw new Error("pmtiles 4.5.0 browser bundle was not preloaded");window.__wdPmtilesProtocol ||= new pmtiles.Protocol();if(!window.__wdPmtilesProtocolInstalled){maplibregl.addProtocol("pmtiles",window.__wdPmtilesProtocol.tile);window.__wdPmtilesProtocolInstalled=true;}
      const style=await __wdJson(__wdData.params.styleFile);style.sources.basemap.url="pmtiles://"+__wdLocal(__wdData.params.pmtilesFile);if(__wdData.mode==="choropleth")style.layers=(style.layers||[]).filter(layer=>layer.type!=="symbol"&&layer.id!=="map-roads");const needsSprite=(style.layers||[]).some(layer=>{const layout=layer.layout||{};return layout["icon-image"]!==undefined||layout["fill-pattern"]!==undefined||layout["line-pattern"]!==undefined;});if(needsSprite)style.sprite=__wdLocal(__wdData.params.spriteJsonFile).replace(/\\.json$/i,"");else delete style.sprite;style.metadata={...(style.metadata||{}),"wassup-doc:labelFont":__wdData.theme.displayFont};style.transition={duration:0,delay:0};
      for(const layer of style.layers||[]){if(layer.id==="map-background")layer.paint={...(layer.paint||{}),"background-color":__wdData.theme.water};if(layer.id==="map-land"||layer.id==="map-landuse")layer.paint={...(layer.paint||{}),"fill-color":__wdData.theme.land};if(layer.id==="map-water")layer.paint={...(layer.paint||{}),"fill-color":__wdData.theme.water};if(layer.id==="map-roads")layer.paint={...(layer.paint||{}),"line-color":__wdData.theme.road,"line-width":5};}
      const mapNode=__wdRoot.querySelector('[data-role="map"]');const initial=__wdData.params.wideCamera||__wdData.params.camera||{center:[0,0],zoom:1};const __wdMapInitErrors=[];const map=new maplibregl.Map({container:mapNode,style,center:initial.center,zoom:initial.zoom,bearing:initial.bearing||0,pitch:initial.pitch||0,interactive:false,attributionControl:false,fadeDuration:0,canvasContextAttributes:{preserveDrawingBuffer:true},transformRequest:(url)=>{if(String(url).startsWith("pmtiles://"))return{url};const target=new URL(url,document.baseURI);if(target.origin!==document.location.origin)throw new Error("map treatment blocked render-time network");return{url:target.href};}});map.on("error",event=>__wdMapInitErrors.push(event.error||new Error("MapLibre initialization error")));const __wdGl=map.getCanvas(),__wdSnapshot=document.createElement("canvas"),__wdSnapshotContext=__wdSnapshot.getContext("2d",{alpha:false});__wdSnapshot.dataset.role="map-snapshot";mapNode.appendChild(__wdSnapshot);const __wdCopy=()=>{const width=__wdGl.width,height=__wdGl.height;if(__wdSnapshot.width!==width)__wdSnapshot.width=width;if(__wdSnapshot.height!==height)__wdSnapshot.height=height;__wdSnapshotContext.drawImage(__wdGl,0,0,width,height);__wdGl.style.visibility="hidden";};
      // W785 (user-approved 2026-10-27): bounded, observable readiness. A map counts as ready only when loaded(), isStyleLoaded() and
      // areTilesLoaded() all hold, rechecked on load/styledata/sourcedata/idle and on a 250 ms real-time poll; one recovery at 20 s;
      // a map-specific error at 60 s. It is registered for the HyperFrames maplibre adapter only once ready, so a missed load event can
      // no longer hang the engine's render-ready gate.
      const __wdMapState=()=>({loaded:Boolean(map.loaded()),style:typeof map.isStyleLoaded==="function"?Boolean(map.isStyleLoaded()):null,tiles:typeof map.areTilesLoaded==="function"?Boolean(map.areTilesLoaded()):null});
      await new Promise((resolve,reject)=>{const clock=window.__HF_VIRTUAL_TIME__,setRealTimeout=clock?.["originalSetTimeout"]||window.setTimeout.bind(window),clearRealTimeout=clock?.["originalClearTimeout"]||window.clearTimeout.bind(window),events=["load","styledata","sourcedata","idle"];let done=false,recovered=false,poll=0,recover=0,deadline=0;const isReady=()=>{const s=__wdMapState();return s.loaded&&s.style!==false&&s.tiles!==false;};const cleanup=()=>{for(const name of events)map.off(name,check);map.off("error",onError);clearRealTimeout(poll);clearRealTimeout(recover);clearRealTimeout(deadline);};const finish=()=>{if(done)return;done=true;cleanup();resolve();};const fail=error=>{if(done)return;done=true;cleanup();reject(error);};const check=()=>{if(!done&&isReady())finish();};const onError=event=>fail(event.error||new Error("MapLibre load failed"));const tick=()=>{check();if(!done)poll=setRealTimeout(tick,250);};for(const name of events)map.on(name,check);map.on("error",onError);recover=setRealTimeout(()=>{if(done)return;recovered=true;map.resize();if(__wdMapState().style===false)map.setStyle(style,{diff:false});map.triggerRepaint();},20000);deadline=setRealTimeout(()=>{const s=__wdMapState();fail(new Error("map treatment "+__wdData.rootId+" not ready after 60s (loaded="+s.loaded+", styleLoaded="+s.style+", tilesLoaded="+s.tiles+", recovery="+recovered+")"));},60000);tick();});
      map.resize();(window.__hfMaplibre ||= []).push(map);
      const addGeo=(id,data,type,paint,beforeId)=>{if(map.getSource(id))return;map.addSource(id,{type:"geojson",data});map.addLayer({id,type,source:id,paint},beforeId);};
      const __wdWorldReady=__wdData.params.worldGeoJsonFile?__wdJson(__wdData.params.worldGeoJsonFile).then(world=>{if(!world||world.type!=="FeatureCollection"||!Array.isArray(world.features))throw new Error("declared world GeoJSON is malformed");map.addSource("wd-world-base",{type:"geojson",data:world,buffer:512,tolerance:0});const layers=map.getStyle().layers||[],before=layers.find(layer=>layer.id==="map-water"||layer.id==="map-roads"||layer.type==="symbol")?.id;map.addLayer({id:"wd-world-base-fill",type:"fill",source:"wd-world-base",paint:{"fill-color":__wdData.theme.land,"fill-opacity":1}},before);if(!map.getSource("wd-world-base")||!map.getLayer("wd-world-base-fill"))throw new Error("world base source/layer missing after add");}):Promise.resolve();
      let regionData=null;if(__wdData.mode==="locator"&&Array.isArray(__wdData.params.regionRing)){regionData={type:"Feature",properties:{},geometry:{type:"Polygon",coordinates:[__wdData.params.regionRing]}};addGeo("wd-region-ring",regionData,"line",{"line-color":__wdData.theme.accent,"line-width":6,"line-opacity":.9});}
      if(__wdData.mode==="route"){const full={type:"Feature",properties:{},geometry:{type:"LineString",coordinates:__wdData.params.coordinates}};addGeo("wd-route-ghost",full,"line",{"line-color":__wdData.theme.road,"line-width":9,"line-opacity":.42});addGeo("wd-route-live",full,"line",{"line-color":__wdData.theme.accent,"line-width":${ROUTE_STROKE_WIDTH_PX},"line-opacity":1});}
      // Keep full country geometry across generated source-tile clips; unsimplified buffered edges avoid antialiased gaps at the local extract boundary.
      if(__wdData.mode==="choropleth"){await __wdWorldReady;const geo=await __wdJson(__wdData.params.regionsGeoJsonFile);if(!geo||geo.type!=="FeatureCollection"||!Array.isArray(geo.features))throw new Error("choropleth GeoJSON is malformed");const seen=new Set();for(const row of __wdData.params.regions){const id=String(row.id).trim().toLowerCase();const matches=geo.features.filter(f=>String(f.properties?.[__wdData.params.regionIdProperty]??f.id??"").trim().toLowerCase()===id);if(seen.has(id)||matches.length!==1||!["Polygon","MultiPolygon"].includes(matches[0].geometry?.type)||!Array.isArray(matches[0].geometry?.coordinates)||!matches[0].geometry.coordinates.length)throw new Error("choropleth region missing or malformed: "+id);seen.add(id);}map.addSource("wd-choropleth",{type:"geojson",data:geo,buffer:512,tolerance:0});const fill=__wdData.params.__regionValueFillExpression;if(!Array.isArray(fill))throw new Error("map-choropleth requires a per-region value fill expression");const styleLayers=map.getStyle().layers||[],before=styleLayers.find(layer=>layer.id==="map-roads"||layer.type==="symbol")?.id;map.addLayer({id:"wd-choropleth-fill",type:"fill",source:"wd-choropleth",paint:{"fill-color":fill,"fill-outline-color":fill,"fill-opacity":1}},before);if(!map.getSource("wd-choropleth")||!map.getLayer("wd-choropleth-fill"))throw new Error("choropleth source/layer missing after add");${choroplethEdgeLayer}}
      const place=(node,coordinate,dx=18,dy=-18)=>{const p=map.project(coordinate);node.style.left=p.x.toFixed(3)+"px";node.style.top=p.y.toFixed(3)+"px";node.style.marginLeft=dx+"px";node.style.marginTop=dy+"px";};
      const __wdLayoutRouteLabels=(${layoutRouteLabels.toString()});const __wdPlaceRouteLabels=(line)=>{const rootRect=__wdRoot.getBoundingClientRect(),rootWidth=__wdRoot.clientWidth,rootHeight=__wdRoot.clientHeight,scaleX=rootWidth/rootRect.width,scaleY=rootHeight/rootRect.height,toLocal=(r)=>({left:(r.left-rootRect.left)*scaleX,top:(r.top-rootRect.top)*scaleY,right:(r.right-rootRect.left)*scaleX,bottom:(r.bottom-rootRect.top)*scaleY}),reserved=[...__wdRoot.querySelectorAll('[data-role="map-title"],[data-role="map-attribution"]')].map(n=>toLocal(n.getBoundingClientRect())),nodes=[...__wdRoot.querySelectorAll('[data-role="map-waypoint"]')],placements=__wdLayoutRouteLabels({line,labels:nodes.map(node=>({index:Number(node.dataset.index),anchorIndex:Number(node.dataset.routeVertexIndex),width:node.offsetWidth,height:node.offsetHeight,kind:node.dataset.kind})),width:rootWidth,height:rootHeight,reservedRects:reserved,strokeWidth:26,clearance:64});__wdRoot.dataset.routeStrokeWidthPx=String(26);__wdRoot.dataset.routePlacements=JSON.stringify(placements);for(const placement of placements){const node=nodes.find(n=>Number(n.dataset.index)===placement.index);node.style.left=placement.rect.left.toFixed(3)+"px";node.style.top=placement.rect.top.toFixed(3)+"px";node.style.marginLeft="0px";node.style.marginTop="0px";node.dataset.routePlacement=placement.placementKey;const leader=__wdRoot.querySelector('[data-role="map-route-label-leader"][data-index="'+placement.index+'"]');if(leader){leader.setAttribute("x1",placement.anchor[0].toFixed(3));leader.setAttribute("y1",placement.anchor[1].toFixed(3));leader.setAttribute("x2",placement.leaderEnd[0].toFixed(3));leader.setAttribute("y2",placement.leaderEnd[1].toFixed(3));leader.style.visibility="visible";}}};const __wdMarkSeam=()=>{const b=__wdData.params.extractBounds;if(!Array.isArray(b))return;const lons=[Number(b[0]),Number(b[2])],lats=[-33.76,-33.78,-34.035];__wdRoot.dataset.extractBoundarySamples=JSON.stringify(lons.flatMap((longitude,side)=>lats.map(lat=>{const p=map.project([longitude,lat]);return{x:p.x,y:p.y,lat,side:side===0?"west":"east"};})));};map.on("render",__wdMarkSeam);const renderAt=(time)=>{const progress=__wdClamp((Number(time)-Number(t0))/__wdData.duration,0,1);return Promise.resolve(__wdWorldReady).then(()=>__wdIdle(map,()=>{if(__wdData.mode==="locator"){const camera=__wdCamera(__wdData.params.wideCamera,__wdData.params.targetCamera,progress);map.jumpTo(camera);__wdMarkSeam();const pin=__wdRoot.querySelector('[data-role="map-pin"]'),label=__wdRoot.querySelector('[data-role="map-label"]');if(pin)place(pin,__wdData.params.targetCamera.center,0,0);if(label)place(label,__wdData.params.targetCamera.center,24,-54);}else if(__wdData.mode==="route"){const route=__wdPoint(__wdData.params.coordinates,progress);map.getSource("wd-route-live")?.setData({type:"Feature",properties:{},geometry:{type:"LineString",coordinates:route.prefix}});const first=__wdData.params.coordinates[0],last=__wdData.params.coordinates.at(-1),center=[__wdLon(Number(first[0]),Number(last[0]),.5),(Number(first[1])+Number(last[1]))/2],prior=route.prefix[Math.max(0,route.prefix.length-2)]||route.coordinate,dl=((route.coordinate[0]-prior[0]+540)%360)-180,followBearing=Math.atan2(dl,route.coordinate[1]-prior[1])*180/Math.PI,bearing=Number.isFinite(Number(__wdData.params.bearing))?Number(__wdData.params.bearing):(Number.isFinite(followBearing)?followBearing:0);map.jumpTo({center,zoom:__wdClamp(Number(__wdData.params.zoom)-.65,Number(__wdData.params.zoomBounds.minZoom),Number(__wdData.params.zoomBounds.maxZoom)),bearing,pitch:__wdData.params.pitch||0});__wdMarkSeam();const fullRouteScreen=__wdData.params.coordinates.map(coordinate=>{const p=map.project(coordinate);return[p.x,p.y];});__wdRoot.dataset.routeScreenLine=JSON.stringify(fullRouteScreen);__wdPlaceRouteLabels(fullRouteScreen);}else{const camera=__wdCamera(__wdData.params.wideCamera,__wdData.params.targetCamera,progress);map.jumpTo(camera);__wdMarkSeam();}},__wdData.mode==="choropleth").then(()=>{if(__wdMapInitErrors.length)throw __wdMapInitErrors[0];__wdCopy();}));};
      await __wdWorldReady;return{map,renderAt,worldReady:__wdWorldReady};}finally{__wdInitRelease();}})();
    window.__hf=window.__hf||{};window.__hf.buildReady=window.__hf.buildReady||{};const __wdBuild=__wdReady.then(()=>undefined,error=>{if(typeof window.__hfStartupError!=="string")window.__hfStartupError="[map-treatment] "+String(error?.message||error);throw error;});__wdBuild.catch(()=>{});window.__hf.buildReady["map-"+__wdData.rootId]=__wdBuild;window.__hf.mapBuildReady=window.__hf.mapBuildReady||{};window.__hf.mapBuildReady["map-"+__wdData.rootId]=__wdReady;
    window.addEventListener("hf-seek",event=>{const time=Number(event.detail.time);if(time<t0-0.0001||time>t0+__wdData.duration+0.0001)return;const pending=__wdReady.then(context=>context.renderAt(time));event.detail.waitUntil(pending);});
  }}`;
}

export function mapRootMarkup({ treatmentId, beatId, rootId, title, attribution, width, height, body = "" }) {
  return `<div id="${escapeHtml(rootId)}" class="tr-${escapeHtml(treatmentId)}" data-treatment="${escapeHtml(treatmentId)}" data-beat="${escapeHtml(beatId)}" style="position:absolute;inset:0;width:${width}px;height:${height}px"><div data-role="map"></div><div data-role="map-vignette"></div>${title ? `<div data-role="map-title" ${brandComponentAttributes("title-card")}>${escapeHtml(title)}</div>` : ""}${body}<div data-role="map-attribution" ${brandComponentAttributes("source-card")}>${escapeHtml(attribution)}</div></div>`;
}

export function beatDuration(beat) {
  const duration = Number(beat?.durationSec);
  if (!(duration > 0)) throw new Error("map treatment: beat.durationSec must be greater than zero");
  return duration;
}

export function stringValue(value, label, errors, max = 180) {
  const normalized = text(value);
  if (!normalized) errors.push(`${label} is required`);
  else if (normalized.length > max) errors.push(`${label} must be at most ${max} characters`);
  return normalized;
}

export { clamp, finite, text };
