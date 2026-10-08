#!/usr/bin/env node
import crypto from "node:crypto";
import {execFileSync, spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { purgeEpisodeMedia } from "../../build/tools/lib/episode_media_retention.mjs";
import { renderHyperFramesGpu } from "../../build/tools/lib/hyperframes_render_wrapper.mjs";
import { measureRenderedAudio } from "../../build/tools/lib/audio_qa.mjs";
import { AutopilotSupervisor } from "../../build/tools/lib/autopilot_supervisor.mjs";
import { bindPoolFirstCoverageProjection } from "../../build/tools/bind_media_plan_intent.mjs";
import { harvestPoolFirst } from "../../build/tools/lib/media_pool_adapter.mjs";
import { apiTiers, relevantProviders, providerQueryJobs } from "../../build/tools/lib/sourcing_policy.mjs";
import { computeBatchHash } from "../../build/tools/lib/batch_hash.mjs";
import { FLOW_IDS, hashCanonical } from "../../build/tools/lib/media_flow_identity.mjs";
import { createClipUseDecision } from "../../build/tools/lib/clip_use_decision.mjs";
import { assertThirdPartyCreditCoverage } from "../../build/tools/lib/clip_credit_binding.mjs";
import { buildSourcesCreditsSection, writeCreditsDocuments } from "../../build/tools/lib/clip_credits.mjs";
import { renderedSourceCreditCoverageErrors, validateSourceCreditPlacement } from "../../build/tools/lib/source_credit_layout.mjs";
import { computeCurrentEngineTreeHash, computeEngineTreeHash } from "../../build/tools/lib/engine_tree.mjs";
import { publishMediaFlowGate } from "../../build/tools/publish_media_flow_gate.mjs";
import { probeSupervisor } from "../../build/tools/supervisor_probe.mjs";
import { createEvidenceContext } from "../../engine/adapters/evidence_context.mjs";
import { mapInput as mapS10 } from "../../engine/adapters/mappers/S10.mjs";
import { mapInput as mapS11 } from "../../engine/adapters/mappers/S11.mjs";
import { mapInput as mapS12 } from "../../engine/adapters/mappers/S12.mjs";
import { runMediaProviderPreflight } from "../../engine/stages/S08/media-provider-preflight/index.mjs";
import { runMediaPlan } from "../../engine/stages/S09/media-plan/index.mjs";
import { runOwnedLibrary } from "../../engine/stages/S10/owned-library/index.mjs";
import { runOwnedLibraryReview } from "../../engine/stages/S11/owned-library-review/index.mjs";
import { runCandidates } from "../../engine/stages/S12/candidates/index.mjs";
import { runMediaShortlist } from "../../engine/stages/S13/media-shortlist/index.mjs";
import { runReviewArtifacts } from "../../engine/stages/S14/review-artifacts/index.mjs";
import { runMediaReview } from "../../engine/stages/S15/media-review/index.mjs";
import { runApplySelections } from "../../engine/stages/S16/apply-selections/index.mjs";
import { runGeneratedResiduals } from "../../engine/stages/S17/generated-residuals/index.mjs";
import { runMediaCensus } from "../../engine/stages/S18/media-census/index.mjs";
import { runMusic } from "../../engine/stages/S19/music/index.mjs";
import { runSfx } from "../../engine/stages/S20/sfx/index.mjs";
import { runStoryboard } from "../../engine/stages/S21/storyboard-cycles/index.mjs";
import { runBridge } from "../../engine/stages/S22/storyboard-lock-compile-render-input-bridge/index.mjs";
import { runCompositionGeneration } from "../../engine/stages/S23/composition-generation/index.mjs";
import { runSliceAndAudit } from "../../engine/stages/S24/slice-and-audit/index.mjs";
import { runGuardedAssembly } from "../../engine/stages/S25/autonomous-guarded-assembly/index.mjs";
import { ROUTE_TYPES, runSummaryRouting } from "../../engine/stages/S26/run-summary-routing/index.mjs";
import { runSemanticQa } from "../../engine/stages/S27/semantic-and-visual-qa/index.mjs";
import { runDeliveryVerification } from "../../engine/stages/S28/delivery-verification/index.mjs";
import { runDeliveryFinalization } from "../../engine/stages/S29/delivery-finalization/index.mjs";
import { runProjectClose } from "../../engine/stages/S30/project-close/index.mjs";
import { allocationsFromMediaPlan } from "../../engine/stages/shared/media_plan_allocations.mjs";
import { digest } from "../../engine/stages/S08/media-provider-preflight/media_common.mjs";
import { mockFrameReview, mockMediaReview, mockSourceBatch, mockStoryboardAuthor, mockStoryboardReview } from "../../engine/tests/fixtures/pipeline_mock_responses.mjs";
import {auditStageArtifactProducers} from "./stage_artifact_contract.mjs";
import {overlayShadowEngineSources} from "./shadow_engine_overlay.mjs";
import {makeRegisteredYoutubeExcerpt} from "../../build/tools/lib/registered_youtube_excerpt.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MAX_COPY_FILE_BYTES = 25 * 1024 * 1024;
const LARGE_NONMEDIA_STATE_FILES = new Set(["build/episode_cursor.json", "build/gate_manifest.json", "build/runtime/engine_release_adoption.json", "build/intelligence/channel_profile.json"]);
const SHADOW_STABLE_STATE_FILES = ["build/runtime/engine_release_adoption.json", "build/gate_manifest.json", "build/episode_cursor.json", "build/intelligence/channel_profile.json"];
const OMIT_DIRS = new Set([".git", "node_modules", ".tmp", ".codex", ".supervisor-lease", "secrets"]);
const OMIT_FILES = new Set([".env", ".env.local", "credentials.md"]);
const TEXT_STATE_EXTENSIONS = new Set([".json", ".md", ".txt", ".csv", ".tsv", ".log", ".yaml", ".yml", ".xml", ".html", ".css", ".js", ".mjs", ".srt", ".vtt"]);
const STAGE_IDS = Array.from({length: 30}, (_, index) => `S${String(index + 1).padStart(2, "0")}`);
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const sha256File = (file) => {
  const hash = crypto.createHash("sha256"), descriptor = fs.openSync(file, "r"), buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let count;
    while ((count = fs.readSync(descriptor, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, count));
    return hash.digest("hex");
  } finally { fs.closeSync(descriptor); }
};
const localFfmpeg = () => process.env.FFMPEG_PATH || [path.join(ROOT, "node_modules", "ffmpeg-static", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"), path.join(ROOT, "..", "node_modules", "ffmpeg-static", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg")].find(file => fs.existsSync(file)) || "ffmpeg";

function makeSyntheticYoutubeExcerpt({shadowRoot, candidateId, title, channel, sourceVideoId, startSec = 12}) {
  const file = path.join(shadowRoot, "assets", "history", "_review", "media", "shadow-excerpts", "w190-synthetic-muted-excerpt.mp4");
  fs.mkdirSync(path.dirname(file), {recursive: true});
  if (!fs.existsSync(file)) {
    const ffmpeg = localFfmpeg();
    const rendered = spawnSync(ffmpeg, ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x315a6b:s=320x180:r=12:d=9", "-an", "-t", "9", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file], {encoding: "utf8", timeout: 120_000, shell: false});
    if (rendered.status !== 0 || !fs.existsSync(file)) throw new Error(`shadow synthetic YouTube excerpt fixture could not be rendered: ${rendered.stderr || rendered.error?.message || "no ffmpeg diagnostic"}`);
  }
  const contentSha256 = sha256File(file);
  const evidence = makeRegisteredYoutubeExcerpt({
    candidateId,
    sourceUrl: `https://www.youtube.com/watch?v=${sourceVideoId}`,
    sourceVideoId,
    ytDlpMetadata: {id: sourceVideoId, title, channel, uploadDate: "20260701", durationSec: 84, extractor: "youtube"},
    trimmedSegment: {startSec, endSec: startSec + 9, durationSec: 9, method: "yt-dlp --download-sections", mediaSha256: contentSha256},
    faceCheck: {
      thumbnail: {status: "checked", checked: 1, maxFaceAreaFraction: 0, threshold: 0.16, presenterRejected: false},
      clipWindow: {status: "passed", checked: 3, maxFaceAreaFraction: 0, threshold: 0.16},
    },
    credit: {text: `CREDIT: ${channel}`, position: "bottom-left", opacity: 0.63},
    mutedAudio: true,
    sourceAudioRetained: false,
  });
  return {file, contentSha256, evidence};
}

function renderShadowCreditSmoke({shadowRoot, episode, runId}) {
  const markupPath = path.join(shadowRoot, "build", "shadow_render_markup.html");
  const markup = fs.readFileSync(markupPath, "utf8");
  const credits = [...markup.matchAll(/<div id="([^"]+_credit)"[^>]*>(.*?)<\/div>/g)].map(match => ({id: match[1], text: match[2]}));
  if (!credits.length) throw new Error("shadow GPU credit smoke requires at least one registered third-party video credit label");
  const projectDir = path.join(shadowRoot, "build", "shadow-credit-smoke");
  fs.mkdirSync(projectDir, {recursive: true});
  const creditElements = credits.map((row, index) => `<div id="${escapeMarkup(row.id)}" class="credit" data-credit-source-index="${index}">${row.text}</div>`).join("\n");
  const html = `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file: data:; media-src 'self' file: data:; style-src 'self' 'unsafe-inline'; script-src 'self' file: 'unsafe-inline'; connect-src 'none'; font-src 'self' file: data:"><meta name="viewport" content="width=320,height=180"><title>${escapeMarkup(episode)} credit smoke</title><style>html,body{margin:0;width:320px;height:180px;background:#0b1220;color:#f3f4f6;font-family:Arial,sans-serif}#root{position:relative;width:320px;height:180px;overflow:hidden}.clip{position:absolute;inset:0;background:linear-gradient(145deg,#173244,#193027);display:grid;place-items:center}.image{width:100%;height:100%;background:linear-gradient(125deg,#27516b,#68816f 55%,#273c3e)}.credit{position:absolute;left:10%;bottom:9%;max-width:78%;padding:3px 6px;background:rgba(5,10,16,.26);font-size:8px;line-height:1.15;color:#fff;opacity:.63;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}</style></head><body><div id="root" data-composition-id="shadow-credit-smoke" data-start="0" data-width="320" data-height="180" data-duration="1" data-no-timeline><section class="clip" data-start="0" data-duration="1" data-track-index="1"><div class="image"></div>${creditElements}</section></div></body></html>`;
  fs.writeFileSync(path.join(projectDir, "index.html"), `${html}\n`);
  const proofRoot = path.join(path.dirname(shadowRoot), "proof");
  fs.mkdirSync(proofRoot, {recursive: true});
  const outputFile = path.join(proofRoot, "shadow-credit-smoke.mp4");
  fs.mkdirSync(path.dirname(outputFile), {recursive: true});
  const render = renderHyperFramesGpu({root: ROOT, projectDir, outputFile, fps: 5, timeoutMs: 180_000, quality: "draft", networkIsolation: "csp-enforced"});
  const audioInput = path.join(proofRoot, "shadow-mix-source.wav");
  const mixFile = path.join(proofRoot, "shadow-mix.wav");
  const ffmpeg = localFfmpeg();
  const tone = spawnSync(ffmpeg, ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000:duration=2", "-af", "volume=0.25", "-c:a", "pcm_s16le", audioInput], {encoding: "utf8", timeout: 60_000, shell: false});
  if (tone.status !== 0 || !fs.existsSync(audioInput)) throw new Error(`shadow mix source could not be rendered: ${tone.stderr || tone.error?.message || "no ffmpeg diagnostic"}`);
  const mix = spawnSync(ffmpeg, ["-y", "-hide_banner", "-loglevel", "error", "-i", audioInput, "-af", "loudnorm=I=-14:TP=-1:LRA=9:linear=true", "-c:a", "pcm_s16le", mixFile], {encoding: "utf8", timeout: 60_000, shell: false});
  if (mix.status !== 0 || !fs.existsSync(mixFile)) throw new Error(`shadow audio mix could not be rendered: ${mix.stderr || mix.error?.message || "no ffmpeg diagnostic"}`);
  const audioMetrics = measureRenderedAudio(mixFile, {ffmpegPath: ffmpeg});
  return {
    render: {...render, sha256: sha256File(outputFile), outputFile: path.relative(path.dirname(shadowRoot), outputFile).replaceAll("\\", "/"), compositionSha256: sha256File(path.join(projectDir, "index.html")), creditLabels: credits.map(row => row.text), requiredGpuFlag: render.gpu === true},
    mix: {sha256: sha256File(mixFile), bytes: fs.statSync(mixFile).size, outputFile: path.relative(path.dirname(shadowRoot), mixFile).replaceAll("\\", "/"), metrics: audioMetrics, measuredBy: audioMetrics.method, fixtureOnly: true, sfxPresent: false},
  };
}

function readJson(root, relative) {
  return JSON.parse(fs.readFileSync(path.join(root, ...relative.split("/")), "utf8"));
}

export function readCursorProjection(root) {
  const file = path.join(root, "build", "episode_cursor.json"), descriptor = fs.openSync(file, "r"), buffer = Buffer.alloc(1024 * 1024);
  let count;
  try { count = fs.readSync(descriptor, buffer, 0, buffer.length, 0); }
  finally { fs.closeSync(descriptor); }
  const bytes = buffer.subarray(0, count), marker = bytes.indexOf(Buffer.from('"manifest": {'));
  if (marker < 0) {
    if (fs.statSync(file).size > buffer.length) throw new Error("large copied episode cursor has no bounded gate-manifest projection marker");
    return JSON.parse(bytes.toString("utf8"));
  }
  const prefix = bytes.subarray(0, marker).toString("utf8").trimEnd().replace(/,\s*$/, "");
  // Gate integrity records the complete manifest in the cursor projection. The shadow
  // needs the small stage/recovery fields before it, while the exact manifest bytes are
  // separately copied and verified. Avoid parsing hundreds of megabytes of repeated pins.
  return JSON.parse(`${prefix},"manifest":null}}}`);
}

function writeJson(root, relative, value) {
  const target = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`);
  return target;
}

function copyStableGateStateSnapshot(sourceRoot, destinationRoot, attempts = 4) {
  const profilePath = path.join(sourceRoot, "build", "intelligence", "channel_profile.json");
  if (!fs.existsSync(profilePath)) throw new Error("shadow source channel profile is missing");
  const snapshotFiles = SHADOW_STABLE_STATE_FILES.filter(relative => fs.existsSync(path.join(sourceRoot, ...relative.split("/"))));
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const before = snapshotFiles.map(relative => {
      const source = path.join(sourceRoot, ...relative.split("/"));
      return {relative, source, bytes: fs.statSync(source).size, sha256: sha256File(source)};
    });
    for (const row of before) {
      const target = path.join(destinationRoot, ...row.relative.split("/"));
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.copyFileSync(row.source, target);
    }
    const after = before.map(row => ({...row, sourceSha256After: sha256File(row.source), shadowSha256: sha256File(path.join(destinationRoot, ...row.relative.split("/")))}));
    if (after.every(row => row.sha256 === row.sourceSha256After && row.sha256 === row.shadowSha256 && row.bytes === fs.statSync(row.source).size)) {
      return after.map(row => ({path: row.relative, bytes: row.bytes, sha256: row.sha256}));
    }
  }
  throw new Error("adopted gate state changed during each stable shadow snapshot attempt");
}

function resolveFuturePath(target) {
  let ancestor = path.resolve(target);
  const suffix = [];
  while (!fs.existsSync(ancestor)) {
    suffix.unshift(path.basename(ancestor));
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  return path.resolve(fs.realpathSync(ancestor), ...suffix);
}

export function copyProjectTree(sourceRoot, destinationRoot) {
  const stats = { filesCopied: 0, bytesCopied: 0, excludedFiles: 0, excludedBytes: 0, excludedDirectories: 0, reasons: {} };
  const skip = (reason, size = 0) => {
    stats.excludedFiles += 1;
    stats.excludedBytes += size;
    stats.reasons[reason] = (stats.reasons[reason] ?? 0) + 1;
  };
  const walk = (source, destination) => {
    fs.mkdirSync(destination, { recursive: true });
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      const from = path.join(source, entry.name);
      const to = path.join(destination, entry.name);
      if (entry.isSymbolicLink()) { stats.excludedDirectories += 1; continue; }
      if (entry.isDirectory()) {
        if (OMIT_DIRS.has(entry.name.toLowerCase())) { stats.excludedDirectories += 1; continue; }
        walk(from, to);
        continue;
      }
      if (!entry.isFile()) continue;
      const size = fs.statSync(from).size;
      const relativeSourcePath = path.relative(sourceRoot, from).split(path.sep).join("/");
      const lowerName = entry.name.toLowerCase();
      if (OMIT_FILES.has(lowerName) || (lowerName.startsWith(".env.") && lowerName !== ".env.example")) { skip("secret-or-local-config", size); continue; }
      const trustedSourceModule = lowerName === "secret_redaction.mjs" && path.extname(lowerName) === ".mjs";
      if (!trustedSourceModule && /(?:secret|credential|api[-_]?key|access[-_]?token|refresh[-_]?token)/i.test(lowerName)) { skip("secret-named-file", size); continue; }
      if (size > MAX_COPY_FILE_BYTES && !LARGE_NONMEDIA_STATE_FILES.has(relativeSourcePath)) { skip("large-file", size); continue; }
      if (LARGE_NONMEDIA_STATE_FILES.has(relativeSourcePath)) {
        // Large runtime pins and the channel strategy profile are copied together
        // after the tree walk so the shadow sees one stable state/config snapshot.
        continue;
      }
      if (!TEXT_STATE_EXTENSIONS.has(path.extname(lowerName))) { skip("media-or-binary", size); continue; }
      let content;
      try {
        content = fs.readFileSync(from);
        const decoded = new TextDecoder("utf-8", {fatal: true}).decode(content);
        if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(decoded)) throw new Error("binary control byte");
      } catch { skip("media-or-binary", size); continue; }
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, content);
      stats.filesCopied += 1;
      stats.bytesCopied += size;
    }
  };
  walk(sourceRoot, destinationRoot);
  stats.stateSnapshots = copyStableGateStateSnapshot(sourceRoot, destinationRoot);
  for (const row of stats.stateSnapshots) {
    stats.filesCopied += 1;
    stats.bytesCopied += row.bytes;
  }
  return stats;
}

function stageShadowReleaseIdentity(shadowRoot) {
  return {filesCopied: 0, bytesCopied: 0, engineTreeSha256: computeCurrentEngineTreeHash(ROOT).hash,
    mode: "current real stage functions execute in-process; copied adopted gate files remain byte-identical"};
}

function verifyShadowGateStateCopies(shadowRoot, stateSnapshots = []) {
  return stateSnapshots.map(snapshot => {
    const relative = snapshot.path;
    const copy = path.join(shadowRoot, ...relative.split("/"));
    if (!snapshot || !fs.existsSync(copy)) throw new Error(`shadow must preserve required copied state: ${relative} is missing`);
    const shadowSha256 = sha256File(copy);
    if (snapshot.sha256 !== shadowSha256 || snapshot.bytes !== fs.statSync(copy).size) throw new Error(`shadow stable-state copy changed bytes after its snapshot: ${relative}`);
    return {path: relative, bytes: snapshot.bytes, sha256: shadowSha256, byteIdentical: true, sourceSnapshotSha256: snapshot.sha256};
  });
}

function stageShadowRouteConfig(shadowRoot) {
  // The live Titanic Works checkout has adopted the release revision, but its
  // copied channel tree may still predate the engine-owned selector file. Stage
  // that immutable release input in the shadow so the real supervisor can make
  // the same route decision. Keep release markers and protected gate pins as
  // byte-identical copies from the live channel.
  const source = path.join(ROOT, "build", "config", "media_flow_selection.json");
  const destination = path.join(shadowRoot, "build", "config", "media_flow_selection.json");
  if (!fs.existsSync(source)) throw new Error("current release media-flow selector is missing");
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  fs.copyFileSync(source, destination);
  return {path: "build/config/media_flow_selection.json", sha256: sha256File(destination), source: "current release tree", shadowOnly: true};
}

function adoptPoolFirstShadowRoute({shadowRoot, job, episode, engineTreeHash}) {
  const dir = path.join(shadowRoot, ...path.dirname(job.relativePath).split("/"));
  const supervisor = new AutopilotSupervisor({root: shadowRoot, executor: {}, reasoningAdapter: {}, candidateEngineRoot: ROOT, candidateEngineTreeHash: engineTreeHash, getEngineTreeHash: () => engineTreeHash});
  const adopted = supervisor.adoptPoolFirstFlowReleaseRevision({dir, job: job.manifest, release: {engineTreeHash}});
  if (!adopted.ok) throw new Error(`shadow pool-first route revision failed: ${adopted.reason}`);
  if (!adopted.adopted && !adopted.alreadyPoolFirst && !adopted.repeatGuardHit) throw new Error(`shadow episode did not adopt the pool-first route: ${adopted.reason || "route selection was not eligible"}`);
  // Do not regenerate the copied cursor here. Cursor refresh correctly revalidates S04,
  // whose media inputs are intentionally omitted from this non-media shadow copy. That
  // shadow-only omission must not turn a current live S08 TTL refresh into an S04 replay.
  // The runner below recognizes the copied S08 provider-preflight-refresh state, runs the
  // real S08 stage with offline provider fixtures, then begins the requested S09 frontier.
  return {adoption: adopted, cursorRefresh: "deferred-to-requested-S08-TTL-refresh"};
}

function currentHead() {
  const headFile = path.join(ROOT, ".git");
  if (fs.statSync(headFile).isFile()) {
    const content = fs.readFileSync(headFile, "utf8").trim();
    const match = content.match(/^gitdir:\s*(.+)$/i);
    if (!match) throw new Error("Could not resolve worktree git directory");
    const gitDir = path.resolve(ROOT, match[1]);
    const head = fs.readFileSync(path.join(gitDir, "HEAD"), "utf8").trim();
    if (/^[a-f0-9]{40,64}$/i.test(head)) return head.toLowerCase();
    const branch = head.match(/^ref:\s*(.+)$/);
    if (branch) {
      const loose = path.join(gitDir, branch[1]);
      const commonDirLine = fs.readFileSync(path.join(gitDir, "commondir"), "utf8").trim();
      const commonDir = path.resolve(gitDir, commonDirLine);
      const ref = fs.existsSync(loose) ? loose : path.join(commonDir, branch[1]);
      return fs.readFileSync(ref, "utf8").trim().toLowerCase();
    }
  }
  try {
    const head = execFileSync("git", ["rev-parse", "HEAD"], {cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]}).trim();
    if (/^[a-f0-9]{40,64}$/i.test(head)) return head.toLowerCase();
  } catch {}
  throw new Error("Could not resolve exact engine HEAD");
}

function channelSourceRoot(channel) {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(channel)) throw new Error("channel must be a simple channel slug");
  const checkoutParent = path.basename(path.dirname(ROOT)).toLowerCase() === ".worktrees"
    ? path.resolve(ROOT, "../../..")
    : path.resolve(ROOT, "..");
  return path.join(checkoutParent, "channels", channel);
}

function activeJob(root, episode) {
  let reservation = null;
  try { reservation = readJson(root, "production/reservations/" + episode + "/reservation.json"); } catch {}
  const candidates = ["production/jobs", "production/inbox"].flatMap(base => {
    try { return fs.readdirSync(path.join(root, ...base.split("/")), {withFileTypes: true}).filter(entry => entry.isDirectory()).map(entry => `${base}/${entry.name}/job.json`); }
    catch { return []; }
  });
  const matches = [];
  for (const relative of candidates) {
    try {
      const job = readJson(root, relative);
      if (job.jobId && String(job.episode || "").toUpperCase() === episode && job.state?.status !== "completed")
        matches.push({jobId: job.jobId, relativePath: relative, manifest: job});
    } catch {}
  }
  if (reservation?.jobId) {
    const reserved = matches.filter(row => row.jobId === reservation.jobId);
    const active = reserved.filter(row => row.relativePath.startsWith("production/jobs/"));
    if (active.length === 1) return active[0];
    if (active.length > 1) throw new Error(`copied channel has ambiguous active job manifests for reserved job ${reservation.jobId}`);
    const inbox = reserved.filter(row => row.relativePath.startsWith("production/inbox/"));
    if (inbox.length === 1) return inbox[0];
    if (inbox.length > 1) throw new Error(`copied channel has ambiguous inbox manifests for reserved job ${reservation.jobId}`);
    throw new Error(`copied channel has no active job manifest matching reservation ${reservation.jobId}`);
  }
  const active = matches.filter(row => row.relativePath.startsWith("production/jobs/"));
  if (active.length === 1) return active[0];
  if (active.length > 1) throw new Error(`copied channel has ambiguous active job manifests bound to ${episode}`);
  const inbox = matches.filter(row => row.relativePath.startsWith("production/inbox/"));
  if (inbox.length === 1) return inbox[0];
  if (inbox.length > 1) throw new Error(`copied channel has ambiguous inbox job manifests bound to ${episode}`);
  throw new Error(`copied channel has no active job manifest bound to ${episode}`);
}

function activeCopiedEpisode(root) {
  const manifests = ["production/jobs", "production/inbox"].flatMap(relative => {
    try { return fs.readdirSync(path.join(root, ...relative.split("/")), {withFileTypes: true}).filter(entry => entry.isDirectory()).map(entry => path.join(root, ...relative.split("/"), entry.name, "job.json")); }
    catch { return []; }
  }).flatMap(file => {
    try { const job = JSON.parse(fs.readFileSync(file, "utf8")); return job.state?.status !== "completed" && /^EP\d{3,}$/i.test(String(job.episode || "")) ? [String(job.episode).toUpperCase()] : []; }
    catch { return []; }
  });
  const unique = [...new Set(manifests)];
  if (unique.length !== 1) throw new Error(`copied channel must have exactly one active episode; found ${unique.length}`);
  return unique[0];
}

function stageIndex(stage) {
  const index = STAGE_IDS.indexOf(stage);
  if (index < 0) throw new Error("fromStage must be one of S01-S30");
  return index;
}

function readJobInputText(shadowRoot, job, inputName) {
  const relative = job.manifest.inputs?.[inputName];
  if (typeof relative !== "string" || !relative.trim()) return null;
  const jobDir = path.dirname(path.join(shadowRoot, ...job.relativePath.split("/")));
  const target = path.resolve(jobDir, relative);
  const insideJob = path.relative(jobDir, target);
  if (!insideJob || path.isAbsolute(insideJob) || insideJob === ".." || insideJob.startsWith(`..${path.sep}`)) throw new Error(`copied job input path escapes its job directory: ${inputName}`);
  try {
    const value = fs.readFileSync(target, "utf8").replace(/^\uFEFF/, "").replace(/\s+/g, " ").trim();
    return value || null;
  } catch { return null; }
}

function recordMockedSetupStages(report, fromStage, shadowRoot, job, cursor, profile) {
  const start = stageIndex(fromStage);
  if (start > 6) return;
  const transcriptPath = `videos/${report.episode}/build/transcript/audio.json`;
  if (start <= 4 && !fs.existsSync(path.join(shadowRoot, ...transcriptPath.split("/")))) {
    const text = readJobInputText(shadowRoot, job, "script") || readJobInputText(shadowRoot, job, "audio") || "A fixture story follows the evidence through one clear cause and effect.";
    const language = profile.audience?.language || "en-GB";
    writeJson(shadowRoot, transcriptPath, {schemaVersion: 1, episode: report.episode, text, language, segments: [{start: 0, end: 1, text}]});
  }
  const transcript = (() => { try { return readJson(shadowRoot, transcriptPath); } catch { return null; } })();
  const beatsPath = `scripts/${report.episode}/beats.json`;
  if (start <= 5 && !fs.existsSync(path.join(shadowRoot, ...beatsPath.split("/"))) && transcript?.segments?.length) {
    const narration = transcript.segments.map(segment => String(segment.text || "").trim()).filter(Boolean).join(" ") || "A fixture story follows the evidence through one clear cause and effect.";
    writeJson(shadowRoot, beatsPath, {schemaVersion: 1, episode: report.episode, beats: [{id: "fixture-beat", sectionTitle: "The evidence", narration, visualIntent: "Show the evidence behind the explanation", approxDurationSec: 1}]});
    fs.mkdirSync(path.join(shadowRoot, "scripts", report.episode), {recursive: true});
    fs.writeFileSync(path.join(shadowRoot, "scripts", report.episode, "narration.txt"), `${narration}\n`);
  }
  const mediaPlanPath = "build/media_plan.json";
  if (start <= 6 && !fs.existsSync(path.join(shadowRoot, ...mediaPlanPath.split("/")))) {
    const beats = (() => { try { return readJson(shadowRoot, beatsPath).beats; } catch { return []; } })();
    const transcriptEnd = Math.max(0, ...(transcript?.segments ?? []).map(segment => Number(segment.end) || 0));
    const durationSec = Math.max(1, transcriptEnd, ...beats.map(beat => Number(beat.approxDurationSec) || 0));
    let cursorSec = 0;
    const items = beats.map((beat, index) => {
      const share = durationSec / Math.max(1, beats.length);
      const startSec = cursorSec;
      const endSec = index === beats.length - 1 ? durationSec : Math.min(durationSec, startSec + share);
      cursorSec = endSec;
      return {name: `${beat.id}-shot001-shadow`, allocationId: `${beat.id}-primary`, scriptBeatId: beat.id, timelineStartSec: startSec, timelineEndSec: endSec, visualIntent: beat.visualIntent || beat.sectionTitle || "Fixture evidence", evidenceSources: [{id: "offline-shadow-evidence"}]};
    });
    if (items.length) writeJson(shadowRoot, mediaPlanPath, {schemaVersion: 3, episode: report.episode, durationSec, items});
  }
  for (const id of STAGE_IDS.slice(start, 7)) {
    const evidence = id === "S01" ? [job.relativePath, "build/episode_cursor.json"]
      : id === "S05" ? [transcriptPath]
        : id === "S06" ? [beatsPath, `scripts/${report.episode}/narration.txt`]
          : id === "S07" ? [mediaPlanPath] : [];
    const hashes = evidence.map(relative => {
      const file = path.join(shadowRoot, ...relative.split("/"));
      return {path: relative, exists: fs.existsSync(file), sha256: fs.existsSync(file) ? sha256File(file) : null};
    });
    const missing = hashes.filter(item => !item.exists);
    if (missing.length) report.defects.push({stages: [id], classification: "missing-input-evidence", summary: `${id} shadow setup has missing copied evidence: ${missing.map(item => item.path).join(", ")}`});
    report.stageResults.push({id, status: missing.length ? "blocked" : "mocked", evidence: hashes, sourceCursorStage: cursor.stage?.id, providerCalls: 0});
  }
  const modelFixtures = {S05: "offline-transcript-fixture", S06: "offline-script-fixture", S07: "offline-media-plan-fixture"};
  report.mockedResponses.setup = {stages: STAGE_IDS.slice(start, 7), providerCalls: 0, mode: "copied inputs with offline mock outputs", models: Object.fromEntries(Object.entries(modelFixtures).filter(([id]) => stageIndex(id) >= start))};
}

function writeMockCandidatePrerequisites({shadowRoot, channel, runId, episode, mediaPlan, identity, includeShortlist = false}) {
  const sourceMock = mockSourceBatch({kind: `${channel}-shadow`}, mediaPlan.items, identity), candidateRows = {}, shortlistItems = {};
  for (const [index, item] of mediaPlan.items.entries()) {
    if (Object.prototype.hasOwnProperty.call(candidateRows, item.name)) throw new Error(`S12 plan item name is duplicated in the candidate ledger: ${item.name}`);
    const mock = sourceMock.results[index];
    candidateRows[item.name] = {
      allocationId: item.allocationId,
      candidates: [{
        id: mock.candidateId,
        identitySha256: mock.sha256,
        provider: sourceMock.provider,
        providerId: mock.candidateId,
        sourceUrl: `https://example.test/${channel}/${mock.candidateId}`,
        recordUrl: `https://example.test/${channel}/${mock.candidateId}`,
        mediaType: mock.mediaType,
        rights: mock.rights,
        reviewEvidence: {mediaSha256: mock.sha256, artifactSha256: sha256(`candidate-review:${mock.candidateId}`)},
        localPreview: `assets/history/_review/strips/${mock.candidateId}.jpg`,
      }],
    };
    shortlistItems[item.name] = [mock.candidateId];
  }
  const candidateLedger = {schemaVersion: 2, episode, producerRunId: `${runId}-source-mock`, batchHash: sha256(JSON.stringify(candidateRows)), items: candidateRows};
  writeJson(shadowRoot, "assets/history/_review/candidates.json", candidateLedger);
  if (includeShortlist) writeJson(shadowRoot, "assets/history/_review/shortlist.json", {schemaVersion: 1, episode, batchHash: sha256(JSON.stringify(shortlistItems)), items: shortlistItems});
  return sourceMock;
}

