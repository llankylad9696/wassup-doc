import {
  beatDuration, cssAttr, escapeHtml, mapTheme, resolvedCanvas, slug, stringValue, text,
  validateCoordinateCrs, validateFallbackBehavior, validateGeodataBinding, validateSha256, validGeographicCoordinate,
} from "./map-common.mjs";

export const TREATMENT_ID = "globe-corridor";
export const PARAMS_SCHEMA = {
  type: "object",
  required: ["textureFile", "textureSha256", "textureAttribution", "title", "coordinateCrs", "geodataBinding", "fallbackBehavior", "arcs"],
  properties: {
    textureFile: { type: "string", minLength: 1 }, textureSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" }, textureAttribution: { type: "string", minLength: 1, maxLength: 180 },
    title: { type: "string", minLength: 1, maxLength: 120 },
    coordinateCrs: { type: "string", const: "OGC:CRS84" },
    geodataBinding: { type: "object", required: ["bundleFile", "sha256"], properties: { bundleFile: { type: "string", minLength: 1 }, sha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" } }, additionalProperties: true },
    fallbackBehavior: { type: "string", const: "BLOCK" },
    arcs: {
      type: "array", minItems: 1, maxItems: 16,
      items: { type: "object", required: ["from", "to", "label"], properties: { from: { type: "array", minItems: 2, maxItems: 2 }, to: { type: "array", minItems: 2, maxItems: 2 }, label: { type: "string", minLength: 1, maxLength: 100 }, altitude: { type: "number", minimum: .05, maximum: .8 }, width: { type: "number", minimum: .004, maximum: .03 } } },
    },
    regions: {
      type: "array", maxItems: 24,
      items: { type: "object", required: ["coordinate", "label"], properties: { coordinate: { type: "array", minItems: 2, maxItems: 2 }, label: { type: "string", minLength: 1, maxLength: 80 }, radius: { type: "number", minimum: .03, maximum: .2 } } },
    },
    rotationStartDeg: { type: "number" }, rotationEndDeg: { type: "number" }, cameraDistance: { type: "number", minimum: 3.2, maximum: 8 },
  },
  additionalProperties: true,
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const finite = (value) => typeof value === "number" && Number.isFinite(value);

export function lonLatToUnitVector(coordinate) {
  const longitude = Number(coordinate[0]) * Math.PI / 180, latitude = Number(coordinate[1]) * Math.PI / 180, cos = Math.cos(latitude);
  return [cos * Math.cos(longitude), Math.sin(latitude), -cos * Math.sin(longitude)];
}

export function greatCirclePoint(from, to, progress, { radius = 1, altitude = 0.28 } = {}) {
  const a = lonLatToUnitVector(from), b = lonLatToUnitVector(to), p = clamp(Number(progress), 0, 1);
  const dot = clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1), angle = Math.acos(dot), sine = Math.sin(angle);
  let point;
  if (sine < 1e-7) point = [a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p, a[2] + (b[2] - a[2]) * p];
  else point = a.map((value, index) => value * Math.sin((1 - p) * angle) / sine + b[index] * Math.sin(p * angle) / sine);
  const length = Math.hypot(...point) || 1, scale = radius + altitude * Math.sin(Math.PI * p);
  return point.map((value) => value / length * scale);
}

export function greatCircleArc(from, to, { segments = 64, radius = 1, altitude = 0.28 } = {}) {
  const count = clamp(Math.round(Number(segments) || 64), 8, 128);
  return Array.from({ length: count + 1 }, (_, index) => greatCirclePoint(from, to, index / count, { radius, altitude }));
}

export function globeRotationAt(params, progress) {
  const p = clamp(Number(progress), 0, 1), eased = 1 - (1 - p) ** 3;
  return Number(params.rotationStartDeg || 0) + (Number(params.rotationEndDeg ?? 34) - Number(params.rotationStartDeg || 0)) * eased;
}

export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  const texture = text(params.textureFile);
  if (!texture) errors.push("textureFile is required");
  else if (/^(?:[a-z]+:|\/|\\)/i.test(texture) || texture.split(/[\\/]/).includes("..")) errors.push("textureFile must be a safe project-relative file");
  validateSha256(params.textureSha256, "textureSha256", errors);
  validateCoordinateCrs(params.coordinateCrs, errors);
  validateGeodataBinding(params.geodataBinding, errors);
  validateFallbackBehavior(params.fallbackBehavior, errors);
  stringValue(params.textureAttribution, "textureAttribution", errors, 180);
  stringValue(params.title, "title", errors, 120);
  if (!Array.isArray(params.arcs) || params.arcs.length < 1 || params.arcs.length > 16) errors.push("arcs must contain 1-16 rows");
  else params.arcs.forEach((arc, index) => {
    validGeographicCoordinate(arc?.from, `arcs[${index}].from`, errors);
    validGeographicCoordinate(arc?.to, `arcs[${index}].to`, errors);
    if (Array.isArray(arc?.from) && Array.isArray(arc?.to) && arc.from.length === 2 && arc.to.length === 2 && arc.from[0] === arc.to[0] && arc.from[1] === arc.to[1]) errors.push(`arcs[${index}] endpoints must be distinct`);
    stringValue(arc?.label, `arcs[${index}].label`, errors, 100);
    if (arc?.altitude !== undefined && (!finite(arc.altitude) || arc.altitude < 0.05 || arc.altitude > 0.8)) errors.push(`arcs[${index}].altitude must be within [0.05,0.8]`);
    if (arc?.width !== undefined && (!finite(arc.width) || arc.width < .004 || arc.width > .03)) errors.push(`arcs[${index}].width must be within [0.004,0.03]`);
  });
  if (params.regions !== undefined) {
    if (!Array.isArray(params.regions) || params.regions.length > 24) errors.push("regions must contain at most 24 rows");
    else params.regions.forEach((region, index) => {
      validGeographicCoordinate(region?.coordinate, `regions[${index}].coordinate`, errors);
      stringValue(region?.label, `regions[${index}].label`, errors, 80);
      if (region?.radius !== undefined && (!finite(region.radius) || region.radius < .03 || region.radius > .2)) errors.push(`regions[${index}].radius must be within [0.03,0.2]`);
    });
  }
  for (const key of ["rotationStartDeg", "rotationEndDeg"]) if (params[key] !== undefined && !finite(params[key])) errors.push(`${key} must be finite`);
  if (params.cameraDistance !== undefined && (!finite(params.cameraDistance) || params.cameraDistance < 3.2 || params.cameraDistance > 8)) errors.push("cameraDistance must be within [3.2,8]");
  return { valid: errors.length === 0, errors };
}

function runtime({ rootId, duration, params, theme, width, height }) {
  const data = JSON.stringify({ rootId, duration, params, theme, width, height }).replaceAll("</", "<\\/");
  return `{const __gData=${data},__gRoot=document.getElementById(__gData.rootId);if(__gRoot){
    const __gLocal=(file)=>{const raw=String(file||"");if(!raw||/^(?:https?:|data:|blob:|file:|\\/\\/|[A-Za-z]:[\\\\/])/i.test(raw)||raw.split(/[\\\\/]/).includes(".."))throw new Error("globe treatment requires a local project-relative asset");const url=new URL(raw,document.baseURI);if(url.origin!==document.location.origin)throw new Error("globe treatment blocked non-local asset origin");return url.href;};
    const __gVector=(coordinate)=>{const lon=Number(coordinate[0])*Math.PI/180,lat=Number(coordinate[1])*Math.PI/180,c=Math.cos(lat);return[c*Math.cos(lon),Math.sin(lat),-c*Math.sin(lon)];};
    const __gPoint=(from,to,p,radius,altitude)=>{const a=__gVector(from),b=__gVector(to),dot=Math.max(-1,Math.min(1,a[0]*b[0]+a[1]*b[1]+a[2]*b[2])),angle=Math.acos(dot),sine=Math.sin(angle);let q;if(sine<1e-7)q=a.map((value,index)=>value+(b[index]-value)*p);else q=a.map((value,index)=>value*Math.sin((1-p)*angle)/sine+b[index]*Math.sin(p*angle)/sine);const length=Math.hypot(...q)||1,scale=radius+altitude*Math.sin(Math.PI*p);return q.map(value=>value/length*scale);};
    const __gReady=(async()=>{const vendor=window.__WD_TREATMENT_VENDOR_URLS||{};const THREE=window.THREE||(vendor.three?await import(vendor.three):await import("./assets/vendor/three.module.js"));window.THREE=THREE;const canvas=__gRoot.querySelector('[data-role="globe-canvas"]'),renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,preserveDrawingBuffer:true,powerPreference:"high-performance"});renderer.setPixelRatio(1);renderer.setSize(__gData.width,__gData.height,false);renderer.outputColorSpace=THREE.SRGBColorSpace;
      const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(34,__gData.width/__gData.height,.1,100);camera.position.set(0,0,Number(__gData.params.cameraDistance||4.6));
      const globe=new THREE.Group();scene.add(globe);const water=new THREE.Mesh(new THREE.SphereGeometry(1.34,64,32),new THREE.MeshStandardMaterial({color:new THREE.Color(__gData.theme.water),roughness:.72,metalness:.03}));globe.add(water);
      const texture=await new THREE.TextureLoader().loadAsync(__gLocal(__gData.params.textureFile));texture.colorSpace=THREE.SRGBColorSpace;texture.wrapS=THREE.RepeatWrapping;const land=new THREE.Mesh(new THREE.SphereGeometry(1.347,64,32),new THREE.MeshStandardMaterial({color:new THREE.Color(__gData.theme.land),alphaMap:texture,transparent:true,roughness:.68,metalness:.02,depthWrite:false}));globe.add(land);
      const atmosphere=new THREE.Mesh(new THREE.SphereGeometry(1.41,48,24),new THREE.MeshBasicMaterial({color:new THREE.Color(__gData.theme.accent),transparent:true,opacity:.1,side:THREE.BackSide,depthWrite:false}));globe.add(atmosphere);
      scene.add(new THREE.HemisphereLight(new THREE.Color(__gData.theme.text),new THREE.Color(__gData.theme.background),2.2));const key=new THREE.DirectionalLight(new THREE.Color(__gData.theme.text),2.4);key.position.set(3,2,4);scene.add(key);
      const arcGroup=new THREE.Group(),arcLines=[];globe.add(arcGroup);for(const [index,arc] of __gData.params.arcs.entries()){const points=Array.from({length:65},(_,i)=>__gPoint(arc.from,arc.to,i/64,1.37,Number(arc.altitude||.28))).map(point=>new THREE.Vector3(...point)),curve=new THREE.CatmullRomCurve3(points),geometry=new THREE.TubeGeometry(curve,64,Number(arc.width||.011),5,false),material=new THREE.MeshBasicMaterial({color:new THREE.Color(index%2?__gData.theme.accent2:__gData.theme.accent),transparent:true,opacity:.94,depthWrite:false,depthTest:false}),line=new THREE.Mesh(geometry,material);line.userData.drawCount=geometry.index?.count||geometry.attributes.position.count;arcLines.push(line);arcGroup.add(line);}
      for(const region of __gData.params.regions||[]){const point=__gVector(region.coordinate),normal=new THREE.Vector3(...point).normalize(),radius=Number(region.radius||.065),marker=new THREE.Mesh(new THREE.SphereGeometry(.026,12,8),new THREE.MeshBasicMaterial({color:new THREE.Color(__gData.theme.accent2)})),ring=new THREE.Mesh(new THREE.RingGeometry(radius*.72,radius,28),new THREE.MeshBasicMaterial({color:new THREE.Color(__gData.theme.accent2),transparent:true,opacity:.86,side:THREE.DoubleSide,depthWrite:false}));marker.position.copy(normal).multiplyScalar(1.39);ring.position.copy(normal).multiplyScalar(1.382);ring.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),normal);globe.add(marker,ring);}
      const __gMiddle=__gData.params.arcs[0]?__gPoint(__gData.params.arcs[0].from,__gData.params.arcs[0].to,.5,1,0):[0,0,1],__gAim=Math.atan2(-__gMiddle[0],__gMiddle[2]),__gPitch=Math.atan2(__gMiddle[1],Math.hypot(__gMiddle[0],__gMiddle[2]));const renderAt=(time)=>{const p=Math.max(0,Math.min(1,(Number(time)-Number(t0))/__gData.duration)),q=1-Math.pow(1-p,3),degrees=Number(__gData.params.rotationStartDeg||0)+(Number(__gData.params.rotationEndDeg??34)-Number(__gData.params.rotationStartDeg||0))*q;globe.rotation.y=__gAim+degrees*Math.PI/180;globe.rotation.x=__gPitch+.025*Math.sin(q*Math.PI);for(const [index,line] of arcLines.entries()){const start=index/Math.max(1,arcLines.length)*.34,arcP=Math.max(0,Math.min(1,(p-start)/Math.max(.01,1-start))),count=arcP<=0?0:Math.max(6,Math.floor(line.userData.drawCount*arcP/6)*6);line.geometry.setDrawRange(0,Math.min(line.userData.drawCount,count));}renderer.render(scene,camera);globe.updateMatrixWorld(true);camera.updateMatrixWorld(true);for(const marker of __gRoot.querySelectorAll('[data-role="globe-endpoint-marker"]')){const coordinate=JSON.parse(marker.dataset.coordinate),vector=__gVector(coordinate),normal=new THREE.Vector3(...vector).normalize().applyQuaternion(globe.quaternion),point=new THREE.Vector3(...vector).multiplyScalar(1.405).applyQuaternion(globe.quaternion),projected=point.clone().project(camera),front=normal.dot(camera.position.clone().sub(point))>0,inside=projected.z>-1&&projected.z<1&&Math.abs(projected.x)<.98&&Math.abs(projected.y)<.96,visible=front&&inside;marker.style.display=visible?"block":"none";if(visible){marker.style.left=((projected.x*.5+.5)*__gData.width)+"px";marker.style.top=((-projected.y*.5+.5)*__gData.height)+"px";}}};return{renderAt};})();
    window.__hf=window.__hf||{};window.__hf.buildReady=window.__hf.buildReady||{};window.__hf.buildReady["globe-"+__gData.rootId]=__gReady.then(context=>context.renderAt(Number(window.__hfThreeTime??t0)));
    window.addEventListener("hf-seek",event=>{const time=Number(event.detail.time);if(time<t0-0.0001||time>t0+__gData.duration+0.0001)return;event.detail.waitUntil(__gReady.then(context=>context.renderAt(time)));});
  }}`;
}

export function render({ params, look = {}, beat = {}, canvas = {} } = {}) {
  const checked = validateParams(params);
  if (!checked.valid) throw new Error(`globe-corridor: invalid params: ${checked.errors.join("; ")}`);
  const duration = beatDuration(beat), beatId = text(beat.id) || "beat", key = slug(beatId), rootId = `globe-corridor-${key}`;
  const size = resolvedCanvas(look, canvas), theme = mapTheme(look), selector = `.tr-globe-corridor[data-beat="${cssAttr(beatId)}"]`;
  const labels = [...params.arcs.map((arc) => arc.label), ...(params.regions || []).map((region) => region.label)];
  const endpoints = params.arcs[0] ? [params.arcs[0].from, params.arcs[0].to] : [];
  const endpointMarkup = endpoints.map((row, index) => `<div data-role="globe-endpoint-marker" data-endpoint="${index}" data-coordinate="${escapeHtml(JSON.stringify(row))}" aria-label="Corridor ${index === 0 ? "origin" : "destination"}"></div>`).join("");
  const html = `<div id="${escapeHtml(rootId)}" class="tr-globe-corridor" data-treatment="${TREATMENT_ID}" data-beat="${escapeHtml(beatId)}" style="position:absolute;inset:0;width:${size.width}px;height:${size.height}px"><canvas data-role="globe-canvas" width="${size.width}" height="${size.height}"></canvas><div data-role="globe-shade"></div><div data-role="globe-endpoints">${endpointMarkup}</div><div data-role="globe-copy"><div data-role="globe-title">${escapeHtml(params.title)}</div>${labels.map((label, index) => `<div data-role="globe-label" data-index="${index}">${escapeHtml(label)}</div>`).join("")}</div><div data-role="globe-attribution">${escapeHtml(params.textureAttribution)}</div></div>`;
  const css = `${selector}{position:absolute;inset:0;width:${size.width}px;height:${size.height}px;overflow:hidden;background:radial-gradient(circle at 66% 46%,${theme.land},${theme.background} 58%);color:${theme.text};font-family:${theme.bodyFont};isolation:isolate}` +
    `${selector} [data-role="globe-canvas"]{position:absolute;inset:0;width:100%;height:100%;display:block}` +
    `${selector} [data-role="globe-shade"]{position:absolute;inset:0;background:linear-gradient(90deg,${theme.background}f2 0%,${theme.background}aa 34%,transparent 67%);pointer-events:none}` +
    `${selector} [data-role="globe-endpoints"]{position:absolute;inset:0;z-index:4;pointer-events:none}` +
    `${selector} [data-role="globe-endpoint-marker"]{display:none;position:absolute;width:34px;height:34px;margin:-17px 0 0 -17px;border:4px solid ${theme.text};border-radius:50%;background:${theme.accent2};box-shadow:0 0 0 5px ${theme.background}cc,0 0 20px ${theme.accent2}aa}` +
    `${selector} [data-role="globe-copy"]{position:absolute;left:74px;top:86px;width:610px;z-index:3}` +
    `${selector} [data-role="globe-title"]{padding-left:25px;border-left:8px solid ${theme.accent};font-family:${theme.displayFont};font-size:58px;font-weight:850;line-height:1.02;letter-spacing:.005em;text-wrap:balance}` +
    `${selector} [data-role="globe-label"]{display:inline-flex;margin:20px 10px 0 0;padding:10px 15px;border:1px solid ${theme.accent}99;border-radius:999px;background:${theme.panel}e6;color:${theme.text};font-family:${theme.displayFont};font-size:34px;font-weight:720}` +
    `${selector} [data-role="globe-attribution"]{position:absolute;right:34px;bottom:24px;max-width:640px;padding:9px 14px;background:${theme.panel}df;color:${theme.muted};font-size:34px;font-weight:600;z-index:3}`;
  const reveal = Math.min(.42, Math.max(.01, duration * .14), duration * .45), outro = Math.min(.32, Math.max(.01, duration * .1), duration * .3);
  const timeline = `tl.fromTo(${JSON.stringify(`${selector} [data-role="globe-title"]`)},{opacity:0,x:-38},{opacity:1,x:0,duration:${Math.min(.6, duration * .2).toFixed(4)},ease:"power3.out"},t0);` +
    labels.map((_, index) => `tl.fromTo(${JSON.stringify(`${selector} [data-role="globe-label"][data-index="${index}"]`)},{opacity:0,y:16},{opacity:1,y:0,duration:${reveal.toFixed(4)},ease:"power3.out"},t0+${Math.min(.32 + index * .08, Math.max(0, duration - reveal)).toFixed(4)});`).join("") +
    `tl.fromTo(${JSON.stringify(`${selector} [data-role="globe-attribution"]`)},{opacity:0,y:12},{opacity:1,y:0,duration:${Math.min(.34, duration * .15).toFixed(4)},ease:"power3.out"},t0+${Math.min(.2, duration * .08).toFixed(4)});` +
    `tl.to(${JSON.stringify(selector)},{opacity:0,duration:${outro.toFixed(4)},ease:"power2.in"},t0+${Math.max(0, duration - outro).toFixed(4)});` + runtime({ rootId, duration, params, theme, width: size.width, height: size.height });
  return {
    html, css, timeline,
    assets: [
      { role: "natural-earth-texture", file: params.textureFile, sha256: text(params.textureSha256).toLowerCase() },
      { role: "geodata-binding", file: params.geodataBinding.bundleFile || params.geodataBinding.file || params.geodataBinding.manifestFile, sha256: text(params.geodataBinding.sha256 || params.geodataBinding.manifestSha256 || params.geodataBinding.bundleSha256).toLowerCase() },
    ],
    qa: { expectText: [...new Set([params.title, ...labels, params.textureAttribution])], expectElements: ["globe-canvas", "globe-title", "globe-label", "globe-attribution"] },
  };
}
