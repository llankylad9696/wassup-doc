import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { spawnSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";

const root = process.cwd();
const python = path.resolve(root, "build/runtime/venv-cv/Scripts/python.exe");
const script = path.resolve(root, "build/tools/track_subject.py");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "w23-cv-benchmark-"));
const video = path.join(temp, "synthetic-1080p.mp4");
const image = path.join(temp, "synthetic.ppm");
const bbox = { x: 200 / 1920, y: 400 / 1080, w: 180 / 1920, h: 160 / 1080 };
const ffmpeg = ffmpegPath || "ffmpeg";

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024, ...options });
  assert.equal(result.status, 0, `${command} failed: ${result.error?.message || result.stderr || result.stdout}`);
  return result;
}

function expected(t) {
  return { x: 200 + 180 * t, y: 400 + 40 * Math.sin(2 * Math.PI * t / 3), w: 180 + 70 * t / 3, h: 160 + 50 * t / 3 };
}

function iou(a, b) {
  const left = Math.max(a.x, b.x), top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w), bottom = Math.min(a.y + a.h, b.y + b.h);
  const intersection = Math.max(0, right - left) * Math.max(0, bottom - top);
  const union = a.w * a.h + b.w * b.h - intersection;
  return union > 0 ? intersection / union : 0;
}

try {
  const pixels = Buffer.alloc(320 * 180 * 3, 12);
  for (let y = 55; y < 125; y += 1) for (let x = 170; x < 270; x += 1) { const offset = (y * 320 + x) * 3; pixels[offset] = 235; pixels[offset + 1] = 220; pixels[offset + 2] = 30; }
  fs.writeFileSync(image, Buffer.concat([Buffer.from("P6\n320 180\n255\n"), pixels]));
  run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=1920x1080:r=30:d=3",
    "-vf", "drawbox=x='200+180*t':y='400+40*sin(2*PI*t/3)':w='180+70*t/3':h='160+50*t/3':color=white:t=fill,drawbox=x=430:y=350:w=300:h=350:color=gray:t=fill:enable='between(t,1.1,1.7)',eq=brightness='if(gte(t,2),0.18,0)'",
    "-an", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", video]);

  function track(disableContrib) {
    const env = { ...process.env };
    if (disableContrib) env.W23_CV_DISABLE_CONTRIB = "1";
    const started = performance.now();
    const result = run(python, [script, "--video", video, "--start-time", "0", "--end-time", "3", "--bbox-json", JSON.stringify(bbox), "--fps", "30"], { env, timeout: 5 * 60 * 1000 });
    const elapsedMs = performance.now() - started;
    const parsed = JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
    assert.equal(parsed.ok, true, `tracker result failed: ${result.stdout}`);
    return { parsed, elapsedMs };
  }

  const csrt = track(false);
  const csrtRepeat = track(false);
  const fallback = track(true);
  assert.equal(csrt.parsed.backend, "csrt-contrib", "contrib CSRT must win when available");
  assert.equal(fallback.parsed.backend, "template-match", "fallback simulation must select template matching");
  assert.deepEqual(csrt.parsed.keyframes, csrtRepeat.parsed.keyframes, "CSRT must be deterministic for identical input/backend");
  assert.equal(csrt.parsed.provenance.interpreter, python);
  assert.equal(fallback.parsed.provenance.backend, "template-match");

  function focus(disableContrib) {
    const env = { ...process.env };
    if (disableContrib) env.W23_CV_DISABLE_CONTRIB = "1";
    const result = run(python, [path.resolve(root, "build/tools/still_focus.py"), "--image", image], { env });
    return JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
  }
  const saliency = focus(false);
  const saliencyRepeat = focus(false);
  const numpySaliency = focus(true);
  assert.equal(saliency.ok, true);
  assert.match(saliency.backend, /^opencv-/);
  assert.equal(numpySaliency.backend, "numpy-spectral-residual");
  assert.deepEqual(saliency.focus, saliencyRepeat.focus, "saliency must be deterministic for identical input/backend");
  assert.equal(saliency.provenance.interpreter, python);

  function metrics(result) {
    const rows = result.parsed.keyframes;
    const values = rows.map(row => {
      const t = Number(row.t);
      const target = expected(t);
      return iou({ x: row.x * 1920, y: row.y * 1080, w: row.w * 1920, h: row.h * 1080 }, target);
    });
    return { frames: values.length, meanIoU: values.reduce((a, b) => a + b, 0) / values.length, minIoU: Math.min(...values), runtimeMs: Number(result.elapsedMs.toFixed(3)), runtimeMsPerFrame: Number((result.elapsedMs / values.length).toFixed(4)), iouOverTime: values.map((value, index) => ({ frame: index, t: Number((index / 30).toFixed(6)), iou: Number(value.toFixed(6)) })) };
  }

  const benchmark = { schemaVersion: 1, workOrder: "W23-CV", generatedAt: new Date().toISOString(), clip: { width: 1920, height: 1080, fps: 30, durationSec: 3, frames: 90, synthetic: ["moving square", "occlusion t=1.1..1.7", "scale change", "lighting change t>=2"] }, environment: { interpreter: python, opencv: csrt.parsed.provenance.opencv, numpy: csrt.parsed.provenance.numpy }, comparison: { csrt: metrics(csrt), templateFallback: metrics(fallback) }, saliency: { contribBackend: saliency.backend, fallbackBackend: numpySaliency.backend }, deterministic: { csrtKeyframesEqual: true, saliencyFocusEqual: true } };
  const output = path.resolve(root, "plan/orders/W23/W23-CV.benchmark.json");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, `${JSON.stringify(benchmark, null, 2)}\n`, "utf8");
  console.log(`test_w23_cv: PASS (CSRT ${benchmark.comparison.csrt.meanIoU.toFixed(3)} IoU, template ${benchmark.comparison.templateFallback.meanIoU.toFixed(3)} IoU, 90 frames)`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