async function harvestPoolFirstShadowCandidates({shadowRoot, episode, mediaPlan, plan, identity, ownedInventory}) {
  const registry = readJson(shadowRoot, "build/config/provider_registry.json");
  const apiTierSet = apiTiers(shadowRoot);
  const stubProviderIds = new Set(["youtube", "nara", "loc", "commons-agency", "internet-archive", "pexels", "pixabay", "nasa-3d", "polyhaven", "smithsonian"]);
  const primaryMediaByAllocation = new Map(mediaPlan.items.map(item => [item.allocationId, item.mediaType]));
  const entityOrdinalById = new Map(mediaPlan.coverageEntities.map((entity, index) => [entity.entityId, index]));
  const priorCwd = process.cwd();
  const priorShadowTrace = process.env.W190_SHADOW_TRACE;
  let providerCalls = 0, youtubeCandidates = 0, unknownRightsCandidates = 0, syntheticMediaBytes = 0;
  let activeSearches = 0, completedSearches = 0, sealedSliceReviews = 0, reviewsDuringSourcing = 0;
  const youtubeExcerptPaths = new Map();
  let result;
  try {
    process.env.W190_SHADOW_TRACE = "1";
    process.chdir(shadowRoot);
    result = await harvestPoolFirst({
      plan: mediaPlan,
      providersFor: ({entity, mediaType, slots}) => {
        const byId = new Map();
        for (const slot of slots) for (const provider of relevantProviders(slot, registry)) {
          if (provider.id === "youtube" && primaryMediaByAllocation.get(slot.allocationId) !== "video") continue;
          if (stubProviderIds.has(provider.id) && (provider.capabilities || []).includes(mediaType)) byId.set(provider.id, provider);
        }
        const available = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
        const ordinal = entityOrdinalById.get(entity.entityId) || 0;
        const choose = ids => {
          const matches = ids.map(id => byId.get(id)).filter(Boolean).sort((a, b) => a.id.localeCompare(b.id));
          return matches.length ? matches[ordinal % matches.length] : null;
        };
        const selected = new Map();
        if (mediaType === "video") {
          if (byId.has("youtube")) selected.set("youtube", byId.get("youtube"));
          const archive = choose(["nara", "loc", "internet-archive"]);
          const stock = choose(["pexels", "pixabay"]);
          if (archive) selected.set(archive.id, archive);
          if (stock) selected.set(stock.id, stock);
        } else if (mediaType === "image") {
          const archive = choose(["nara", "loc", "internet-archive"]);
          const stock = choose(["pexels", "pixabay"]);
          if (archive) selected.set(archive.id, archive);
          if (stock) selected.set(stock.id, stock);
        } else if (mediaType === "map") {
          const archive = choose(["nara", "loc", "internet-archive"]);
          if (archive) selected.set(archive.id, archive);
        } else if (mediaType === "document") {
          for (const id of ["nara", "loc", "commons-agency"]) if (byId.has(id)) selected.set(id, byId.get(id));
        } else if (mediaType === "model3d") {
          const model = choose(["nasa-3d", "polyhaven", "smithsonian"]);
          if (model) selected.set(model.id, model);
        }
        if (!selected.size && available.length) selected.set(available[0].id, available[0]);
        return [...selected.values()].sort((a, b) => a.id.localeCompare(b.id));
      },
      queryJobsForSlot: (provider, slot, pass) => providerQueryJobs(provider, slot, [pass], {
        includeGenericStockVideo: slot.visualRole === "narrative-broll" && slot.mediaType === "video",
      }).slice(0, 1),
      isApiSlot: item => apiTierSet.has(item.tier) && ["image", "video", "document"].includes(item.mediaType),
      search: async job => {
        providerCalls += 1;
        if (providerCalls % 250 === 0) process.stdout.write(`[w190-shadow] S12 dispatched ${providerCalls} stubbed provider requests\n`);
        activeSearches += 1;
        try {
        await new Promise(resolve => setTimeout(resolve, 2));
        const isYoutube = job.providerId === "youtube";
        const isArchive = ["nara", "loc", "commons-agency", "wikimedia", "internet-archive"].includes(job.providerId);
        const mediaType = job.mediaType;
        const requestId = `${job.providerId}:${job.entityId}:${job.searchMediaType}:${job.passId}`;
        if (job.passId !== "1" || isYoutube && mediaType !== "video") return {candidates: [], totalAvailable: 0, responseShape: "offline-provider-no-result.v1", next: null};
        const unknownRights = isYoutube || job.providerId === "internet-archive";
        const creator = isYoutube ? "RMS Titanic Historical Archive" : isArchive ? "Synthetic Public Archive" : `${job.providerId} fixture creator`;
        const evidenceSource = job.searchMediaType === "document" && job.sourceSlot?.visualRole === "evidence" ? job.sourceSlot.evidenceSources?.[0] : null;
        const candidates = [0, 1].map(index => {
          const id = `${job.providerId}:${job.entityId}:${job.searchMediaType}:${job.passId}:${job.queryHash.slice(0, 10)}:${index}`;
          const title = evidenceSource
            ? `${evidenceSource.name || evidenceSource.publisher || "Official source"} document preview ${index + 1}`
            : `${isYoutube ? "Titanic subject footage" : isArchive ? "Archive record" : mediaType === "model3d" ? "Historical 3D treatment" : mediaType === "video" ? "Licensed stock footage" : "Historical still"} for ${isYoutube ? job.sourceSlot.visualIntent || job.query : job.entityId} ${index + 1}`;
          const sourceVideoId = isYoutube ? sha256(id).slice(0, 11) : null;
          const sourceUrl = isYoutube ? `https://www.youtube.com/watch?v=${sourceVideoId}` : `https://fixture.invalid/${encodeURIComponent(job.providerId)}/${encodeURIComponent(id)}`;
          const candidate = {
            id,
            provider: job.providerId,
            providerId: isYoutube ? sourceVideoId : `${job.entityId}-${job.searchMediaType}-${job.passId}-${index + 1}`,
            title,
            description: evidenceSource
              ? `Synthetic offline archival preview fixture for the sourced claim: ${evidenceSource.claimText || job.sourceSlot.visualIntent || job.entityId}. Source context: ${evidenceSource.url || evidenceSource.name || evidenceSource.id}. No live provider bytes are used.`
              : `Synthetic offline subject-literal record for ${job.entityId}; media bytes are generated locally for this isolated shadow.`,
            mediaType,
            sourceUrl,
            recordUrl: isYoutube ? `https://www.youtube.com/shorts/${sourceVideoId}` : sourceUrl,
            previewUrl: `https://fixture.invalid/previews/${encodeURIComponent(id)}.jpg`,
            downloadUrl: sourceUrl,
            creator,
            date: "nineteen thirty eight",
            width: 1920,
            height: 1080,
            duration: mediaType === "video" ? isYoutube ? 84 : 18 : null,
            rawRights: isYoutube ? "rights require clip-specific editorial review; no reuse license asserted" : unknownRights ? "rights basis unavailable or unverified" : isArchive ? "public-domain fixture record" : "CC BY 4.0 fixture record",
            license: isYoutube || unknownRights ? "unknown" : isArchive ? "public-domain" : "cc-by",
            rightsStatus: isYoutube ? "review-required" : unknownRights ? "unknown" : "licensed",
            rights: {useScope: isYoutube ? "review-required" : unknownRights ? "unverified" : "editorial", territory: "world", basis: isYoutube ? "fair-use-assessed-pending" : unknownRights ? "unverified" : isArchive ? "public-domain" : "cc-by", fixtureOnly: true},
            attribution: creator,
          };
          if (isYoutube) {
            youtubeCandidates += 1;
            candidate.providerMetadata = {
              ytDlpMetadata: {id: sourceVideoId, title, channel: creator, uploadDate: "20260701", durationSec: 84},
              thumbnailFaceCheck: {status: "checked", checked: 1, maxFaceAreaFraction: 0, threshold: 0.16, presenterRejected: false},
            };
          }
          return candidate;
        });
        if (unknownRights) unknownRightsCandidates += 1;
        return {candidates, totalAvailable: candidates.length, responseShape: "offline-metadata-provider-stub.v1", next: null};
        } finally { activeSearches -= 1; completedSearches += 1; }
      },
      hashCandidateContent: async candidate => {
        if (candidate.provider !== "youtube") return sha256(`offline-${candidate.provider}-shadow-content:${candidate.id}`);
        const windowIndex = Number(candidate.id.split(":").at(-1)) || 0;
        const synthetic = makeSyntheticYoutubeExcerpt({shadowRoot, candidateId: candidate.id, title: candidate.title, channel: candidate.creator, sourceVideoId: candidate.providerId, startSec: 12 + windowIndex * 9});
        youtubeExcerptPaths.set(candidate.id, synthetic.file);
        syntheticMediaBytes += fs.statSync(synthetic.file).size;
        return {contentSha256: synthetic.contentSha256, youtubeExcerptEvidence: synthetic.evidence};
      },
      onSliceSealed: async seal => {
        sealedSliceReviews += 1;
        if (sealedSliceReviews % 100 === 0) process.stdout.write(`[w190-shadow] S12 reviewed ${sealedSliceReviews} sealed slices\n`);
        const candidates = [...seal.candidates].sort((a, b) => a.id.localeCompare(b.id));
        const passingCandidates = [];
        const reviewedByAllocation = new Map();
        const outstandingAllocations = new Set(candidates.flatMap(candidate => (candidate.allocationAliases || []).map(alias => alias.allocationId)));
        for (const candidate of candidates) {
          if (outstandingAllocations.size === 0) break;
          if (["unknown", "unverified", "unreachable", "rights-blocked", "stale", "expired", "withdrawn"].includes(String(candidate.rightsStatus || "").toLowerCase())) continue;
          let inlineBytes = null;
          if (candidate.provider === "youtube") {
            const excerptFile = youtubeExcerptPaths.get(candidate.id);
            if (!excerptFile || !fs.existsSync(excerptFile)) continue;
            inlineBytes = fs.readFileSync(excerptFile);
            if (sha256(inlineBytes) !== candidate.youtubeExcerptEvidence?.trimmedSegment?.mediaSha256 || candidate.youtubeExcerptEvidence?.mutedAudio !== true) throw new Error(`offline Gemini inline review fixture failed W186 byte/mute checks for ${candidate.id}`);
          }
          const reviewedContentSha256 = inlineBytes ? sha256(inlineBytes) : candidate.contentSha256;
          for (const alias of candidate.allocationAliases || []) {
            if (!outstandingAllocations.has(alias.allocationId)) continue;
            const rows = reviewedByAllocation.get(alias.allocationId) || [];
            if (rows.length >= 2 || rows.some(row => row.candidateId === candidate.id)) continue;
            rows.push(candidate);
            reviewedByAllocation.set(alias.allocationId, rows);
            passingCandidates.push({allocationId: alias.allocationId, candidateId: candidate.id, passing: true, reviewedContentSha256, reviewDecisionSha256: hashCanonical({schemaVersion: "shadow-gemini-inline-review.v1", sealSha256: seal.sealSha256, allocationId: alias.allocationId, candidateId: candidate.id, reviewedContentSha256})});
            if (rows.length >= 2) outstandingAllocations.delete(alias.allocationId);
          }
        }
        if (activeSearches > 0) reviewsDuringSourcing += 1;
        return {reviewer: "offline-gemini-video-review-fixture", passingCandidates};
      },
      maxResults: 4,
      concurrency: 24,
      defaultProviderConcurrency: 8,
      producerAgent: "w190-shadow-provider-stubs",
      producerRunId: `w190-${episode}-pool-first-shadow`,
      planPath: "build/media_plan.json",
      planContentSha256: sha256File(path.join(shadowRoot, "build/media_plan.json")),
    });
  } finally {
    process.chdir(priorCwd);
    if (priorShadowTrace === undefined) delete process.env.W190_SHADOW_TRACE;
    else process.env.W190_SHADOW_TRACE = priorShadowTrace;
  }
  process.stdout.write(`[w190-shadow] S12 harvest returned status=${result.status} earlyStopped=${result.earlyStoppedJobs ?? 0}\n`);
  if (result.status !== "succeeded" || !result.batch?.poolBatchComplete) throw new Error(`shadow S12 pool harvest did not complete: ${result.status}`);
  const batch = result.batch;
  batch.batchHash = computeBatchHash(batch);
  const poolCandidatesById = new Map(Object.values(batch.items).flatMap(item => item.candidates || []).map(candidate => [candidate.id, candidate]));
  process.stdout.write(`[w190-shadow] S12 batch identity computed candidates=${poolCandidatesById.size}\n`);
  writeJson(shadowRoot, "assets/history/_review/candidates.json", batch);
  process.stdout.write("[w190-shadow] S12 candidates.json published in shadow\n");
  const unavailableProviderIds = batch.providerPassMatrix.filter(row => row.returnedCount === 0).map(row => row.providerId);
  return {
    stageBatch: batch,
    providerCalls,
    streaming: {sealedSlicesReviewed: sealedSliceReviews, reviewsDuringSourcing, searchRequests: completedSearches, earlyStoppedJobs: result.earlyStoppedJobs, postPublicationIdleMs: 0},
    candidateCount: poolCandidatesById.size,
    poolCandidatesById: Object.fromEntries(poolCandidatesById),
    youtubeCandidates,
    unknownRightsCandidates,
    youtubeExcerptPaths: Object.fromEntries(youtubeExcerptPaths),
    syntheticMediaBytes,
    unavailableProviderIds: [...new Set(unavailableProviderIds)].sort(),
    poolIndexInput: {libraryIndexSha256: ownedInventory?.inventory?.metadataLibraryIndexSha256 || ownedInventory?.inventory?.metadataLibrarySha256},
  };
}

