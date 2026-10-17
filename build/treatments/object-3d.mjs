/** Deterministic Three.js glTF object showcase treatment. */

export const TREATMENT_ID = "object-3d";
const MIN_LABEL_FONT_PX = 28;

export const PARAMS_SCHEMA = {
  type: "object",
  required: ["variant"],
  properties: {
    variant: { type: "string", enum: ["turntable", "reveal", "callouts", "scale"] },
    modelFile: { type: "string", minLength: 1, maxLength: 2048 },
    environmentFile: { type: "string", minLength: 1, maxLength: 2048 },
    environmentSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
    title: { type: "string", maxLength: 180 },
    subtitle: { type: "string", maxLength: 280 },
    startAngle: { type: "number", minimum: -6.283185307179586, maximum: 6.283185307179586 },
    turntableTurns: { type: "number", minimum: 0, maximum: 4 },
    elevationDegrees: { type: "number", minimum: -75, maximum: 75 },
    frameScale: { type: "number", minimum: 1, maximum: 2, description: "Deterministic camera-tightening factor for a deliberately close showcase frame." },
    cameraFovDegrees: { type: "number", minimum: 20, maximum: 60 },
    frameMarginFraction: { type: "number", minimum: 0.08, maximum: 0.25 },
    detailDistance: { type: "number", exclusiveMinimum: 0 },
    wholeDistance: { type: "number", exclusiveMinimum: 0 },
    modelDimensions: { type: "object", properties: { heightMeters: { type: "number", exclusiveMinimum: 0 } }, additionalProperties: false },
    referenceHeightMeters: { type: "number", exclusiveMinimum: 0 },
    referenceLabel: { type: "string", maxLength: 80 },
    downscaleTextures: { type: "boolean", description: "Allow deterministic pre-upload downscaling of source textures above 2048px; otherwise validation fails closed." },
    assetStats: {
      type: "object", additionalProperties: false,
      properties: {
        triangleCount: { type: "number", minimum: 0 }, triangles: { type: "number", minimum: 0 }, polygonCount: { type: "number", minimum: 0 },
        maxTextureDimension: { type: "number", minimum: 0 }, textureMaxDimension: { type: "number", minimum: 0 }, maxTextureSize: { type: "number", minimum: 0 },
      },
    },
    callouts: {
      type: "array", maxItems: 4,
      items: {
        type: "object", additionalProperties: false, required: ["label"],
        properties: {
          label: { type: "string", minLength: 1 }, node: { type: "string", minLength: 1 },
          point: { anyOf: [{ type: "array", minItems: 3, maxItems: 3 }, { type: "object", additionalProperties: false, required: ["x", "y", "z"], properties: { x: { type: "number", minimum: -1, maximum: 1 }, y: { type: "number", minimum: -1, maximum: 1 }, z: { type: "number", minimum: -1, maximum: 1 } } }] },
          side: { type: "string", enum: ["left", "right"] },
        },
      },
    },
    proceduralFallback: { type: "boolean" },
    reconstruction: { type: "boolean" },
    reconstructionLabel: { type: "string", const: "Illustrative reconstruction" },
    modelSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
  },
  additionalProperties: false,
};

export const MODEL3D_LIMITS = Object.freeze({
  maxTriangles: 300_000,
  maxTextureDimension: 2048,
});

const VARIANTS = new Set(PARAMS_SCHEMA.properties.variant.enum);
const SHA256 = /^[a-f0-9]{64}$/i;
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const text = (value) => String(value ?? "").trim();
const esc = (value) => text(value)
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#39;");
const jsonForScript = (value) => JSON.stringify(value ?? null)
  .replaceAll("<", "\\u003c")
  .replaceAll(">", "\\u003e")
  .replaceAll("&", "\\u0026")
  .replaceAll("\u2028", "\\u2028")
  .replaceAll("\u2029", "\\u2029");
