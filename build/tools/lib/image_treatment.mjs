import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import { createDepthMap } from "./depth_map.mjs";

const DEFAULT_MAX_STILLS = 8;
const slash = value => String(value || "").replaceAll("\\", "/");
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const hashObject = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const inside = (root, value) => {
  const base = path.resolve(root), resolved = path.resolve(base, value);
  if (resolved === base || !resolved.startsWith(`${base}${path.sep}`)) throw new Error(`image treatment path escapes project: ${value}`);
  return resolved;
};
const safeId = value => crypto.createHash("sha256").update(String(value)).digest("hex").slice(0, 16);
const boolFlag = (...values) => values.some(value => value === true);

const DERIVATIVE_LICENSES = new Set([
  "public-domain", "public domain", "pdm", "pd", "cc0", "cc-by", "cc-by-sa",
  "pexels-license", "pixabay-content-license", "unsplash-license", "user-owned",
]);

function licenseTokens(...values) {
  return values.flatMap(value => typeof value === "string" ? [value] : value && typeof value === "object" ? [
    value.license, value.licenseId, value.rightsBasis, value.rightsStatus, value.rightsVerdict,
  ].filter(Boolean) : []).map(value => String(value).trim().toLowerCase()).filter(Boolean);
}

export function derivativeRights(entry = {}, item = {}) {
  const rights = entry.rights || entry.provenance?.rights || item.rights || {};
  if ([entry, rights, item].some(row => row && [row.allowDerivatives, row.derivativesAllowed, row.derivativeAllowed, row.canModify, row.adaptationAllowed].includes(false))) {
    return { allowed: false, basis: "explicit-derivative-restriction" };
  }
  if (boolFlag(entry.allowDerivatives, entry.derivativesAllowed, entry.derivativeAllowed, entry.canModify, rights.allowDerivatives, rights.derivativesAllowed, rights.derivativeAllowed, rights.canModify, item.allowDerivatives, item.derivativesAllowed)) {
    return { allowed: true, basis: "explicit-derivative-permission" };
  }
  const tokens = licenseTokens(entry.license, entry.rightsBasis, entry.rightsVerdict, rights, item.license, item.rightsBasis, item.rightsVerdict);
  const prohibited = tokens.some(token => /all rights reserved|rights[- ]managed|editorial use only|used by permission|with permission|no.?derivatives|\bnd\b|\bnoncommercial\b|\bnc\b|licenses\/by-(?:nc|nd)/i.test(token));
  const allowed = !prohibited && tokens.some(token => DERIVATIVE_LICENSES.has(token) || /^(?:cc0|public[- ]domain|pdm|pd|cc[- ]by(?:[- ]sa)?)(?:\s|\/|$)/i.test(token));
  return { allowed, basis: allowed ? tokens.find(token => DERIVATIVE_LICENSES.has(token) || /^(?:cc0|public[- ]domain|pdm|pd|cc[- ]by(?:[- ]sa)?)(?:\s|\b|\/)/i.test(token)) : "rights-do-not-explicitly-allow-derivatives" };
}

function evidenceStill(allocation, item, entry, policy) {
  if (allocation.assignmentResolution === "evidence-card" || allocation.selectedMediaType === "evidence-card") return true;
  if ([allocation, item, entry].some(row => row && [row.mustRemainUnaltered, row.preserveOriginal, row.factualEvidence].includes(true))) return true;
  if (item.evidenceUse === "primary" || item.preserveExactSource === true || item.requireExactAsset === true) return true;
  const actualKind = String(entry.actualMedia?.kind || "").toLowerCase();
  if (["document", "pdf"].includes(actualKind)) return true;
  const sourceText = [
    allocation.productionClass, allocation.assignmentResolution, item.evidenceIntent, item.intendedUse,
    item.visualIntent, ...(Array.isArray(item.mustShow) ? item.mustShow : []),
    entry.relevance?.reason, entry.evidenceIntent, entry.treatmentConstraint,
  ].filter(Boolean).join(" ").toLowerCase();
  const patterns = policy.eligibility?.unalteredEvidencePatterns || [
    "\b(?:document|receipt|screenshot|source document|archival record|evidence still|proof image|label|packaging)\b",
    "\b(?:must|keep|preserve)\s+(?:the\s+)?(?:exact|unaltered|unmodified|readable)\b",
  ];
  return patterns.some(pattern => new RegExp(pattern, "i").test(sourceText));
}

