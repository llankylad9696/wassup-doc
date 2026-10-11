/** Reviewed footage treatment. Media playback remains owned by HyperFrames. */
export const TREATMENT_ID = "video";
export const PARAMS_SCHEMA = { type: "object", additionalProperties: true };

const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const finite = value => Number.isFinite(Number(value));

export function validateParams(params = {}, input = {}) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  const media = input.media || {};
  if (typeof media.file !== "string" || !media.file.trim()) errors.push("reviewed media.file is required");
  if (!finite(input.beat?.startSec) || Number(input.beat.startSec) < 0) errors.push("beat.startSec must be nonnegative");
  if (!finite(input.beat?.durationSec) || Number(input.beat.durationSec) <= 0) errors.push("beat.durationSec must be positive");
  const offset = media.sourceStart ?? media.sourceOffsetSec ?? media.offset ?? 0;
  if (!finite(offset) || Number(offset) < 0) errors.push("media source offset must be nonnegative");
  if (media.durationSec !== undefined && (!finite(media.durationSec) || Number(media.durationSec) < Number(offset) + Number(input.beat?.durationSec))) errors.push("media duration does not cover the excerpt");
  if (typeof media.creditText !== "string" || !media.creditText.trim()) errors.push("media.creditText is required");
  if (params.fit !== undefined && !["cover", "contain"].includes(params.fit)) errors.push("fit must be cover or contain");
  if (params.framingCss !== undefined && (typeof params.framingCss !== "string" || /[<>]/.test(params.framingCss))) errors.push("framingCss is invalid");
  return { valid: errors.length === 0, errors };
}

export function render(input = {}) {
  const { params = {}, media = {}, beat = {}, canvas = {} } = input;
  const checked = validateParams(params, input);
  if (!checked.valid) throw new Error(`video: invalid params: ${checked.errors.join("; ")}`);
  const id = String(params.hostId || `video-${beat.id || "beat"}`);
  const width = Number(canvas.width) > 0 ? Number(canvas.width) : 1920;
  const height = Number(canvas.height) > 0 ? Number(canvas.height) : 1080;
  const start = Number(beat.startSec), duration = Number(beat.durationSec);
  const offset = Number(media.sourceStart ?? media.sourceOffsetSec ?? media.offset ?? 0);
  const credit = String(media.creditText || "").trim();
  const fit = params.framingCss || `object-fit:${params.fit || "cover"}`;
  const creditAttrs = credit ? `data-credit-required="true" data-credit-for="${esc(id)}" data-credit-audio-policy="stripped"` : "";
  const treatmentAttrs = params.treatmentAttrs || "";
  const videoHostHtml = `<video id="${esc(id)}" class="clip storyboard-media" data-storyboard-media="true" data-storyboard-beat="${esc(beat.id)}" ${creditAttrs} ${treatmentAttrs} src="${esc(media.file)}" muted playsinline data-start="${start.toFixed(4)}" data-duration="${duration.toFixed(4)}" data-media-offset="${offset.toFixed(3)}" data-track-index="${Number.isInteger(params.trackIndex) ? params.trackIndex : 2}" style="position:absolute;left:0;top:0;width:${width}px;height:${height}px;${fit};z-index:6;"></video>`;
  const label = credit ? (/^CREDIT:\s*/i.test(credit) ? credit : `CREDIT: ${credit}`) : "";
  const creditHtml = credit ? `<div class="video-credit" data-credit-for="${esc(id)}" data-credit-position="bottom-left">${esc(label)}</div>` : "";
  const html = `<div class="tr-video" data-treatment="video" data-beat="${esc(beat.id)}">${videoHostHtml}${creditHtml}</div>`;
  const css = `.tr-video[data-beat="${esc(beat.id)}"]{position:absolute;inset:0;width:${width}px;height:${height}px;overflow:hidden}.tr-video .video-credit{position:absolute;left:10%;bottom:27.8%;max-width:720px;white-space:normal;overflow-wrap:anywhere;line-height:1.35;z-index:41;color:#fff;font:400 19px Arial,sans-serif;opacity:.8;text-shadow:0 1px 4px rgba(0,0,0,.8)}`;
  return { html, videoHostHtml, css, timeline: "", assets: [{ role: "reviewed-video", file: media.file, ...(media.sha256 ? { sha256: media.sha256 } : {}) }], qa: { expectText: credit ? [label] : [], expectElements: ["video-host", ...(credit ? ["source-credit"] : [])] } };
}
