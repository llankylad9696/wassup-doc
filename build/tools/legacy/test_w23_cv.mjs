import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { spawnSync } from "node:child_process";
import ffmpegPath from "ffmpeg-static";

const root = process.cwd();
const priorBenchmark = JSON.parse(fs.readFileSync(path.join(root, "build/fixtures/orders/W23/W23-CV.benchmark.json"), "utf8"));
assert.equal(priorBenchmark.workOrder, "W23-CV", "historical W23 comparison evidence lives in engine-owned build fixtures");
const python = path.resolve(root, "build/runtime/venv-cv/Scripts/python.exe");
const script = path.resolve(root, "build/tools/track_subject.py");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "w25-cv-benchmark-"));
const ffmpeg = ffmpegPath || "ffmpeg";
const width = 1920;
const height = 1080;
const sourceWidth = 320;
const sourceHeight = 180;
const fps = 30;
const frames = 90;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024, ...options });
  assert.equal(result.status, 0, `${command} failed: ${result.error?.message || result.stderr || result.stdout}`);
  return result;
}

function geometry(frame) {
  const t = frame / fps;
  return { x: 28 + 42 * t, y: 62 + 5 * Math.sin(t * 2.1), w: 42 + 10 * t / 3, h: 34 + 7 * t / 3 };
}

function iou(a, b) {
  const left = Math.max(a.x, b.x), top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w), bottom = Math.min(a.y + a.h, b.y + b.h);
  const intersection = Math.max(0, right - left) * Math.max(0, bottom - top);
  const union = a.w * a.h + b.w * b.h - intersection;
  return union > 0 ? intersection / union : 0;
}

function rgb(buffer, x, y, red, green, blue) {
  const offset = (y * sourceWidth + x) * 3;
  buffer[offset] = red;
  buffer[offset + 1] = green;
  buffer[offset + 2] = blue;
}

function makeFrame(frame, variant) {
  const pixels = Buffer.alloc(sourceWidth * sourceHeight * 3);
  const box = geometry(frame);
  const objectLeft = Math.floor(box.x), objectTop = Math.floor(box.y);
  const objectRight = Math.ceil(box.x + box.w), objectBottom = Math.ceil(box.y + box.h);
  for (let y = 0; y < sourceHeight; y += 1) for (let x = 0; x < sourceWidth; x += 1) {
    const patch = ((x * 17 + y * 29 + frame * 7) % 31) - 15;
    rgb(pixels, x, y, 18 + patch, 28 + ((x + frame) % 9), 42 + ((y * 3 + frame) % 13));
  }
  for (let y = objectTop; y < objectBottom; y += 1) for (let x = objectLeft; x < objectRight; x += 1) {
    if (variant === "textured") {
      const checker = ((x - objectLeft) >> 2) % 2 ^ ((y - objectTop) >> 2) % 2;
      const detail = (x * 11 + y * 5 + frame * 3) % 19;
      rgb(pixels, x, y, checker ? 228 - detail : 68 + detail, checker ? 176 - detail : 38 + detail, checker ? 52 + detail : 172 - detail);
    } else {
      rgb(pixels, x, y, 224, 54, 38);
    }
  }
  if (frame >= 33 && frame <= 38) {
    for (let y = Math.max(0, objectTop - 4); y < Math.min(sourceHeight, objectBottom + 4); y += 1) for (let x = Math.max(0, objectLeft - 4); x < Math.min(sourceWidth, objectRight + 4); x += 1) {
      const patch = ((x * 17 + y * 29 + frame * 7) % 31) - 15;
      rgb(pixels, x, y, 18 + patch, 28 + ((x + frame) % 9), 42 + ((y * 3 + frame) % 13));
    }
  }
  if (frame >= 60) for (let i = 0; i < pixels.length; i += 1) pixels[i] = Math.min(255, Math.round(pixels[i] * 1.12 + 8));
  return Buffer.concat([Buffer.from(`P6\n${sourceWidth} ${sourceHeight}\n255\n`), pixels]);
}