export function classifyStillTreatment({ allocation = {}, item = {}, manifestEntry = {}, metadata = {}, policy = {} } = {}) {
  const eligibility = policy.eligibility || {};
  const reasons = [];
  if (allocation.status !== "ready") reasons.push("allocation-not-ready");
  if (allocation.selectedMediaType !== "image") reasons.push("not-a-selected-still");
  const protectedEvidence = evidenceStill(allocation, item, manifestEntry, policy);
  if (protectedEvidence) reasons.push("factual-or-evidence-still-must-remain-unaltered");
  const minWidth = Number(eligibility.minWidth || 960), minHeight = Number(eligibility.minHeight || 540);
  const width = Number(metadata.width || manifestEntry.actualMedia?.width || 0), height = Number(metadata.height || manifestEntry.actualMedia?.height || 0);
  if (!(width >= minWidth && height >= minHeight)) reasons.push(`resolution-below-${minWidth}x${minHeight}`);
  const rights = derivativeRights(manifestEntry, item);
  if (!rights.allowed) reasons.push("rights-do-not-allow-derivatives");
  const eligible = reasons.length === 0;
  return {
    eligible,
    protectedEvidence,
    subjectSeparability: eligible ? "pending-cutout-quality-check" : "not-evaluated",
    rights,
    resolution: { width, height, minWidth, minHeight, passes: width >= minWidth && height >= minHeight },
    reasons,
  };
}

