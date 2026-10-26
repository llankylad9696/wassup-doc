import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {P05_BAKEOFF_MODELS, createP05EmbeddingRuntime, p05CosineSimilarity, p05VisualBrief} from "./lib/p05_embed_rank.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODEL_API = "https://huggingface.co/api/models/";
const GRADE_POSITIVE = new Set(["IDEAL", "SUBSTITUTE"]);
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const pairKey = (candidateId, requirementId) => `${candidateId}\0${requirementId}`;

function parseArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (["--channel", "--episode", "--device-only"].includes(arg)) {
      if (!argv[index + 1] || argv[index + 1].startsWith("--")) throw new Error(`${arg} requires a value`);
      result[arg === "--device-only" ? "deviceOnly" : arg.slice(2)] = argv[++index];
    } else throw new Error(`unknown argument ${arg}`);
  }
  if (!result.channel || !/^EP\d{3}$/.test(result.episode || "")) throw new Error("usage: node build/tools/p05_embed_bakeoff.mjs --channel <path> --episode EP###");
  return result;
}

function canonicalEngineRoot() {
  const top = execFileSync("git", ["rev-parse", "--show-toplevel"], {cwd: process.cwd(), encoding: "utf8"}).trim();
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {cwd: top, encoding: "utf8"}).trim();
  return path.dirname(common);
}

function resolveChannel(argument) {
  const roots = [process.cwd()];
  try { roots.push(canonicalEngineRoot()); } catch {}
  for (const root of [...new Set(roots)]) {
    const candidate = path.resolve(root, argument);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) return candidate;
  }
  throw new Error(`channel directory not found from the worktree or canonical engine root: ${argument}`);
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }
function rowsOf(value) { return Array.isArray(value) ? value : Array.isArray(value?.items) ? value.items : []; }

function findDataset(channel, episode) {
  const episodeRoot = path.join(channel, "build", "runtime", "pipeline", episode), runsRoot = path.join(episodeRoot, "runs");
  if (!fs.existsSync(runsRoot)) throw new Error(`P05 runs are missing for ${episode}`);
  const choices = [];
  for (const runId of fs.readdirSync(runsRoot)) {
    const run = path.join(runsRoot, runId), checks = path.join(run, "checks");
    const files = ["observations.json", "review_receipts.json", "candidates.json"].map(name => path.join(checks, name));
    if (files.some(file => !fs.existsSync(file)) || !fs.existsSync(path.join(run, "opportunities.json"))) continue;
    const observations = rowsOf(readJson(files[0])), reviews = rowsOf(readJson(files[1]));
    const reviewKeys = new Set(reviews.map(row => pairKey(row.candidateId, row.requirementId)));
    const targets = new Set(observations.filter(row => reviewKeys.has(pairKey(row.candidateId, row.requirementId))).map(row => pairKey(row.candidateId, row.requirementId)));
    choices.push({runId, run, checks, targetKeys: targets, count: targets.size});
  }
  choices.sort((a, b) => b.count - a.count || b.runId.localeCompare(a.runId));
  const selected = choices[0];
  if (!selected?.count) throw new Error(`no joined P05 observation/review pairs are available for ${episode}`);
  return {...selected, episodeRoot};
}

async function flattenPairUnits(dataset) {
  const directory = path.join(dataset.checks, "units");
  if (!fs.existsSync(directory)) throw new Error("P05 unit checks are missing; bake-off refuses to infer labels from metadata");
  const wanted = new Set(dataset.targetKeys), found = new Map(), names = fs.readdirSync(directory).filter(name => name.endsWith(".json"));
  let cursor = 0, scanned = 0;
  const worker = async () => {
    while (cursor < names.length && found.size < wanted.size) {
      const name = names[cursor++];
      let unit;
      try { unit = JSON.parse(await fs.promises.readFile(path.join(directory, name), "utf8")); } catch { continue; }
      scanned++;
      const reviewed = unit?.reviewed, check = reviewed?.check, assessment = check?.visualAssessment;
      const candidateId = check?.candidateId || reviewed?.checkedCandidate?.candidateId;
      const requirementId = check?.requirementId;
      if (!candidateId || !requirementId) continue;
      const key = pairKey(candidateId, requirementId);
      if (!wanted.has(key) || !assessment?.judgementKey || !assessment?.grade) continue;
      const prior = found.get(key);
      if (!prior || String(unit.updatedAt || "").localeCompare(String(prior.updatedAt || "")) > 0) found.set(key, {
        candidateId, requirementId, grade: assessment.grade, judgementKey: assessment.judgementKey,
        model: assessment.model || null,
      });
      if (process.env.P05_BAKEOFF_PROGRESS && scanned % 5000 === 0) console.error(`P05_BAKEOFF_SCAN ${scanned}/${names.length} units; ${found.size}/${wanted.size} joined pairs`);
    }
  };
  await Promise.all(Array.from({length: 64}, worker));
  return [...found.values()];
}