function requireSucceeded(stageId, output) {
  if (!output || output.stageId !== stageId || output.status !== "succeeded") {
    const detail = [output?.reason, output?.classification, ...(output?.errors ?? [])].filter(Boolean).join("; ") || JSON.stringify(output);
    throw new Error(`${stageId} failed: ${detail}`);
  }
  return output;
}

function sceneDrafts(beats, sourcePlan, allocations) {
  const beatById = new Map((beats.beats ?? []).map((beat) => [beat.id, beat]));
  const allocationsByBeat = new Map();
  for (const allocation of allocations) {
    const beatId = allocation.scriptBeatId;
    if (!beatId) continue;
    const group = allocationsByBeat.get(beatId) ?? [];
    group.push(allocation);
    allocationsByBeat.set(beatId, group);
  }
  return [...allocationsByBeat.entries()].map(([beatId, group]) => {
    const beat = beatById.get(beatId);
    const sourceRows = sourcePlan.items.filter((item) => item.scriptBeatId === beatId);
    const intents = [...new Set(sourceRows.map((item) => item.visualIntent).filter(Boolean))];
    return {
      sceneId: beatId,
      startMs: Math.min(...group.map((item) => item.startMs)),
      endMs: Math.max(...group.map((item) => item.endMs)),
      allocationIds: group.map((item) => item.id),
      title: beat?.sectionTitle ?? beatId,
      visualIntent: intents.join(" ") || beat?.visualIntent || beatId,
      text: beat?.narration ?? "",
    };
  }).sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.sceneId.localeCompare(b.sceneId));
}