function makeClip(variant) {
  const directory = path.join(temp, variant);
  fs.mkdirSync(directory, { recursive: true });
  for (let frame = 0; frame < frames; frame += 1) fs.writeFileSync(path.join(directory, `frame-${String(frame + 1).padStart(3, "0")}.ppm`), makeFrame(frame, variant));
  const video = path.join(temp, `${variant}.mp4`);
  run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-framerate", String(fps), "-i", path.join(directory, "frame-%03d.ppm"), "-vf", `scale=${width}:${height}:flags=neighbor`, "-an", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv444p", video]);
  return video;
}

function track(video, disableContrib) {
  const env = { ...process.env };
  if (disableContrib) env.W23_CV_DISABLE_CONTRIB = "1";
  const started = performance.now();
  const result = run(python, [script, "--video", video, "--start-time", "0", "--end-time", "3", "--bbox-json", JSON.stringify({ x: 28 / sourceWidth, y: 62 / sourceHeight, w: 42 / sourceWidth, h: 34 / sourceHeight }), "--fps", String(fps)], { env, timeout: 5 * 60 * 1000 });
  const elapsedMs = performance.now() - started;
  const parsed = JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(parsed.ok, true, `tracker result failed: ${result.stdout}`);
  return { parsed, elapsedMs };
}

function metrics(result) {
  const rows = result.parsed.keyframes;
  const frameMetrics = rows.map(row => {
    const sourceTarget = geometry(Number(row.frameIndex));
    const target = { x: sourceTarget.x * width / sourceWidth, y: sourceTarget.y * height / sourceHeight, w: sourceTarget.w * width / sourceWidth, h: sourceTarget.h * height / sourceHeight };
    const output = { x: row.x * width, y: row.y * height, w: row.w * width, h: row.h * height };
    const raw = { x: row.rawBoxPx[0], y: row.rawBoxPx[1], w: row.rawBoxPx[2], h: row.rawBoxPx[3] };
    const observed = { x: row.observedBoxPx[0], y: row.observedBoxPx[1], w: row.observedBoxPx[2], h: row.observedBoxPx[3] };
    return { frame: row.frameIndex, t: Number(row.t), lost: row.lost, reacquired: row.reacquired, iou: iou(output, target), rawIoU: iou(raw, target), observedIoU: iou(observed, target), rawX: row.rawBoxPx[0], outputX: output.x };
  });
  const nonOccluded = frameMetrics.filter(row => row.frame < 33 || row.frame > 38);
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const firstReappearance = frameMetrics.find(row => row.frame > 38);
  const reacquiredWithinFive = firstReappearance ? frameMetrics.filter(row => row.frame >= 39 && row.frame <= 43).some(row => row.reacquired || !row.lost) : false;
  return {
    frames: frameMetrics.length,
    nonOccludedFrames: nonOccluded.length,
    meanIoU: mean(nonOccluded.map(row => row.iou)),
    smoothedMeanIoU: mean(nonOccluded.map(row => row.iou)),
    rawMeanIoU: mean(nonOccluded.map(row => row.rawIoU)),
    observedMeanIoU: mean(nonOccluded.map(row => row.observedIoU)),
    smoothingAbsMeanDeltaPx: mean(nonOccluded.map(row => Math.abs(row.outputX - row.rawX))),
    occlusionLostFrames: frameMetrics.filter(row => row.frame >= 33 && row.frame <= 38 && row.lost).length,
    reacquiredWithinFive,
    runtimeMs: Number(result.elapsedMs.toFixed(3)),
    runtimeMsPerFrame: Number((result.elapsedMs / frameMetrics.length).toFixed(4)),
    iouOverTime: frameMetrics.map(row => ({ ...row, iou: Number(row.iou.toFixed(6)), rawIoU: Number(row.rawIoU.toFixed(6)), observedIoU: Number(row.observedIoU.toFixed(6)), rawX: Number(row.rawX.toFixed(3)), outputX: Number(row.outputX.toFixed(3)) })),
  };
}

