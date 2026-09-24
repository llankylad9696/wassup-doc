#!/usr/bin/env node
// Measure a narration voice's real pace: synthesize a sample passage once via AI33 v3 TTS
// (user-authorized per voice), probe its duration, compute spoken words per minute, and keep the
// returned transcript payload so its timing format is known. Output: <out>.json + <out>.mp3.
// Usage: node plan/tools/voice_calibrate.mjs --voice <prefixed id> --text-file <sample.txt> --out <path-no-ext> [--speed 1]
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createAi33Client } from "../../build/tools/lib/ai33_client.mjs";

const args = process.argv.slice(2);
const value = (flag, fallback = "") => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : fallback; };
const voice = value("--voice"), textFile = value("--text-file"), out = value("--out"), speed = value("--speed", "1");
if (!voice || !textFile || !out) throw new Error("usage: --voice <id> --text-file <file> --out <path-no-ext> [--speed 1]");
const text = fs.readFileSync(textFile, "utf8").trim();
const words = text.split(/\s+/).filter(Boolean).length;
const client = createAi33Client(process.cwd());
const created = await client.postForm("/v3/text-to-speech", { voice_id: voice, text, speed: String(speed), with_transcript: "true", file_name: path.basename(out) });
const task = await client.poll(created);
const t = task?.task || task; const urls = [t?.metadata?.audio_url, task?.metadata?.audio_url, task?.metadata?.output_uri, task?.output_uri, ...(task?.metadata?.audio_urls || [])].filter(Boolean);
if (!urls.length) throw new Error(`no audio url in task: ${JSON.stringify(task).slice(0, 400)}`);
fs.mkdirSync(path.dirname(out), { recursive: true });
await client.download(urls[0], `${out}.mp3`);
const ffprobe = spawnSync("node", ["-e", "process.stdout.write(require('ffprobe-static').path)"], { encoding: "utf8" }).stdout || "ffprobe";
const probe = spawnSync(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", `${out}.mp3`], { encoding: "utf8" });
const seconds = Number(probe.stdout.trim());
const result = { voice, speed: Number(speed), words, seconds, wpm: seconds > 0 ? +(words / (seconds / 60)).toFixed(1) : null, creditCost: t?.credit_cost ?? null, taskMetadataKeys: Object.keys(t?.metadata || {}), transcriptUrl: t?.metadata?.json_url || t?.metadata?.srt_url || null, generatedAt: new Date().toISOString() };
if (result.transcriptUrl) { const r = await fetch(result.transcriptUrl); if (!r.ok) throw new Error(`transcript download HTTP ${r.status}`); fs.writeFileSync(`${out}.transcript.json`, await r.text()); }
fs.writeFileSync(`${out}.json`, `${JSON.stringify({ ...result, task }, null, 2)}\n`);
console.log(JSON.stringify(result));
