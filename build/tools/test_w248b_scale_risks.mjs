import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {performance} from "node:perf_hooks";
import {fileURLToPath} from "node:url";
import {nearDuplicateThumbPairs} from "./lib/near_duplicate_audit.mjs";
import {createStepOutputCapture} from "./lib/step_output_capture.mjs";

const OUTPUT_CHUNK_BYTES = 64 * 1024;
const TEST_ROOT = path.join(process.cwd(), "build", ".tmp");
const TEST_ROOT_CREATED = !fs.existsSync(TEST_ROOT);
fs.mkdirSync(TEST_ROOT, {recursive:true});
const TEST_DIR = fs.mkdtempSync(path.join(TEST_ROOT, "w248b-scale-"));

async function runOutputCase(megabytes) {
  const byteCount = megabytes * 1024 * 1024;
  const outputPath = path.join(TEST_DIR, `child-${megabytes}mb.log`);
  const outputStream = fs.createWriteStream(outputPath, {flags:"w"});
  const capture = createStepOutputCapture({writers:[outputStream]});
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--emit", String(byteCount)], {shell:false, windowsHide:true, stdio:["ignore", "pipe", "pipe"]});
  capture.attach(child.stdout);
  capture.attach(child.stderr);
  const baselineRss = process.memoryUsage().rss;
  let peakRss = baselineRss;
  const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 5);
  const started = performance.now();
  const [code] = await once(child, "close");
  const result = await capture.finish(outputStream);
  clearInterval(sampler);
  assert.equal(code, 0, `${megabytes} MB stub child exits cleanly`);
  assert.equal(result.bytes, byteCount, `${megabytes} MB output byte count`);
  assert.equal(fs.statSync(outputPath).size, byteCount, `${megabytes} MB full log is streamed to disk`);
  assert.equal(result.tail.length, 64 * 1024, `${megabytes} MB retained tail stays capped`);
  assert.ok([...result.tail].every(char => char === "x"), "tail contains the actual final output");
  assert.equal(await hashFile(outputPath), result.sha256, "stream hash matches the complete retained log");
  assert.ok((peakRss - baselineRss) < 128 * 1024 * 1024, `${megabytes} MB child output stays below 128 MiB parent RSS growth`);
  const measurement = {
    childOutputMiB:megabytes,
    retainedBytes:result.bytes,
    sha256:result.sha256,
    elapsedMs:Number((performance.now() - started).toFixed(1)),
    rssPeakGrowthMiB:Number(((peakRss - baselineRss) / 1024 / 1024).toFixed(2)),
    tailBytes:Buffer.byteLength(result.tail),
  };
  fs.rmSync(TEST_DIR, {recursive:true, force:true});
  return measurement;
}

