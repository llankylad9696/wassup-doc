import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {nativeMediaReadPath} from "./media_object_paths.mjs";
import {runMediaProcess,hashFileCached,hashFileCachedSync} from "./media_process.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The ffprobe executable the probe uses (W729: remote_media reads remote durations with the same binary). */
export function mediaProbeExecutable() { return ffprobePath(); }
function ffprobePath(contract = {}) {
  if (typeof contract.ffprobePath === "string" && contract.ffprobePath.trim()) return contract.ffprobePath;
  const bundled = path.join(ROOT, "node_modules", "ffprobe-static", "bin", process.platform, process.arch, `ffprobe${process.platform === "win32" ? ".exe" : ""}`);
  return process.env.FFPROBE_PATH || (fs.existsSync(bundled) ? bundled : "ffprobe");
}

function probeSource({file, url}) {
  let source = typeof file === "string" && file.trim() ? file : null;
  if (!source && typeof url === "string" && url.trim()) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "file:") source = fileURLToPath(parsed);
      else return {status: "UNKNOWN", reason: "remote media must be materialized before technical probing", evidenceRef: null};
    } catch { return {status: "INVALID", reason: "media URL is malformed", evidenceRef: null}; }
  }
  if (!source) return {status: "UNKNOWN", reason: "no local media file was supplied", evidenceRef: null};
  const absolute = path.resolve(source);
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) return {status: "UNKNOWN", reason: "local media file is unavailable", evidenceRef: null};
  return {absolute};
}
const probeArgs = absolute => ["-v", "error", "-show_entries", "format=duration,size:stream=codec_type,codec_name,width,height,avg_frame_rate", "-of", "json", nativeMediaReadPath(absolute)];
const probeTimeout = contract => Number.isSafeInteger(contract.timeoutMs) ? contract.timeoutMs : 30000;
const probeCrash = error => ({status: "INFRASTRUCTURE", errorClass:error?.code==="ENOENT"?"MISSING_EXECUTABLE":"TOOL_CRASH",reason: `ffprobe could not run (${error?.code || "probe-error"})`, evidenceRef: null});

/** Probe already materialized local media. Remote URLs are never fetched by this helper. */
export function probeMediaTechnical({file, url, contract = {}} = {}) {
  const resolved = probeSource({file, url});
  if (!resolved.absolute) return resolved;
  const {absolute} = resolved;
  const runner = typeof contract.runner === "function" ? contract.runner : spawnSync;
  let result;
  try { result = runner(ffprobePath(contract), probeArgs(absolute), {encoding: "utf8", timeout: probeTimeout(contract), shell: false}); }
  catch (error) { return probeCrash(error); }
  return interpretProbe(result, absolute, contract, result?.error || result?.status !== 0 ? null : hashFileCachedSync(absolute));
}

/** W722: the same probe through the shared media process pool, so the P05 event loop never waits on ffprobe or hashing. */
export async function probeMediaTechnicalAsync({file, url, contract = {}} = {}) {
  const resolved = probeSource({file, url});
  if (!resolved.absolute) return resolved;
  const {absolute} = resolved;
  let result;
  try { result = typeof contract.runner === "function" ? await contract.runner(ffprobePath(contract), probeArgs(absolute), {encoding: "utf8", timeout: probeTimeout(contract), shell: false}) : await runMediaProcess(ffprobePath(contract), probeArgs(absolute), {encoding: "utf8", timeout: probeTimeout(contract)}); }
  catch (error) { return probeCrash(error); }
  return interpretProbe(result, absolute, contract, result?.error || result?.status !== 0 ? null : await hashFileCached(absolute));
}

function interpretProbe(result, absolute, contract, fileSha256) {
  if (result?.error) return {status:"INFRASTRUCTURE",errorClass:result.error.code==="ENOENT"?"MISSING_EXECUTABLE":"TOOL_CRASH",reason:"ffprobe is unavailable or failed",evidenceRef:null};
  if (result?.status !== 0) return {status: result?.status === 1 ? "REJECT" : "INFRASTRUCTURE", errorClass:result?.status===1?null:"TOOL_CRASH",reason: result?.status === 1 ? "media is not decodable" : "ffprobe is unavailable or failed", evidenceRef: null};
  let data;
  try { data = JSON.parse(String(result.stdout || "")); }
  catch { return {status: "INVALID", reason: "ffprobe returned malformed JSON", evidenceRef: null}; }
  const streams = Array.isArray(data.streams) ? data.streams : [];
  const stream = streams.find(row => row.codec_type === "video") || streams.find(row => row.codec_type === "audio") || streams[0];
  const duration = Number(data.format?.duration);
  const measured = {
    durationMs: Number.isFinite(duration) && duration > 0 ? Math.round(duration * 1000) : null,
    bytes: Number.isFinite(Number(data.format?.size)) ? Number(data.format.size) : fs.statSync(absolute).size,
    codec: typeof stream?.codec_name === "string" ? stream.codec_name : null,
    width: Number.isSafeInteger(stream?.width) && stream.width > 0 ? stream.width : null,
    height: Number.isSafeInteger(stream?.height) && stream.height > 0 ? stream.height : null,
    mediaKind: stream?.codec_type || null,
    fileSha256: null,
  };
  measured.fileSha256 = fileSha256;
  const limits = contract.technical || {};
  const invalid = (limits.minWidth && measured.width !== null && measured.width < limits.minWidth)
    || (limits.minHeight && measured.height !== null && measured.height < limits.minHeight)
    || (limits.minDurationMs && measured.durationMs !== null && measured.durationMs < limits.minDurationMs)
    || (limits.maxBytes && measured.bytes > limits.maxBytes);
  const evidenceHash = measured.fileSha256;
  return {status: invalid ? "REJECT" : "PASS", measured, evidenceRef: {kind: "media-probe", sha256: evidenceHash, source: "local-file", path: path.basename(absolute)}};
}
