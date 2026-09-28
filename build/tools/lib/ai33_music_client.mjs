import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { createAi33Client } from "./ai33_client.mjs";
import { classifyLifetime, loadDiskBudgetConfig, recordDiskBudgetLedger } from "./disk_budget.mjs";

export class Ai33MusicProvenanceError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "Ai33MusicProvenanceError";
    this.code = code;
    this.details = details;
  }
}

const text = value => String(value ?? "").trim();

export function musicTaskModel(task = {}) {
  return text(task.model || task.modelId || task.model_id || task.data?.model || task.data?.modelId || task.data?.model_id) || null;
}

export function musicTaskGeneratedAt(task = {}) {
  return text(task.generatedAt || task.createdAt || task.created_at || task.data?.generatedAt || task.data?.createdAt || task.data?.created_at) || null;
}

export function requireMusicTaskModel(task, requestId = null) {
  const model = musicTaskModel(task);
  if (!model) throw new Ai33MusicProvenanceError("ai33-model-missing", "AI33 music task response did not expose a model identity", { requestId, task });
  return model;
}

export function requireMusicTaskGeneratedAt(task, requestId = null) {
  const generatedAt = musicTaskGeneratedAt(task);
  if (!generatedAt) throw new Ai33MusicProvenanceError("ai33-generated-at-missing", "AI33 music task response did not expose generatedAt", { requestId, task });
  return generatedAt;
}

/** Read only explicitly named provider stems; ordinary output tracks remain candidates. */
export function musicTaskStems(task = {}) {
  const roots = [
    task.stems, task.stemUrls, task.stem_urls, task.audioStems, task.audio_stems,
    task.data?.stems, task.data?.stemUrls, task.data?.stem_urls, task.data?.audioStems, task.data?.audio_stems,
  ].filter(value => value && typeof value === "object");
  const records = [], seen = new Set();
  const audioUrl = value => /^https?:\/\/.+\.(?:mp3|wav|m4a|aac|ogg|flac)(?:\?.*)?$/i.test(String(value || ""));
  const add = (name, value, parent = {}) => {
    if (Array.isArray(value)) { value.forEach((row, index) => add(`${name}-${index + 1}`, row, parent)); return; }
    if (typeof value === "string") {
      if (audioUrl(value) && !seen.has(value)) { seen.add(value); records.push({name: String(name || `stem-${records.length + 1}`), url: value, ...(parent.outputIndex !== undefined ? {outputIndex: Number(parent.outputIndex)} : {})}); }
      return;
    }
    if (!value || typeof value !== "object") return;
    const url = value.url || value.audioUrl || value.audio_url || value.fileUrl || value.file_url || value.downloadUrl || value.download_url;
    if (audioUrl(url)) {
      if (seen.has(url)) return;
      seen.add(url);
      const rawIndex = value.outputIndex ?? value.output_index ?? value.candidateIndex ?? value.candidate_index ?? parent.outputIndex;
      records.push({name: String(value.name || value.role || value.type || value.stem || name || `stem-${records.length + 1}`), url, ...(rawIndex !== undefined ? {outputIndex: Number(rawIndex)} : {})});
      return;
    }
    for (const [key, row] of Object.entries(value)) add(key, row, value);
  };
  roots.forEach((value, index) => add("stem", value, {rootIndex:index}));
  return records.filter(row => row.name && Number.isFinite(row.outputIndex ?? 0));
}

export function createAi33MusicClient(root = process.cwd(), { client = null } = {}) {
  const transport = client || createAi33Client(root);
  return {
    transport,
    async generateInstrumental({ prompt, durationSec = null, includeDuration = false, timeoutMs = 45 * 60 * 1000 } = {}) {
      const body = {
        create_mode: "simple",
        gpt_description_prompt: String(prompt || ""),
        make_instrumental: true,
      };
      if (includeDuration && Number.isFinite(Number(durationSec)) && Number(durationSec) > 0) body.duration_seconds = Math.max(1, Math.ceil(Number(durationSec)));
      const created = await transport.postJson("/v1s/task/music-generation", body);
      const complete = await transport.poll(created, { timeoutMs });
      const requestId = complete.taskId || created.taskId || created.task_id || created.data?.taskId || created.data?.task_id || null;
      const stems = musicTaskStems(complete.task);
      const stemUrls = new Set(stems.map(row => row.url));
      const urls = transport.outputUrls(complete.task).filter(url => !stemUrls.has(url));
      if (!urls.length) throw new Ai33MusicProvenanceError("ai33-audio-missing", `AI33 music task ${requestId || "unknown"} completed without audio URL`, { requestId, task: complete.task });
      const model = musicTaskModel(complete.task);
      const generatedAt = musicTaskGeneratedAt(complete.task);
      return { ...complete, requestId, model, generatedAt, urls, stems };
    },
    async download(url, destination) {
      return transport.download(url, destination);
    },
  };
}

export function evictAmbienceFiles({ root = process.cwd(), episode = null, files = [], stage = "S25-audio-mix" } = {}) {
  const config = loadDiskBudgetConfig(root), evicted = [], failures = [];
  for (const item of files) {
    const file = typeof item === "string" ? item : item?.path;
    if (!file) continue;
    const absolute = pathResolve(root, file);
    try {
      const lifetime = classifyLifetime(absolute, { root, config });
      if (lifetime.class !== "transient-candidate") throw new Error(`ambience file is not transient-candidate: ${lifetime.class}`);
      if (!fs.existsSync(absolute)) continue;
      const bytes = fs.statSync(absolute).size;
      const sha256 = crypto.createHash("sha256").update(fs.readFileSync(absolute)).digest("hex");
      fs.rmSync(absolute, { force: true });
      evicted.push({ path: lifetime.relative, bytes, sha256, lifetime: lifetime.class, episode, stage, retentionState: "evicted" });
    } catch (error) { failures.push({ path: String(file), error: error.message }); }
  }
  if (evicted.length || failures.length) recordDiskBudgetLedger(root, { operation: "ambience-consume-then-evict", stage, episode, lifetime: ["transient-candidate"], status: failures.length ? "blocked" : "completed", freedBytes: evicted.reduce((sum, row) => sum + row.bytes, 0), evicted, failures }, config);
  return { ok: failures.length === 0, evicted, failures };
}

function pathResolve(root, file) {
  const base = path.resolve(root);
  const absolute = path.resolve(root, file);
  if (absolute === base || !absolute.startsWith(`${base}${path.sep}`)) throw new Error("ambience file escapes the project");
  return absolute;
}
