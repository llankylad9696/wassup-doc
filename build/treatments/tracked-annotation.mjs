/** Seek-safe tracked annotation overlay for reviewed video. */
import { validateTrackingResult } from "../tools/tracking_worker.mjs";

export const TREATMENT_ID = "tracked-annotation";

const VARIANTS = ["ring", "bracket", "label-follow", "spotlight"];
const MAX_LABEL_LENGTH = 40;
export const PARAMS_SCHEMA = {
  type: "object",
  required: ["trackingResult", "transformMapping", "label", "style"],
  additionalProperties: true,
  properties: {
    trackingResult: { type: "object" },
    transformMapping: { type: "object" },
    label: { type: "string", maxLength: MAX_LABEL_LENGTH },
    style: { type: "string", enum: VARIANTS },
  },
};

const FALLBACK = { accent: "#FFC53D", ink: "#101827", paper: "#FFFFFF", muted: "#64748B", body: "Arial, sans-serif", display: "Arial, sans-serif" };
const text = value => typeof value === "string" ? value : "";
const finite = value => typeof value === "number" && Number.isFinite(value);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const escapeHtml = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const cssToken = (value, fallback) => { const token = String(value ?? "").replace(/[;{}<>`]/g, "").trim(); return token || fallback; };
const cssFont = (value, fallback) => cssToken(value, fallback).replaceAll('"', "'");
const jsString = value => JSON.stringify(String(value ?? ""));

function colors(look = {}) {
  const palette = look?.palette || {}, typography = look?.typography || {};
  return {
    accent: cssToken(palette.accent || palette.signal || palette.butter || palette.terra, FALLBACK.accent),
    ink: cssToken(palette.ink || palette.brown || palette.navy, FALLBACK.ink),
    paper: cssToken(palette.paper || palette.white || palette.cream, FALLBACK.paper),
    muted: cssToken(palette.muted || palette.brownmid || palette.slate, FALLBACK.muted),
    body: cssFont(typography.body || typography.display, FALLBACK.body),
    display: cssFont(typography.display || typography.title, FALLBACK.display),
  };
}

function resolvedCanvas(look, canvas) {
  const source = canvas && typeof canvas === "object" ? canvas : {}, fallback = look?.canvas || {};
  return {
    width: Number(source.width) > 0 ? Number(source.width) : Number(fallback.width) > 0 ? Number(fallback.width) : 1920,
    height: Number(source.height) > 0 ? Number(source.height) : Number(fallback.height) > 0 ? Number(fallback.height) : 1080,
    fps: Number(source.fps) > 0 ? Number(source.fps) : Number(fallback.fps) > 0 ? Number(fallback.fps) : 30,
  };
}

function validKeyframe(row, index) {
  const errors = [];
  for (const key of ["t", "x", "y", "w", "h", "confidence"]) if (!finite(Number(row?.[key]))) errors.push(`keyframes[${index}].${key} must be finite`);
  if (["x", "y", "w", "h"].every(key => finite(Number(row?.[key])))) {
    if (Number(row.x) < 0 || Number(row.x) > 1 || Number(row.y) < 0 || Number(row.y) > 1 || Number(row.w) <= 0 || Number(row.w) > 1 || Number(row.h) <= 0 || Number(row.h) > 1) errors.push(`keyframes[${index}] bbox must be normalized`);
    if (Number(row.x) + Number(row.w) > 1.000001 || Number(row.y) + Number(row.h) > 1.000001) errors.push(`keyframes[${index}] bbox must stay inside canvas`);
  }
  return errors;
}

export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  const result = params.trackingResult;
  if (!result || typeof result !== "object" || Array.isArray(result)) errors.push("trackingResult must be a validated TrackingResultV1 object");
  else {
    const checked = validateTrackingResult(result);
    errors.push(...checked.errors);
    if (!sameTransform(params.transformMapping, result.transformMapping)) errors.push("transformMapping must match TrackingResultV1.transformMapping");
    if (Array.isArray(result.keyframes)) result.keyframes.forEach((row, index) => errors.push(...validKeyframe(row, index)));
  }
  if (typeof params.label !== "string" || !params.label.trim()) errors.push("label must be a non-empty string");
  else if (params.label.length > MAX_LABEL_LENGTH) errors.push(`label exceeds ${MAX_LABEL_LENGTH} characters`);
  if (!VARIANTS.includes(text(params.style).trim().toLowerCase())) errors.push(`style must be one of: ${VARIANTS.join(", ")}`);
  return { valid: errors.length === 0, errors };
}

function beatId(beat) { return text(beat?.id).trim() || "beat"; }
function duration(beat) { const value = Number(beat?.durationSec); return finite(value) && value > 0 ? value : 1; }
function mediaAsset(media) {
  if (typeof media === "string" && media.trim()) return { file: media.trim() };
  if (!media || typeof media !== "object") return null;
  const file = media.file || media.path || media.src;
  if (!text(file).trim()) return null;
  return { file: String(file), ...(text(media.sha256 || media.fileSha256) ? { sha256: String(media.sha256 || media.fileSha256) } : {}) };
}

function normalizedRows(rows) {
  return rows.map(row => ({ t: Number(row.t), x: Number(row.x), y: Number(row.y), w: Number(row.w), h: Number(row.h), confidence: Number(row.confidence), lost: Boolean(row.lost) })).sort((a, b) => a.t - b.t);
}

function sameTransform(a, b) {
  return Boolean(a && b && ["cropX", "cropY", "cropW", "cropH"].every(key => a.sourceToRender?.[key] === b.sourceToRender?.[key]) && a.timeScale === b.timeScale && a.timeOffsetSec === b.timeOffsetSec);
}

/** Map a source-video-normalized bbox through the displayed video's object-fit transform. */
export function mapVideoNormalizedBbox({ bbox, videoWidth, videoHeight, containerWidth, containerHeight, objectFit = "contain", objectPositionX = .5, objectPositionY = .5 } = {}) {
  const sourceWidth = Math.max(1, Number(videoWidth) || Number(containerWidth) || 1);
  const sourceHeight = Math.max(1, Number(videoHeight) || Number(containerHeight) || 1);
  const targetWidth = Math.max(1, Number(containerWidth) || 1);
  const targetHeight = Math.max(1, Number(containerHeight) || 1);
  const fit = String(objectFit || "contain").toLowerCase();
  const scale = fit === "cover"
    ? Math.max(targetWidth / sourceWidth, targetHeight / sourceHeight)
    : fit === "fill"
      ? null
      : Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  const renderedWidth = scale === null ? targetWidth : sourceWidth * scale;
  const renderedHeight = scale === null ? targetHeight : sourceHeight * scale;
  const offsetX = (targetWidth - renderedWidth) * Math.max(0, Math.min(1, Number(objectPositionX) || 0));
  const offsetY = (targetHeight - renderedHeight) * Math.max(0, Math.min(1, Number(objectPositionY) || 0));
  return {
    x: offsetX + Number(bbox.x) * renderedWidth,
    y: offsetY + Number(bbox.y) * renderedHeight,
    w: Number(bbox.w) * renderedWidth,
    h: Number(bbox.h) * renderedHeight,
  };
}

function timelineFor({ id, duration: total, style, beatStart }) {
  const intro = Math.min(0.32, Math.max(0.08, total * 0.16));
  const fade = Math.min(0.24, Math.max(0.08, total * 0.1));
  const fadeStart = Math.max(intro, total - fade);
  return `{const root=Array.from(document.querySelectorAll(".tr-tracked-annotation")).find((node)=>node.dataset.beat===${jsString(id)});if(root){const mediaScene=root.querySelector("[data-role=media-layer]");const target=root.querySelector("[data-role=tracked-target]");const label=root.querySelector("[data-role=tracked-label]");const leader=root.querySelector("[data-role=tracked-leader]");const spotlight=root.querySelector("[data-role=tracked-spotlight]");const video=root.querySelector("[data-role=media]");tl.fromTo(root,{opacity:0},{opacity:1,duration:${intro.toFixed(4)},ease:"power2.out"},t0);tl.to(root,{opacity:1,duration:${Math.max(0.001, fadeStart - intro).toFixed(4)},ease:"none"},t0+${intro.toFixed(4)});tl.to(root,{opacity:0,duration:${fade.toFixed(4)},ease:"power2.in"},t0+${fadeStart.toFixed(4)});if(mediaScene){tl.fromTo(mediaScene,{opacity:0},{opacity:1,duration:${intro.toFixed(4)},ease:"power2.out"},t0);tl.to(mediaScene,{opacity:1,duration:${Math.max(0.001, fadeStart - intro).toFixed(4)},ease:"none"},t0+${intro.toFixed(4)});tl.to(mediaScene,{opacity:0,duration:${fade.toFixed(4)},ease:"power2.in"},t0+${fadeStart.toFixed(4)});}if(video&&!video.dataset.hfSeekBound){video.dataset.hfSeekBound="true";video.pause();const ready=video.readyState>=1?Promise.resolve():new Promise((resolve,reject)=>{video.addEventListener("loadedmetadata",resolve,{once:true});video.addEventListener("error",()=>reject(video.error||new Error("tracked video metadata failed")),{once:true});video.load();});window.__hf=window.__hf||{};window.__hf.buildReady=window.__hf.buildReady||{};window.__hf.buildReady[${jsString(`tracked-${id}`)}]=ready;window.addEventListener("hf-seek",event=>{const time=Number(event.detail.time);if(time<${beatStart.toFixed(4)}-0.0001||time>${(beatStart + total).toFixed(4)}+0.0001)return;const targetTime=Math.max(0,Math.min(${Math.max(0, total - .001).toFixed(4)},time-${beatStart.toFixed(4)}));const pending=ready.then(()=>Math.abs(video.currentTime-targetTime)<0.001?undefined:new Promise((resolve,reject)=>{const done=()=>{cleanup();resolve();};const failed=()=>{cleanup();reject(video.error||new Error("tracked video seek failed"));};const cleanup=()=>{video.removeEventListener("seeked",done);video.removeEventListener("error",failed);};video.addEventListener("seeked",done,{once:true});video.addEventListener("error",failed,{once:true});video.currentTime=targetTime;}));event.detail.waitUntil(pending);});}if(target){tl.fromTo(target,{opacity:0},{opacity:1,duration:${intro.toFixed(4)},ease:"power3.out"},t0);}if(label){tl.fromTo(label,{opacity:0},{opacity:1,duration:${intro.toFixed(4)},ease:"power3.out"},t0+${Math.min(intro * 0.35, fadeStart).toFixed(4)});}if(leader){tl.fromTo(leader,{opacity:0},{opacity:1,duration:${Math.min(0.22, fadeStart).toFixed(4)},ease:"power3.out"},t0+${Math.min(intro * 0.52, fadeStart).toFixed(4)});}if(spotlight){tl.fromTo(spotlight,{opacity:0},{opacity:1,duration:${Math.min(0.28, fadeStart).toFixed(4)},ease:"power2.out"},t0);}}}`;
}

// Spotlight padding (2026-10-17). The hole's Gaussian feather (stdDeviation 18) darkens ~2 sigma inward, and HyperFrames' frame
// extraction can show the video one frame ahead of the timeline when source and render rates coincide (measured: +23 px at 540 px/s,
// 25 fps). A hole padded only 12 px therefore dimmed the subject's leading edge (reviewers: "ghost copy lagging behind"). The hole and
// outline are padded by the feather reach plus the subject's largest per-frame movement, so +/-1 frame never darkens the subject.
const SPOTLIGHT_FEATHER_SIGMA = 18;
export function spotlightMotionPadPx({ rows, width, height, fps }) {
  let maxStep = 0;
  for (let index = 1; index < rows.length; index += 1) {
    const dt = Number(rows[index].t) - Number(rows[index - 1].t);
    if (!(dt > 0)) continue;
    const centre = row => [(Number(row.x) + Number(row.w) / 2) * width, (Number(row.y) + Number(row.h) / 2) * height];
    const [x0, y0] = centre(rows[index - 1]), [x1, y1] = centre(rows[index]);
    const growth = Math.max(Math.abs(Number(rows[index].w) - Number(rows[index - 1].w)) * width, Math.abs(Number(rows[index].h) - Number(rows[index - 1].h)) * height) / 2;
    maxStep = Math.max(maxStep, (Math.hypot(x1 - x0, y1 - y0) + growth) / dt / fps);
  }
  return Math.ceil(2 * SPOTLIGHT_FEATHER_SIGMA + maxStep);
}

function trackingTimeline({ id, rows, total, beatStart, width, height, style, fps = 30 }) {
  const spotlightPad = style === "spotlight" ? spotlightMotionPadPx({ rows, width, height, fps }) : 0;
  const relativeRows = rows.map(row => ({
    ...row,
    at: Math.max(0, Math.min(total, Number(row.t) - beatStart)),
  })).sort((a, b) => a.at - b.at);
  const unique = relativeRows.filter((row, index) => index === 0 || row.at > relativeRows[index - 1].at);
  const first = unique[0];
  const lines = [`{const root=Array.from(document.querySelectorAll(".tr-tracked-annotation")).find((node)=>node.dataset.beat===${jsString(id)});if(root){const video=root.querySelector("[data-role=media]");const target=root.querySelector("[data-role=tracked-target]");const label=root.querySelector("[data-role=tracked-label]");const leader=root.querySelector("[data-role=tracked-leader]");const ring=root.querySelector("[data-role=tracked-ring]");const bracket=root.querySelector("[data-role=tracked-bracket]");const rail=root.querySelector("[data-role=tracked-label-rail]");const hole=root.querySelector("[data-role=tracked-hole]");const outline=root.querySelector("[data-role=tracked-outline]");const proxy={x:${first.x.toFixed(6)},y:${first.y.toFixed(6)},w:${first.w.toFixed(6)},h:${first.h.toFixed(6)}};const mapVideoNormalizedBbox=${mapVideoNormalizedBbox.toString()};const apply=()=>{const style=video?getComputedStyle(video):null;const position=String(style?.objectPosition||"50% 50%").split(/\s+/);const pct=value=>String(value||"50%").endsWith("%")?Number.parseFloat(value)/100:.5;const box=mapVideoNormalizedBbox({bbox:proxy,videoWidth:video?.videoWidth||${width},videoHeight:video?.videoHeight||${height},containerWidth:${width},containerHeight:${height},objectFit:style?.objectFit||"contain",objectPositionX:pct(position[0]),objectPositionY:pct(position[1]||position[0])});const pad=Math.max(12,Math.min(box.w,box.h)*.1)+${spotlightPad},x=box.x-pad,y=box.y-pad,w=box.w+pad*2,h=box.h+pad*2,cx=x+w/2,cy=y+h/2,rx=w/2,ry=h/2;if(ring){ring.setAttribute("cx",cx.toFixed(2));ring.setAttribute("cy",cy.toFixed(2));ring.setAttribute("rx",rx.toFixed(2));ring.setAttribute("ry",ry.toFixed(2));}if(bracket){const c=Math.min(54,w*.24,h*.24),x2=x+w,y2=y+h;bracket.setAttribute("d","M"+x.toFixed(2)+" "+(y+c).toFixed(2)+"V"+y.toFixed(2)+"H"+(x+c).toFixed(2)+" M"+(x2-c).toFixed(2)+" "+y.toFixed(2)+"H"+x2.toFixed(2)+"V"+(y+c).toFixed(2)+" M"+x2.toFixed(2)+" "+(y2-c).toFixed(2)+"V"+y2.toFixed(2)+"H"+(x2-c).toFixed(2)+" M"+(x+c).toFixed(2)+" "+y2.toFixed(2)+"H"+x.toFixed(2)+"V"+(y2-c).toFixed(2));}for(const node of [rail,hole,outline])if(node){node.setAttribute("x",x.toFixed(2));node.setAttribute("y",y.toFixed(2));node.setAttribute("width",w.toFixed(2));node.setAttribute("height",h.toFixed(2));node.setAttribute("rx",Math.min(34,h*.24).toFixed(2));}const labelX=Math.max(130,Math.min(${width}-130,cx)),above=y-76,labelY=above>=34?above:Math.min(${height}-34,y+h+76);if(label)label.setAttribute("transform","translate("+labelX.toFixed(2)+" "+labelY.toFixed(2)+")");if(leader){leader.setAttribute("x1",cx.toFixed(2));leader.setAttribute("y1",y.toFixed(2));leader.setAttribute("x2",labelX.toFixed(2));leader.setAttribute("y2",(labelY+(above>=34?29:-29)).toFixed(2));}root.dataset.trackedBox=[box.x,box.y,box.w,box.h].map(value=>value.toFixed(3)).join(",");};tl.set(proxy,{x:${first.x.toFixed(6)},y:${first.y.toFixed(6)},w:${first.w.toFixed(6)},h:${first.h.toFixed(6)}},t0);`];
  let previousAt = 0;
  for (const row of unique) {
    const at = row.at;
    const segment = Math.max(0.001, at - previousAt);
    if (at > 0 || row === unique[0]) {
      lines.push(`tl.to(proxy,{x:${row.x.toFixed(6)},y:${row.y.toFixed(6)},w:${row.w.toFixed(6)},h:${row.h.toFixed(6)},duration:${segment.toFixed(4)},ease:"none"},t0+${Math.max(0, at - segment).toFixed(4)});`);
    }
    previousAt = at;
  }
  lines.push(`window.addEventListener("hf-seek",event=>{const time=Number(event.detail?.time);if(time>=${beatStart.toFixed(4)}-.0001&&time<=${(beatStart + total).toFixed(4)}+.0001)apply();});const ready=video&&video.readyState<1?new Promise((resolve,reject)=>{video.addEventListener("loadedmetadata",resolve,{once:true});video.addEventListener("error",reject,{once:true});}):Promise.resolve();window.__hf=window.__hf||{};window.__hf.buildReady=window.__hf.buildReady||{};window.__hf.buildReady[${jsString(`tracked-geometry-${id}`)}]=ready.then(apply);ready.then(apply);}}`);
  return lines.join("");
}

function shapeMarkup(style, width, height, accent, maskId) {
  if (style === "spotlight") return `<defs><filter id="${maskId}-feather" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="18"/></filter><mask id="${maskId}"><rect x="0" y="0" width="${width}" height="${height}" fill="white"/><rect data-role="tracked-hole" x="0" y="0" width="1" height="1" rx="1" fill="black" filter="url(#${maskId}-feather)"/></mask></defs><rect data-role="tracked-spotlight" x="0" y="0" width="${width}" height="${height}" fill="#02070d" fill-opacity=".72" mask="url(#${maskId})"/><rect data-role="tracked-outline" x="0" y="0" width="1" height="1" rx="1" fill="none" stroke="${escapeHtml(accent)}" stroke-width="5"/>`;
  if (style === "bracket") return `<path data-role="tracked-bracket" d="" fill="none" stroke="${escapeHtml(accent)}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`;
  if (style === "label-follow") return `<rect data-role="tracked-label-rail" x="0" y="0" width="1" height="1" rx="1" fill="${escapeHtml(accent)}" fill-opacity=".12" stroke="${escapeHtml(accent)}" stroke-width="6"/>`;
  return `<ellipse data-role="tracked-ring" cx="0" cy="0" rx="1" ry="1" fill="none" stroke="${escapeHtml(accent)}" stroke-width="7"/>`;
}

export function render({ params, look = {}, media = null, beat = {}, canvas = {} } = {}) {
  const checked = validateParams(params);
  if (!checked.valid) throw new Error(`tracked-annotation: invalid params: ${checked.errors.join("; ")}`);
  const asset = mediaAsset(media);
  if (!asset?.sha256 || asset.sha256 !== params.trackingResult.sourceMediaHash) throw new Error("tracked-annotation: selected media hash must match TrackingResultV1.sourceMediaHash");
  const style = text(params.style).trim().toLowerCase(), id = beatId(beat), total = duration(beat), size = resolvedCanvas(look, canvas), palette = colors(look), rows = normalizedRows(params.trackingResult.keyframes);
  const beatStart = finite(Number(beat?.startSec)) ? Number(beat.startSec) : 0;
  const rowJson = JSON.stringify(rows).replaceAll("</", "<\\/");
  const maskId = `tracked-spotlight-mask-${cssToken(id, "beat")}`;
  const mediaMarkup = asset ? `<video id="tracked-media-${escapeHtml(id)}" data-role="media" class="tracked-video" src="${escapeHtml(asset.file)}" data-duration="${total.toFixed(4)}" preload="auto" muted playsinline></video>` : `<div data-role="media-fallback" class="tracked-video-fallback" aria-hidden="true"></div>`;
  const html = `<div class="tr-tracked-annotation scene" data-treatment="${TREATMENT_ID}" data-beat="${escapeHtml(id)}" data-style="${escapeHtml(style)}" style="position:absolute;inset:0;width:${size.width}px;height:${size.height}px;"><div data-role="media-layer" class="tracked-media-layer">${mediaMarkup}</div><svg data-role="overlay" class="tracked-overlay" viewBox="0 0 ${size.width} ${size.height}" preserveAspectRatio="none"><g data-role="tracked-target" class="tracked-target">${shapeMarkup(style, size.width, size.height, palette.accent, maskId)}</g><line data-role="tracked-leader" x1="0" y1="0" x2="0" y2="0" stroke="${escapeHtml(palette.accent)}" stroke-width="4" stroke-linecap="round"/><g data-role="tracked-label" class="tracked-label"><rect width="340" height="72" x="-170" y="-36" rx="36" fill="${escapeHtml(palette.ink)}" fill-opacity=".94" stroke="${escapeHtml(palette.accent)}" stroke-width="3"/><text text-anchor="middle" y="12">${escapeHtml(params.label)}</text></g></svg><script type="application/json" data-role="tracked-keyframes">${rowJson}</script></div>`;
  const selector = `.tr-tracked-annotation[data-beat="${cssToken(id, "beat")}"]`;
  const css = `${selector}{position:absolute;inset:0;z-index:2;width:${size.width}px;height:${size.height}px;overflow:hidden;isolation:isolate;opacity:1;font-family:"${palette.body}"}${selector} .tracked-media-layer{z-index:1;opacity:1;background:${palette.ink}}${selector} .tracked-media-layer,${selector} .tracked-video,${selector} .tracked-video-fallback{position:absolute;inset:0;width:100%;height:100%}${selector} .tracked-video{object-fit:contain;object-position:50% 50%}${selector} .tracked-video-fallback{background:linear-gradient(135deg,${palette.ink},${palette.muted})}${selector} .tracked-overlay{position:absolute;inset:0;z-index:3;width:100%;height:100%;overflow:visible;pointer-events:none}${selector} .tracked-target,${selector} .tracked-label{opacity:1}${selector} .tracked-label text{font-family:"${palette.display}";font-size:34px;font-weight:760;letter-spacing:.01em;fill:${palette.paper}}`;
  // The frame-seek expression is evaluated by the paused HyperFrames timeline;
  // all geometry is derived from immutable JSON, so arbitrary seeks converge to
  // the same pose without requestAnimationFrame accumulation.
  const timeline = `${timelineFor({ id, duration: total, style, beatStart })}${trackingTimeline({ id, rows, total, beatStart, width: size.width, height: size.height, style, fps: Number(canvas?.fps || look?.canvas?.fps) > 0 ? Number(canvas?.fps || look?.canvas?.fps) : 30 })}`;
  return { html, css, timeline, assets: asset ? [{ role: "reviewed-video", file: asset.file, ...(asset.sha256 ? { sha256: asset.sha256 } : {}) }] : [], qa: { expectText: [params.label], expectElements: ["tracked-target"], note: "The tracked label must stay on the reviewed subject throughout the beat." } };
}
