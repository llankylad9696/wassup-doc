#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {scoreImageText, siglipReady} from "../../build/tools/lib/siglip_scorer.mjs";

const ROOT = process.cwd();
const DEFAULT_ARCHIVE = "C:/Users/munya/Desktop/TQP hyper/Wassup Doc/archive/worktree-patches-20261016/W566.untracked.tar";
const args = process.argv.slice(2);
let archive = DEFAULT_ARCHIVE;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--archive" && args[i + 1]) archive = args[++i];
  else throw new Error(`unknown argument: ${args[i]}`);
}

function extractInputs() {
  const outDir = path.join(ROOT, ".tmp", "siglip_bench");
  const python = process.env.TQP_VENV_CV_PYTHON || path.join(ROOT, "build", "runtime", "venv-cv", "Scripts", "python.exe");
  const code = [
    "import pathlib,sys,tarfile",
    "archive=pathlib.Path(sys.argv[1]); out=pathlib.Path(sys.argv[2]).resolve(); out.mkdir(parents=True,exist_ok=True)",
    "prefixes=('plan/orders/W566/frames/','plan/orders/W566/judge_out/','plan/orders/W566/judge_tasks/')",
    "with tarfile.open(archive) as tf:",
    " members=[m for m in tf.getmembers() if m.name.startswith(prefixes)]",
    " for m in members:",
    "  target=(out/m.name).resolve()",
    "  if not target.is_relative_to(out): raise RuntimeError('unsafe archive member')",
    "  if m.isfile(): target.parent.mkdir(parents=True,exist_ok=True); target.write_bytes(tf.extractfile(m).read())",
    "print(len(members))",
  ].join("\n");
  const result = spawnSync(python, ["-c", code, archive, outDir], {cwd: ROOT, encoding: "utf8", shell: false, windowsHide: true, maxBuffer: 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error(`unable to extract W566 benchmark inputs: ${(result.stderr || result.error?.message || "unknown error").trim()}`);
  return path.join(outDir, "plan", "orders", "W566");
}

function percentile(sorted, percent) {
  const index = (sorted.length - 1) * percent / 100;
  const lower = Math.floor(index), upper = Math.ceil(index), weight = index - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function rocAuc(rows) {
  const sorted = [...rows].sort((a, b) => a.score - b.score);
  const positives = rows.filter(row => row.label !== "REJECT").length;
  const negatives = rows.length - positives;
  if (!positives || !negatives) throw new Error("benchmark labels must include both accepted and rejected pairs");
  let rankSum = 0, index = 0;
  while (index < sorted.length) {
    let end = index + 1;
    while (end < sorted.length && sorted[end].score === sorted[index].score) end++;
    const averageRank = ((index + 1) + end) / 2;
    for (let i = index; i < end; i++) if (sorted[i].label !== "REJECT") rankSum += averageRank;
    index = end;
  }
  return (rankSum - positives * (positives + 1) / 2) / (positives * negatives);
}

async function main() {
  if (!siglipReady(ROOT)) throw new Error("SigLIP is not ready; local model hashes or CV Python are invalid");
  const dataDir = extractInputs();
  const judge = JSON.parse(fs.readFileSync(path.join(dataDir, "judge_out", "reference_opus.json"), "utf8"));
  const taskFiles = ["all.json", ...fs.readdirSync(path.join(dataDir, "judge_tasks")).filter(name => name !== "all.json" && name.endsWith(".json"))];
  const groups = new Map();
  for (const file of taskFiles) {
    const entries = JSON.parse(fs.readFileSync(path.join(dataDir, "judge_tasks", file), "utf8"));
    for (const entry of entries) groups.set(entry.requirementId, entry);
  }
  const labels = new Map();
  for (const verdict of judge.verdicts || []) labels.set(`${verdict.requirementId}|${verdict.candidateId}`, verdict.grade);
  const pairs = [];
  for (const [key, label] of labels) {
    if (!['IDEAL', 'SUBSTITUTE', 'REJECT'].includes(label)) throw new Error(`unexpected label for ${key}: ${label}`);
    const [requirementId, candidateId] = key.split("|");
    const group = groups.get(requirementId);
    const candidate = group?.candidates?.find(row => row.candidateId === candidateId);
    if (!candidate?.frames?.length) throw new Error(`missing per-pair image for ${key}`);
    const images = candidate.frames.map(frame => path.join(dataDir, "frames", path.basename(frame)));
    if (images.some(file => !fs.existsSync(file))) throw new Error(`missing archived frame for ${key}`);
    if (!group.beat?.idealShot) throw new Error(`missing per-pair beat query for ${key}`);
    pairs.push({pairId: key, label, images, query: group.beat.idealShot});
  }
  if (pairs.length !== 80) throw new Error(`expected 80 labelled pairs, found ${pairs.length}`);
  const allImages = pairs.flatMap(pair => pair.images);
  const result = await scoreImageText({root: ROOT, images: allImages, texts: pairs.map(pair => pair.query)});
  if (!Array.isArray(result.cos) || result.cos.length !== allImages.length || result.cos.some(row => row.length !== pairs.length)) {
    throw new Error("SigLIP returned a cosine matrix with the wrong shape");
  }
  let offset = 0;
  const scored = pairs.map((pair, index) => {
    const scores = pair.images.map(() => result.cos[offset++][index]);
    return {pairId: pair.pairId, label: pair.label, score: scores.reduce((sum, score) => sum + score, 0) / scores.length};
  });
  const orderedScores = scored.map(row => row.score).sort((a, b) => a - b);
  const thresholds = [];
  for (let p = 5; p <= 95; p += 5) {
    const threshold = percentile(orderedScores, p);
    thresholds.push({percentile: p, threshold, trueAcceptsKept: scored.filter(row => row.label !== "REJECT" && row.score >= threshold).length,
      falseAcceptsCaught: scored.filter(row => row.label === "REJECT" && row.score < threshold).length});
  }
  const summary = {pairs: scored.length, positives: scored.filter(row => row.label !== "REJECT").length,
    rejects: scored.filter(row => row.label === "REJECT").length, rocAuc: rocAuc(scored), thresholds};
  const output = {schemaVersion: 1, model: "Xenova/siglip-base-patch16-224", score: "raw-cosine", mode: "shadow", summary, pairs: scored};
  const outputPath = path.join(ROOT, "plan", "orders", "W649", "benchmark.json");
  fs.mkdirSync(path.dirname(outputPath), {recursive: true});
  fs.writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  console.log(`SIGLIP BENCHMARK PASS: ${JSON.stringify(summary)}`);
}

main().catch(error => { console.error(`SIGLIP BENCHMARK FAIL: ${error.message}`); process.exitCode = 1; });
