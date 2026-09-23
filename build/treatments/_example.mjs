// TEST FIXTURE ONLY. Production registry entries must never point at this module.
export const TREATMENT_ID = "_example";

export const PARAMS_SCHEMA = {
  type: "object",
  required: ["message"],
  properties: {
    message: { type: "string", minLength: 1, maxLength: 80 },
  },
  additionalProperties: false,
};

const text = value => String(value ?? "").trim();
const escapeHtml = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const selectorToken = value => text(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"') || "beat";

export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  if (!text(params.message)) errors.push("message is required");
  else if (text(params.message).length > 80) errors.push("message must be at most 80 characters");
  for (const key of Object.keys(params)) if (key !== "message") errors.push(`${key} is not allowed`);
  return { valid: errors.length === 0, errors };
}

export function render({ params, look = {}, media = null, beat = {}, canvas = {} } = {}) {
  const checked = validateParams(params);
  if (!checked.valid) throw new Error(`_example params invalid: ${checked.errors.join("; ")}`);
  const beatId = text(beat.id) || "beat";
  const beatKey = selectorToken(beatId);
  const width = Number(canvas.width) || Number(look?.canvas?.width) || 1920;
  const height = Number(canvas.height) || Number(look?.canvas?.height) || 1080;
  const duration = Math.max(0.1, Number(beat.durationSec) || 1);
  const ink = look?.palette?.ink || "#071A33";
  const paper = look?.palette?.paper || "#E8F6FF";
  const display = look?.typography?.display || "sans-serif";
  const asset = media && typeof media === "object" && text(media.file)
    ? [{ role: "fixture", file: text(media.file), ...(text(media.sha256) ? { sha256: text(media.sha256) } : {}) }]
    : [];
  return {
    html: `<div class="tr-_example" data-treatment="_example" data-beat="${escapeHtml(beatId)}" style="position:absolute;inset:0;width:${width}px;height:${height}px"><div data-role="fixture-message">${escapeHtml(params.message)}</div></div>`,
    css: `.tr-_example[data-beat="${beatKey}"]{position:absolute;inset:0;display:grid;place-items:center;background:${ink};color:${paper};font-family:"${display}"}`,
    timeline: `tl.fromTo('.tr-_example[data-beat="${beatKey}"] [data-role="fixture-message"]',{opacity:0,y:24},{opacity:1,y:0,duration:${Math.min(0.4, duration).toFixed(3)},ease:'power3.out'},t0);`,
    assets: asset,
    qa: { expectText: [text(params.message)], expectElements: ["fixture-message"] },
  };
}
