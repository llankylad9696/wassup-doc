/** Seek-safe tracked annotation overlay for reviewed video. */
export const TREATMENT_ID = "tracked-annotation";

const VARIANTS = ["ring", "bracket", "label-follow", "spotlight"];
const MAX_LABEL_LENGTH = 40;
export const PARAMS_SCHEMA = {
  type: "object",
  required: ["keyframes", "label", "style"],
  additionalProperties: true,
  properties: {
    keyframes: { type: "array", minItems: 1, items: { type: "object" } },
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
  if (!Array.isArray(params.keyframes) || params.keyframes.length < 1) errors.push("keyframes must be a non-empty array");
  else params.keyframes.forEach((row, index) => errors.push(...validKeyframe(row, index)));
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

function timelineFor({ id, duration: total, style, beatStart }) {
  const intro = Math.min(0.32, Math.max(0.08, total * 0.16));
  const fade = Math.min(0.24, Math.max(0.08, total * 0.1));
  const fadeStart = Math.max(intro, total - fade);
  return `{const root=Array.from(document.querySelectorAll(".tr-tracked-annotation")).find((node)=>node.dataset.beat===${jsString(id)});if(root){const mediaScene=root.querySelector("[data-role=media-layer]");const target=root.querySelector("[data-role=tracked-target]");const label=root.querySelector("[data-role=tracked-label]");const leader=root.querySelector("[data-role=tracked-leader]");const spotlight=root.querySelector("[data-role=tracked-spotlight]");const video=root.querySelector("[data-role=media]");tl.fromTo(root,{opacity:0},{opacity:1,duration:${intro.toFixed(4)},ease:"power2.out"},t0);tl.to(root,{opacity:1,duration:${Math.max(0.001, fadeStart - intro).toFixed(4)},ease:"none"},t0+${intro.toFixed(4)});tl.to(root,{opacity:0,duration:${fade.toFixed(4)},ease:"power2.in"},t0+${fadeStart.toFixed(4)});if(mediaScene){tl.fromTo(mediaScene,{opacity:0},{opacity:1,duration:${intro.toFixed(4)},ease:"power2.out"},t0);tl.to(mediaScene,{opacity:1,duration:${Math.max(0.001, fadeStart - intro).toFixed(4)},ease:"none"},t0+${intro.toFixed(4)});tl.to(mediaScene,{opacity:0,duration:${fade.toFixed(4)},ease:"power2.in"},t0+${fadeStart.toFixed(4)});}if(video&&!video.dataset.hfSeekBound){video.dataset.hfSeekBound="true";video.pause();window.addEventListener("hf-seek",event=>{const time=Number(event.detail.time);if(time<${beatStart.toFixed(4)}-0.0001||time>${(beatStart + total).toFixed(4)}+0.0001)return;const targetTime=Math.max(0,Math.min(${Math.max(0, total - .001).toFixed(4)},time-${beatStart.toFixed(4)}));const pending=Math.abs(video.currentTime-targetTime)<0.001?Promise.resolve():new Promise((resolve,reject)=>{const done=()=>{cleanup();resolve();};const failed=()=>{cleanup();reject(video.error||new Error("tracked video seek failed"));};const cleanup=()=>{video.removeEventListener("seeked",done);video.removeEventListener("error",failed);};video.addEventListener("seeked",done,{once:true});video.addEventListener("error",failed,{once:true});video.currentTime=targetTime;});event.detail.waitUntil(pending);});}if(target){tl.fromTo(target,{opacity:0,scale:0.82},{opacity:1,scale:1,duration:${intro.toFixed(4)},ease:"power3.out"},t0);}if(label){tl.fromTo(label,{opacity:0,y:14},{opacity:1,y:0,duration:${intro.toFixed(4)},ease:"power3.out"},t0+${Math.min(intro * 0.35, fadeStart).toFixed(4)});}if(leader){tl.fromTo(leader,{opacity:0},{opacity:1,duration:${Math.min(0.22, fadeStart).toFixed(4)},ease:"power3.out"},t0+${Math.min(intro * 0.52, fadeStart).toFixed(4)});}if(spotlight){tl.fromTo(spotlight,{opacity:0},{opacity:1,duration:${Math.min(0.28, fadeStart).toFixed(4)},ease:"power2.out"},t0);}}}`;
}

function trackingTimeline({ id, rows, total, beatStart, width, height, style }) {
  const baseWidth = style === "label-follow" ? 230 : 200;
  const baseHeight = style === "label-follow" ? 68 : 140;
  const intro = Math.min(0.32, Math.max(0.08, total * 0.16));
  const relativeRows = rows.map(row => ({
    ...row,
    at: Math.max(0, Math.min(total, Number(row.t) - beatStart)),
  })).sort((a, b) => a.at - b.at);
  const unique = relativeRows.filter((row, index) => index === 0 || row.at > relativeRows[index - 1].at);
  const pose = row => ({
    x: ((row.x + row.w / 2) * width),
    y: ((row.y + row.h / 2) * height),
    scaleX: Math.max(0.01, row.w * width / baseWidth),
    scaleY: Math.max(0.01, row.h * height / baseHeight),
    labelX: ((row.x + row.w / 2) * width),
    labelY: ((row.y + row.h / 2) * height - row.h * height / 2 - 76),
  });
  const first = pose(unique[0]);
  const lines = [`{const root=Array.from(document.querySelectorAll(".tr-tracked-annotation")).find((node)=>node.dataset.beat===${jsString(id)});if(root){const target=root.querySelector("[data-role=tracked-target]");const label=root.querySelector("[data-role=tracked-label]");if(target&&label){`, `tl.set(target,{x:${first.x.toFixed(3)},y:${first.y.toFixed(3)},scaleX:${first.scaleX.toFixed(6)},scaleY:${first.scaleY.toFixed(6)},opacity:0},t0);`, `tl.set(label,{x:${first.labelX.toFixed(3)},y:${first.labelY.toFixed(3)},opacity:0},t0);`, `tl.to(target,{opacity:1,duration:${intro.toFixed(4)},ease:"power3.out"},t0);`, `tl.to(label,{opacity:1,duration:${intro.toFixed(4)},ease:"power3.out"},t0+${Math.min(intro * 0.35, total).toFixed(4)});`];
  let previousAt = 0;
  for (const row of unique) {
    const current = pose(row);
    const at = row.at;
    const segment = Math.max(0.001, at - previousAt);
    if (at > 0 || row === unique[0]) {
      lines.push(`tl.to(target,{x:${current.x.toFixed(3)},y:${current.y.toFixed(3)},scaleX:${current.scaleX.toFixed(6)},scaleY:${current.scaleY.toFixed(6)},duration:${segment.toFixed(4)},ease:"none"},t0+${Math.max(0, at - segment).toFixed(4)});`);
      lines.push(`tl.to(label,{x:${current.labelX.toFixed(3)},y:${current.labelY.toFixed(3)},duration:${segment.toFixed(4)},ease:"none"},t0+${Math.max(0, at - segment).toFixed(4)});`);
    }
    previousAt = at;
  }
  lines.push("}}}");
  return lines.join("");
}

function shapeMarkup(style, width, height, accent) {
  if (style === "spotlight") return `<mask id="tracked-spotlight-mask"><rect x="-${width}" y="-${height}" width="${width * 3}" height="${height * 3}" fill="black"/><ellipse cx="0" cy="0" rx="100" ry="70" fill="white"/></mask><rect data-role="tracked-spotlight" x="-${width}" y="-${height}" width="${width * 3}" height="${height * 3}" fill="${escapeHtml(accent)}" fill-opacity=".64" mask="url(#tracked-spotlight-mask)"/><ellipse class="tracked-dim" cx="0" cy="0" rx="100" ry="70" fill="none" stroke="${escapeHtml(accent)}" stroke-width="5"/>`;
  if (style === "bracket") return `<path data-role="tracked-bracket" d="M-52 -12 V-52 H-12 M12 -52 H52 V-12 M52 12 V52 H12 M-12 52 H-52 V12" fill="none" stroke="${escapeHtml(accent)}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`;
  if (style === "label-follow") return `<rect data-role="tracked-label-rail" x="-115" y="-34" width="230" height="68" rx="34" fill="${escapeHtml(accent)}" fill-opacity=".94"/>`;
  return `<ellipse data-role="tracked-ring" cx="0" cy="0" rx="100" ry="70" fill="none" stroke="${escapeHtml(accent)}" stroke-width="7"/>`;
}

export function render({ params, look = {}, media = null, beat = {}, canvas = {} } = {}) {
  const checked = validateParams(params);
  if (!checked.valid) throw new Error(`tracked-annotation: invalid params: ${checked.errors.join("; ")}`);
  const style = text(params.style).trim().toLowerCase(), id = beatId(beat), total = duration(beat), size = resolvedCanvas(look, canvas), palette = colors(look), rows = normalizedRows(params.keyframes), asset = mediaAsset(media);
  const beatStart = finite(Number(beat?.startSec)) ? Number(beat.startSec) : 0;
  const rowJson = JSON.stringify(rows).replaceAll("</", "<\\/");
  const mediaMarkup = asset ? `<video id="tracked-media-${escapeHtml(id)}" data-role="media" class="tracked-video" src="${escapeHtml(asset.file)}" preload="auto" muted playsinline></video>` : `<div data-role="media-fallback" class="tracked-video-fallback" aria-hidden="true"></div>`;
  const html = `<div class="tr-tracked-annotation" data-treatment="${TREATMENT_ID}" data-beat="${escapeHtml(id)}" data-style="${escapeHtml(style)}" style="position:absolute;inset:0;width:${size.width}px;height:${size.height}px;"><div data-role="media-layer" class="tracked-media-layer scene">${mediaMarkup}</div><svg data-role="overlay" class="tracked-overlay" viewBox="0 0 ${size.width} ${size.height}" preserveAspectRatio="none"><g data-role="tracked-target" class="tracked-target">${shapeMarkup(style, size.width, size.height, palette.accent)}<line data-role="tracked-leader" x1="0" y1="0" x2="0" y2="-112" stroke="${escapeHtml(palette.accent)}" stroke-width="4" stroke-linecap="round"/></g><g data-role="tracked-label" class="tracked-label" transform="translate(0 -132)"><rect width="260" height="58" x="-130" y="-29" rx="29" fill="${escapeHtml(palette.ink)}" fill-opacity=".94" stroke="${escapeHtml(palette.accent)}" stroke-width="3"/><text text-anchor="middle" y="9">${escapeHtml(params.label)}</text></g></svg><script type="application/json" data-role="tracked-keyframes">${rowJson}</script></div>`;
  const selector = `.tr-tracked-annotation[data-beat="${cssToken(id, "beat")}"]`;
  const css = `${selector}{position:absolute;inset:0;width:${size.width}px;height:${size.height}px;overflow:hidden;isolation:isolate;opacity:0;font-family:"${palette.body}"}${selector} .tracked-media-layer{opacity:0}${selector} .tracked-media-layer,${selector} .tracked-video,${selector} .tracked-video-fallback{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}${selector} .tracked-video-fallback{background:linear-gradient(135deg,${palette.ink},${palette.muted})}${selector} .tracked-overlay{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}${selector} .tracked-target,${selector} .tracked-label{transform-box:fill-box;transform-origin:center;will-change:transform;opacity:0}${selector} .tracked-label text{font-family:"${palette.display}";font-size:24px;font-weight:760;letter-spacing:.01em;fill:${palette.paper}}${selector} .tracked-dim{filter:url(#tracked-dim-${cssToken(id, "beat")})}`;
  // The frame-seek expression is evaluated by the paused HyperFrames timeline;
  // all geometry is derived from immutable JSON, so arbitrary seeks converge to
  // the same pose without requestAnimationFrame accumulation.
  const timeline = `${timelineFor({ id, duration: total, style, beatStart })}${trackingTimeline({ id, rows, total, beatStart, width: size.width, height: size.height, style })}`;
  return { html, css, timeline, assets: asset ? [{ role: "reviewed-video", file: asset.file, ...(asset.sha256 ? { sha256: asset.sha256 } : {}) }] : [], qa: { expectText: [params.label], expectElements: ["tracked-target"], note: "The tracked label must stay on the reviewed subject throughout the beat." } };
}