try {
  const texturedVideo = makeClip("textured");
  const flatVideo = makeClip("flat");
  const textured = track(texturedVideo, false);
  const texturedRepeat = track(texturedVideo, false);
  const flat = track(flatVideo, false);
  const fallback = track(texturedVideo, true);
  assert.equal(textured.parsed.backend, "csrt-contrib", "contrib CSRT must win when available");
  assert.deepEqual(textured.parsed.keyframes, texturedRepeat.parsed.keyframes, "CSRT must be deterministic for identical input/backend");
  assert.equal(textured.parsed.decodedSourceFrames, frames, "tracker must decode every source frame");
  assert.equal(textured.parsed.frameIndexing, "decode-every-source-frame; output=nearest-source-frame");
  assert.equal(textured.parsed.smoothing, "centred-savitzky-golay; offline zero-phase");
  assert.equal(fallback.parsed.backend, "template-match");

  const texturedMetrics = metrics(textured);
  const flatMetrics = metrics(flat);
  const fallbackMetrics = metrics(fallback);
  assert.ok(texturedMetrics.meanIoU >= 0.75, `textured CSRT mean IoU ${texturedMetrics.meanIoU.toFixed(3)} < 0.75`);
  assert.ok(flatMetrics.meanIoU >= 0.60, `flat-colour mean IoU ${flatMetrics.meanIoU.toFixed(3)} < 0.60`);
  assert.ok(texturedMetrics.occlusionLostFrames >= 3, `occlusion must be marked lost: ${JSON.stringify(texturedMetrics.iouOverTime.filter(row => row.frame >= 33 && row.frame <= 38))}`);
  assert.equal(texturedMetrics.reacquiredWithinFive, true, "subject must reacquire within five frames of reappearance");
  assert.ok(Math.abs(texturedMetrics.smoothedMeanIoU - texturedMetrics.rawMeanIoU) < 0.03, "offline smoothing must not introduce a causal lag");

  const image = path.join(temp, "focus.ppm");
  fs.writeFileSync(image, makeFrame(0, "textured"));
  const saliency = JSON.parse(run(python, [path.resolve(root, "build/tools/still_focus.py"), "--image", image]).stdout.trim().split(/\r?\n/).at(-1));
  const numpySaliency = JSON.parse(run(python, [path.resolve(root, "build/tools/still_focus.py"), "--image", image], { env: { ...process.env, W23_CV_DISABLE_CONTRIB: "1" } }).stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(saliency.ok, true);
  assert.match(saliency.backend, /^opencv-/);
  assert.equal(numpySaliency.backend, "numpy-spectral-residual");

  const benchmark = {
    schemaVersion: 2,
    workOrder: "W25-TRK",
    generatedAt: new Date().toISOString(),
    clip: { width, height, sourceWidth, sourceHeight, fps, durationSec: 3, frames, synthetic: ["textured background", "textured checker/noise subject", "flat-colour subject", "occlusion frames 33..38", "scale change", "lighting change frames 60..89"] },
    environment: { interpreter: python, opencv: textured.parsed.provenance.opencv, numpy: textured.parsed.provenance.numpy, backend: textured.parsed.backend },
    targets: { texturedCsrtMeanIoU: 0.75, flatMeanIoU: 0.6, reappearanceWithinFrames: 5 },
    comparison: { texturedCsrt: texturedMetrics, flatColourCsrt: flatMetrics, texturedTemplateFallback: fallbackMetrics },
    diagnostics: { frameIndexing: textured.parsed.frameIndexing, coordinateUnits: textured.parsed.coordinateUnits, smoothing: textured.parsed.smoothing, decodedSourceFrames: textured.parsed.decodedSourceFrames },
    saliency: { contribBackend: saliency.backend, fallbackBackend: numpySaliency.backend },
    deterministic: { texturedKeyframesEqual: true, backend: textured.parsed.backend },
    before: { source: "build/fixtures/orders/W23/W23-CV.benchmark.json", csrtMeanIoU: 0.06091350872410016, templateFallbackMeanIoU: 0.011111110182098807, note: "legacy lavfi/yuv420p fixture decoded as an all-black frame and had a causal EMA; retained as historical evidence" },
  };
  const benchmarkFile = path.join(temp, "W25-TRK.benchmark.json");
  fs.writeFileSync(benchmarkFile, `${JSON.stringify(benchmark, null, 2)}\n`, "utf8");
  assert.equal(JSON.parse(fs.readFileSync(benchmarkFile, "utf8")).workOrder, "W25-TRK", "benchmark output remains available as an OS-temp fixture artifact");
  console.log(`test_w23_cv: PASS (textured CSRT ${texturedMetrics.meanIoU.toFixed(3)} IoU, flat ${flatMetrics.meanIoU.toFixed(3)} IoU, ${texturedMetrics.runtimeMsPerFrame.toFixed(3)} ms/frame)`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
