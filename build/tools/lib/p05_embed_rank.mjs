import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const P05_EMBEDDING_RUNTIME_VERSION = "p05-image-text-embedding-v1";
export const P05_BAKEOFF_MODELS = Object.freeze([
  {modelId: "Xenova/clip-vit-base-patch32", family: "clip"},
  {modelId: "Xenova/clip-vit-base-patch16", family: "clip"},
  {modelId: "Xenova/siglip-base-patch16-224", family: "siglip"},
]);

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;

export function p05VisualBrief(requirement) {
  const value = {
    purpose: requirement?.purpose || null,
    visualPlan: requirement?.visualPlan || null,
    context: requirement?.context || null,
    trigger: requirement?.trigger || null,
    inventoryQuery: requirement?.inventoryQuery || null,
    mediaType: requirement?.mediaType || requirement?.requestedMediaType || null,
    timing: requirement?.timing ? {
      durationMs: Number.isFinite(requirement.timing.durationMs)
        ? requirement.timing.durationMs
        : Number.isFinite(requirement.timing.startMs) && Number.isFinite(requirement.timing.endMs)
          ? requirement.timing.endMs - requirement.timing.startMs : null,
    } : null,
  };
  return JSON.stringify(canonical(value));
}

export function p05CosineSimilarity(left, right) {
  if (!Array.isArray(left) && !ArrayBuffer.isView(left) || !Array.isArray(right) && !ArrayBuffer.isView(right) || left.length !== right.length || !left.length) return null;
  let dot = 0, leftNorm = 0, rightNorm = 0;
  for (let index = 0; index < left.length; index++) {
    const a = Number(left[index]), b = Number(right[index]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    dot += a * b; leftNorm += a * a; rightNorm += b * b;
  }
  if (!(leftNorm > 0) || !(rightNorm > 0)) return null;
  return dot / Math.sqrt(leftNorm * rightNorm);
}

export function orderP05PairsByEmbedding(pairs) {
  return [...pairs].sort((left, right) => {
    const warm = Number(Boolean(right.p05WarmVerdict)) - Number(Boolean(left.p05WarmVerdict));
    const a = Number.isFinite(left.embeddingScore) ? left.embeddingScore : Number.NEGATIVE_INFINITY;
    const b = Number.isFinite(right.embeddingScore) ? right.embeddingScore : Number.NEGATIVE_INFINITY;
    const score = a === b ? 0 : b - a;
    return warm || score || String(left.candidate?.candidateId || "").localeCompare(String(right.candidate?.candidateId || ""));
  });
}

export function expandP05CascadeWave(initialWave, {queues, windowByRequirement = new Map(), initialK = 4, eligible = () => true, orderPairs = orderP05PairsByEmbedding, now = Date.now()} = {}) {
  if (!Array.isArray(initialWave) || !(queues instanceof Map) || !Number.isSafeInteger(initialK) || initialK < 1 || typeof eligible !== "function" || typeof orderPairs !== "function" || !Number.isFinite(now)) throw new TypeError("P05 cascade wave inputs are malformed");
  const selected = [], seen = new Set();
  for (const seed of initialWave) {
    const requirementId = seed?.requirement?.opportunityId || seed?.requirement?.requirementId || seed?.requirement?.id;
    if (!requirementId) throw new TypeError("P05 cascade seed lacks a requirement identity");
    const window = windowByRequirement.get(requirementId) || {k: initialK, blocked: false};
    if (window.blocked) { seed.dispatched = false; continue; }
    const rows = (queues.get(requirementId) || []).filter(pair => eligible(pair, seed));
    const ordered = orderPairs(rows);
    let rank = 0;
    ordered.forEach(pair => { pair.embeddingRank = pair.p05WarmVerdict ? -1 : rank++; });
    const pool = ordered.filter(pair => pair.embeddingRank < window.k && (pair === seed || !pair.dispatched)
      && !(Number(pair.notBefore) > now));
    for (const pair of pool.slice(0, window.k)) {
      pair.dispatched = true;
      if (!seen.has(pair)) { seen.add(pair); selected.push(pair); }
    }
  }
  return selected;
}

export function advanceP05CascadeWindow(windowByRequirement, wave, outcomes, {initialK = 4, widenTo = []} = {}) {
  if (!(windowByRequirement instanceof Map) || !Array.isArray(wave) || !Array.isArray(outcomes) || !Number.isSafeInteger(initialK) || initialK < 1 || !Array.isArray(widenTo)) throw new TypeError("P05 cascade outcome inputs are malformed");
  const grouped = new Map();
  for (let index = 0; index < wave.length; index++) {
    const pair = wave[index], id = pair?.requirement?.opportunityId || pair?.requirement?.requirementId || pair?.requirement?.id;
    if (!id) continue;
    const rows = grouped.get(id) || [];
    rows.push(outcomes[index] || null); grouped.set(id, rows);
  }
  const updates = [];
  for (const [id, rows] of grouped) {
    const prior = windowByRequirement.get(id) || {k: initialK, blocked: false};
    if (rows.some(row => !row || row.status !== "COMPLETE")) continue;
    const allReject = rows.length > 0 && rows.every(row => row.reviewed?.check?.decision === "REJECT");
    if (allReject) {
      const next = widenTo.find(value => value > prior.k);
      if (next) { const state = {...prior, k: next}; windowByRequirement.set(id, state); updates.push({requirementId: id, k: next, widened: true}); }
    } else {
      const state = {...prior, blocked: true}; windowByRequirement.set(id, state); updates.push({requirementId: id, k: state.k, widened: false, blocked: true});
    }
  }
  return updates;
}

function safeVector(row, {modelId, revision, dtype, contentHash}) {
  return row?.schemaVersion === 1 && row.modelId === modelId && row.revision === revision && row.dtype === dtype && row.contentHash === contentHash
    && Array.isArray(row.vector) && row.vector.length > 0 && row.vector.every(Number.isFinite) ? row.vector : null;
}

export function createP05EmbeddingCache({root, modelId, revision, dtype = "auto"}) {
  if (!root || !modelId || !revision) throw new TypeError("P05 embedding cache requires root, model ID, and pinned revision");
  const modelKey = sha256(`${modelId}\0${revision}\0${dtype}`).slice(0, 24);
  const directory = path.join(root, "build", "runtime", "p05-embeddings", modelKey);
  const file = (kind, hash) => path.join(directory, kind, `${hash}.json`);
  const read = (kind, hash) => {
    try { return safeVector(JSON.parse(fs.readFileSync(file(kind, hash), "utf8")), {modelId, revision, dtype, contentHash: hash}); }
    catch { return null; }
  };
  const write = (kind, hash, vector) => {
    if (!Array.isArray(vector) || !vector.length || !vector.every(Number.isFinite)) throw new TypeError("P05 embedding vector is malformed");
    const target = file(kind, hash), temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.writeFileSync(temp, `${JSON.stringify({schemaVersion: 1, modelId, revision, dtype, contentHash: hash, vector})}\n`, {flag: "wx"});
    try { fs.renameSync(temp, target); } catch (error) { try { fs.unlinkSync(temp); } catch {} if (error.code !== "EEXIST" && error.code !== "EPERM") throw error; }
  };
  return {readImage: hash => read("images", hash), writeImage: (hash, vector) => write("images", hash, vector), readText: hash => read("texts", hash), writeText: (hash, vector) => write("texts", hash, vector), directory};
}

export async function readP05CandidatePreview(candidate, {root = process.cwd(), maxBytes = 8 * 1024 * 1024, timeoutMs = 20000} = {}) {
  const local = candidate?.previewPath || candidate?.thumbnailPath || candidate?.previewFile;
  if (typeof local === "string" && local) {
    const resolved = path.resolve(root, local);
    const base = path.resolve(root);
    if (!resolved.startsWith(`${base}${path.sep}`)) return null;
    try {
      const stat = fs.lstatSync(resolved);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > maxBytes) return null;
      const bytes = fs.readFileSync(resolved);
      return {bytes, contentHash: sha256(bytes)};
    } catch { return null; }
  }
  const url = candidate?.thumbnailUrl || candidate?.previewUrl;
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return null;
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {signal: controller.signal, redirect: "follow"});
    const contentType = response.headers.get("content-type") || "";
    const declared = Number(response.headers.get("content-length"));
    if (!response.ok || !contentType.toLowerCase().startsWith("image/") || Number.isFinite(declared) && declared > maxBytes) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > maxBytes) return null;
    return {bytes, contentHash: sha256(bytes)};
  } catch { return null; }
  finally { clearTimeout(timer); }
}

