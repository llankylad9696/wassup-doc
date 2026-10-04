export const TREATMENT_ID = "designed-scene";

export const PARAMS_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["cardHeadline"],
  properties: {
    cardHeadline: { type: "string", minLength: 1, maxLength: 180 },
    cardClaim: { type: "string", minLength: 1, maxLength: 320 },
    visualBaseAsset: {
      type: "object",
      additionalProperties: false,
      required: ["file"],
      properties: {
        file: { type: "string", minLength: 1 },
        sha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
        fileSha256: { type: "string", pattern: "^[a-fA-F0-9]{64}$" },
        kind: { type: "string", minLength: 1 },
        rights: {
          type: "object",
          additionalProperties: false,
          required: ["basis", "evidence", "provider", "recordUrl", "independentReview", "sourceBeatId", "entity"],
          properties: {
            basis: { type: "string", minLength: 1 },
            evidence: { type: "string", minLength: 1 },
            provider: { type: "string", minLength: 1 },
            recordUrl: { type: "string" },
            independentReview: { type: "string", minLength: 1 },
            sourceBeatId: { type: "string" },
            entity: { type: "string", minLength: 1 },
          },
        },
      },
    },
  },
});

const boundedText = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const esc = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const cssAttr = value => String(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\a ");

export function normalizeDesignedSceneParams({ treatmentParams, cardHeadline, cardClaim, visualBaseAsset } = {}) {
  const explicit = treatmentParams && typeof treatmentParams === "object" && !Array.isArray(treatmentParams) ? treatmentParams : {};
  const params = { ...explicit };
  if (!Object.hasOwn(params, "cardHeadline") && cardHeadline !== undefined) params.cardHeadline = cardHeadline;
  if (!Object.hasOwn(params, "cardClaim") && cardClaim !== undefined) params.cardClaim = cardClaim;
  if (!Object.hasOwn(params, "visualBaseAsset") && visualBaseAsset !== undefined) params.visualBaseAsset = visualBaseAsset;
  return params;
}

export function validateParams(params) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  if (!boundedText(params.cardHeadline, 180)) errors.push("cardHeadline must be a non-empty string of at most 180 characters");
  if (params.cardClaim !== undefined && !boundedText(params.cardClaim, 320)) errors.push("cardClaim must be a non-empty string of at most 320 characters when supplied");
  for (const key of Object.keys(params)) if (!["cardHeadline", "cardClaim", "visualBaseAsset"].includes(key)) errors.push(`unknown parameter ${key}`);
  if (params.visualBaseAsset !== undefined) {
    const asset = params.visualBaseAsset;
    const hash = asset?.fileSha256 || asset?.sha256;
    if (!asset || typeof asset !== "object" || Array.isArray(asset) || typeof asset.file !== "string" || !asset.file.trim() || !/^[a-f0-9]{64}$/i.test(hash || "")) {
      errors.push("visualBaseAsset must declare a file and SHA-256 content hash");
    }
    if (asset && typeof asset === "object" && Object.keys(asset).some(key => !["file", "sha256", "fileSha256", "kind", "rights"].includes(key))) {
      errors.push("visualBaseAsset contains unknown fields");
    }
  }
  return { valid: errors.length === 0, errors };
}

export function render({ params, beat = {}, look = {}, canvas = {} } = {}) {
  const beatId = String(beat.id || "unknown");
  const selector = `.designed-scene[data-beat="${cssAttr(beatId)}"]`;
  const duration = Number(beat.durationSec ?? (Number(beat.endSec) - Number(beat.startSec)));
  const interval = Number.isFinite(duration) && duration > 0 ? duration : 2;
  const entrance = Math.min(0.4, interval * 0.2);
  const exit = Math.min(0.32, interval * 0.08);
  const headline = esc(params.cardHeadline);
  const claim = params.cardClaim ? esc(params.cardClaim) : "";
  const palette = look.palette || {};
  const typography = look.typography || {};
  const ink = palette.ink || palette.brown || "#17283A";
  const paper = palette.paper || palette.white || "#F8F4EA";
  const photo = params.visualBaseAsset;
  const photoHtml = photo
    ? `<img class="designed-scene-photo-base" data-role="background" alt="" src="${esc(String(photo.file).replaceAll("\\", "/"))}" />`
    : "";
  const photoHash = photo?.fileSha256 || photo?.sha256;
  const claimHtml = claim ? `<div class="designed-scene-claim">${claim}</div>` : "";
  const width = Number(canvas.width) || 1920;
  const height = Number(canvas.height) || 1080;
  const html = `<div class="designed-scene" data-treatment="designed-scene" data-beat="${esc(beatId)}" style="width:${width}px;height:${height}px"><div class="designed-scene-stage">${photoHtml}<div class="designed-scene-shade"></div><div class="designed-scene-copy"><div class="designed-scene-headline">${headline}</div>${claimHtml}</div></div></div>`;
  const css = `${selector}{position:absolute;inset:0;overflow:hidden;background:linear-gradient(135deg,${ink},#16243a);color:${paper}}${selector} .designed-scene-stage{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:clamp(56px,8.3vw,160px);overflow:hidden;opacity:1;transform:scale(1);background:linear-gradient(135deg,${ink},#16243a)}${selector} .designed-scene-photo-base{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.46}${selector} .designed-scene-shade{position:absolute;inset:0;background:linear-gradient(120deg,rgba(7,19,31,.74),rgba(12,25,39,.58))}${selector} .designed-scene-copy{position:relative;z-index:1;display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;max-height:100%;text-align:center;overflow:hidden}${selector} .designed-scene-headline{font-family:"${esc(typography.display || "Arial")}";font-weight:800;font-size:clamp(42px,3.75vw,72px);line-height:1.1;max-width:1500px;margin-bottom:${claim ? "28px" : "0"};overflow-wrap:anywhere}${selector} .designed-scene-claim{font-family:"${esc(typography.display || "Arial")}";font-weight:500;font-size:clamp(26px,1.98vw,38px);line-height:1.3;max-width:1300px;opacity:.88;overflow-wrap:anywhere}`;
  const timeline = `tl.fromTo(${JSON.stringify(`${selector} .designed-scene-stage`)},{opacity:0,scale:.97},{opacity:1,scale:1,duration:${entrance.toFixed(4)},ease:'power2.out'},t0);${exit > 0 ? `tl.to(${JSON.stringify(`${selector} .designed-scene-stage`)},{opacity:0,duration:${exit.toFixed(4)},ease:'power2.in'},t0+${Math.max(0, interval - exit).toFixed(4)});` : ""}tl.set(${JSON.stringify(`${selector} .designed-scene-stage`)},{opacity:0},t0+${interval.toFixed(4)});`;
  return {
    html, css, timeline,
    assets: photo ? [{ role: "reviewed-photo-base", file: photo.file, sha256: photoHash }] : [],
    qa: { expectText: [params.cardHeadline, ...(params.cardClaim ? [params.cardClaim] : [])], expectElements: ["designed-scene", "designed-scene-headline", ...(params.cardClaim ? ["designed-scene-claim"] : []), ...(photo ? ["designed-scene-photo-base"] : [])] },
  };
}