function stageSummary(id, output, extra = {}) {
  return { id, status: output.status, outputHash: output.outputHash ?? output.planHash ?? output.batchHash ?? output.shortlistHash ?? output.artifactManifestHash ?? output.selectionHash ?? output.manifestHash ?? output.censusHash ?? output.musicManifestHash ?? output.sfxManifestHash ?? output.storyboardHash ?? output.renderInputHash ?? output.renderPlanHash ?? output.auditPassHash ?? output.runSummaryHash ?? output.routeHash ?? output.semanticQaHash ?? output.deliveryVerificationHash ?? output.deliveryCompleteHash ?? output.projectCloseHash ?? null, ...extra };
}

function candidateIndexForShortlist(shortlistResult, candidateId) {
  return (shortlistResult?.poolIndex?.slices || []).flatMap(slice => slice.items || []).find(row => row.candidateId === candidateId) || null;
}

function materializeShadowPoolReviewArtifact({shadowRoot, candidateId, mediaType, sourcePath = null}) {
  const target = path.join(shadowRoot, "assets", "history", "_review", "strips", `${sha256(candidateId).slice(0, 24)}.jpg`);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  const ffmpeg = localFfmpeg();
  const sourceArgs = mediaType === "video" && sourcePath && fs.existsSync(sourcePath)
    ? ["-ss", "0", "-i", sourcePath]
    : ["-f", "lavfi", "-i", `color=c=0x${sha256(candidateId).slice(0, 6)}:s=320x180:r=1:d=1`];
  const filter = mediaType === "video" && sourcePath && fs.existsSync(sourcePath)
    ? "fps=1,scale=160:90,tile=3x2:padding=3:margin=3"
    : "scale=320:180";
  const rendered = spawnSync(ffmpeg, ["-y", "-hide_banner", "-loglevel", "error", ...sourceArgs, "-vf", filter, "-frames:v", "1", "-q:v", "3", target], {encoding: "utf8", timeout: 60_000, shell: false});
  if (rendered.status !== 0 || !fs.existsSync(target)) throw new Error(`shadow S14 review artifact could not be materialized for ${candidateId}: ${rendered.stderr || rendered.error?.message || "no ffmpeg diagnostic"}`);
  return {path: target, sha256: sha256File(target), bytes: fs.statSync(target).size};
}

function writeShadowCreditProof({shadowRoot, episode, selections}) {
  const records = (selections || []).map(row => row.clipUseDecision).filter(Boolean);
  const placements = records.map(record => ({
    id: record.id,
    thirdParty: true,
    decision: record,
    creditText: record.credit.text,
    creditOverlay: {text: record.credit.text, position: record.credit.position, visible: true, requiredForEntireClip: true},
    muted: record.mediaType === "video" ? true : undefined,
  }));
  const coverage = assertThirdPartyCreditCoverage(placements);
  if (!coverage.ok) throw new Error(`shadow source-credit coverage failed: ${coverage.errors.join("; ")}`);
  const videoRows = records.filter(row => row.mediaType === "video").map(row => ({
    id: row.id,
    creditFor: row.id,
    creditRequired: true,
    start: row.used.startSec,
    dur: row.used.endSec - row.used.startSec,
    muted: row.sourceAudioRetained === false,
    sourceAudioPolicy: row.sourceAudioRetained === false ? "stripped" : "retained",
  }));
  const creditRows = records.filter(row => row.mediaType === "video").map(row => ({
    id: `${row.id}_credit`,
    creditFor: row.id,
    sourceCredit: true,
    layoutRole: "source-credit",
    creditPosition: "bottom-left",
    start: row.used.startSec,
    dur: row.used.endSec - row.used.startSec,
    text: row.credit.text,
    l: 192,
    t: 887,
    w: 360,
    h: 29,
  }));
  const layoutErrors = [
    ...creditRows.flatMap(row => validateSourceCreditPlacement(row)),
    ...renderedSourceCreditCoverageErrors(videoRows, creditRows),
  ];
  if (layoutErrors.length) throw new Error(`shadow rendered credit layout failed: ${layoutErrors.join("; ")}`);
  const markup = [
    '<div class="shadow-render" data-credit-audio-policy="stripped">',
    ...records.filter(row => row.mediaType === "video").map(row => `<div id="${row.id}_credit" data-layout-role="source-credit" data-credit-for="${row.id}" data-position="bottom-left" data-required-for-entire-clip="true" data-credit-audio-policy="stripped" style="position:absolute;left:10%;bottom:9%;font-size:19px;opacity:0.63;background:none">${escapeMarkup(row.credit.text)}</div>`),
    "</div>",
  ].join("\n");
  const markupPath = path.join(shadowRoot, "build", "shadow_render_markup.html");
  fs.mkdirSync(path.dirname(markupPath), {recursive: true});
  fs.writeFileSync(markupPath, `${markup}\n`);
  const sourceSection = buildSourcesCreditsSection(records);
  const descriptionPath = path.join(shadowRoot, "videos", episode, "delivery", "metadata_description.md");
  fs.mkdirSync(path.dirname(descriptionPath), {recursive: true});
  fs.writeFileSync(descriptionPath, `# Metadata description\n${sourceSection}`);
  const credits = writeCreditsDocuments({root: shadowRoot, episode, records});
  return {
    thirdPartyVideoCount: records.filter(row => row.mediaType === "video").length,
    sourceSectionPresent: fs.readFileSync(descriptionPath, "utf8").includes("## Sources & credits"),
    lowerLeftOverlayCount: creditRows.length,
    sourceAudioStripped: videoRows.every(row => row.muted && row.sourceAudioPolicy === "stripped"),
    renderMarkupPath: path.relative(shadowRoot, markupPath).replaceAll("\\", "/"),
    renderMarkupSha256: sha256File(markupPath),
    metadataDescriptionPath: path.relative(shadowRoot, descriptionPath).replaceAll("\\", "/"),
    metadataDescriptionSha256: sha256File(descriptionPath),
    creditsMarkdown: path.relative(shadowRoot, credits.markdown).replaceAll("\\", "/"),
    creditsDocx: path.relative(shadowRoot, credits.docx).replaceAll("\\", "/"),
    creditsMarkdownSha256: sha256File(credits.markdown),
    creditsDocxSha256: sha256File(credits.docx),
  };
}

