import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {readJson} from "./files.mjs";

export const TRANSPARENT_IMAGE_SCHEMA_VERSION = 1;
export const TRANSPARENT_IMAGE_KIND = "transparent-image";
export const TRANSPARENT_IMAGE_POLICY_FILE = path.join("build", "config", "transparent_image_artifact.json");

const DEFAULT_POLICY = Object.freeze({
  schemaVersion: TRANSPARENT_IMAGE_SCHEMA_VERSION,
  kind: TRANSPARENT_IMAGE_KIND,
  formats: ["png", "webp"],
  alpha: {decoded: true, minTransparentFraction: 0.005, minOpaqueFraction: 0.01},
  preserveAlpha: true,
  compositor: "native-alpha-v1",
  minimumLongEdge: 1024,
  minimumShortEdge: 512,
  defaultTarget: {aspectRatio: "1:1", width: 1024, height: 1024},
  generationRoutes: {},
});

const asPositiveFraction = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 1 ? number : fallback;
};

export function loadTransparentImagePolicy(root = process.cwd()) {
  const file = path.join(root, TRANSPARENT_IMAGE_POLICY_FILE);
  if (!fs.existsSync(file)) throw new Error(`transparent image policy is missing: ${TRANSPARENT_IMAGE_POLICY_FILE}`);
  const parsed = readJson(file);
  if (parsed.schemaVersion !== TRANSPARENT_IMAGE_SCHEMA_VERSION || parsed.kind !== TRANSPARENT_IMAGE_KIND) {
    throw new Error("transparent image policy has an unsupported schema or kind");
  }
  return parsed;
}

export function isTransparentImageArtifact(value = {}) {
  const contract = value?.artifactContract || value?.artifact || value?.completionContract;
  return value?.artifactType === TRANSPARENT_IMAGE_KIND || contract?.kind === TRANSPARENT_IMAGE_KIND || contract?.artifactType === TRANSPARENT_IMAGE_KIND;
}

export function transparentImageContract(value = {}, policy = DEFAULT_POLICY) {
  if (!isTransparentImageArtifact(value) && value?.kind !== TRANSPARENT_IMAGE_KIND) return null;
  const explicit = value?.artifactContract || value?.artifact || (value?.kind === TRANSPARENT_IMAGE_KIND ? value : {});
  const alpha = explicit.alpha || {};
  return {
    schemaVersion: TRANSPARENT_IMAGE_SCHEMA_VERSION,
    kind: TRANSPARENT_IMAGE_KIND,
    formats: [...(explicit.formats || policy.formats || DEFAULT_POLICY.formats)],
    alpha: {
      decoded: explicit.decodedAlphaRequired ?? explicit.alphaRequired ?? alpha.decoded ?? policy.alpha?.decoded ?? true,
      minTransparentFraction: asPositiveFraction(alpha.minTransparentFraction, policy.alpha?.minTransparentFraction ?? DEFAULT_POLICY.alpha.minTransparentFraction),
      minOpaqueFraction: asPositiveFraction(alpha.minOpaqueFraction, policy.alpha?.minOpaqueFraction ?? DEFAULT_POLICY.alpha.minOpaqueFraction),
    },
    preserveAlpha: explicit.preserveAlpha ?? policy.preserveAlpha ?? true,
    compositor: explicit.compositor || explicit.compositorContract?.mode || policy.compositor || DEFAULT_POLICY.compositor,
    minimumLongEdge: Number(explicit.minimumLongEdge || policy.minimumLongEdge || DEFAULT_POLICY.minimumLongEdge),
    minimumShortEdge: Number(explicit.minimumShortEdge || policy.minimumShortEdge || DEFAULT_POLICY.minimumShortEdge),
  };
}

export function routeSupportsTransparentAlpha(route, policy = DEFAULT_POLICY) {
  return policy.generationRoutes?.[route]?.supportsAlpha === true;
}

export function assertTransparentRouteSupported(route, policy = DEFAULT_POLICY) {
  if (!routeSupportsTransparentAlpha(route, policy)) {
    throw new Error(`image route ${route || "unknown"} is not qualified for transparent-image artifacts`);
  }
  return true;
}

function alphaDigest(alphaBytes) {
  return crypto.createHash("sha256").update(alphaBytes).digest("hex");
}