export async function verifyCutoutQuality(file, { expectedWidth = null, expectedHeight = null, policy = {} } = {}) {
  const image = sharp(file), metadata = await image.metadata();
  const sampleLimit = Number(policy.eligibility?.alphaSampleMaxDimension || 512);
  const scale = Math.min(1, sampleLimit / Math.max(metadata.width || 1, metadata.height || 1));
  const width = Math.max(1, Math.round((metadata.width || 1) * scale)), height = Math.max(1, Math.round((metadata.height || 1) * scale));
  const { data } = await image.ensureAlpha().resize(width, height, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  const count = width * height, alphaAt = index => data[index * 4 + 3];
  let transparent = 0, opaque = 0, semi = 0, boundary = 0, greenSpill = 0, magentaSpill = 0;
  const seen = new Uint8Array(count), queue = [];
  for (let index = 0; index < count; index += 1) {
    const alpha = alphaAt(index), p = index * 4;
    if (alpha < 25) transparent += 1;
    else if (alpha > 230) opaque += 1;
    else {
      semi += 1;
      if (data[p + 1] > data[p] + 40 && data[p + 1] > data[p + 2] + 40) greenSpill += 1;
      if (data[p] > data[p + 1] + 40 && data[p + 2] > data[p + 1] + 40) magentaSpill += 1;
    }
    const x = index % width, y = Math.floor(index / width);
    if (alpha < 25 && (x === 0 || y === 0 || x === width - 1 || y === height - 1)) { seen[index] = 1; queue.push(index); }
    if (x + 1 < width && Math.abs(alpha - alphaAt(index + 1)) >= 32 || y + 1 < height && Math.abs(alpha - alphaAt(index + width)) >= 32) boundary += 1;
  }
  for (let head = 0; head < queue.length; head += 1) {
    const index = queue[head], x = index % width, y = Math.floor(index / width);
    for (const next of [x ? index - 1 : -1, x + 1 < width ? index + 1 : -1, y ? index - width : -1, y + 1 < height ? index + width : -1]) {
      if (next >= 0 && !seen[next] && alphaAt(next) < 25) { seen[next] = 1; queue.push(next); }
    }
  }
  let enclosed = 0;
  for (let i = 0; i < count; i += 1) if (alphaAt(i) < 25 && !seen[i]) enclosed += 1;
  const pct = value => Number((value / Math.max(1, count)).toFixed(6));
  const pctSemi = pct(semi), pctBoundary = pct(boundary), pctEnclosed = opaque ? Number((enclosed / opaque).toFixed(6)) : 0;
  const maxEnclosed = Number(policy.eligibility?.maxEnclosedTransparentOfSubject ?? 0.03);
  const maxColorSpill = Number(policy.eligibility?.maxColorSpillOfSemiAlpha ?? 0.15);
  const minEdgeBoundary = Number(policy.eligibility?.minEdgeBoundaryFraction ?? 0.001);
  const maxEdgeBoundary = Number(policy.eligibility?.maxEdgeBoundaryFraction ?? 0.2);
  const hasAlpha = Boolean(metadata.hasAlpha) && metadata.channels === 4 && /png|webp|tiff/i.test(String(metadata.format || ""));
  const dimensionsMatch = (expectedWidth == null || metadata.width === expectedWidth) && (expectedHeight == null || metadata.height === expectedHeight);
  const checks = {
    rgba: hasAlpha,
    hasTransparentBackground: pct(transparent) >= 0.05,
    retainsSubject: pct(opaque) >= 0.03,
    edgeBoundary: pctBoundary >= minEdgeBoundary && pctBoundary <= maxEdgeBoundary,
    enclosedHoles: pctEnclosed <= maxEnclosed,
    greenSpill: semi === 0 || greenSpill / semi <= maxColorSpill,
    magentaSpill: semi === 0 || magentaSpill / semi <= maxColorSpill,
    dimensionsMatch,
  };
  return {
    passed: Object.values(checks).every(Boolean),
    checks,
    width: metadata.width,
    height: metadata.height,
    channels: metadata.channels,
    format: metadata.format || null,
    hasAlpha,
    transparentFraction: pct(transparent),
    opaqueFraction: pct(opaque),
    semiAlphaFraction: pctSemi,
    edgeBoundaryFraction: pctBoundary,
    enclosedTransparentOfSubject: pctEnclosed,
    greenSpillOfSemiAlpha: semi ? Number((greenSpill / semi).toFixed(6)) : 0,
    magentaSpillOfSemiAlpha: semi ? Number((magentaSpill / semi).toFixed(6)) : 0,
  };
}

export function runLocalCutout({ root = process.cwd(), sourceFile, outputFile, timeoutMs = 120_000, runner = execFileSync } = {}) {
  const base = path.resolve(root), source = path.resolve(base, sourceFile), output = inside(base, outputFile);
  if (!source.startsWith(`${base}${path.sep}`) || !fs.existsSync(source)) throw new Error("selected still is missing or outside the project root");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const sourceMeta = sharp(source).metadata();
  return sourceMeta.then(meta => {
    if (meta.hasAlpha && /png|webp|tiff/i.test(String(meta.format || ""))) {
      const sourceBytes = sharp(source).ensureAlpha();
      return sourceBytes.png().toFile(output).then(() => ({ status: "copied-existing-alpha" }));
    }
    const cli = path.join(base, "node_modules", "hyperframes", "bin", "hyperframes.mjs");
    const noNetwork = path.join(base, "build", "tools", "lib", "s15_s30_no_network_guard.cjs");
    if (!fs.existsSync(cli) || !fs.existsSync(noNetwork)) throw new Error("local HyperFrames cutout CLI or offline network guard is missing");
    const environment = {
      ...process.env,
      HF_HUB_OFFLINE: "1",
      TRANSFORMERS_OFFLINE: "1",
      HF_HUB_DISABLE_TELEMETRY: "1",
      npm_config_offline: "true",
    };
    runner(process.execPath, ["--require", noNetwork, cli, "remove-background", source, "-o", output, "--device", "cpu"], {
      cwd: base, env: environment, encoding: "utf8", windowsHide: true, shell: false, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024,
    });
    if (!fs.existsSync(output)) throw new Error("HyperFrames remove-background completed without writing a cutout");
    return { status: "generated-local" };
  });
}

function sourceBinding(item, entry, sourceSha256) {
  const ids = [item.sourceIds, item.evidenceSources, entry.evidenceSources].flatMap(value => Array.isArray(value) ? value : value ? [value] : []);
  const sourceId = ids.find(value => typeof value === "string" && value.trim()) || ids.map(value => value?.sourceId || value?.id).find(Boolean);
  const citation = [entry.title, entry.sourceTitle, entry.recordUrl, entry.sourceUrl, entry.attribution].find(value => typeof value === "string" && value.trim().length >= 8);
  return sourceId && citation ? { sourceId: String(sourceId), citation: String(citation).slice(0, 240), sha256: sourceSha256 } : null;
}

function recordHash(record) {
  const payload = { ...record };
  delete payload.recordSha256;
  return hashObject(payload);
}

function evidenceHash(document) {
  const payload = { ...document };
  delete payload.generatedAt;
  delete payload.evidenceHash;
  return hashObject(payload);
}

export async function prepareImageTreatmentEvidence({
  root = process.cwd(), episode, allocations = [], planItems = [], manifestEntries = [], policy = {}, policyFile = "build/config/image_treatment_policy.json",
  outputFile = "build/storyboard/image_treatment_evidence.json", maxStills = Number(policy.eligibility?.maxStillsPerEpisode || DEFAULT_MAX_STILLS),
  cutout = runLocalCutout, depthMap = createDepthMap,
} = {}) {
  if (!/^EP\d{3}$/i.test(String(episode || ""))) throw new Error("image treatment evidence requires current EP### identity");
  const base = path.resolve(root), target = inside(base, outputFile), policyPath = inside(base, policyFile), policySha256 = sha(policyPath);
  const byName = new Map(planItems.map(item => [item.name, item]));
  const byFile = new Map(manifestEntries.map(entry => [slash(entry.file), entry]));
  const rows = allocations.filter(row => row.status === "ready" && row.selectedMediaType === "image" && row.selectedFile).sort((a, b) => Number(a.timelineStartSec) - Number(b.timelineStartSec));
  const pending = [];
  for (const allocation of rows) {
    const sourceFile = slash(allocation.selectedFile), source = inside(base, sourceFile), item = byName.get(allocation.terminalItem) || {};
    const entry = byFile.get(sourceFile) || {};
    if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
      pending.push({ allocation, sourceFile, item, entry, error: "selected-still-missing" });
      continue;
    }
    const metadata = await sharp(source).metadata();
    pending.push({ allocation, sourceFile, source, sourceSha256: sha(source), item, entry, metadata, eligibility: classifyStillTreatment({ allocation, item, manifestEntry: entry, metadata, policy }) });
  }

  const eligible = pending.filter(row => row.eligibility?.eligible);
  const processIds = new Set(eligible.slice(0, Math.max(0, Number(maxStills) || 0)).map(row => row.allocation.allocationId));
  const records = [];
  for (const row of pending) {
    const allocationId = String(row.allocation.allocationId || "");
    const record = {
      allocationId,
      beatId: row.allocation.beatId || null,
      timelineStartSec: Number(row.allocation.timelineStartSec),
      sourceFile: row.sourceFile,
      sourceSha256: row.sourceSha256 || null,
    eligibility: row.eligibility || { eligible: false, reasons: [row.error || "source-unavailable"] },
      status: "ineligible",
      cutout: { status: "not-attempted", file: null, sha256: null, quality: null },
      depthMap: { status: "not-attempted", file: null, sha256: null, suggestionFile: null },
      sourceBinding: null,
      retention: { lifetimeClass: "render-intermediate", evictAfter: "S30-project-close" },
    };
    if (row.eligibility?.eligible && !processIds.has(allocationId)) {
      record.status = "deferred-runtime-cap";
      record.eligibility.reasons.push("episode-cutout-cap-reached");
    } else if (row.eligibility?.eligible) {
      record.status = "eligible";
      const directory = `videos/${String(episode).toUpperCase()}/build/still-treatment/${safeId(allocationId)}`;
      const foregroundFile = `${directory}/foreground.png`, foreground = inside(base, foregroundFile);
      const depthFile = `${directory}/depth-16.png`, depthPath = inside(base, depthFile), suggestionFile = `${directory}/depth.json`;
      try {
        const cutoutResult = await cutout({ root: base, sourceFile: row.sourceFile, outputFile: foregroundFile, timeoutMs: Number(policy.eligibility?.cutoutTimeoutMs || 120_000) });
        const quality = await verifyCutoutQuality(foreground, { expectedWidth: row.metadata.width, expectedHeight: row.metadata.height, policy });
        record.cutout = { status: quality.passed ? "verified" : "rejected-quality", tool: cutoutResult?.status || "local-cutout", file: foregroundFile, sha256: sha(foreground), quality };
        if (!quality.passed) record.eligibility.reasons.push(`cutout-quality-failed:${Object.entries(quality.checks).filter(([, ok]) => !ok).map(([key]) => key).join(",")}`);
        else record.eligibility.subjectSeparability = "verified-by-alpha-and-edge-quality";
      } catch (error) {
        record.cutout = { status: "failed", error: String(error?.message || error).slice(0, 300), file: null, sha256: null, quality: null };
      }
      const modelFile = path.join(base, "build/runtime/tools/depth-anything-v2-small.onnx");
      if (record.cutout.status === "verified" && fs.existsSync(modelFile)) {
        try {
          const result = await depthMap({ sourceFile: row.source, renderWidth: row.metadata.width, renderHeight: row.metadata.height, root: base, modelFile, outputFile: depthPath, suggestionFile: inside(base, suggestionFile), timeoutMs: Number(policy.eligibility?.depthTimeoutMs || 90_000), retentionLifetimeClass: "render-intermediate", retentionEvictAfter: "S30-project-close" });
          const depthMeta = await sharp(depthPath).metadata();
          if (depthMeta.width !== row.metadata.width || depthMeta.height !== row.metadata.height || !/ushort|16/i.test(String(depthMeta.depth || ""))) throw new Error("depth output must match source dimensions and use 16-bit pixels");
          const depthStats = await sharp(depthPath).stats(), depthChannel = depthStats.channels?.[0];
          if (!depthChannel || !(Number(depthChannel.max) > Number(depthChannel.min))) throw new Error("depth output is constant and cannot support depth separation");
          record.depthMap = { status: "verified", file: depthFile, sha256: sha(depthPath), depthFile, depthSha256: sha(depthPath), suggestionFile, suggestionSha256: sha(inside(base, suggestionFile)), quality: { width: depthMeta.width, height: depthMeta.height, depth: depthMeta.depth, min: depthChannel.min, max: depthChannel.max } };
        } catch (error) {
          record.depthMap = { status: "failed", error: String(error?.message || error).slice(0, 300), file: null, sha256: null, depthFile: null, depthSha256: null };
        }
      } else if (record.cutout.status === "verified") record.depthMap = { status: "unavailable-model-missing", file: null, sha256: null, depthFile: null, depthSha256: null };
      record.sourceBinding = sourceBinding(row.item, row.entry, row.sourceSha256);
      record.availability = {
        cutout: record.cutout.status === "verified",
        parallax25d: record.cutout.status === "verified",
        depthMap: record.depthMap.status === "verified",
        depthDriven: record.cutout.status === "verified" && record.depthMap.status === "verified" && Boolean(record.sourceBinding),
      };
      if (record.status === "eligible" && record.cutout.status !== "verified") record.status = "cutout-unavailable";
    } else {
      record.availability = { cutout: false, parallax25d: false, depthMap: false, depthDriven: false };
    }
    record.recordSha256 = recordHash(record);
    records.push(record);
  }
  const document = {
    schemaVersion: 1,
    kind: "episode-image-treatment-evidence",
    episode: String(episode).toUpperCase(),
    planSha256: fs.existsSync(inside(base, "build/media_plan.json")) ? sha(inside(base, "build/media_plan.json")) : null,
    policy: { file: slash(path.relative(base, policyPath)), sha256: policySha256 },
    treatmentRoot: `videos/${String(episode).toUpperCase()}/build/still-treatment`,
    retentionClass: "render-intermediate",
    items: records,
  };
  document.evidenceHash = evidenceHash(document);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(document, null, 2)}\n`, { flag: "wx" });
  fs.renameSync(temp, target);
  const evidenceFile = slash(path.relative(base, target)), evidenceFileSha256 = sha(target);
  const bindings = new Map(records.map(record => [record.allocationId, {
    availability: record.availability || { cutout: false, parallax25d: false, depthMap: false, depthDriven: false },
    evidence: { file: evidenceFile, sha256: evidenceFileSha256, evidenceHash: document.evidenceHash, recordSha256: record.recordSha256 },
    foregroundFile: record.cutout.status === "verified" ? record.cutout.file : null,
    foregroundSha256: record.cutout.status === "verified" ? record.cutout.sha256 : null,
    depthFile: record.depthMap.status === "verified" ? record.depthMap.depthFile : null,
    depthSha256: record.depthMap.status === "verified" ? record.depthMap.depthSha256 : null,
    sourceBinding: record.sourceBinding,
  }]));
  for (const allocation of allocations) allocation.imageTreatment = bindings.get(allocation.allocationId) || {
    availability: { cutout: false, parallax25d: false, depthMap: false, depthDriven: false },
    evidence: { file: evidenceFile, sha256: evidenceFileSha256, evidenceHash: document.evidenceHash, recordSha256: null },
    foregroundFile: null, foregroundSha256: null, depthFile: null, depthSha256: null, sourceBinding: null,
  };
  return { file: evidenceFile, sha256: evidenceFileSha256, evidenceHash: document.evidenceHash, itemCount: records.length, eligibleCount: eligible.length, verifiedCutoutCount: records.filter(record => record.availability?.cutout).length, depthCount: records.filter(record => record.availability?.depthMap).length, records };
}

export function validateImageTreatmentBinding({ root = process.cwd(), episode, media = {}, requireParallax = false } = {}) {
  const errors = [], binding = media.imageTreatmentEvidence;
  const foregroundRequired = requireParallax || media.motionTreatment === "parallax-2.5d" || Boolean(media.foregroundFile);
  const depthParams = media.treatmentParams?.depthMap || /^(?:camera-rig-depth-stack|parallax-zoom|parallax-unzoom)$/.test(String(media.treatmentId || media.catalogTreatmentId || ""));
  if (!foregroundRequired && !depthParams) return errors;
  if (!binding?.file || !/^[a-f0-9]{64}$/i.test(String(binding.sha256 || "")) || !/^[a-f0-9]{64}$/i.test(String(binding.recordSha256 || ""))) return ["image treatment requires a current hash-bound treatment evidence record"];
  const evidencePath = path.resolve(root, binding.file);
  if (!evidencePath.startsWith(`${path.resolve(root)}${path.sep}`) || !fs.existsSync(evidencePath)) return ["image treatment evidence file is missing or outside the project"];
  if (sha(evidencePath) !== binding.sha256) errors.push("image treatment evidence file hash is stale");
  let evidence;
  try { evidence = JSON.parse(fs.readFileSync(evidencePath, "utf8")); } catch { return [...errors, "image treatment evidence file is unreadable"]; }
  if (evidence.schemaVersion !== 1 || evidence.kind !== "episode-image-treatment-evidence" || evidence.episode !== String(episode || "").toUpperCase() || evidence.evidenceHash !== binding.evidenceHash || evidence.evidenceHash !== evidenceHash(evidence)) errors.push("image treatment evidence identity or content hash is invalid");
  const currentPolicy = path.resolve(root, evidence.policy?.file || "");
  if (!evidence.policy?.file || !fs.existsSync(currentPolicy) || sha(currentPolicy) !== evidence.policy.sha256) errors.push("image treatment policy binding is missing or stale");
  const currentPlan = path.resolve(root, "build/media_plan.json");
  if (evidence.planSha256 && (!fs.existsSync(currentPlan) || sha(currentPlan) !== evidence.planSha256)) errors.push("image treatment plan binding is missing or stale");
  const row = (evidence.items || []).find(item => item.allocationId === media.allocationId);
  if (!row || row.recordSha256 !== binding.recordSha256 || row.recordSha256 !== recordHash(row) || row.sourceFile !== slash(media.file)) errors.push("image treatment allocation or source binding is invalid");
  const sourcePath = media.file && path.resolve(root, media.file);
  if (!row?.sourceSha256 || !sourcePath?.startsWith(`${path.resolve(root)}${path.sep}`) || !fs.existsSync(sourcePath) || sha(sourcePath) !== row.sourceSha256) errors.push("image treatment source file is missing or hash-mismatched");
  if (!row || !row.availability?.cutout || row.cutout?.status !== "verified") errors.push("chosen parallax/cutout treatment has no verified alpha foreground layer");
  const foreground = row?.cutout?.file && path.resolve(root, row.cutout.file);
  if (!foreground || !foreground.startsWith(`${path.resolve(root)}${path.sep}`) || !fs.existsSync(foreground) || sha(foreground) !== row.cutout.sha256 || media.foregroundFile !== row.cutout.file || media.foregroundSha256 !== row.cutout.sha256) errors.push("chosen parallax/cutout foreground layer is missing or hash-mismatched");
  if (depthParams) {
    const depthPath = row?.depthMap?.depthFile && path.resolve(root, row.depthMap.depthFile);
    if (!row?.availability?.depthDriven || !depthPath || !depthPath.startsWith(`${path.resolve(root)}${path.sep}`) || !fs.existsSync(depthPath) || sha(depthPath) !== row.depthMap.depthSha256) errors.push("chosen depth-driven HyperFrames treatment has no verified 16-bit depth layer and foreground");
    const configured = media.treatmentParams?.depthMap;
    if (!configured || configured.file !== row.depthMap.depthFile || configured.sha256 !== row.depthMap.depthSha256 || media.treatmentParams?.foregroundFile !== row.cutout.file || media.treatmentParams?.foregroundSha256 !== row.cutout.sha256) errors.push("chosen depth-driven treatment parameters do not bind the verified foreground and depth map");
  }
  return errors;
}