function safeSheetPath(channel, episodeRoot, sheet) {
  if (!sheet || typeof sheet.path !== "string") return null;
  const expected = path.resolve(episodeRoot, "checks_cache", "judge_sheets");
  const resolved = path.resolve(sheet.path);
  if (!resolved.startsWith(`${expected}${path.sep}`)) return null;
  try {
    const stat = fs.lstatSync(resolved);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1) return null;
    const bytes = fs.readFileSync(resolved);
    if (sheet.sha256 && sha256(bytes) !== sheet.sha256) return null;
    return {path: resolved, bytes, contentHash: sha256(bytes)};
  } catch { return null; }
}

function collectBenchmarkRows(channel, dataset, pairs) {
  const candidateFiles = [path.join(dataset.checks, "candidates.json"), path.join(dataset.run, "opportunities.json")];
  const candidates = new Map(rowsOf(readJson(candidateFiles[0])).map(row => [row.candidateId, row]));
  const requirements = new Map(rowsOf(readJson(candidateFiles[1])).map(row => [row.opportunityId, row]));
  const judgementRoot = path.join(dataset.episodeRoot, "checks_cache", "judgements");
  const rows = [];
  for (const pair of pairs) {
    const candidate = candidates.get(pair.candidateId), requirement = requirements.get(pair.requirementId);
    if (!candidate || !requirement) continue;
    const judgementFile = path.join(judgementRoot, `${pair.judgementKey}.json`);
    if (!fs.existsSync(judgementFile)) continue;
    let saved;
    try { saved = readJson(judgementFile); } catch { continue; }
    if (saved.judgementKey !== pair.judgementKey || saved.verdict?.grade !== pair.grade) continue;
    const preview = safeSheetPath(channel, dataset.episodeRoot, saved.sheet);
    if (!preview) continue;
    rows.push({...pair, candidate, requirement, brief: p05VisualBrief(requirement), preview});
  }
  return rows;
}

async function modelRevision(modelId) {
  const response = await fetch(`${MODEL_API}${modelId}`, {headers: {accept: "application/json"}});
  if (!response.ok) throw new Error(`model metadata request failed for ${modelId} (${response.status})`);
  const value = await response.json();
  if (!/^[0-9a-f]{40}$/i.test(String(value.sha || ""))) throw new Error(`model revision is unavailable for ${modelId}`);
  return value.sha;
}

async function embedDataset(runtime, rows) {
  const images = new Map(), bytesByHash = new Map(), textByBrief = new Map();
  const started = performance.now();
  for (const row of rows) {
    bytesByHash.set(row.preview.contentHash, row.preview.bytes);
    textByBrief.set(sha256(row.brief), row.brief);
  }
  const imageRows = [...bytesByHash], textRows = [...textByBrief.values()];
  const imageVectors = new Map();
  for (let offset = 0; offset < imageRows.length; offset += 8) {
    const batch = imageRows.slice(offset, offset + 8), vectors = await runtime.embedImages(batch.map(([, bytes]) => bytes));
    if (vectors.length !== batch.length) throw new Error("image encoder returned incomplete batch");
    batch.forEach(([hash], index) => imageVectors.set(hash, vectors[index]));
  }
  const textVectors = new Map();
  for (let offset = 0; offset < textRows.length; offset += 32) {
    const batch = textRows.slice(offset, offset + 32), vectors = await runtime.embedTexts(batch);
    if (vectors.length !== batch.length) throw new Error("text encoder returned incomplete batch");
    batch.forEach((text, index) => textVectors.set(sha256(text), vectors[index]));
  }
  for (const row of rows) {
    const vector = imageVectors.get(row.preview.contentHash), briefVector = textVectors.get(sha256(row.brief));
    images.set(pairKey(row.candidateId, row.requirementId), p05CosineSimilarity(vector, briefVector));
  }
  return {scores: images, uniquePreviews: imageRows.length, previewMs: performance.now() - started};
}

