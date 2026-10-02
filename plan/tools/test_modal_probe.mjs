import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildManifest, buildRenderCommand, evaluateProbe, measureSsim, parseArgs, probeChapter, validateConfig } from "./modal_probe.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "modal-probe-fixture-"));
try {
  const channel = path.join(root, "channel");
  const chapter = path.join(channel, "videos", "EPfixture", "chapters", "ch0_intro");
  const cli = path.join(root, "hyperframes.mjs");
  const ffprobe = path.join(root, "ffprobe.exe");
  fs.mkdirSync(chapter, { recursive: true });
  fs.writeFileSync(path.join(chapter, "index.html"), '<main data-start="0" data-duration="2" data-fps="30"><img src="art.svg"></main>');
  fs.writeFileSync(path.join(chapter, "art.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="teal"/></svg>');
  fs.writeFileSync(cli, "// fixture CLI\n");
  fs.writeFileSync(ffprobe, "fixture probe\n");
  const config = { schemaVersion: 1, profile: "munyad123", ssimMinimum: 0.995, maximumCostUsd: 0.5, minimumSpeedup: 1,
    resources: { cpu: 2, memoryGiB: 4 }, maxContainers: 1 };
  const backend = { ceilingUsdPerWorkspaceCycle: 25, billingRates: { coreSecondUsd: 0.0000131, gibSecondUsd: 0.00000222 } };
  const credentials = { profile: "munyad123", workspaceId: "munyad123", tokenId: "fixture-id", tokenSecret: "fixture-secret" };

  assert.deepEqual(parseArgs(["--channel", channel, "--chapter", "ch0_intro", "--dry-run"]), { channel, chapter: "ch0_intro", dryRun: true });
  assert.throws(() => parseArgs(["--channel", channel, "--chapter", "../escape"]), /one chapter directory name/);
  validateConfig(config, backend);
  const dryRun = await probeChapter({ channel, chapter, relativeChapter: "videos/EPfixture/chapters/ch0_intro", chapterId: "ch0_intro",
    config, backend, credentials, dryRun: true, hyperframesCliPath: cli });
  assert.equal(dryRun.status, "dry-run-valid");
  assert.equal(dryRun.credentialsPresent, true);
  assert.equal(dryRun.inputCount, 2);
  assert.deepEqual(dryRun.modalJobSpec.frameRange, [0, 59]);
  assert.ok(dryRun.localCommand.includes("--gpu"));

  const command = buildRenderCommand(chapter, cli);
  assert.ok(command.args.includes("--gpu"));
  const manifest = buildManifest({ chapterId: "ch0_intro", relativeChapter: "videos/EPfixture/chapters/ch0_intro",
    inputFiles: [{ source: "videos/EPfixture/chapters/ch0_intro/index.html", path: "videos/EPfixture/chapters/ch0_intro/index.html" }],
    runId: "probe-fixture", frameCount: 60, durationSeconds: 2, frameRate: 30, workspaceId: credentials.workspaceId });
  assert.deepEqual(manifest.frameRange, [0, 59]);
  assert.equal(manifest.expectedFrameCount, 60);

  const ref = path.join(root, "reference.mp4"), cloud = path.join(root, "modal.mp4"), ffmpeg = path.join(root, "ffmpeg.exe");
  for (const file of [ref, cloud, ffmpeg]) fs.writeFileSync(file, "fixture\n");
  let seenArgs;
  const ssim = measureSsim(ref, cloud, { ffmpegPath: ffmpeg, execute: (_exe, args) => { seenArgs = args; return { status: 0, stdout: "", stderr: "[Parsed_ssim] SSIM All:0.998500" }; } });
  assert.equal(ssim, 0.9985);
  assert.ok(seenArgs.includes("[0:v][1:v]ssim"));

  assert.deepEqual(evaluateProbe({ ssim: 0.998, totalCostEstimateUsd: 0.25, speedup: 2 }, config), {
    passed: true, checks: { ssim: true, cost: true, speedup: true },
  });
  assert.deepEqual(evaluateProbe({ ssim: 0.9, totalCostEstimateUsd: 0.6, speedup: 0.5 }, config), {
    passed: false, checks: { ssim: false, cost: false, speedup: false },
  });
  console.log("test_modal_probe: PASS (fixture dry-run, gpu command, manifest, SSIM filter parsing, pass/fail)");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