if (process.argv[2] === "--emit") {
  let remaining = Number(process.argv[3]);
  const chunk = Buffer.alloc(OUTPUT_CHUNK_BYTES, 0x78);
  while (remaining > 0) {
    const part = chunk.subarray(0, Math.min(chunk.length, remaining));
    if (!process.stdout.write(part)) await once(process.stdout, "drain");
    remaining -= part.length;
  }
  fs.rmSync(TEST_DIR, {recursive:true, force:true});
} else if (process.argv[2] === "--capture") {
  console.log(JSON.stringify(await runOutputCase(Number(process.argv[3]))));
} else {
  const sharp = (await import("sharp")).default;
  function makeRaw(chapter, index) {
    if (index > 0 && index % 23 === 0) return makeRaw(chapter, index - 1);
    const raw = Buffer.alloc(16 * 9);
    let state = (chapter + 1) * 0x9e3779b1 ^ (index + 7) * 0x85ebca6b;
    for (let p = 0; p < raw.length; p++) {
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
      raw[p] = state & 0xff;
    }
    if (index > 0 && index % 23 === 1) {
      const previous = makeRaw(chapter, index - 1);
      for (let p = 0; p < raw.length; p++) raw[p] = Math.min(255, previous[p] + 1);
    }
    return raw;
  }

  async function makeChapters(shotsPerChapter) {
    const chapters = [];
    for (let chapter = 0; chapter < 12; chapter++) {
      const thumbs = [];
      for (let index = 0; index < shotsPerChapter; index++) {
        const png = await sharp(makeRaw(chapter, index), {raw:{width:16, height:9, channels:1}}).png().toBuffer();
        const t = await sharp(png).resize(16, 9, {fit:"fill"}).greyscale().raw().toBuffer();
        thumbs.push({rel:`assets/chapter-${chapter}/shot-${index}.png`, t});
      }
      chapters.push(thumbs);
    }
    return chapters;
  }

  function legacyPairs(thumbs, {threshold = 6, sameReviewedSource = () => false} = {}) {
    const found = [];
    for (let a = 0; a < thumbs.length; a++) for (let b = a + 1; b < thumbs.length; b++) {
      let sum = 0;
      const n = Math.min(thumbs[a].t.length, thumbs[b].t.length);
      for (let i = 0; i < n; i++) sum += Math.abs(thumbs[a].t[i] - thumbs[b].t[i]);
      const mad = sum / n;
      if (mad < threshold) {
        if (sameReviewedSource(thumbs[a].rel, thumbs[b].rel)) continue;
        found.push({a, b, mad});
      }
    }
    return found;
  }

  const correctnessFixture = await makeChapters(48);
  const sourceRows = new Map([
    [correctnessFixture[0][0].rel, "reviewed-source-a"],
    [correctnessFixture[0][1].rel, "reviewed-source-a"],
  ]);
  const sameReviewedSource = (left, right) => sourceRows.get(left) === sourceRows.get(right);
  assert.deepEqual(
    [...nearDuplicateThumbPairs(correctnessFixture[0], {threshold:6, sameReviewedSource})],
    legacyPairs(correctnessFixture[0], {threshold:6, sameReviewedSource}),
    "extracted S24 audit preserves the prior pair results and source exemption",
  );

  for (const shotsPerChapter of [48, 96]) {
    const chapters = shotsPerChapter === 48 ? correctnessFixture : await makeChapters(shotsPerChapter);
    let pairs = 0;
    const rssBefore = process.memoryUsage().rss;
    const started = performance.now();
    for (const thumbs of chapters) {
      for (const pair of nearDuplicateThumbPairs(thumbs, {threshold:6})) pairs += 1;
    }
    const elapsedMs = performance.now() - started;
    const rssAfter = process.memoryUsage().rss;
    console.log(`S24 chapters=12 shotsPerChapter=${shotsPerChapter} pairsCompared=${12 * shotsPerChapter * (shotsPerChapter - 1) / 2} findings=${pairs} elapsedMs=${elapsedMs.toFixed(1)} rssDeltaMiB=${((rssAfter - rssBefore) / 1024 / 1024).toFixed(2)}`);
  }

  const markerInput = [Buffer.from("✘ early failure\npass\n"), Buffer.from("tail\n")];
  const markerStream = new (await import("node:stream")).PassThrough();
  const markerCapture = createStepOutputCapture();
  markerCapture.attach(markerStream);
  for (const chunk of markerInput) markerStream.write(chunk);
  markerStream.end();
  await once(markerStream, "end");
  const markerResult = await markerCapture.finish();
  assert.equal(markerResult.failDigest, "✘ early failure", "failure markers survive streaming");
  assert.equal(markerResult.tail, "✘ early failure\npass\ntail\n", "small output tail remains unchanged");

  for (const megabytes of [50, 200]) {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--capture", String(megabytes)], {shell:false, windowsHide:true, stdio:["ignore", "pipe", "pipe"]});
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", chunk => stdout.push(chunk));
    child.stderr.on("data", chunk => stderr.push(chunk));
    const [code] = await once(child, "close");
    assert.equal(code, 0, `${megabytes} MB isolated capture harness exits cleanly: ${Buffer.concat(stderr).toString("utf8")}`);
    const measurement = JSON.parse(Buffer.concat(stdout).toString("utf8").trim());
    console.log(`S25 childOutputMiB=${measurement.childOutputMiB} retainedBytes=${measurement.retainedBytes} sha256=${measurement.sha256} elapsedMs=${measurement.elapsedMs} rssPeakGrowthMiB=${measurement.rssPeakGrowthMiB} tailBytes=${measurement.tailBytes}`);
  }
  fs.rmSync(TEST_DIR, {recursive:true, force:true});
  if (TEST_ROOT_CREATED && fs.existsSync(TEST_ROOT) && fs.readdirSync(TEST_ROOT).length === 0) fs.rmdirSync(TEST_ROOT);
}

async function hashFile(file) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