export async function createP05EmbeddingRuntime({modelId, revision, root = process.cwd(), device = "cpu", dtype = "q8"} = {}) {
  if (!modelId || !revision) throw new TypeError("P05 embedding runtime requires a model ID and immutable revision");
  const transformers = await import("@huggingface/transformers");
  const {AutoProcessor, AutoTokenizer, CLIPTextModelWithProjection, CLIPVisionModelWithProjection, SiglipTextModel, SiglipVisionModel, RawImage, env} = transformers;
  if (!AutoProcessor || !AutoTokenizer || !CLIPTextModelWithProjection || !CLIPVisionModelWithProjection || !SiglipTextModel || !SiglipVisionModel || !RawImage || !env) throw new Error("pinned Transformers.js runtime lacks image-text embedding APIs");
  env.cacheDir = path.join(root, "build", "runtime", "p05-models");
  const siglip = /siglip/i.test(modelId);
  const imageModelClass = siglip ? SiglipVisionModel : CLIPVisionModelWithProjection;
  const textModelClass = siglip ? SiglipTextModel : CLIPTextModelWithProjection;
  const attempts = device === "auto" ? (process.platform === "win32" ? ["dml", "webgpu", "cpu"] : ["webgpu", "cpu"]) : [device];
  let processor, tokenizer, imageModel, textModel, activeDevice, lastError;
  for (const candidateDevice of attempts) {
    const candidateDtype = dtype === "auto" ? (candidateDevice === "cpu" ? "q8" : "fp16") : dtype;
    try {
      [processor, tokenizer, imageModel, textModel] = await Promise.all([
        AutoProcessor.from_pretrained(modelId, {revision, cache_dir: env.cacheDir}),
        AutoTokenizer.from_pretrained(modelId, {revision, cache_dir: env.cacheDir}),
        imageModelClass.from_pretrained(modelId, {revision, device: candidateDevice, dtype: candidateDtype, cache_dir: env.cacheDir}),
        textModelClass.from_pretrained(modelId, {revision, device: candidateDevice, dtype: candidateDtype, cache_dir: env.cacheDir}),
      ]);
      activeDevice = candidateDevice; break;
    } catch (error) { lastError = error; try { await imageModel?.dispose?.(); await textModel?.dispose?.(); } catch {} imageModel = null; textModel = null; }
  }
  if (!imageModel || !textModel || !activeDevice) throw lastError || new Error("P05 embedding backend is unavailable");
  const vectorRows = tensor => {
    const dims = tensor?.dims || [], data = tensor?.data;
    if (!Array.isArray(dims) || dims.length < 2 || !data || !Number.isFinite(dims[0]) || !Number.isFinite(dims[dims.length - 1])) throw new Error("P05 model returned malformed embeddings");
    const width = dims[dims.length - 1], count = Math.floor(data.length / width), rows = [];
    for (let row = 0; row < count; row++) rows.push(Array.from(data.slice(row * width, (row + 1) * width), Number));
    return rows;
  };
  return {
    modelId, revision, device: activeDevice, dtype: dtype === "auto" ? (activeDevice === "cpu" ? "q8" : "fp16") : dtype,
    async embedImages(byteRows) {
      const images = await Promise.all(byteRows.map(bytes => RawImage.read(new Blob([bytes]))));
      const inputs = await processor(images);
      const output = await imageModel(inputs);
      return vectorRows(output.image_embeds || output.pooler_output);
    },
    async embedTexts(textRows) {
      const inputs = tokenizer(textRows, {padding: "max_length", truncation: true});
      const output = await textModel(inputs);
      return vectorRows(output.text_embeds || output.pooler_output);
    },
    async dispose() { await Promise.all([imageModel.dispose?.(), textModel.dispose?.()]); },
  };
}

