import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { resolveMediaTool } from "./media_tool_resolver.mjs";
import { parseAudioDiagnostics, summarizeProbe } from "./media_qa_metrics.mjs";

const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const relative = (root, file) => path.relative(root, file).replaceAll("\\", "/");
const atomic = (file, bytes) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const temp = `${file}.tmp-${process.pid}-${crypto.randomBytes(5).toString("hex")}`; try { fs.writeFileSync(temp, bytes, { flag: "wx" }); fs.renameSync(temp, file); } catch (error) { try { fs.rmSync(temp, { force: true }); } catch {} throw error; } };

export function generateMediaQaPacket({ root = process.cwd(), episode, finalFile, runId, concatManifestFile, audioMixFile }) {
  const ffmpeg = resolveMediaTool("ffmpeg"), ffprobe = resolveMediaTool("ffprobe"), qaDir = path.join(root, "build", "media_qa", episode), contactSheet = path.join(qaDir, "contact_sheet.jpg"), packetFile = path.join(qaDir, "qa_packet.json"), dashboardFile = path.join(qaDir, "index.html");
  fs.mkdirSync(qaDir, { recursive: true });
  const probeRaw = execFileSync(ffprobe.path, ["-v", "error", "-show_format", "-show_streams", "-of", "json", finalFile], { encoding: "utf8", shell: false, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }), probe = JSON.parse(probeRaw), summary = summarizeProbe(probe), interval = Math.max(0.25, summary.durationSeconds / 9);
  const audioRun = spawnSync(ffmpeg.path, ["-hide_banner", "-nostdin", "-i", finalFile, "-af", "ebur128=peak=true,silencedetect=noise=-50dB:d=1,volumedetect", "-vn", "-f", "null", "-"], { encoding: "utf8", shell: false, timeout: 10 * 60_000, maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  if (audioRun.error) throw audioRun.error;
  if (audioRun.status !== 0) throw new Error(`media QA audio diagnostics failed (${audioRun.status}): ${String(audioRun.stderr || "").slice(-1000)}`);
  const diagnostics = String(audioRun.stderr || "");
  const contactTemp = path.join(qaDir, `.contact-sheet-${process.pid}-${crypto.randomBytes(5).toString("hex")}.jpg`);
  try {
    execFileSync(ffmpeg.path, ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", finalFile, "-vf", `fps=1/${interval},scale=320:-2,tile=3x3:nb_frames=9:padding=2:margin=2`, "-frames:v", "1", "-q:v", "3", "-y", contactTemp], { encoding: "utf8", shell: false, timeout: 10 * 60_000, maxBuffer: 16 * 1024 * 1024 });
    if (!fs.existsSync(contactTemp) || fs.statSync(contactTemp).size === 0) throw new Error("media QA contact sheet was not produced");
    fs.renameSync(contactTemp, contactSheet);
  } catch (error) { try { fs.rmSync(contactTemp, { force: true }); } catch {} throw error; }
  const audio = parseAudioDiagnostics(diagnostics);
  if (audio.integratedLufs === null || audio.truePeakDbfs === null) throw new Error("media QA could not derive loudness and peak metrics");
  if (audio.clippingRisk) throw new Error(`media QA clipping risk: true peak ${audio.truePeakDbfs} dBFS`);
  const packet = {
    schemaVersion: 1, episode, runId, generatedAt: new Date().toISOString(), status: "PASS", final: { path: relative(root, finalFile), sha256: sha256(finalFile) },
    tools: { ffmpeg: { source: ffmpeg.source }, ffprobe: { source: ffprobe.source } }, probe: summary, audio,
    visualSamples: { strategy: "nine-evenly-spaced-frames", contactSheet: relative(root, contactSheet), contactSheetSha256: sha256(contactSheet) },
    provenance: { concatManifest: relative(root, concatManifestFile), concatManifestSha256: sha256(concatManifestFile), audioMix: relative(root, audioMixFile), audioMixSha256: sha256(audioMixFile) },
  };
  atomic(packetFile, `${JSON.stringify(packet, null, 2)}\n`);
  const escaped = JSON.stringify(packet).replaceAll("<", "\\u003c");
  atomic(dashboardFile, `<!doctype html><meta charset="utf-8"><title>${episode} media QA</title><style>body{font:14px system-ui;max-width:1100px;margin:auto;padding:24px;background:#111;color:#eee}img{max-width:100%;border:1px solid #555}pre{white-space:pre-wrap;background:#1d1d1d;padding:16px}</style><h1>${episode} media QA — PASS</h1><img src="contact_sheet.jpg" alt="Nine representative frames"><pre id="report"></pre><script>document.getElementById('report').textContent=JSON.stringify(${escaped},null,2)</script>`);
  return { packetFile, packetSha256: sha256(packetFile), dashboardFile, dashboardSha256: sha256(dashboardFile), packet };
}