function evaluate(rows, scores) {
  const beats = new Map();
  for (const row of rows) {
    const key = row.requirementId, list = beats.get(key) || [];
    list.push({...row, score: scores.get(pairKey(row.candidateId, row.requirementId))});
    beats.set(key, list);
  }
  const positives = [];
  for (const [requirementId, list] of beats) {
    const positiveCount = list.filter(row => GRADE_POSITIVE.has(row.grade)).length;
    if (!positiveCount) continue;
    list.sort((a, b) => (Number.isFinite(b.score) ? b.score : Number.NEGATIVE_INFINITY) - (Number.isFinite(a.score) ? a.score : Number.NEGATIVE_INFINITY)
      || a.candidateId.localeCompare(b.candidateId));
    positives.push({requirementId, positiveCount, list});
  }
  const summary = {}, beatRecall = {};
  for (let k = 2; k <= 8; k++) {
    const rates = positives.map(({positiveCount, list}) => list.slice(0, k).filter(row => GRADE_POSITIVE.has(row.grade)).length / positiveCount);
    const kept = positives.reduce((sum, {positiveCount, list}) => sum + list.slice(0, k).filter(row => GRADE_POSITIVE.has(row.grade)).length, 0);
    const total = positives.reduce((sum, beat) => sum + beat.positiveCount, 0);
    summary[k] = {
      positiveRecall: total ? kept / total : 0,
      beatRecallMin: rates.length ? Math.min(...rates) : 0,
      beatRecallMean: rates.length ? rates.reduce((sum, rate) => sum + rate, 0) / rates.length : 0,
      beatsAt95: rates.filter(rate => rate >= 0.95).length,
      positiveBeats: rates.length,
      allBeatsAt95: rates.length > 0 && rates.every(rate => rate >= 0.95),
    };
    for (const {requirementId, positiveCount, list} of positives) {
      const beat = beatRecall[requirementId] || {positivePairs: positiveCount, recallByK: {}};
      beat.recallByK[k] = list.slice(0, k).filter(row => GRADE_POSITIVE.has(row.grade)).length / positiveCount;
      beatRecall[requirementId] = beat;
    }
  }
  return {summary, positives: positives.length, beatRecall};
}

function safeError(error) {
  const label = String(error?.code || error?.name || "ERROR").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 48);
  const message = String(error?.message || "").replace(/Bearer\s+\S+/gi, "Bearer [redacted]").replace(/(https?:\/\/[^\s?]+)\?[^\s]*/gi, "$1?[redacted]").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
  return message ? `${label}: ${message}` : label;
}

async function runMode(model, revision, rows, device, runtimeRoot, dtype = device === "dml" || device === "webgpu" ? "fp16" : "q8") {
  let runtime;
  try {
    runtime = await createP05EmbeddingRuntime({modelId: model.modelId, revision, root: runtimeRoot, device, dtype});
    const result = await embedDataset(runtime, rows), evaluated = evaluate(rows, result.scores);
    return {status: "OK", device, dtype: runtime.dtype, ...evaluated, uniquePreviews: result.uniquePreviews,
      wallSecondsPer1000: result.uniquePreviews ? result.previewMs / 1000 * 1000 / result.uniquePreviews : null};
  } catch (error) { return {status: "UNAVAILABLE", device, reason: safeError(error)}; }
  finally { try { await runtime?.dispose(); } catch {} }
}