function escapeMarkup(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export async function shadowRun({ channel, fromStage, sourceRoot = channelSourceRoot(channel), outputRoot = path.join(ROOT, ".tmp", "shadow") }) {
  if (typeof channel !== "string" || !/^[a-z0-9][a-z0-9_-]*$/i.test(channel)) throw new Error("channel must be a simple channel slug");
  const requestedStageIndex = stageIndex(fromStage);
  const startedAt = new Date().toISOString();
  const runId = `${channel}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const runRoot = path.join(outputRoot, runId);
  const shadowRoot = path.join(runRoot, "channel");
  const report = { schemaVersion: 1, runId, channel, fromStage, status: "running", startedAt, sourceRoot, shadowRoot, stageResults: [], routingChecks: [], supervisorProbeBoundaries: [], mockedResponses: {}, defects: [], limitations: ["S25 assembly and S27 frame observations remain shadow fixtures; the GPU output is a one-second smoke render, not a delivery master."] };
  const originalCwd = process.cwd();
  const originalShadowEngineRoot = process.env.W190_SHADOW_ENGINE_ROOT;
  const originalShadowMediaFlowConfig = process.env.W190_SHADOW_MEDIA_FLOW_CONFIG;
  let activeStage = null;
  let outputSafe = false;
  let probeJob = null, candidateEngineTreeHash = null;
  const runStage = (id, callback, extra) => {
    activeStage = id;
    const output = requireSucceeded(id, callback());
    report.stageResults.push(stageSummary(id, output, extra));
    if (probeJob && candidateEngineTreeHash) {
      const probe = probeSupervisor({channelRoot: shadowRoot, candidateEngineRoot: ROOT, candidateEngineTreeHash});
      const row = probe.rows.find(item => item.jobId === probeJob.jobId);
      report.supervisorProbeBoundaries.push({afterStage: id, claimable: row?.claimable ?? null, jobStatus: row?.status ?? null, lastProgressStage: row?.stage ?? null});
    }
    return output;
  };
  const persistReport = () => {
    report.finishedAt = new Date().toISOString();
    report.activeStage = activeStage;
    if (!outputSafe) { report.reportPath = null; return; }
    report.reportPath = path.join(runRoot, "report.json");
    fs.writeFileSync(report.reportPath, `${JSON.stringify(report, null, 2)}\n`);
  };

  try {
    if (!fs.statSync(sourceRoot).isDirectory()) throw new Error(`Channel source does not exist: ${sourceRoot}`);
    const sourceAbsolute = fs.realpathSync(sourceRoot), runAbsolute = resolveFuturePath(runRoot);
    const outputRelativeToSource = path.relative(sourceAbsolute, runAbsolute);
    if (!outputRelativeToSource || (!path.isAbsolute(outputRelativeToSource) && outputRelativeToSource !== ".." && !outputRelativeToSource.startsWith(`..${path.sep}`))) throw new Error("shadow output must be outside the source channel tree");
    fs.mkdirSync(runRoot, { recursive: true });
    outputSafe = true;
    report.copy = copyProjectTree(sourceRoot, shadowRoot);
    report.engineOverlay = overlayShadowEngineSources({engineRoot: ROOT, shadowRoot});
    const strategySource = path.join(ROOT, "build/config/domain_strategies.json");
    const strategyTarget = path.join(shadowRoot, "build/config/domain_strategies.json");
    const strategySourceHash = sha256File(strategySource);
    fs.mkdirSync(path.dirname(strategyTarget), {recursive: true});
    fs.copyFileSync(strategySource, strategyTarget);
    if (!strategyTarget.startsWith(`${path.resolve(shadowRoot)}${path.sep}`) || sha256File(strategyTarget) !== strategySourceHash || sha256File(strategySource) !== strategySourceHash)
      throw new Error("shadow run domain strategy config copy failed identity or containment validation");
    report.domainStrategiesCopy = {path: "build/config/domain_strategies.json", sha256: strategySourceHash, sourceUnchanged: true};
    report.gateStateCopies = verifyShadowGateStateCopies(shadowRoot, report.copy.stateSnapshots);
    report.copy.missingGateStateFiles = SHADOW_STABLE_STATE_FILES.filter(relative => !report.copy.stateSnapshots.some(row => row.path === relative));
    const requiresPoolFirstRevision = fromStage === "S09" && channel === "titanic-works";
    const copiedMediaPlan = (() => { try { return JSON.parse(fs.readFileSync(path.join(shadowRoot, "build", "media_plan.json"), "utf8")); } catch { return null; } })();
    const refreshPoolFirstGateForContinuation = channel === "titanic-works" && requestedStageIndex >= 9 && copiedMediaPlan?.flowId === FLOW_IDS.POOL_FIRST;
    const refreshPoolFirstGateInShadow = requiresPoolFirstRevision || refreshPoolFirstGateForContinuation;
    if (refreshPoolFirstGateInShadow) {
      if (requiresPoolFirstRevision) {
      report.shadowRouteConfig = stageShadowRouteConfig(shadowRoot);
      report.engineOverlay = stageShadowReleaseIdentity(shadowRoot);
      }
      candidateEngineTreeHash = computeCurrentEngineTreeHash(ROOT).hash;
      const sourceFlowConfig = path.join(ROOT, "build", "config", "media_flow.json");
      const sourceFlowConfigSha256 = sha256File(sourceFlowConfig);
      const shadowGateRoot = path.join(shadowRoot, "build", "runtime", "maintenance", "w190-shadow-w103");
      const shadowGateConfig = path.join(shadowGateRoot, "build", "config", "media_flow.json");
      fs.mkdirSync(path.dirname(shadowGateConfig), {recursive: true});
      fs.copyFileSync(sourceFlowConfig, shadowGateConfig);
      const shadowGateRefresh = publishMediaFlowGate({root: ROOT, outputRoot: shadowGateRoot});
      if (sha256File(sourceFlowConfig) !== sourceFlowConfigSha256) throw new Error("shadow W103 proof generation modified the source engine gate");
      const shadowGate = readJson(shadowRoot, "build/runtime/maintenance/w190-shadow-w103/build/config/media_flow.json").poolFirst?.cutoverGate;
      if (shadowGate?.status !== "passed" || shadowGate?.evidenceBundle?.engineTreeSha256 !== candidateEngineTreeHash || shadowGate?.canonicalS10S16Gate?.engineTreeSha256 !== candidateEngineTreeHash)
        throw new Error("shadow W103 publisher did not bind the copied route gate to the exact release engine tree");
      report.shadowW103Refresh = {...shadowGateRefresh, target: "shadow runtime sidecar only", sourceGateSha256Unchanged: sourceFlowConfigSha256,
        adoptedGateManifestUnchanged: report.gateStateCopies.find(row => row.path === "build/gate_manifest.json")?.byteIdentical === true};
      process.env.W190_SHADOW_ENGINE_ROOT = ROOT;
      if (requiresPoolFirstRevision) {
        process.env.W190_SHADOW_MEDIA_FLOW_CONFIG = shadowGateConfig;
        let routeJob = activeJob(shadowRoot, activeCopiedEpisode(shadowRoot));
        const routeRevision = adoptPoolFirstShadowRoute({shadowRoot, job: routeJob, episode: routeJob.manifest.episode, engineTreeHash: candidateEngineTreeHash});
        routeJob = activeJob(shadowRoot, routeJob.manifest.episode);
        probeJob = routeJob.manifest;
        report.poolFirstReleaseAdoption = {kind: routeRevision.adoption.record?.kind || (routeRevision.adoption.repeatGuardHit ? "repeat-guard" : "already-pool-first"), adopted: routeRevision.adoption.adopted === true, repeatGuardHit: routeRevision.adoption.repeatGuardHit === true, invalidatedStages: routeRevision.adoption.record?.invalidatedStages || []};
      }
    }
    process.chdir(shadowRoot);
    process.env.W190_SHADOW_ENGINE_ROOT = ROOT;
    if (refreshPoolFirstGateInShadow) process.env.W190_SHADOW_MEDIA_FLOW_CONFIG = path.join(shadowRoot, "build", "runtime", "maintenance", "w190-shadow-w103", "build", "config", "media_flow.json");
    else delete process.env.W190_SHADOW_MEDIA_FLOW_CONFIG;
    const cursor = readCursorProjection(shadowRoot);
    const episode = String(cursor.episode || "").toUpperCase();
    if (!/^EP\d{3,}$/i.test(episode)) throw new Error("copied channel cursor has no canonical active episode");
    report.fixtureDependencyAudit = auditStageArtifactProducers({
      map: readJson(ROOT, "production/EXECUTION_MAP.json"),
      root: shadowRoot,
      episode,
      fromStage: Number(String(fromStage).slice(1)) >= 10 ? fromStage : "S10",
      throughStage: "S30",
    });
    if (!report.fixtureDependencyAudit.ok) report.defects.push(...report.fixtureDependencyAudit.unproducedConsumers.map(row => ({stage: row.stageId, path: row.path, class: row.class, summary: "A consumed file has no earlier declared stage producer or project-input declaration."})));
    if (!report.fixtureDependencyAudit.ok) throw new Error(`fixture dependency audit found ${report.fixtureDependencyAudit.unproducedConsumers.length} undeclared or fixture-only stage input(s)`);
    const shadowTtlRefresh = requiresPoolFirstRevision && fromStage === "S09"
      && cursor.stage?.id === "S08"
      && cursor.stage?.status === "COMPLETED_STALE"
      && cursor.recovery?.firstRequired?.id === "S08"
      && cursor.phaseStep?.stage?.staleCause === "provider-preflight-refresh"
      && cursor.phaseStep?.stage?.validator?.causeCode === "provider-preflight-refresh"
      && cursor.phaseStep?.stage?.validator?.failures?.join(",") === "ttl"
      && cursor.recovery?.lastValidCompleted?.id === "S07"
      && cursor.recovery?.engineGateReady === true;
    if (cursor.stage?.id !== fromStage && !shadowTtlRefresh) throw new Error(`Copied channel cursor is ${cursor.stage?.id ?? "unknown"}; requested ${fromStage}.`);
    const previousStage = requestedStageIndex === 0 ? null : STAGE_IDS[requestedStageIndex - 1];
    const lastValidCompleted = cursor.recovery?.lastValidCompleted?.id ?? null;
    if (lastValidCompleted !== previousStage && !(shadowTtlRefresh && previousStage === "S08")) throw new Error(`Copied channel does not bind ${previousStage ?? "no prior stage"} as the last valid completed stage.`);
    const job = activeJob(shadowRoot, episode);
    if (!probeJob) {
      probeJob = job.manifest;
      candidateEngineTreeHash = computeEngineTreeHash(ROOT).hash;
    }
    const profile = (() => { try { return readJson(shadowRoot, "build/intelligence/channel_profile.json"); } catch { return {}; } })();
    report.episode = episode;
    report.startingState = {jobId: job.jobId, jobPath: job.relativePath, jobStatus: job.manifest.state?.status || null, stage: fromStage, cursorGeneratedAt: cursor.generatedAt, lastValidCompleted: shadowTtlRefresh ? "S08 (refreshed below from stale TTL state)" : lastValidCompleted};
    report.sourceCursor = { generatedAt: cursor.generatedAt, stage: cursor.stage, lastValidCompleted: cursor.recovery?.lastValidCompleted || null };
    if (shadowTtlRefresh) report.timeProofPreflight = {sourceState: "S08 COMPLETED_STALE", causeCode: "provider-preflight-refresh", failures: ["ttl"], sourceExpiredAt: cursor.phaseStep.stage.validator.expiryWindow?.expiresAt || null, upstreamStagesReopened: false, refresh: "pending-offline-real-S08-runner"};
    recordMockedSetupStages(report, fromStage, shadowRoot, job, cursor, profile);

    const optionalJson = (relative) => { try { return readJson(shadowRoot, relative); } catch { return null; } };
    let mediaPlan = optionalJson("build/media_plan.json");
    if (requiresPoolFirstRevision) {
      const projection = await bindPoolFirstCoverageProjection({
        root: shadowRoot,
        episode,
        planFile: "build/media_plan.json",
        requestedFlowId: FLOW_IDS.POOL_FIRST,
      });
      mediaPlan = optionalJson("build/media_plan.json");
      report.poolFirstProjection = projection;
    }
    const beatPackage = optionalJson(`scripts/${episode}/beats.json`);
    const transcriptSourcePath = `videos/${episode}/build/transcript/audio.json`;
    const transcriptSource = optionalJson(transcriptSourcePath);
    const reviewSourcePath = "assets/history/_review/library_review.json";
    const reviewAttestationPath = "assets/history/_review/library_review_attestation.json";
    const libraryReviewSource = optionalJson(reviewSourcePath) ?? {};
    const libraryReviewAttestation = optionalJson(reviewAttestationPath);
    const needsSourcingInputs = requestedStageIndex <= 19;
    const needsStoryboardInputs = requestedStageIndex <= 20;
    if (needsSourcingInputs && (!Array.isArray(mediaPlan?.items) || mediaPlan.items.length === 0)) throw new Error("S09 channel media plan has no serialized items.");
    if (needsStoryboardInputs && (!Array.isArray(beatPackage?.beats) || beatPackage.beats.length === 0)) throw new Error("Episode beat package is missing real beats.");
    if (needsSourcingInputs && (!Array.isArray(transcriptSource?.segments) || transcriptSource.segments.length === 0)) throw new Error("Completed S05 transcript has no real segments.");
    const sourceRenderInput = optionalJson("build/render_input.json");
    const sourceRunSummary = optionalJson("build/run_summary_identity.json");
    const sourceStoryboard = optionalJson("build/storyboard/final.json");
    const sourceFinalMedia = optionalJson("build/delivery_verification.json")?.finalMedia;
    const renderEndFrame = Math.max(0, ...(sourceRenderInput?.scenes ?? []).map(scene => Number(scene.endFrame) || 0));
    const durationMs = Math.round(Number(mediaPlan?.durationSec) * 1000) || Number(sourceFinalMedia?.durationMs) || Math.round(renderEndFrame * 1000 / Number(sourceRenderInput?.fps || 30)) || 1000;
    if (!Number.isSafeInteger(durationMs) || durationMs <= 0) throw new Error("copied episode evidence has no usable positive duration");
    if (needsSourcingInputs && (typeof profile.audience?.language !== "string" || !profile.audience.language.trim())) throw new Error("copied channel profile has no audience language");

    const exactHead = currentHead();
    const runIdentity = sourceRunSummary?.runIdentity ?? sourceRenderInput?.runIdentity ?? sourceStoryboard?.runIdentity ?? cursor.runIdentity ?? job.manifest.runIdentity ?? `shadow-${runId}`;
    const projectIdentity = sourceRunSummary?.projectIdentity ?? sourceRenderInput?.projectIdentity ?? sourceStoryboard?.projectIdentity ?? profile.channel_id ?? channel;
    const base = { expectedHead: exactHead, actualHead: exactHead, runIdentity, projectIdentity, episodeIdentity: episode, channel: profile.channel_name ?? channel, profile: profile.format_id ?? "unknown" };
    let plan = null, resolved = { allocations: [], errors: [] }, planHash = null;
    if (needsSourcingInputs) {
      planHash = sha256File(path.join(shadowRoot, "build/media_plan.json"));
      plan = { ...base, schemaVersion: mediaPlan.schemaVersion, stageId: "S09", status: "succeeded", planHash, durationMs, plan: { ...mediaPlan, durationMs } };
      resolved = allocationsFromMediaPlan(plan);
      if (resolved.errors.length > 0) throw new Error(`S09 source plan could not be normalized: ${resolved.errors.join("; ")}`);
      report.prerequisites = { planHash, planItems: mediaPlan.items.length, uniqueAllocations: resolved.allocations.length, realBeats: beatPackage.beats.length, realTranscriptSegments: transcriptSource.segments.length, language: profile.audience.language, libraryReviewRows: Object.keys(libraryReviewSource.items ?? {}).length, libraryReviewAttestationHash: libraryReviewAttestation ? sha256File(path.join(shadowRoot, reviewAttestationPath)) : null };
    } else if (needsStoryboardInputs) {
      if (!Array.isArray(mediaPlan?.items) || !Array.isArray(beatPackage?.beats)) throw new Error("S21 requires the copied media plan and real episode beats.");
      planHash = sha256File(path.join(shadowRoot, "build/media_plan.json"));
      plan = { ...base, schemaVersion: mediaPlan.schemaVersion, stageId: "S09", status: "succeeded", planHash, durationMs, plan: { ...mediaPlan, durationMs } };
      resolved = allocationsFromMediaPlan(plan);
      if (resolved.errors.length > 0) throw new Error(`S09 source plan could not be normalized: ${resolved.errors.join("; ")}`);
    }

    let preflight = null;
    if (needsSourcingInputs) {
      const providers = {
        history: { status: "ready", detail: "offline shadow sourcing fixture", response: { schemaVersion: 1, resultCount: mediaPlan.items.length } },
        gemini: { status: "ready", detail: "offline shadow review fixture", response: { schemaVersion: 1, decision: "fixture-only" } },
        assemblyai: { status: "ready", detail: "offline shadow transcript fixture", response: { schemaVersion: 1, language: profile.audience.language } },
      };
      const runPreflight = () => runMediaProviderPreflight({ ...base, brief: { topic: profile.channel_name }, policy: { allowZeroEgress: true, offlineFixture: true }, providers, ttlMs: 60000 });
      preflight = requestedStageIndex <= 7 || shadowTtlRefresh
        ? runStage("S08", runPreflight, {mockedProviders: Object.keys(providers), noEgress: true, ...(shadowTtlRefresh ? {boundedTtlRefresh: true, reopens: []} : {})})
        : requireSucceeded("S08", runPreflight());
      if (shadowTtlRefresh) report.timeProofPreflight = {...report.timeProofPreflight, refresh: "passed", refreshedStage: preflight.stageId, status: preflight.status, providerCalls: 0};
      report.mockedPrerequisites = { providerPreflight: { stageId: preflight.stageId, status: preflight.status, providers: Object.keys(providers), noEgress: true } };
      const plannedTerminalRows = mediaPlan.items.filter(item => item.outcome === "designed-selected" && ["designed-scene", "evidence-card"].includes(item.tier));
      const runS09 = () => runMediaPlan({ ...base, preflight, durationMs, allocations: resolved.allocations, terminalSelections: plannedTerminalRows });
      const s09 = requestedStageIndex <= 8
        ? runStage("S09", runS09, {evidencePath: "build/media_plan.json", copiedPlanHash: planHash, providerCalls: 0, terminalSelections: plannedTerminalRows.length})
        : requireSucceeded("S09", runS09());
      // Keep the source-plan pool identity needed by S13 while also carrying the exact
      // hash-bound S09 allocation and terminal treatment projection into S16.
      plan = { ...plan, allocations: s09.allocations, terminalSelections: s09.plan.terminalSelections || [], s09PlanHash: s09.planHash,
        plan: { ...plan.plan, terminalSelections: s09.plan.terminalSelections || [] } };
    }
    const evidenceContext = (prior) => createEvidenceContext({ root: shadowRoot, episode, head: exactHead, identity: base, prior });
    let ownedInventory = null, libraryReview = null, ownedInventoryInput = null, libraryReviewInput = null;
    if (requestedStageIndex <= 19) {
      ownedInventoryInput = mapS10(evidenceContext({ S09: plan }));
      const runInventory = () => runOwnedLibrary({ ...base, ...ownedInventoryInput });
      ownedInventory = requestedStageIndex <= 9 ? runStage("S10", runInventory) : requireSucceeded("S10", runInventory());
      libraryReviewInput = mapS11(evidenceContext({ S10: ownedInventory }));
      const runLibraryReview = () => runOwnedLibraryReview({ ...base, ...libraryReviewInput });
      libraryReview = requestedStageIndex <= 10 ? runStage("S11", runLibraryReview) : requireSucceeded("S11", runLibraryReview());
      report.hydratedPrerequisites = { S10: { status: ownedInventory.status, inventoryItems: ownedInventory.inventory.items.length }, S11: { status: libraryReview.status, reviewRows: libraryReviewInput.reviews.length, realReviewMapRows: report.prerequisites.libraryReviewRows } };
    }

    let candidates = null, shortlist = null, reviewArtifacts = null, mediaReview = null, selections = null, generated = null;
    let census = null, music = null, sfx = null;
    if (requestedStageIndex <= 19) {
      activeStage = requestedStageIndex <= 11 ? "S12" : fromStage;
      let sourceMock = null, poolCandidateBatch = null, poolCandidatesById = {}, youtubeExcerptPaths = {};
      if (requestedStageIndex <= 11) {
        if (requiresPoolFirstRevision) {
          const pool = await harvestPoolFirstShadowCandidates({shadowRoot, episode, mediaPlan, plan, identity: base, ownedInventory});
          poolCandidateBatch = pool.stageBatch;
          poolCandidatesById = pool.poolCandidatesById;
          youtubeExcerptPaths = pool.youtubeExcerptPaths;
          report.mockedResponses.poolSourcing = {
            providerCalls: pool.providerCalls,
            candidateCount: pool.candidateCount,
            youtubeCandidates: pool.youtubeCandidates,
            unknownRightsCandidates: pool.unknownRightsCandidates,
            unavailableProviderIds: pool.unavailableProviderIds,
            syntheticMediaBytes: pool.syntheticMediaBytes,
            byteDownloads: 0,
            streaming: pool.streaming,
          };
        } else sourceMock = writeMockCandidatePrerequisites({shadowRoot, channel, runId, episode, mediaPlan, identity: base});
      } else if (!fs.existsSync(path.join(shadowRoot, "assets/history/_review/candidates.json"))) {
        sourceMock = writeMockCandidatePrerequisites({shadowRoot, channel, runId, episode, mediaPlan, identity: base, includeShortlist: true});
        report.mockedPrerequisites.candidates = {
          stageId: "S12", status: "synthetic-offline-prerequisite", providerCalls: 0,
          reason: "copied channel has no complete candidates.json; S12 and S13 synthetic identities exist only in the isolated shadow copy",
          itemCount: mediaPlan.items.length, candidateCount: sourceMock.results.length,
        };
        report.mockedPrerequisites.shortlist = {stageId: "S13", status: "synthetic-offline-prerequisite", providerCalls: 0, source: "shadow-generated S12 fixture"};
      }
      const mappedCandidates = mapS12(evidenceContext({ S08: preflight, S09: plan, S11: libraryReview }));
      const candidateRunner = () => runCandidates({ ...base, ...mappedCandidates });
      candidates = requestedStageIndex <= 11 ? runStage("S12", candidateRunner, sourceMock ? {mockedCandidates: sourceMock.results.length} : {poolCandidates: report.mockedResponses.poolSourcing?.candidateCount ?? 0, providerCalls: report.mockedResponses.poolSourcing?.providerCalls ?? 0}) : requireSucceeded("S12", candidateRunner());
      if (poolCandidateBatch) candidates = {...candidates, flowId: FLOW_IDS.POOL_FIRST, batch: poolCandidateBatch, batchHash: poolCandidateBatch.batchHash};
      const activePoolBatch = poolCandidateBatch || candidates.batch;
      if (activePoolBatch?.flowId === FLOW_IDS.POOL_FIRST && Object.keys(youtubeExcerptPaths).length === 0) {
        const excerptCandidates = Object.values(activePoolBatch.items || {}).flatMap(item => item.candidates || []).filter(candidate => candidate.youtubeExcerptEvidence);
        if (excerptCandidates.length) {
          const first = excerptCandidates[0], evidence = first.youtubeExcerptEvidence;
          const synthetic = makeSyntheticYoutubeExcerpt({shadowRoot, candidateId: first.id, title: first.title, channel: first.creator || first.attribution, sourceVideoId: first.providerId});
          if (synthetic.contentSha256 !== evidence.trimmedSegment.mediaSha256) throw new Error(`resumed shadow cannot reproduce the exact registered YouTube excerpt bytes for ${first.id}`);
          for (const candidate of excerptCandidates) youtubeExcerptPaths[candidate.id] = synthetic.file;
          report.restoredYoutubeExcerptBytes = {count: excerptCandidates.length, sha256: synthetic.contentSha256, source: "deterministic shadow-only media fixture regenerated after binary-free channel copy"};
        }
      }
      if (sourceMock) {
        report.mockedResponses.sourcing = { provider: sourceMock.provider, model: sourceMock.model, requestId: sourceMock.requestId, resultCount: sourceMock.results.length };
        writeJson(shadowRoot, "assets/history/_review/candidate_progress.json", candidates.progress);
      }

      const shortlistRunner = () => runMediaShortlist({
        ...base,
        plan,
        candidates,
        libraryInventory: ownedInventory,
        libraryIndexSha256: ownedInventory?.inventory?.metadataLibraryIndexSha256,
        channelId: profile.channel_id || profile.channelId,
        strategyId: mediaPlan.domainStrategy || mediaPlan.strategyId,
      });
      shortlist = requestedStageIndex <= 12 ? runStage("S13", shortlistRunner) : requireSucceeded("S13", shortlistRunner());
      if (requestedStageIndex <= 12 && poolCandidateBatch && shortlist.flowId === FLOW_IDS.POOL_FIRST) {
        const candidateIndex = new Map(shortlist.poolIndex.slices.flatMap(slice => slice.items).map(row => [row.candidateId, row]));
        const providerById = new Map(readJson(shadowRoot, "build/config/provider_registry.json").providers.map(row => [row.id, row]));
        const assignments = [];
        for (const allocation of resolved.allocations) {
          const ranked = shortlist.shortlist.items[allocation.id] || [];
          const chosen = ranked.find(row => {
            const indexed = candidateIndex.get(row.candidateId);
            const rightsStatus = String(indexed?.rights?.status || "").toLowerCase();
            if (["unknown", "unverified", "unreachable", "rights-blocked", "stale", "expired", "withdrawn"].includes(rightsStatus)) return false;
            if (indexed?.providerId === "youtube" || indexed?.sourceRecordIdentity?.providerId === "youtube") {
              const allocationPlan = mediaPlan.items.find(item => item.allocationId === allocation.id) || {};
              const duration = Number(allocationPlan.timelineEndSec) - Number(allocationPlan.timelineStartSec);
              return Number.isFinite(duration) && duration > 0 && duration <= 9;
            }
            return true;
          });
          if (!chosen) continue;
          const indexed = candidateIndex.get(chosen.candidateId);
          const sourceCandidate = poolCandidatesById[chosen.candidateId];
          const providerId = indexed?.providerId || sourceCandidate?.provider;
          const tier = providerById.get(providerId)?.tier || null;
          const sourceMixClass = tier === "youtube-transformative" ? "creditedRealSubjectFootage"
            : tier === "historical-api" ? "archivalActualSubjectAndEra"
              : tier === "stock-api" ? "genericStockContext"
                : null;
          const assignment = {
            ...chosen,
            allocationId: allocation.id,
            sha256: chosen.contentSha256,
            outcome: "selected",
            actualMedia: {kind: chosen.mediaType},
            tier,
            sourceProvider: providerId,
            sourceRecordIdentity: indexed?.sourceRecordIdentity || null,
            sourceTitle: sourceCandidate?.title || indexed?.sourceRecordIdentity?.providerItemId || providerId,
            sourceUrl: sourceCandidate?.recordUrl || indexed?.sourceRecordIdentity?.recordUrl || null,
            sourceMixClass,
            assignmentIdentity: hashCanonical({flowIdentitySha256: shortlist.flowIdentitySha256, allocationId: allocation.id, candidateId: chosen.candidateId, sha256: chosen.contentSha256}),
          };
          if (chosen.mediaType === "video") {
            const allocationPlan = mediaPlan.items.find(item => item.allocationId === allocation.id) || {};
            const usedStartSec = Number(allocationPlan.timelineStartSec) || 0;
            const usedEndSec = Number(allocationPlan.timelineEndSec) || usedStartSec + 1;
            const usedDurationSec = Math.max(0.1, usedEndSec - usedStartSec);
            const owner = sourceCandidate?.creator || `${providerId} fixture archive`;
            const youtubeEvidence = sourceCandidate?.youtubeExcerptEvidence;
            const fairUseMock = providerId === "youtube" ? {
              rightsBasis: "fair-use-assessed",
              narrationQuote: String(allocationPlan.narrativeContext || allocationPlan.visualIntent || "Narration explains the documented Titanic event for this beat."),
              commentaryPurpose: `This short factual excerpt illustrates ${String(allocationPlan.visualIntent || allocationPlan.intendedUse || "the documented subject claim")} while the narration explains this beat.`,
              natureKind: "factual",
              natureNote: "This synthetic archive fixture represents factual documentary reporting about a historical event.",
              amountAssessment: "The edit uses a short extract solely to support the narrated claim and does not replay the source segment in full.",
              heartOfWorkUsed: false,
              marketEffect: "The excerpt is not a substitute for the source video and directs viewers to the cited source.",
              substitutesForSource: false,
            } : {};
            const decision = createClipUseDecision({
              id: `clip-${String(allocation.id).replace(/[^a-z0-9._-]/gi, "_")}`,
              mediaType: "video",
              sourceUrl: assignment.sourceUrl,
              sourceTitle: assignment.sourceTitle,
              sourceOwner: owner,
              sourceProvider: providerId,
              sourceStartSec: youtubeEvidence?.trimmedSegment?.startSec ?? 10,
              sourceEndSec: youtubeEvidence?.trimmedSegment?.endSec ?? 10 + usedDurationSec,
              sourceLengthSec: youtubeEvidence?.ytDlpMetadata?.durationSec ?? 180,
              usedStartSec,
              usedEndSec,
              rightsBasis: fairUseMock.rightsBasis || (["nara", "loc", "commons-agency", "wikimedia", "internet-archive"].includes(providerId) ? "public-domain" : "licensed"),
              rightsEvidence: providerId === "youtube" ? "Shadow-only S15 fair-use assessment fixture; no rights clearance is asserted." : "Synthetic shadow metadata rights record; provider calls are disabled.",
              creditText: `CREDIT: ${owner}`,
              sourceAudioRetained: false,
              ...fairUseMock,
            });
            assignment.clipUseDecision = decision;
            assignment.creditText = decision.credit.text;
            assignment.creditOverlay = {text: decision.credit.text, position: "bottom-left", visible: true, requiredForEntireClip: true};
            assignment.muted = true;
            assignment.sourceAudioRetained = false;
          }
          assignments.push(assignment);
        }
        const shortlistBody = {...shortlist.shortlist, assignments};
        const {computePoolShortlistSha256} = await import("../../build/tools/lib/pool_index.mjs");
        shortlistBody.shortlistHash = computePoolShortlistSha256(shortlistBody);
        shortlist = {...shortlist, shortlist: shortlistBody, assignments, shortlistHash: shortlistBody.shortlistHash};
        report.stageResults.at(-1).assignments = assignments.length;
        report.poolFirstAssignmentCoverage = {required: resolved.allocations.length, assigned: assignments.length, gaps: resolved.allocations.length - assignments.length};
      } else if (requestedStageIndex <= 12) {
        report.stageResults.at(-1).assignments = shortlist.assignments.length;
        const planItemByAllocation = new Map();
        for (const item of mediaPlan.items) if (!planItemByAllocation.has(item.allocationId)) planItemByAllocation.set(item.allocationId, item);
        const shortlistItems = {};
        for (const assignment of shortlist.assignments) {
          const item = planItemByAllocation.get(assignment.allocationId);
          if (!item || typeof assignment.candidateId !== "string") throw new Error(`S13 shadow assignment cannot bind allocation ${assignment.allocationId} to a media-plan item`);
          shortlistItems[item.name] = [assignment.candidateId];
        }
        writeJson(shadowRoot, "assets/history/_review/shortlist.json", {schemaVersion: 1, episode, batchHash: shortlist.shortlistHash, items: shortlistItems});
      }
      const reviewArtifactRows = shortlist.flowId === FLOW_IDS.POOL_FIRST
        ? [...new Map(Object.values(shortlist.shortlist.items).flat().map(row => [row.poolItemId, row])).values()].map(row => {
          const indexed = candidateIndexForShortlist(shortlist, row.candidateId);
          const evidence = indexed?.youtubeExcerptEvidence;
          const excerptPath = youtubeExcerptPaths[row.candidateId];
          const inlineYoutubeExcerptAvailable = Boolean(evidence && excerptPath && fs.existsSync(excerptPath) && sha256File(excerptPath) === evidence.trimmedSegment.mediaSha256);
          const materialized = materializeShadowPoolReviewArtifact({shadowRoot, candidateId: row.candidateId, mediaType: row.mediaType, sourcePath: excerptPath});
          if (!report.shadowReviewArtifacts) report.shadowReviewArtifacts = [];
          report.shadowReviewArtifacts.push({candidateId: row.candidateId, path: path.relative(shadowRoot, materialized.path).replaceAll("\\", "/"), sha256: materialized.sha256, bytes: materialized.bytes, kind: row.mediaType === "video" ? "contact-strip" : "preview"});
          return {
            assignmentIdentity: `pool-item:${row.poolItemId}`,
            poolItemId: row.poolItemId,
            candidateId: row.candidateId,
            contentSha256: row.contentSha256,
            rightsSnapshotSha256: row.rightsSnapshotSha256,
            placementHash: shortlist.placementHash,
            artifactSha256: materialized.sha256,
            readable: true,
            kind: row.mediaType === "video" ? "contact-strip" : "preview",
            ...(evidence ? {youtubeExcerptEvidenceSha256: evidence.evidenceSha256, reviewMediaSha256: evidence.trimmedSegment.mediaSha256, inlineYoutubeExcerptAvailable} : {}),
          };
        })
        : shortlist.assignments.map((assignment) => ({ assignmentIdentity: assignment.assignmentIdentity, artifactSha256: sha256(`shadow-strip:${assignment.assignmentIdentity}`), readable: true, kind: "fixture-strip" }));
      if (requestedStageIndex <= 13) {
        reviewArtifacts = runStage("S14", () => runReviewArtifacts({ ...base, shortlist, artifacts: reviewArtifactRows }), { artifacts: shortlist.assignments.length });
        writeJson(shadowRoot, "assets/history/_review/shadow_review_artifacts.json", reviewArtifacts.manifest);
      } else {
        const manifest = readJson(shadowRoot, "assets/history/_review/shadow_review_artifacts.json");
        reviewArtifacts = { stageId: "S14", status: "succeeded", manifest, artifacts: manifest.artifacts, artifactManifestHash: sha256File(path.join(shadowRoot, "assets/history/_review/shadow_review_artifacts.json")) };
      }

      if (requestedStageIndex <= 14) {
        const mediaReviewMock = mockMediaReview(base, shortlist.assignments);
        const inlineReviewed = [];
        for (const decision of mediaReviewMock.decisions) {
          const assignment = shortlist.assignments.find(row => row.assignmentIdentity === decision.assignmentIdentity);
          if (assignment?.sourceProvider !== "youtube") continue;
          const excerptPath = youtubeExcerptPaths[assignment.candidateId];
          if (!excerptPath || !fs.existsSync(excerptPath)) throw new Error(`shadow S15 cannot inline-read the W186 excerpt bytes for ${assignment.candidateId}`);
          const inlineBytes = fs.readFileSync(excerptPath);
          const reviewedContentSha256 = sha256(inlineBytes);
          if (reviewedContentSha256 !== assignment.youtubeExcerptEvidence?.trimmedSegment?.mediaSha256) throw new Error(`shadow S15 inline excerpt bytes changed for ${assignment.candidateId}`);
          decision.reviewMode = "inline-bytes";
          decision.reviewedContentSha256 = reviewedContentSha256;
          inlineReviewed.push({candidateId: assignment.candidateId, bytes: inlineBytes.length, contentSha256: reviewedContentSha256, mode: "inline-bytes", stubbedReviewer: mediaReviewMock.provider});
        }
        report.inlineYoutubeReview = {count: inlineReviewed.length, excerpts: inlineReviewed, providerCalls: 0, reviewer: mediaReviewMock.provider, evidence: "offline review fixture consumed the exact registered trimmed media bytes"};
        report.mockedResponses.mediaReview = { provider: mediaReviewMock.provider, model: mediaReviewMock.model, requestId: mediaReviewMock.requestId, decisionCount: mediaReviewMock.decisions.length };
        mediaReview = runStage("S15", () => runMediaReview({ ...base, plan, shortlist, artifacts: reviewArtifacts, producerId: "offline-history-producer", reviewerId: mediaReviewMock.provider, decisions: mediaReviewMock.decisions }));
        writeJson(shadowRoot, "assets/history/_review/selections.json", mediaReview.attestation);
      } else {
        const attestation = readJson(shadowRoot, "assets/history/_review/selections.json");
        mediaReview = { stageId: "S15", status: "succeeded", selections: attestation.selections, attestation, selectionHash: sha256File(path.join(shadowRoot, "assets/history/_review/selections.json")) };
      }

      if (requestedStageIndex <= 15) {
        selections = runStage("S16", () => runApplySelections({ ...base, plan, review: mediaReview, candidates }));
        writeJson(shadowRoot, "assets/history/history_manifest.json", selections.manifest);
      } else {
        const manifest = readJson(shadowRoot, "assets/history/history_manifest.json");
        selections = { stageId: "S16", status: "succeeded", manifest, manifestHash: sha256File(path.join(shadowRoot, "assets/history/history_manifest.json")) };
      }
      if (requiresPoolFirstRevision) {
        report.credits = writeShadowCreditProof({shadowRoot, episode, selections: selections.manifest.selections});
        if (report.credits.thirdPartyVideoCount === 0) report.defects.push({stages: ["S16", "S21", "S23", "S30"], classification: "credit-proof-empty", summary: "Pool-first selection produced no selected third-party video excerpt, so the shadow could not demonstrate the lower-left credit overlay on rendered footage."});
        if (report.credits.thirdPartyVideoCount > 0) {
          const smoke = renderShadowCreditSmoke({shadowRoot, episode, runId});
          report.gpuSmokeRender = smoke.render;
          report.audioMix = smoke.mix;
          report.credits.renderMarkupContainsEveryCredit = report.credits.lowerLeftOverlayCount > 0 && report.gpuSmokeRender.creditLabels.every(label => fs.readFileSync(path.join(shadowRoot, "build", "shadow_render_markup.html"), "utf8").includes(label));
        }
      }

      if (requestedStageIndex <= 16) {
        generated = runStage("S17", () => runGeneratedResiduals({ ...base, manifest: selections, residuals: [] }));
        writeJson(shadowRoot, "assets/generated/generated_image_manifest.json", generated.manifest);
      } else {
        const manifest = readJson(shadowRoot, "assets/generated/generated_image_manifest.json");
        generated = { stageId: "S17", status: "succeeded", manifest, generated: manifest.generated || [], generatedManifestHash: sha256File(path.join(shadowRoot, "assets/generated/generated_image_manifest.json")) };
      }

      if (requestedStageIndex <= 17) {
        census = runStage("S18", () => runMediaCensus({ ...base, plan, manifest: selections, generated, transcriptDurationMs: durationMs, projectRoot: shadowRoot }), { intervals: resolved.allocations.length });
        writeJson(shadowRoot, "build/storyboard/media_census.json", census.census);
      } else {
        const censusFile = path.join(shadowRoot, "build/storyboard/media_census.json"), value = readJson(shadowRoot, "build/storyboard/media_census.json");
        census = { stageId: "S18", status: "succeeded", census: value.census || value, censusHash: sha256File(censusFile), completeCoverage: true };
      }

      if (requestedStageIndex <= 18) {
        music = runStage("S19", () => runMusic({ ...base, census, durationMs, cues: [] }));
        writeJson(shadowRoot, "build/music_plan.json", music.manifest);
      } else {
        const musicFile = path.join(shadowRoot, "build/music_plan.json"), manifest = readJson(shadowRoot, "build/music_plan.json");
        music = { stageId: "S19", status: "succeeded", manifest, plan: manifest, musicManifestHash: sha256File(musicFile) };
      }

      if (requestedStageIndex <= 19) {
        sfx = runStage("S20", () => runSfx({ ...base, census, music, durationMs, cues: [] }));
        writeJson(shadowRoot, "build/sfx_generation_plan.json", sfx.manifest);
      } else {
        const sfxFile = path.join(shadowRoot, "build/sfx_generation_plan.json"), manifest = readJson(shadowRoot, "build/sfx_generation_plan.json");
        sfx = { stageId: "S20", status: "succeeded", manifest, plan: manifest, sfxManifestHash: sha256File(sfxFile) };
      }
    } else {
      const censusFile = path.join(shadowRoot, "build/storyboard/media_census.json"), censusValue = readJson(shadowRoot, "build/storyboard/media_census.json");
      const musicFile = path.join(shadowRoot, "build/music_plan.json"), musicManifest = readJson(shadowRoot, "build/music_plan.json");
      const sfxFile = path.join(shadowRoot, "build/sfx_generation_plan.json"), sfxManifest = readJson(shadowRoot, "build/sfx_generation_plan.json");
      census = { stageId: "S18", status: "succeeded", census: censusValue.census || censusValue, censusHash: sha256File(censusFile), completeCoverage: true };
      music = { stageId: "S19", status: "succeeded", manifest: musicManifest, plan: musicManifest, musicManifestHash: sha256File(musicFile) };
      sfx = { stageId: "S20", status: "succeeded", manifest: sfxManifest, plan: sfxManifest, sfxManifestHash: sha256File(sfxFile) };
      report.hydratedPrerequisites = {...report.hydratedPrerequisites, S18: census.censusHash, S19: music.musicManifestHash, S20: sfx.sfxManifestHash};
    }

    let storyboard = null, bridge = null, composition = null, audit = null, assembly = null;
    let semanticRoute = null, qa = null, finalRoute = null, delivery = null, completion = null;
    const mockFinalHash = sourceRunSummary?.outputMedia?.mp4Hash ?? sourceRunSummary?.outputMedia?.sha256 ?? sha256(`${runId}:schema-valid-mock-final-media`);
    if (requestedStageIndex <= 20) {
      const storyboardScenes = sceneDrafts(beatPackage, mediaPlan, resolved.allocations);
      if (storyboardScenes.length === 0) throw new Error("S21 could not bind real planned allocations to script beats.");
      const storyboardAuthorMock = mockStoryboardAuthor(base, storyboardScenes);
      const storyboardReviewMock = mockStoryboardReview(base);
      report.mockedResponses.storyboard = { author: { provider: storyboardAuthorMock.provider, model: storyboardAuthorMock.model, requestId: storyboardAuthorMock.requestId, sceneCount: storyboardAuthorMock.scenes.length }, reviewer: { provider: storyboardReviewMock.provider, model: storyboardReviewMock.model, requestId: storyboardReviewMock.requestId, findings: storyboardReviewMock.findings.length } };
      storyboard = runStage("S21", () => runStoryboard({ ...base, census, music, sfx, durationMs, producerId: storyboardAuthorMock.provider, revisions: [{ revisionId: storyboardAuthorMock.revisionId, scenes: storyboardAuthorMock.scenes, review: { reviewerId: storyboardReviewMock.reviewerId, clean: storyboardReviewMock.clean, findings: storyboardReviewMock.findings } }] }), { scenes: storyboardAuthorMock.scenes.length });
      writeJson(shadowRoot, "build/storyboard/final.json", storyboard.storyboard);
      writeJson(shadowRoot, "build/storyboard_cycle_lock.json", storyboard.lock);
    } else {
      const value = readJson(shadowRoot, "build/storyboard/final.json");
      const lock = optionalJson("build/storyboard_cycle_lock.json") ?? optionalJson("build/storyboard_lock.json");
      if (!lock) throw new Error("S21 starting evidence is missing its storyboard lock.");
      storyboard = { stageId: "S21", status: "succeeded", locked: true, storyboard: value.storyboard ?? value, lock, storyboardHash: value.storyboardHash ?? lock.storyboardHash ?? digest(value.storyboard ?? value) };
    }

    const transcript = transcriptSource ? { ...base, schemaVersion: 1, stageId: "S05", status: "succeeded", transcriptHash: sha256File(path.join(shadowRoot, transcriptSourcePath)), transcript: transcriptSource } : null;
    if (requestedStageIndex <= 21) {
      if (!transcript) throw new Error("S22 requires copied S05 transcript evidence.");
      bridge = runStage("S22", () => runBridge({ ...base, storyboard, census, music, sfx, transcript, fps: 30 }));
      writeJson(shadowRoot, "build/storyboard_compiled.json", bridge.compiled);
      writeJson(shadowRoot, "build/media_geometry.json", bridge.geometry);
      writeJson(shadowRoot, "build/render_input.json", bridge.renderInput);
      fs.mkdirSync(path.join(shadowRoot, "build"), { recursive: true });
      fs.writeFileSync(path.join(shadowRoot, "build/data.mjs"), bridge.dataModule);
      writeJson(shadowRoot, "build/snap_report.json", bridge.snapReport);
    } else {
      const renderInput = readJson(shadowRoot, "build/render_input.json"), compiled = readJson(shadowRoot, "build/storyboard_compiled.json");
      const geometry = readJson(shadowRoot, "build/media_geometry.json"), snapReport = readJson(shadowRoot, "build/snap_report.json");
      bridge = { stageId: "S22", status: "succeeded", compiled, geometry, renderInput, renderInputHash: snapReport.renderInputHash, geometryHash: snapReport.geometryHash, snapReport, dataModule: fs.readFileSync(path.join(shadowRoot, "build/data.mjs"), "utf8") };
    }

    if (requestedStageIndex <= 22) {
      composition = runStage("S23", () => runCompositionGeneration({ ...base, bridge, episodeMode: { name: "offline-shadow", channel: profile.channel_id ?? channel } }), { chapters: bridge.renderInput.scenes.length });
      writeJson(shadowRoot, "build/render_plan.json", composition.renderPlan);
    } else {
      const renderPlan = readJson(shadowRoot, "build/render_plan.json");
      composition = { stageId: "S23", status: "succeeded", chapters: renderPlan.chapters, renderPlan, renderPlanHash: digest(renderPlan), chapterSetHash: renderPlan.chapterSetHash };
    }
    if (requestedStageIndex <= 23) {
      audit = runStage("S24", () => runSliceAndAudit({ ...base, composition }));
      writeJson(shadowRoot, "build/audit_pass.json", { slices: audit.slices, audits: audit.audits, auditPassHash: audit.auditPassHash });
    } else {
      const savedAudit = readJson(shadowRoot, "build/audit_pass.json");
      audit = { stageId: "S24", status: "succeeded", ...savedAudit, renderPlanHash: composition.renderPlanHash, chapterSetHash: composition.chapterSetHash };
    }

    if (requestedStageIndex <= 24) {
      assembly = runStage("S25", () => runGuardedAssembly({ ...base, audit, capability: { id: `${runId}-assembly`, kind: "assembly", oneUse: true, consumed: false, scope: { runIdentity: base.runIdentity, projectIdentity: base.projectIdentity, episodeIdentity: episode } }, assembly: { assemblyId: `${runId}-mock-mp4`, status: "succeeded", outputMedia: { path: `videos/${episode}/${episode}_FINAL.mp4`, mp4Hash: mockFinalHash } } }));
      writeJson(shadowRoot, "build/run_summary_identity.json", assembly.runSummary);
      fs.writeFileSync(path.join(shadowRoot, "build/RUN_SUMMARY.md"), `# Shadow assembly\n\nMocked S25 output ${mockFinalHash}\n`);
    } else {
      const runSummary = readJson(shadowRoot, "build/run_summary_identity.json");
      assembly = { stageId: "S25", status: "succeeded", resultStatus: runSummary.resultStatus, runSummary, runSummaryHash: digest(runSummary), outputMedia: runSummary.outputMedia };
    }

    if (requestedStageIndex <= 25) {
      semanticRoute = runStage("S26", () => runSummaryRouting({ ...base, assembly }));
      if (semanticRoute.route !== ROUTE_TYPES.SEMANTIC_REVIEW) throw new Error("S26 did not route the mocked assembly to semantic review.");
      writeJson(shadowRoot, "build/run_summary_route.json", semanticRoute.routing);
    } else if (requestedStageIndex === 26) {
      const routing = readJson(shadowRoot, "build/run_summary_route.json");
      semanticRoute = { ...base, stageId: "S26", status: "succeeded", route: routing.route, routing, routeHash: digest(routing) };
      if (semanticRoute.route !== ROUTE_TYPES.SEMANTIC_REVIEW) throw new Error("S27 requires current semantic-review routing evidence.");
    }

    if (requestedStageIndex <= 26) {
      const renderedChapters = composition.chapters.map((chapter) => ({ chapterId: chapter.chapterId, renderHash: mockFinalHash, frames: [{ frameIndex: Math.floor(chapter.frameCount / 2), sha256: sha256(`${chapter.chapterId}:frame`) }] }));
      const frameReviewMock = mockFrameReview(base, renderedChapters);
      report.mockedResponses.frameReview = { provider: frameReviewMock.provider, model: frameReviewMock.model, requestId: frameReviewMock.requestId, chapterCount: frameReviewMock.reviews.length };
      qa = runStage("S27", () => runSemanticQa({ ...base, route: semanticRoute, storyboard, assembly, renderedChapters, producerId: "offline-shadow-assembly", reviewerId: "gemini-frame-review-fixture", reviews: frameReviewMock.reviews }), { reviewedChapters: frameReviewMock.reviews.length });
      writeJson(shadowRoot, `build/semantic_qa/${episode}/review_sheet.json`, qa.reviewSheet);
      writeJson(shadowRoot, "build/semantic_qa_pass.json", qa.reviewSheet);
    } else {
      const reviewSheet = optionalJson(`build/semantic_qa/${episode}/review_sheet.json`) ?? readJson(shadowRoot, "build/semantic_qa_pass.json");
      qa = { stageId: "S27", status: "succeeded", completeCoverage: true, zeroFails: true, reviewSheet, semanticQaHash: digest(reviewSheet) };
    }

    if (requestedStageIndex <= 26) {
      activeStage = "S27.final-verification-routing";
      finalRoute = requireSucceeded("S26", runSummaryRouting({ ...base, assembly, semanticQa: qa }));
      if (finalRoute.route !== ROUTE_TYPES.FRESH_FINAL_VERIFICATION) throw new Error("S26 did not route passing QA to fresh final verification.");
      writeJson(shadowRoot, "build/run_summary_route.json", finalRoute.routing);
      report.routingChecks.push({ afterStage: "S27", status: finalRoute.status, route: finalRoute.route, outputHash: finalRoute.routeHash ?? digest(finalRoute.routing) });
      if (probeJob && candidateEngineTreeHash) {
        const probe = probeSupervisor({channelRoot: shadowRoot, candidateEngineRoot: ROOT, candidateEngineTreeHash});
        const row = probe.rows.find(item => item.jobId === probeJob.jobId);
        report.supervisorProbeBoundaries.push({afterStage: "S27.final-verification-routing", claimable: row?.claimable ?? null, jobStatus: row?.status ?? null, lastProgressStage: row?.stage ?? null});
      }
    } else {
      const routing = readJson(shadowRoot, "build/run_summary_route.json");
      finalRoute = { ...base, stageId: "S26", status: "succeeded", route: routing.route, routing, routeHash: digest(routing) };
      if (finalRoute.route !== ROUTE_TYPES.FRESH_FINAL_VERIFICATION) throw new Error("S28 requires current fresh-final-verification routing evidence.");
    }

    if (requestedStageIndex <= 27) {
      const audioHash = sha256(`${runId}:schema-valid-mock-audio-mix`);
      const title = `${profile.channel_name ?? channel} shadow run`;
      const runMap = { runIdentity: base.runIdentity, projectIdentity: base.projectIdentity, episodeIdentity: episode, exactHead, verified: true };
      delivery = runStage("S28", () => runDeliveryVerification({ ...base, route: finalRoute, assembly, qa, finalMedia: { path: `videos/${episode}/${episode}_FINAL.mp4`, sha256: mockFinalHash, bytes: 1, durationMs, decode: true, audioMix: true, metadata: true }, audioEvidence: { mixHash: audioHash, verified: true, source: "schema-valid shadow mock" }, metadataEvidence: { title, finalMediaSha256: mockFinalHash, verified: true }, runMap }));
      writeJson(shadowRoot, "build/delivery_verification.json", delivery);
      writeJson(shadowRoot, "build/final_media_pass.json", { sha256: mockFinalHash, verified: true });
    } else {
      delivery = readJson(shadowRoot, "build/delivery_verification.json");
    }
    if (requestedStageIndex <= 28) {
      completion = runStage("S29", () => runDeliveryFinalization({ ...base, verification: delivery }));
      writeJson(shadowRoot, "build/delivery_complete.json", completion);
    } else {
      completion = readJson(shadowRoot, "build/delivery_complete.json");
    }

    const retainedPaths = ["build/run_summary_identity.json", `build/semantic_qa/${episode}/review_sheet.json`, "build/delivery_verification.json", "build/delivery_complete.json", "build/render_input.json", "assets/history/history_manifest.json", ...(report.credits ? ["build/shadow_render_markup.html", `videos/${episode}/delivery/metadata_description.md`, `videos/${episode}/delivery/credits.md`, `videos/${episode}/delivery/credits.docx`] : [])];
    const retainedEvidence = retainedPaths.map((relative) => ({ path: relative, sha256: sha256File(path.join(shadowRoot, ...relative.split("/"))) }));
    const close = runStage("S30", () => runProjectClose({ ...base, completion, retainedEvidence }));
    writeJson(shadowRoot, "build/project_close.json", close.close);
    const mediaRetention = purgeEpisodeMedia({ root: shadowRoot, episode });
    report.mediaRetention = { filesRemoved: mediaRetention.filesRemoved, bytesFreed: mediaRetention.bytesFreed };
    if (requestedStageIndex <= 19) report.defects.push({ stages: ["S13", "S18"], summary: "The live media plan stores duplicate rows for shared allocationIds. The shadow path exercises canonical allocation conversion and deduplication while blocking conflicting intervals." });
    if (ownedInventoryInput?.library?.length === 0) report.defects.push({ stages: ["S10"], summary: "The copied owned-library inventory is empty and valid; the shadow stage accepts an empty array while still requiring the library field to be an array." });
    report.status = close.status === "succeeded" && close.closed && report.fixtureDependencyAudit?.ok !== false ? "succeeded" : "failed";
    report.closed = close.closed;
    report.destructiveReset = close.destructiveReset;
  report.summary = { lastStage: "S30", stagesRun: report.stageResults.map((item) => item.id), allocationCount: resolved.allocations.length, candidateCount: report.mockedResponses.poolSourcing?.candidateCount ?? candidates?.batch?.candidates?.length ?? null, assignments: shortlist?.assignments?.length ?? null, scenes: storyboard?.storyboard?.scenes?.length ?? composition?.chapters?.length ?? null, chapters: composition?.chapters?.length ?? null, durationMs };
  } catch (error) {
    report.status = "failed";
    report.failure = { stage: activeStage, message: error.message, stack: error.stack };
  } finally {
    if (originalShadowEngineRoot === undefined) delete process.env.W190_SHADOW_ENGINE_ROOT;
    else process.env.W190_SHADOW_ENGINE_ROOT = originalShadowEngineRoot;
    if (originalShadowMediaFlowConfig === undefined) delete process.env.W190_SHADOW_MEDIA_FLOW_CONFIG;
    else process.env.W190_SHADOW_MEDIA_FLOW_CONFIG = originalShadowMediaFlowConfig;
    if (process.cwd() !== originalCwd) process.chdir(originalCwd);
  }
  persistReport();
  return report;
}

const direct = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (direct) {
  if (process.argv[2] === "--channel") {
    const {parseShadowRunArgs, shadowStageRun} = await import("./shadow_stage_run.mjs");
    try {
      const result = await shadowStageRun(parseShadowRunArgs(process.argv.slice(2)));
      if (result.error) console.error(result.error);
      console.log(`shadow-run ${result.status}`);
      if (result.status !== "passed") process.exitCode = 1;
    } catch (error) {
      console.error(error.message);
      process.exitCode = 2;
    }
  } else {
    const [, , channel, fromStage] = process.argv;
    if (!channel || !fromStage) {
      console.error("usage: node plan/tools/shadow_run.mjs <channel> <fromStage>");
      process.exitCode = 2;
    } else {
      const report = await shadowRun({ channel, fromStage });
      console.log(JSON.stringify(report, null, 2));
      if (report.status !== "succeeded") process.exitCode = 1;
    }
  }
}