export async function inspectDecodedAlpha(file, contract = DEFAULT_POLICY) {
  const resolved = path.resolve(file);
  const metadata = await sharp(resolved).metadata();
  const normalized = transparentImageContract({artifactContract: contract}, DEFAULT_POLICY) || contract;
  const errors = [];
  if (!normalized.formats?.includes(metadata.format)) errors.push(`format ${metadata.format || "unknown"} cannot carry the required alpha contract`);
  if (metadata.hasAlpha !== true) errors.push("decoded image has no alpha channel");
  const longEdge = Math.max(Number(metadata.width || 0), Number(metadata.height || 0));
  const shortEdge = Math.min(Number(metadata.width || 0), Number(metadata.height || 0));
  if (longEdge < Number(normalized.minimumLongEdge || 0)) errors.push(`long edge ${longEdge}px is below ${normalized.minimumLongEdge}px`);
  if (shortEdge < Number(normalized.minimumShortEdge || 0)) errors.push(`short edge ${shortEdge}px is below ${normalized.minimumShortEdge}px`);

  const raw = await sharp(resolved).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  const channels = Number(raw.info.channels || 0);
  const pixels = Number(raw.info.width || 0) * Number(raw.info.height || 0);
  const alphaBytes = Buffer.alloc(Math.max(0, pixels));
  let transparentPixels = 0, semiTransparentPixels = 0, opaquePixels = 0, minAlpha = 255, maxAlpha = 0;
  if (!channels || !pixels) errors.push("decoded image has no pixels");
  for (let index = 0; index < pixels; index += 1) {
    const alpha = raw.data[index * channels + channels - 1];
    alphaBytes[index] = alpha;
    minAlpha = Math.min(minAlpha, alpha);
    maxAlpha = Math.max(maxAlpha, alpha);
    if (alpha === 0) transparentPixels += 1;
    else if (alpha < 255) semiTransparentPixels += 1;
    else opaquePixels += 1;
  }
  const transparentFraction = pixels ? transparentPixels / pixels : 0;
  const opaqueFraction = pixels ? opaquePixels / pixels : 0;
  const semiTransparentFraction = pixels ? semiTransparentPixels / pixels : 0;
  if (metadata.hasAlpha === true && transparentFraction < Number(normalized.alpha?.minTransparentFraction ?? 0)) {
    errors.push(`decoded alpha is not real transparency (${(transparentFraction * 100).toFixed(3)}% fully transparent pixels)`);
  }
  if (opaqueFraction < Number(normalized.alpha?.minOpaqueFraction ?? 0)) errors.push("decoded alpha contains no meaningful opaque subject mass");
  if (normalized.alpha?.decoded !== true) errors.push("transparent artifact contract does not require decoded alpha inspection");
  return {
    ok: errors.length === 0,
    file: resolved,
    format: metadata.format || null,
    width: metadata.width || 0,
    height: metadata.height || 0,
    hasAlpha: metadata.hasAlpha === true,
    decoded: true,
    transparentPixels,
    semiTransparentPixels,
    opaquePixels,
    transparentFraction,
    semiTransparentFraction,
    opaqueFraction,
    minAlpha,
    maxAlpha,
    alphaSha256: alphaDigest(alphaBytes),
    errors,
  };
}

export async function assertTransparentRaster(file, contract = DEFAULT_POLICY) {
  const result = await inspectDecodedAlpha(file, contract);
  if (!result.ok) throw new Error(`TRANSPARENT_IMAGE_ARTIFACT_REFUSED: ${result.errors.join("; ")}`);
  return result;
}

export function assertAlphaPreserved(before, after) {
  if (!before?.ok || !after?.ok) throw new Error("cannot prove alpha preservation from a failed alpha inspection");
  for (const field of ["width", "height", "format", "alphaSha256"]) {
    if (before[field] !== after[field]) throw new Error(`transparent image alpha changed during registration (${field})`);
  }
  return true;
}

export function transparentManifestFields(alpha, contract = DEFAULT_POLICY) {
  return {
    artifactType: TRANSPARENT_IMAGE_KIND,
    artifactContract: {
      schemaVersion: TRANSPARENT_IMAGE_SCHEMA_VERSION,
      kind: TRANSPARENT_IMAGE_KIND,
      alphaRequired: true,
      decodedAlphaRequired: true,
      preserveAlpha: contract.preserveAlpha !== false,
      compositor: contract.compositor || DEFAULT_POLICY.compositor,
    },
    alpha: {
      decoded: alpha.decoded === true,
      hasAlpha: alpha.hasAlpha === true,
      format: alpha.format,
      transparentFraction: alpha.transparentFraction,
      semiTransparentFraction: alpha.semiTransparentFraction,
      opaqueFraction: alpha.opaqueFraction,
      alphaSha256: alpha.alphaSha256,
    },
    compositorContract: {
      mode: contract.compositor || DEFAULT_POLICY.compositor,
      preservesAlpha: contract.preserveAlpha !== false,
    },
  };
}

export function transparentArtifactCss(url) {
  const safeUrl = String(url || "").replace(/[\\'\r\n<>]/g, character => `\\${character}`);
  return `background-image:url('${safeUrl}');background-position:center;background-size:contain;background-repeat:no-repeat;background-color:transparent;`;
}