function renderTable(results, pairCount) {
  const lines = [
    `P05 image-text bake-off | judged pairs: ${pairCount}`,
    "| Model | Device | Wall seconds/1,000 previews | k=2 global / mean / min; >=95% beats | k=3 | k=4 | k=5 | k=6 | k=7 | k=8 |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const result of results) {
    const name = `${result.modelId}@${result.revision}`;
    for (const mode of [result.gpu, result.cpu]) {
      if (mode.status === "NOT_RUN") { lines.push(`| ${name} | ${mode.device} not run | - | - | - | - | - | - | - | - |`); continue; }
      if (mode.status !== "OK") { lines.push(`| ${name} | ${mode.device} unavailable (${mode.reason}) | — | — | — | — | — | — | — | — |`); continue; }
      const cells = [];
      for (let k = 2; k <= 8; k++) {
        const value = mode.summary[k];
        cells.push(`${(value.positiveRecall * 100).toFixed(1)}% / ${(value.beatRecallMean * 100).toFixed(1)}% / ${(value.beatRecallMin * 100).toFixed(1)}%; ${value.beatsAt95}/${value.positiveBeats}`);
      }
      lines.push(`| ${name} | ${mode.device} | ${mode.wallSecondsPer1000.toFixed(1)} s | ${cells.join(" | ")} |`);
    }
  }
  return lines.join("\n");
}

export async function runP05EmbeddingBakeoff({channel, episode, deviceOnly = null, root = process.cwd()} = {}) {
  const channelRoot = resolveChannel(channel), dataset = findDataset(channelRoot, episode);
  const gpuDevice = deviceOnly || (process.platform === "win32" ? "dml" : "webgpu");
  const paired = await flattenPairUnits(dataset), rows = collectBenchmarkRows(channelRoot, dataset, paired);
  if (!rows.length) throw new Error("no P05 pairs could be bound to their original judge sheet and requirement brief");
  const modelResults = [];
  for (const model of P05_BAKEOFF_MODELS) {
    const revision = await modelRevision(model.modelId);
    console.error(`P05_BAKEOFF_MODEL ${model.modelId} gpu=${gpuDevice}${deviceOnly ? " cpu=previous-measurement" : " cpu=cpu"}`);
    const gpu = await runMode(model, revision, rows, gpuDevice, root, gpuDevice === "dml" ? "fp16" : "q8");
    const cpu = deviceOnly ? {status: "NOT_RUN", device: "cpu"} : await runMode(model, revision, rows, "cpu", root);
    modelResults.push({modelId: model.modelId, family: model.family, revision, gpu, cpu});
  }
  const eligible = [];
  for (const result of modelResults) for (let k = 2; k <= 8; k++) {
    const fastEnough = [result.gpu, result.cpu].filter(mode => mode.status === "OK" && mode.summary[k].allBeatsAt95 && mode.wallSecondsPer1000 <= 60)
      .sort((a, b) => a.wallSecondsPer1000 - b.wallSecondsPer1000)[0];
    if (fastEnough) { eligible.push({model: result, k, device: fastEnough.device, speed: fastEnough.wallSecondsPer1000}); break; }
  }
  eligible.sort((a, b) => a.k - b.k || a.speed - b.speed || a.model.modelId.localeCompare(b.model.modelId));
  const table = renderTable(modelResults.map(row => ({modelId: row.modelId, revision: row.revision, gpu: row.gpu, cpu: row.cpu})), rows.length);
  const selected = eligible[0] ? {modelId: eligible[0].model.modelId, revision: eligible[0].model.revision, k: eligible[0].k, device: eligible[0].device} : null;
  return {table, selected, data: {channel: path.basename(channelRoot), episode, runId: dataset.runId, targetPairs: dataset.targetKeys.size,
    benchmarkPairs: rows.length, positivePairs: rows.filter(row => GRADE_POSITIVE.has(row.grade)).length,
    positiveBeats: new Set(rows.filter(row => GRADE_POSITIVE.has(row.grade)).map(row => row.requirementId)).size,
    unavailablePairs: dataset.targetKeys.size - paired.length, unboundSheets: paired.length - rows.length}, models: modelResults};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runP05EmbeddingBakeoff(parseArgs(process.argv.slice(2))).then(result => {
    console.log(result.table);
    const compactMode = mode => mode && ({status: mode.status, device: mode.device, dtype: mode.dtype,
      uniquePreviews: mode.uniquePreviews, wallSecondsPer1000: mode.wallSecondsPer1000, summary: mode.summary,
      ...(mode.reason ? {reason: mode.reason} : {})});
    console.log(JSON.stringify({selected: result.selected, data: result.data,
      models: result.models.map(row => ({modelId: row.modelId, revision: row.revision, gpu: compactMode(row.gpu), cpu: compactMode(row.cpu)}))}, null, 2));
  }).catch(error => { console.error(`p05_embed_bakeoff: ${safeError(error)}`); process.exitCode = 1; });
}