export async function rankP05Pairs(pairs, {root = process.cwd(), runtime, cache = null, previewResolver = readP05CandidatePreview, imageBatchSize = 8, textBatchSize = 32} = {}) {
  if (!Array.isArray(pairs) || !runtime?.embedImages || !runtime?.embedTexts) throw new TypeError("P05 embedding rank needs pairs and an image-text runtime");
  const unique = new Map();
  for (const pair of pairs) if (pair?.candidate?.candidateId && !unique.has(pair.candidate.candidateId)) unique.set(pair.candidate.candidateId, pair.candidate);
  const previewRows = [], candidates = [...unique.values()];
  let nextCandidate = 0;
  const workers = Array.from({length: Math.min(8, candidates.length)}, async () => {
    while (nextCandidate < candidates.length) {
      const candidate = candidates[nextCandidate++], preview = await previewResolver(candidate, {root});
      if (preview?.bytes?.length && preview.contentHash) previewRows.push({candidateId: candidate.candidateId, bytes: preview.bytes, hash: preview.contentHash});
    }
  });
  await Promise.all(workers);
  const images = new Map(), imageVectors = new Map();
  const missingImages = previewRows.filter(row => !cache?.readImage(row.hash));
  for (let offset = 0; offset < missingImages.length; offset += imageBatchSize) {
    const batch = missingImages.slice(offset, offset + imageBatchSize), vectors = await runtime.embedImages(batch.map(row => row.bytes));
    if (vectors.length !== batch.length) throw new Error("P05 image embedding batch returned the wrong row count");
    batch.forEach((row, index) => {imageVectors.set(row.hash, vectors[index]);cache?.writeImage(row.hash, vectors[index]);});
  }
  for (const row of previewRows) images.set(row.candidateId, cache?.readImage(row.hash) || imageVectors.get(row.hash) || null);
  const requirementTexts = new Map();
  for (const pair of pairs) {
    const brief = p05VisualBrief(pair.requirement), hash = sha256(brief);
    if (!requirementTexts.has(hash)) requirementTexts.set(hash, {brief, hash});
  }
  const textVectors = new Map(), missingTexts = [...requirementTexts.values()].filter(row => !cache?.readText(row.hash));
  for (let offset = 0; offset < missingTexts.length; offset += textBatchSize) {
    const batch = missingTexts.slice(offset, offset + textBatchSize), vectors = await runtime.embedTexts(batch.map(row => row.brief));
    if (vectors.length !== batch.length) throw new Error("P05 text embedding batch returned the wrong row count");
    batch.forEach((row, index) => {textVectors.set(row.hash, vectors[index]);cache?.writeText(row.hash, vectors[index]);});
  }
  const texts = new Map([...requirementTexts].map(([hash]) => [hash, cache?.readText(hash) || textVectors.get(hash) || null]));
  for (const pair of pairs) {
    const brief = p05VisualBrief(pair.requirement), text = texts.get(sha256(brief));
    pair.embeddingScore = p05CosineSimilarity(images.get(pair.candidate?.candidateId), text);
  }
  return orderP05PairsByEmbedding(pairs);
}