const slug = (value) => text(value).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "beat";
const cssToken = (value, fallback) => {
  const candidate = text(value);
  return /^[a-zA-Z0-9#(),.%\s+\-/]+$/.test(candidate) ? candidate : fallback;
};
const paletteValue = (palette, keys, fallback) => {
  for (const key of keys) if (text(palette?.[key])) return cssToken(palette[key], fallback);
  return fallback;
};
const chapterAssetUrl = (file) => {
  const normalized = text(file).replaceAll("\\", "/");
  if (!normalized || /^(?:https?:|data:|blob:)/i.test(normalized)) return normalized;
  return normalized.replace(/^\.\//, "");
};

function statsOf(params) {
  const stats = params?.assetStats || {};
  return {
    triangles: stats.triangleCount ?? stats.triangles ?? stats.polygonCount,
    textureDimension: stats.maxTextureDimension ?? stats.textureMaxDimension ?? stats.maxTextureSize,
  };
}

function calloutPoint(value) {
  const point = Array.isArray(value) ? value : [value?.x, value?.y, value?.z];
  return point.length === 3 && point.every((item) => finite(item) && item >= -1 && item <= 1);
}

function modelSourceErrors(media, params, errors) {
  const modelFile = text(media?.file || params.modelFile);
  if (!modelFile) {
    if (params.proceduralFallback !== true) errors.push("a source model file or explicit proceduralFallback is required");
    else if (media && ["provider", "sourceUrl", "recordUrl", "rights", "sha256", "fileSha256"].some(key => media[key] !== undefined)) errors.push("procedural fallback cannot mask incomplete source-model metadata");
    return;
  }
  if (media?.file && params.modelFile && String(media.file).replaceAll("\\", "/") !== String(params.modelFile).replaceAll("\\", "/")) {
    errors.push("media.file does not match modelFile");
  }
  if (/^(?:https?:|data:|blob:)/i.test(modelFile) || /^(?:[A-Za-z]:[\\/]|\/)/.test(modelFile) || modelFile.replaceAll("\\", "/").split("/").includes("..")) {
    errors.push("modelFile must be a materialized project-relative local asset");
  }
  if (!/\.(?:gltf|glb)$/i.test(modelFile)) errors.push("modelFile must be glTF or GLB");
  const provider = text(media?.provider).toLowerCase();
  if (media?.mediaType !== "model3d") errors.push("source model mediaType must be model3d");
  const rights = media?.rights && typeof media.rights === "object" ? media.rights : {};
  const license = text(rights.license || media?.license).toLowerCase();
  const hash = text(media?.sha256 || media?.fileSha256 || params.modelSha256).toLowerCase();
  if (!SHA256.test(hash)) errors.push("source model requires a SHA-256 content hash");
  if (media?.sha256 && params.modelSha256 && String(media.sha256).toLowerCase() !== String(params.modelSha256).toLowerCase()) {
    errors.push("model content hash does not match modelSha256");
  }
  if (!/^https:\/\//i.test(text(media?.sourceUrl))) errors.push("source model requires its HTTPS sourceUrl");
  if (!/^https:\/\//i.test(text(media?.recordUrl))) errors.push("source model requires its HTTPS recordUrl");
  const rightsEligible = provider === "polyhaven"
    ? /^(?:cc0|creative commons zero)$/.test(license) && rights.commercialUse === true
    : provider === "nasa-3d"
      ? /public[ -]?domain|nasa media usage guidelines/.test(license) && rights.commercialUse === true && rights.endorsementRestriction === true
      : false;
  if (!rightsEligible) errors.push("source model must be an eligible Poly Haven CC0 or NASA public-domain asset with its rights restrictions bound");
  if (!text(media?.creator || rights.attribution)) errors.push("source model attribution is required");
}

export function validateParams(params, input = {}) {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  const variant = text(params.variant);
  for (const key of Object.keys(params)) if (!Object.hasOwn(PARAMS_SCHEMA.properties, key)) errors.push(`unknown parameter ${key}`);
  if (!VARIANTS.has(variant)) errors.push(`variant must be one of ${[...VARIANTS].join(", ")}`);
  for (const key of ["modelFile", "environmentFile", "title", "subtitle", "referenceLabel", "reconstructionLabel"]) {
    if (params[key] !== undefined && typeof params[key] !== "string") errors.push(`${key} must be a string`);
  }
  for (const key of ["startAngle", "turntableTurns", "elevationDegrees", "frameScale", "cameraFovDegrees", "frameMarginFraction", "detailDistance", "wholeDistance", "referenceHeightMeters"]) {
    if (params[key] !== undefined && !finite(params[key])) errors.push(`${key} must be a finite number`);
  }
  if (params.startAngle !== undefined && (params.startAngle < -Math.PI * 2 || params.startAngle > Math.PI * 2)) errors.push("startAngle must be between minus 2 pi and 2 pi radians");
  if (params.turntableTurns !== undefined && (params.turntableTurns < 0 || params.turntableTurns > 4)) errors.push("turntableTurns must be between 0 and 4");
  if (params.elevationDegrees !== undefined && (params.elevationDegrees < -75 || params.elevationDegrees > 75)) errors.push("elevationDegrees must be between -75 and 75");
  if (params.frameScale !== undefined && (params.frameScale < 1 || params.frameScale > 2)) errors.push("frameScale must be between 1 and 2");
  if (params.cameraFovDegrees !== undefined && (params.cameraFovDegrees < 20 || params.cameraFovDegrees > 60)) errors.push("cameraFovDegrees must be between 20 and 60 degrees");
  if (params.frameMarginFraction !== undefined && (params.frameMarginFraction < 0.08 || params.frameMarginFraction > 0.25)) errors.push("frameMarginFraction must be between 0.08 and 0.25");
  if (params.downscaleTextures !== undefined && typeof params.downscaleTextures !== "boolean") errors.push("downscaleTextures must be boolean");
  if (params.proceduralFallback !== undefined && typeof params.proceduralFallback !== "boolean") errors.push("proceduralFallback must be boolean");
  if (params.reconstruction !== undefined && typeof params.reconstruction !== "boolean") errors.push("reconstruction must be boolean");
  if (params.proceduralFallback === true && (params.reconstruction !== true || params.reconstructionLabel !== "Illustrative reconstruction")) {
    errors.push('proceduralFallback requires reconstruction=true and reconstructionLabel="Illustrative reconstruction"');
  }
  if (params.reconstructionLabel !== undefined && params.reconstructionLabel !== "Illustrative reconstruction") errors.push('reconstructionLabel must be "Illustrative reconstruction"');
  if (params.reconstruction === true && params.reconstructionLabel !== "Illustrative reconstruction") errors.push('reconstruction=true requires reconstructionLabel="Illustrative reconstruction"');
  if (input.media !== undefined || params.modelFile !== undefined || params.proceduralFallback === true) modelSourceErrors(input.media, params, errors);

  if (params.modelDimensions && Object.keys(params.modelDimensions).some(key => key !== "heightMeters")) errors.push("modelDimensions only accepts heightMeters");
  if (params.modelSha256 !== undefined && !SHA256.test(params.modelSha256)) errors.push("modelSha256 must be a SHA-256 digest");
  if (params.environmentSha256 !== undefined && !SHA256.test(params.environmentSha256)) errors.push("environmentSha256 must be a SHA-256 digest");
  if (params.assetStats && Object.keys(params.assetStats).some(key => !["triangleCount", "triangles", "polygonCount", "maxTextureDimension", "textureMaxDimension", "maxTextureSize"].includes(key))) errors.push("assetStats contains an unsupported field");
  if (Array.isArray(params.callouts)) params.callouts.forEach((callout, index) => {
    if (callout && typeof callout === "object" && !Array.isArray(callout)) {
      for (const key of Object.keys(callout)) if (!["label", "node", "point", "side"].includes(key)) errors.push(`callouts[${index}] contains unsupported field ${key}`);
      if (callout.point && typeof callout.point === "object" && !Array.isArray(callout.point) && Object.keys(callout.point).some(key => !["x", "y", "z"].includes(key))) errors.push(`callouts[${index}].point contains an unsupported field`);
    }
  });

  const stats = statsOf(params);
  if (stats.triangles !== undefined && (!finite(stats.triangles) || stats.triangles < 0)) errors.push("assetStats.triangleCount must be a non-negative number");
  else if (stats.triangles > MODEL3D_LIMITS.maxTriangles) errors.push(`MODEL3D_TRIANGLE_CAP_EXCEEDED: ${stats.triangles} > ${MODEL3D_LIMITS.maxTriangles}`);
  if (stats.textureDimension !== undefined && (!finite(stats.textureDimension) || stats.textureDimension < 0)) errors.push("assetStats.maxTextureDimension must be a non-negative number");
  else if (stats.textureDimension > MODEL3D_LIMITS.maxTextureDimension && params.downscaleTextures !== true) errors.push(`MODEL3D_TEXTURE_CAP_EXCEEDED: ${stats.textureDimension} > ${MODEL3D_LIMITS.maxTextureDimension}; set downscaleTextures=true only when the source policy permits deterministic pre-upload downscaling`);

  if (variant === "scale") {
    const dimensions = params.modelDimensions;
    if (!dimensions || !finite(dimensions.heightMeters) || dimensions.heightMeters <= 0) errors.push("scale variant requires modelDimensions.heightMeters");
    if (!finite(params.referenceHeightMeters) || params.referenceHeightMeters <= 0) errors.push("scale variant requires referenceHeightMeters");
  }
  if (variant === "callouts") {
    if (!Array.isArray(params.callouts) || params.callouts.length === 0) errors.push("callouts variant requires a non-empty callouts array");
    else params.callouts.forEach((callout, index) => {
      if (!callout || typeof callout !== "object" || Array.isArray(callout)) { errors.push(`callouts[${index}] must be an object`); return; }
      if (!text(callout.label)) errors.push(`callouts[${index}].label is required`);
      if (!text(callout.node) && !calloutPoint(callout.point)) errors.push(`callouts[${index}] requires node or normalized point [-1,1]`);
      if (callout.side !== undefined && !["left", "right"].includes(text(callout.side))) errors.push(`callouts[${index}].side must be left or right`);
    });
  }
  return { valid: errors.length === 0, errors };
}

function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
function smoothstep(value) { const t = clamp(value, 0, 1); return t * t * (3 - 2 * t); }

/** Pure camera contract used by the browser scene and by deterministic unit tests. */
export function cameraForProgress({ variant = "turntable", progress = 0, radius = 1, params = {} } = {}) {
  const cameraParams = validateParams({ variant, ...params });
  if (!cameraParams.valid) throw new RangeError(`invalid camera parameters: ${cameraParams.errors.join("; ")}`);
  return cameraPoseForProgress({ variant, progress, radius, params });
}

// Pure pose maths, inlined into the browser page: it may use only finite/clamp/smoothstep (defined in the page script).
export function cameraPoseForProgress({ variant = "turntable", progress = 0, radius = 1, params = {} } = {}) {
  if (!finite(progress) || progress < 0 || progress > 1) throw new RangeError("camera progress must be finite and between 0 and 1");
  if (!finite(radius) || radius <= 0 || radius > 1_000_000) throw new RangeError("camera radius must be positive, finite, and at most 1000000");
  const p = progress;
  const r = radius;
  const elevation = (params.elevationDegrees ?? 12) * Math.PI / 180;
  const base = params.startAngle ?? 0;
  const verticalFov = (params.cameraFovDegrees ?? 32) * Math.PI / 180;
  const margin = params.frameMarginFraction ?? .1;
  const projectedRadius = Math.max(.05, 1 - margin * 2);
  const safeDistance = r * Math.sqrt(1 + 1 / (projectedRadius * Math.tan(verticalFov / 2)) ** 2);
  let angle = base;
  const frameScale = params.frameScale ?? 1;
  const framedDistance = safeDistance / frameScale;
  let distance = framedDistance;
  if (variant === "turntable") {
    angle += p * Math.PI * 2 * (Number.isFinite(params.turntableTurns) ? params.turntableTurns : 0.5);
  } else if (variant === "reveal") {
    // The close reveal angle can expose more horizontal extent than the
    // bounding-sphere height suggests. Keep it tight, but preserve a real
    // frame margin at the first seek sample too.
    const revealMinDistance = frameScale > 1 ? safeDistance * .58 : safeDistance;
    const detail = Math.max(revealMinDistance, Number(params.detailDistance) || revealMinDistance);
    const whole = Math.max(detail * 1.16, Number(params.wholeDistance) || revealMinDistance * 1.28);
    distance = whole + (detail - whole) * smoothstep(p);
    angle += Math.sin(p * Math.PI) * 0.14;
  } else if (variant === "callouts") {
    const pauseProgress = smoothstep((p - 0.16) / 0.64);
    angle += (p < 0.16 ? p / 0.16 : 1) * 0.18 + pauseProgress * 0.26 + Math.max(0, p - 0.8) * 0.6;
    distance = framedDistance * 1.05;
  } else if (variant === "scale") {
    angle += p * Math.PI * 2 * 0.18;
    distance = framedDistance * 1.12;
  }
  const cosElevation = Math.cos(elevation);
  return {
    angle,
    elevation,
    distance,
    position: {
      x: Math.sin(angle) * cosElevation * distance,
      y: Math.sin(elevation) * distance,
      z: Math.cos(angle) * cosElevation * distance,
    },
    target: { x: 0, y: 0, z: 0 },
  };
}

/** Position a scale comparison from the projected model bounds and measured label width. */
export function computeScaleLayout({ projectedBounds, width, height, widgetWidth, labelHeight, objectHeightMeters, referenceHeightMeters }) {
  if (!projectedBounds || ![width, height, widgetWidth, labelHeight, objectHeightMeters, referenceHeightMeters].every(finite)
    || width <= 0 || height <= 0 || widgetWidth <= 0 || labelHeight <= 0 || objectHeightMeters <= 0 || referenceHeightMeters <= 0
    || ![projectedBounds.left, projectedBounds.right, projectedBounds.top, projectedBounds.bottom].every(finite)
    || projectedBounds.right <= projectedBounds.left || projectedBounds.bottom <= projectedBounds.top) return null;
  const safeInsetX = width * 0.06;
  const safeInsetY = height * 0.06;
  const clearance = 48.02 * width / 1920 + 2;
  const shadow = 2;
  const effectiveWidth = Math.max(widgetWidth, 88);
  const rightX = projectedBounds.right + clearance + shadow;
  const leftX = projectedBounds.left - clearance - shadow - effectiveWidth;
  const x = rightX + effectiveWidth + shadow <= width - safeInsetX ? rightX : leftX - shadow >= safeInsetX ? leftX : null;
  if (x === null || projectedBounds.bottom + shadow > height - safeInsetY) return null;
  const baselineY = projectedBounds.bottom;
  const labelGap = 8 * height / 1080;
  const maximumBarHeight = Math.min(height * 0.28, baselineY - safeInsetY - labelHeight - labelGap - shadow);
  if (maximumBarHeight <= 0) return null;
  const unitScale = maximumBarHeight / Math.max(objectHeightMeters, referenceHeightMeters);
  const objectBarHeight = objectHeightMeters * unitScale;
  const referenceBarHeight = referenceHeightMeters * unitScale;
  return {
    x, top: baselineY - labelHeight - labelGap - Math.max(objectBarHeight, referenceBarHeight),
    width: effectiveWidth, height: labelHeight + labelGap + Math.max(objectBarHeight, referenceBarHeight),
    baselineY, objectBarHeight, referenceBarHeight, clearance, labelGap,
    barsTop: labelHeight + labelGap,
    bounds: { left: x - shadow, top: baselineY - labelHeight - labelGap - Math.max(objectBarHeight, referenceBarHeight) - shadow, right: x + effectiveWidth + shadow, bottom: baselineY + shadow },
  };
}

/** Place a measured HTML label inside the frame; its connector ends on the label edge. */
export function computeCalloutLabelLayout({ width, height, anchorX, anchorY, labelWidth, labelHeight, side, occupied = [] }) {
  if (![width, height, anchorX, anchorY, labelWidth, labelHeight].every(finite)
    || width <= 0 || height <= 0 || labelWidth <= 0 || labelHeight <= 0 || !["left", "right"].includes(side)) return null;
  const insetX = width * .06, insetY = height * .06, gap = 12;
  if (labelWidth > width - insetX * 2 || labelHeight > height - insetY * 2) return null;
  const x = side === "left" ? insetX : width - insetX - labelWidth;
  const preferredY = clamp(anchorY - labelHeight / 2, insetY, height - insetY - labelHeight);
  const positions = [preferredY];
  for (let step = 1; step <= 4; step += 1) {
    positions.push(clamp(preferredY + step * (labelHeight + gap), insetY, height - insetY - labelHeight));
    positions.push(clamp(preferredY - step * (labelHeight + gap), insetY, height - insetY - labelHeight));
  }
  const y = positions.find(candidate => !occupied.some(box => x < box.x + box.w + gap && x + labelWidth + gap > box.x
    && candidate < box.y + box.h + gap && candidate + labelHeight + gap > box.y));
  if (y === undefined) return null;
  return { x, y, w: labelWidth, h: labelHeight, endX: side === "left" ? x + labelWidth : x, endY: y + labelHeight / 2 };
}

export function projectStageBoundsToRoot({ projectedBounds, canvasWidth, canvasHeight, stageRect, rootRect, rootWidth, rootHeight }) {
  const numbers = [canvasWidth, canvasHeight, rootWidth, rootHeight, stageRect?.left, stageRect?.top, stageRect?.width, stageRect?.height, rootRect?.left, rootRect?.top, rootRect?.width, rootRect?.height, projectedBounds?.left, projectedBounds?.right, projectedBounds?.top, projectedBounds?.bottom];
  if (!numbers.every(Number.isFinite) || numbers.some((n, i) => i < 4 && n <= 0) || stageRect.width <= 0 || stageRect.height <= 0 || rootRect.width <= 0 || rootRect.height <= 0) throw new Error("MODEL3D_SCALE_LAYOUT_UNSAFE: invalid projected coordinate conversion");
  const sx = rootWidth / rootRect.width, sy = rootHeight / rootRect.height;
  const x = (v) => ((stageRect.left + v / canvasWidth * stageRect.width) - rootRect.left) * sx;
  const y = (v) => ((stageRect.top + v / canvasHeight * stageRect.height) - rootRect.top) * sy;
  return { left: x(projectedBounds.left), right: x(projectedBounds.right), top: y(projectedBounds.top), bottom: y(projectedBounds.bottom) };
}

function sceneScript({ beat, params, media, canvas, id, modelFile, environmentFile, rightsGuard, background }) {
  const sceneConfig = {
    id,
    beatStart: Number(beat?.startSec) || 0,
    duration: Math.max(0.001, Number(beat?.durationSec) || 1),
    canvas: { width: Number(canvas?.width) || 1920, height: Number(canvas?.height) || 1080, fps: Number(canvas?.fps) || 30 },
    params,
    modelFile: chapterAssetUrl(modelFile),
    environmentFile: chapterAssetUrl(environmentFile),
    rightsGuard,
    background,
  };
  return `<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";

const CONFIG = ${jsonForScript(sceneConfig)};
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const smoothstep = (value) => { const t = clamp(value, 0, 1); return t * t * (3 - 2 * t); };
const cameraForProgress = ${cameraPoseForProgress.toString()};
const computeScaleLayout = ${computeScaleLayout.toString()};
const computeCalloutLabelLayout = ${computeCalloutLabelLayout.toString()};
const projectStageBoundsToRoot = ${projectStageBoundsToRoot.toString()};
const root = document.querySelector('.tr-object-3d[data-beat="${esc(id)}"]');
const canvas = root?.querySelector('[data-object3d-canvas]');
const loading = root?.querySelector('[data-object3d-loading]');
const errorNode = root?.querySelector('[data-object3d-error]');
const stage = root?.querySelector('[data-object3d-stage]');
if (root && canvas && stage) {
  const scenes = window.__hfObject3dScenes = window.__hfObject3dScenes || [];
  const sceneState = { ready: false, renderAt: () => {}, readyPromise: null };
  window.THREE = window.THREE || THREE;
  scenes.push(sceneState);
  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: false, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(CONFIG.canvas.width, CONFIG.canvas.height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = false;
  renderer.setClearColor(new THREE.Color(CONFIG.background || '#111820'), 1);
  const camera = new THREE.PerspectiveCamera(32, CONFIG.canvas.width / CONFIG.canvas.height, 0.01, 1000);
  const modelRoot = new THREE.Group();
  scene.add(modelRoot);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x303840, 1.35));
  const key = new THREE.DirectionalLight(0xffffff, 2.35);
  key.position.set(3.5, 5.5, 4.5);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xffffff, 0.62);
  fill.position.set(-4, 1.5, 2);
  scene.add(fill);
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  let model = null;
  let bounds = { center: new THREE.Vector3(), radius: 1, size: new THREE.Vector3(1, 1, 1) };
  const loader = new GLTFLoader();
  const capError = (code, message) => { const error = new Error(message); error.code = code; return error; };
  const makeProceduralFallback = () => {
    const group = new THREE.Group();
    group.name = 'ProceduralIllustration';
    const bodyMaterial = new THREE.MeshStandardMaterial({ color: 0x43d6c5, roughness: .58, metalness: .22 });
    const accentMaterial = new THREE.MeshStandardMaterial({ color: 0xe6aa42, roughness: .42, metalness: .3 });
    const body = new THREE.Mesh(new THREE.IcosahedronGeometry(.72, 1), bodyMaterial);
    body.name = 'IllustrativeBody';
    group.add(body);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(.98, .045, 8, 36), accentMaterial);
    ring.name = 'IllustrativeOrbit';
    ring.rotation.x = Math.PI * .37;
    group.add(ring);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(.075, .075, .65, 10), accentMaterial);
    stem.name = 'IllustrativeStem';
    stem.position.y = .88;
    group.add(stem);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(.15, 12, 8), accentMaterial);
    cap.name = 'IllustrativeCap';
    cap.position.y = 1.25;
    group.add(cap);
    return group;
  };
  const downscaleTexture = (texture) => {
    const image = texture?.image;
    const width = Number(image?.naturalWidth || image?.videoWidth || image?.width || 0);
    const height = Number(image?.naturalHeight || image?.videoHeight || image?.height || 0);
    if (!(width > 0 && height > 0) || Math.max(width, height) <= ${MODEL3D_LIMITS.maxTextureDimension}) return Math.max(width, height);
    if (CONFIG.params.downscaleTextures !== true) throw capError('MODEL3D_TEXTURE_CAP_EXCEEDED', 'MODEL3D_TEXTURE_CAP_EXCEEDED: texture exceeds 2048px');
    const scale = ${MODEL3D_LIMITS.maxTextureDimension} / Math.max(width, height);
    const target = document.createElement('canvas');
    target.width = Math.max(1, Math.round(width * scale));
    target.height = Math.max(1, Math.round(height * scale));
    const context = target.getContext('2d');
    if (!context) throw capError('MODEL3D_TEXTURE_DOWNSCALE_FAILED', 'MODEL3D_TEXTURE_DOWNSCALE_FAILED: 2D canvas unavailable');
    context.drawImage(image, 0, 0, target.width, target.height);
    texture.image = target;
    texture.needsUpdate = true;
    return Math.max(target.width, target.height);
  };
  const inspectModel = (rootObject) => {
    let triangles = 0;
    let maxTextureDimension = 0;
    rootObject.traverse((node) => {
      if (!node.isMesh || !node.geometry) return;
      const index = node.geometry.getIndex?.();
      const position = node.geometry.getAttribute?.('position');
      triangles += Math.floor((index ? index.count : (position?.count || 0)) / 3);
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of materials) {
        for (const value of Object.values(material || {})) {
          if (value?.isTexture) maxTextureDimension = Math.max(maxTextureDimension, downscaleTexture(value));
        }
      }
    });
    if (triangles > ${MODEL3D_LIMITS.maxTriangles}) throw capError('MODEL3D_TRIANGLE_CAP_EXCEEDED', 'MODEL3D_TRIANGLE_CAP_EXCEEDED: model exceeds 300000 triangles');
    return { triangles, maxTextureDimension };
  };
  const fitModel = () => {
    const box = new THREE.Box3().setFromObject(modelRoot);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    modelRoot.position.sub(center);
    bounds = { center: new THREE.Vector3(), radius: Math.max(.001, sphere.radius), size };
  };
  const updateCallouts = () => {
    const svg = root.querySelector('[data-object3d-callout-svg]');
    if (!svg || !model) return;
    const width = CONFIG.canvas.width;
    const height = CONFIG.canvas.height;
    const dimensions = bounds.size;
    const placed = [];
    const rootRect = root.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    const rootScaleX = width / rootRect.width, rootScaleY = height / rootRect.height;
    CONFIG.params.callouts?.forEach((callout, index) => {
      const label = root.querySelector('[data-callout-index="' + index + '"]');
      const line = root.querySelector('[data-callout-line="' + index + '"]');
      if (!label || !line) return;
      let point;
      if (callout.node) {
        const node = model.getObjectByName(String(callout.node));
        if (!node) { root.dataset.object3dError = 'MODEL3D_CALLOUT_NODE_MISSING'; return; }
        point = node.getWorldPosition(new THREE.Vector3());
      } else {
        const raw = Array.isArray(callout.point) ? callout.point : [callout.point?.x, callout.point?.y, callout.point?.z];
        point = new THREE.Vector3((Number(raw[0]) || 0) * dimensions.x * 0.5, (Number(raw[1]) || 0) * dimensions.y * 0.5, (Number(raw[2]) || 0) * dimensions.z * 0.5);
      }
      const projected = point.project(camera);
      const x = ((stageRect.left + (projected.x * 0.5 + 0.5) * stageRect.width) - rootRect.left) * rootScaleX;
      const y = ((stageRect.top + (-projected.y * 0.5 + 0.5) * stageRect.height) - rootRect.top) * rootScaleY;
      const side = callout.side === 'left' ? 'left' : 'right';
      const layout = computeCalloutLabelLayout({ width, height, anchorX: x, anchorY: y,
        labelWidth: label.offsetWidth, labelHeight: label.offsetHeight, side, occupied: placed });
      if (!layout) { root.dataset.object3dError = 'MODEL3D_CALLOUT_LAYOUT_UNSAFE'; throw new Error('MODEL3D_CALLOUT_LAYOUT_UNSAFE'); }
      placed.push(layout);
      line.setAttribute('x1', x.toFixed(2)); line.setAttribute('y1', y.toFixed(2)); line.setAttribute('x2', layout.endX.toFixed(2)); line.setAttribute('y2', layout.endY.toFixed(2));
      label.style.left = layout.x.toFixed(2) + 'px';
      label.style.top = layout.y.toFixed(2) + 'px';
    });
  };
  const updateScaleIndicator = () => {
    const indicator = root.querySelector('[data-object3d-scale]');
    if (!indicator || !model) return;
    const labels = indicator.querySelector('[data-scale-labels]');
    const objectBar = indicator.querySelector('[data-scale-object-bar]');
    const referenceBar = indicator.querySelector('[data-scale-reference-bar]');
    if (!labels || !objectBar || !referenceBar) return;
    const boundsBox = new THREE.Box3().setFromObject(modelRoot);
    const projected = [];
    for (const x of [boundsBox.min.x, boundsBox.max.x]) for (const y of [boundsBox.min.y, boundsBox.max.y]) for (const z of [boundsBox.min.z, boundsBox.max.z]) {
      const point = new THREE.Vector3(x, y, z).project(camera);
      projected.push({ x: (point.x * 0.5 + 0.5) * CONFIG.canvas.width, y: (-point.y * 0.5 + 0.5) * CONFIG.canvas.height });
    }
    const rootRect = root.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    const projectedBounds = projectStageBoundsToRoot({ projectedBounds: { left: Math.min(...projected.map((point) => point.x)), right: Math.max(...projected.map((point) => point.x)), top: Math.min(...projected.map((point) => point.y)), bottom: Math.max(...projected.map((point) => point.y)) }, canvasWidth: CONFIG.canvas.width, canvasHeight: CONFIG.canvas.height, stageRect, rootRect, rootWidth: root.clientWidth, rootHeight: root.clientHeight });
    const labelHeight = labels.offsetHeight;
    const widgetWidth = labels.offsetWidth;
    const layout = computeScaleLayout({ projectedBounds, width: root.clientWidth, height: root.clientHeight, widgetWidth, labelHeight,
      objectHeightMeters: Number(CONFIG.params.modelDimensions.heightMeters), referenceHeightMeters: Number(CONFIG.params.referenceHeightMeters) });
    if (!layout) {
      root.dataset.object3dError = 'MODEL3D_SCALE_LAYOUT_UNSAFE';
      throw new Error('MODEL3D_SCALE_LAYOUT_UNSAFE');
    }
    indicator.hidden = false;
    delete root.dataset.object3dError;
    indicator.style.left = layout.x.toFixed(2) + 'px';
    indicator.style.top = layout.top.toFixed(2) + 'px';
    indicator.style.width = layout.width.toFixed(2) + 'px';
    indicator.style.height = layout.height.toFixed(2) + 'px';
    objectBar.style.height = layout.objectBarHeight.toFixed(2) + 'px';
    referenceBar.style.height = layout.referenceBarHeight.toFixed(2) + 'px';
    const bars = indicator.querySelector('.object3d-scale-bars');
    if (bars) { bars.style.top = layout.barsTop.toFixed(2) + 'px'; bars.style.bottom = '0px'; }
    objectBar.style.left = '50px'; objectBar.style.width = '32px'; objectBar.style.position = 'absolute'; objectBar.style.bottom = '0px';
    referenceBar.style.left = '6px'; referenceBar.style.width = '32px'; referenceBar.style.position = 'absolute'; referenceBar.style.bottom = '0px';
    indicator.dataset.projectedLeft = projectedBounds.left.toFixed(2);
    indicator.dataset.projectedRight = projectedBounds.right.toFixed(2);
    indicator.dataset.projectedBase = layout.baselineY.toFixed(2);
    indicator.dataset.indicatorClearance = layout.clearance.toFixed(2);
  };
  const renderAt = (absoluteTime) => {
    if (!sceneState.ready || !model) return;
    const progress = Math.max(0, Math.min(1, (Number(absoluteTime) - CONFIG.beatStart) / CONFIG.duration));
    const cameraSpec = cameraForProgress({ variant: CONFIG.params.variant, progress, radius: bounds.radius, params: CONFIG.params });
    camera.position.set(cameraSpec.position.x, cameraSpec.position.y, cameraSpec.position.z);
    camera.lookAt(cameraSpec.target.x, cameraSpec.target.y, cameraSpec.target.z);
    modelRoot.rotation.y = cameraSpec.angle * 0.035;
    renderer.render(scene, camera);
    updateCallouts();
    updateScaleIndicator();
    root.dataset.object3dProgress = progress.toFixed(6);
    root.dataset.object3dCameraDistance = cameraSpec.distance.toFixed(6);
  };
  sceneState.renderAt = renderAt;
  sceneState.readyPromise = new Promise((resolve, reject) => {
    const modelPromise = CONFIG.modelFile
      ? new Promise((resolveModel, rejectModel) => loader.load(CONFIG.modelFile, (gltf) => resolveModel(gltf), undefined, rejectModel))
      : Promise.resolve(null);
    const environmentPromise = CONFIG.environmentFile ? new Promise((resolveEnvironment, rejectEnvironment) => new RGBELoader().load(CONFIG.environmentFile, (texture) => resolveEnvironment(texture), undefined, rejectEnvironment)) : Promise.resolve(null);
    Promise.all([modelPromise, environmentPromise]).then(([gltf, environment]) => {
      if (!gltf) throw capError('MODEL3D_SOURCE_MISSING', 'MODEL3D_SOURCE_MISSING: no source model was supplied');
      model = gltf.scene;
      modelRoot.add(model);
      const stats = inspectModel(modelRoot);
      fitModel();
      if (environment) {
        downscaleTexture(environment);
        environment.mapping = THREE.EquirectangularReflectionMapping;
        scene.environment = pmrem.fromEquirectangular(environment).texture;
        environment.dispose();
      }
      sceneState.ready = true;
      root.dataset.object3dReady = 'true';
      root.dataset.object3dTriangles = String(stats.triangles);
      root.dataset.object3dTextureMax = String(stats.maxTextureDimension);
      if (loading) loading.setAttribute('aria-hidden', 'true');
      renderAt(window.__hfThreeTime || CONFIG.beatStart);
      resolve(stats);
    }).catch((error) => {
      if (CONFIG.params.proceduralFallback === true) {
        while (modelRoot.children.length) modelRoot.remove(modelRoot.children[0]);
        model = makeProceduralFallback();
        modelRoot.add(model);
        const stats = inspectModel(modelRoot);
        fitModel();
        sceneState.ready = true;
        root.dataset.object3dReady = 'true';
        root.dataset.object3dFallback = 'procedural';
        root.dataset.object3dFallbackReason = String(error?.code || 'MODEL3D_LOAD_FAILED');
        root.dataset.object3dTriangles = String(stats.triangles);
        root.dataset.object3dTextureMax = String(stats.maxTextureDimension);
        if (loading) loading.setAttribute('aria-hidden', 'true');
        try { renderAt(window.__hfThreeTime || CONFIG.beatStart); }
        catch (fallbackError) {
          const code = String(fallbackError?.code || fallbackError?.message || 'MODEL3D_RENDER_FAILED');
          root.dataset.object3dError = code;
          if (errorNode) { errorNode.textContent = code; errorNode.hidden = false; }
          reject(fallbackError);
          return;
        }
        resolve({ ...stats, fallback: 'procedural' });
        return;
      }
      const code = String(error?.code || 'MODEL3D_LOAD_FAILED');
      root.dataset.object3dError = code;
      if (errorNode) { errorNode.textContent = code; errorNode.hidden = false; }
      if (loading) loading.textContent = code;
      reject(error);
    });
  });
  window.__hf = window.__hf || {};
  window.__hf.buildReady = window.__hf.buildReady || {};
  window.__hf.buildReady['object3d-' + CONFIG.id] = sceneState.readyPromise;
  window.addEventListener('hf-seek', (event) => {
    const time = Number(event.detail?.time ?? window.__hfThreeTime ?? CONFIG.beatStart);
    event.detail?.waitUntil?.(sceneState.readyPromise.then(() => renderAt(time)));
    renderAt(time);
  });
  window.__hfThreeRender = () => { for (const active of window.__hfObject3dScenes || []) active.renderAt(window.__hfThreeTime || CONFIG.beatStart); };
}
</script>`;
}

function colors(look = {}) {
  const palette = look?.palette || {};
  const typography = look?.typography || {};
  return {
    background: paletteValue(palette, ["background", "deep", "navy", "surface"], "#111820"),
    panel: paletteValue(palette, ["surface", "panel", "card"], "#1c2934"),
    ink: paletteValue(palette, ["text", "foreground", "ink", "light"], "#f4f1ea"),
    muted: paletteValue(palette, ["muted", "secondaryText", "textMuted"], "#aab4be"),
    accent: paletteValue(palette, ["accent", "primary", "highlight", "brand"], "#62d6e8"),
    accent2: paletteValue(palette, ["secondary", "warm", "gold"], "#ffb86b"),
    display: cssToken(typography.display || typography.heading || typography.fontFamily, "Arial, sans-serif"),
    body: cssToken(typography.body || typography.fontFamily, "Arial, sans-serif"),
  };
}

export function render({ params = {}, look = {}, media = null, beat = {}, canvas = {} } = {}) {
  const checked = validateParams(params, { media });
  if (!checked.valid) throw new Error(`object-3d: invalid params: ${checked.errors.join("; ")}`);
  const modelFile = text(media?.file || params.modelFile);
  const proceduralFallback = params.proceduralFallback === true;
  const environmentFile = text(params.environmentFile || media?.environmentFile || media?.hdriFile || "");
  if ((modelFile && /^(?:https?:|data:|blob:)/i.test(modelFile)) || /^(?:https?:|data:|blob:)/i.test(environmentFile)) {
    throw new Error("object-3d: remote model/environment URLs are not allowed; materialize reviewed local assets first");
  }
  const id = slug(beat.id || "beat");
  const palette = colors(look);
  const provider = text(media?.provider).toLowerCase();
  const rightsGuard = provider === "nasa-3d" || media?.rights?.endorsementRestriction === true;
  const attribution = text(media?.creator || media?.rights?.attribution);
  const title = text(params.title);
  const subtitle = text(params.subtitle);
  const callouts = Array.isArray(params.callouts) ? params.callouts : [];
  const calloutSvg = callouts.length ? `<svg class="object3d-callout-svg" data-object3d-callout-svg viewBox="0 0 ${Number(canvas.width) || 1920} ${Number(canvas.height) || 1080}" preserveAspectRatio="none" aria-hidden="true">${callouts.map((_, index) => `<line data-callout-line="${index}" x1="0" y1="0" x2="0" y2="0" />`).join("")}</svg>` : "";
  const calloutLabels = callouts.map((callout, index) => `<div class="object3d-callout" data-callout-index="${index}">${esc(callout.label)}</div>`).join("");
  const cssSelector = `.tr-object-3d[data-beat="${esc(id)}"]`;
  const html = `<div class="tr-object-3d" data-treatment="object-3d" data-beat="${esc(id)}" data-variant="${esc(params.variant)}" data-model-file="${esc(modelFile)}" data-object3d-stage>
  <div class="object3d-halo" aria-hidden="true"></div>
  <div class="object3d-stage" data-object3d-stage><canvas data-object3d-canvas width="${Number(canvas.width) || 1920}" height="${Number(canvas.height) || 1080}"></canvas></div>
  ${params.variant === "scale" ? `<div class="object3d-scale" data-object3d-scale data-scale-ratio="${(Number(params.modelDimensions.heightMeters) / Number(params.referenceHeightMeters)).toFixed(6)}"><div class="object3d-scale-labels" data-scale-labels><span class="object3d-scale-label">${esc(params.referenceLabel || "Human")} · ${Number(params.referenceHeightMeters).toLocaleString("en-GB", { maximumFractionDigits: 2 })} m</span><span class="object3d-scale-label">Object · ${Number(params.modelDimensions.heightMeters).toLocaleString("en-GB", { maximumFractionDigits: 2 })} m</span></div><div class="object3d-scale-bars"><span class="object3d-scale-bar object3d-scale-bar-reference" data-scale-reference-bar></span><span class="object3d-scale-bar object3d-scale-bar-object" data-scale-object-bar></span></div></div>` : ""}
  ${calloutSvg}${calloutLabels}
  <div class="object3d-copy">${title ? `<div class="object3d-kicker">${esc(title)}</div>` : ""}${subtitle ? `<div class="object3d-subtitle">${esc(subtitle)}</div>` : ""}</div>
  ${attribution ? `<div class="object3d-source-disclosure" data-object3d-source>Source: ${esc(attribution)}</div>` : ""}
  ${proceduralFallback ? `<div class="object3d-reconstruction-disclosure" data-object3d-disclosure>${esc(params.reconstructionLabel)}</div>` : ""}
  ${rightsGuard ? `<div class="object3d-rights-guard" data-rights-guard aria-label="NASA endorsement restriction" title="NASA endorsement restriction">NASA endorsement restricted</div>` : ""}
  <div class="object3d-loading" data-object3d-loading role="status">Loading model</div>
  <div class="object3d-error" data-object3d-error hidden></div>
</div>`;
  const css = `${cssSelector}{position:absolute;inset:0;width:100%;height:100%;overflow:hidden;background:${palette.background};color:${palette.ink};font-family:${palette.body};isolation:isolate;}
${cssSelector} .object3d-halo{position:absolute;inset:7% 19% 8% 4%;background:radial-gradient(ellipse at 50% 48%,${palette.panel} 0%,${palette.background} 72%);opacity:.96;}
${cssSelector} .object3d-stage{position:absolute;inset:0 17% 0 0;z-index:1;}
${cssSelector} .object3d-stage canvas{display:block;width:100%;height:100%;}
${cssSelector} .object3d-copy{position:absolute;z-index:4;left:5%;top:8%;max-width:48%;pointer-events:none;}
${cssSelector} .object3d-kicker{font-family:${palette.display};font-size:clamp(${MIN_LABEL_FONT_PX}px,3.2vw,64px);font-weight:800;line-height:1.04;letter-spacing:.015em;text-wrap:balance;}
${cssSelector} .object3d-subtitle{margin-top:16px;font-size:clamp(18px,1.35vw,30px);line-height:1.3;color:${palette.muted};max-width:720px;}
${cssSelector} .object3d-loading{position:absolute;z-index:5;right:4.5%;bottom:7%;font-size:18px;letter-spacing:.12em;text-transform:uppercase;color:${palette.muted};}
${cssSelector} .object3d-error{position:absolute;z-index:8;left:5%;bottom:7%;font-family:monospace;font-size:16px;color:${palette.accent2};}
${cssSelector} .object3d-callout-svg{position:absolute;z-index:3;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;}
${cssSelector} .object3d-callout-svg line{stroke:${palette.accent};stroke-width:3;vector-effect:non-scaling-stroke;opacity:.85;}
${cssSelector} .object3d-callout{position:absolute;z-index:4;box-sizing:border-box;max-width:20%;padding:11px 14px;border-left:3px solid ${palette.accent};background:${palette.panel};color:${palette.ink};font-family:${palette.display};font-size:clamp(${MIN_LABEL_FONT_PX}px,2vw,40px);font-weight:700;line-height:1.12;box-shadow:0 10px 24px rgba(0,0,0,.22);}
${cssSelector} .object3d-scale{position:absolute;z-index:3;box-sizing:border-box;pointer-events:none;}
${cssSelector} .object3d-scale-labels{position:absolute;inset:0 auto auto 0;display:flex;flex-direction:column;gap:4px;white-space:nowrap;color:${palette.accent2};font-size:clamp(${MIN_LABEL_FONT_PX}px,2vw,40px);font-weight:700;line-height:1.1;}
${cssSelector} .object3d-scale-label{display:block;}
${cssSelector} .object3d-scale-bars{position:absolute;left:0;right:0;top:0;bottom:0;height:auto;}
${cssSelector} .object3d-scale-bar{display:block;width:32px;min-height:1px;background:${palette.accent2};border-radius:4px 4px 0 0;box-shadow:0 0 0 2px ${palette.background};}
${cssSelector} .object3d-scale-bar-reference{opacity:.72;}
${cssSelector} .object3d-scale-bar-object{opacity:1;}
${cssSelector} .object3d-rights-guard{position:absolute;z-index:5;right:4.5%;top:7%;padding:7px 10px;border:1px solid ${palette.accent2};border-radius:3px;color:${palette.accent2};background:${palette.panel};font-size:clamp(12px,.8vw,16px);font-weight:700;letter-spacing:.04em;}
${cssSelector} .object3d-source-disclosure,${cssSelector} .object3d-reconstruction-disclosure{position:absolute;z-index:5;left:5%;bottom:6%;padding:8px 12px;background:${palette.panel};color:${palette.ink};font-size:clamp(34px,1.8vw,40px);}
${cssSelector} .object3d-reconstruction-disclosure{left:auto;right:5%;top:7%;bottom:auto;border:1px solid ${palette.accent2};color:${palette.accent2};font-weight:700;}
${cssSelector} [data-object3d-loading][aria-hidden="true"]{display:none;}
${cssSelector} [hidden]{display:none !important;}`;
  const timelineDuration = Math.max(0.001, Number(beat.durationSec) || 1);
  const enter = Math.min(0.55, timelineDuration * 0.24);
  const calloutEnter = Math.min(.36, timelineDuration * .22);
  const timeline = `tl.fromTo('${cssSelector} .object3d-copy',{opacity:0,y:24},{opacity:1,y:0,duration:${enter.toFixed(4)},ease:'power3.out'},t0);tl.fromTo('${cssSelector} .object3d-stage',{opacity:0,scale:.97},{opacity:1,scale:1,duration:${Math.min(.72, timelineDuration * .35).toFixed(4)},ease:'expo.out'},t0);${callouts.length ? `tl.fromTo('${cssSelector} .object3d-callout',{opacity:0,x:18},{opacity:1,x:0,duration:${calloutEnter.toFixed(4)},stagger:${Math.min(.04, timelineDuration * .02).toFixed(4)},ease:'power3.out'},t0 + ${Math.min(.04, timelineDuration * .02).toFixed(4)});` : ""}`;
  const assets = modelFile ? [{ role: "model", file: modelFile, sha256: text(media?.sha256 || media?.fileSha256 || params.modelSha256).toLowerCase() }] : [];
  if (environmentFile) assets.push({ role: "environment-hdri", file: environmentFile, ...(text(params.environmentSha256 || media?.environmentSha256) ? { sha256: text(params.environmentSha256 || media.environmentSha256) } : {}) });
  const scaleLabels = params.variant === "scale" ? [
    `${params.referenceLabel || "Human"} · ${Number(params.referenceHeightMeters).toLocaleString("en-GB", { maximumFractionDigits: 2 })} m`,
    `Object · ${Number(params.modelDimensions.heightMeters).toLocaleString("en-GB", { maximumFractionDigits: 2 })} m`,
  ] : [];
  const expectText = [title, subtitle, ...callouts.map((callout) => text(callout.label)), ...scaleLabels, ...(attribution ? [`Source: ${attribution}`] : []), ...(proceduralFallback ? [params.reconstructionLabel] : [])].filter(Boolean);
  const expectElements = ["[data-object3d-canvas]", "[data-object3d-ready]", ...(params.variant === "scale" ? ["[data-object3d-scale]", "[data-scale-reference-bar]", "[data-scale-object-bar]"] : []), ...(callouts.length ? ["[data-object3d-callout-svg]", "[data-callout-index]"] : []), ...(rightsGuard ? ["[data-rights-guard]"] : []), ...(attribution ? ["[data-object3d-source]"] : []), ...(proceduralFallback ? ["[data-object3d-disclosure]"] : [])];
  const moduleScript = sceneScript({ beat, params, media, canvas, id, modelFile, environmentFile, rightsGuard, background: palette.background });
  const rootClose = html.lastIndexOf("</div>");
  return { html: `${html.slice(0, rootClose)}${moduleScript}</div>`, css, timeline, assets, qa: { expectText: rightsGuard ? [...expectText, "NASA endorsement restricted"] : expectText, expectElements } };
}
