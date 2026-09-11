#!/usr/bin/env node
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {evaluateProfilePackRealCanary, initializeProfilePackWorkspace, validateProfilePackReceipt} from "./lib/profile_pack.mjs";
import {channelPerformanceDecisionContext, ingestChannelPerformance, reduceChannelPerformance} from "./lib/channel_performance_learning.mjs";
import {executeOperatorCommand, planOperatorCommand, projectOperatorState} from "./lib/operator_control.mjs";
import {operatorControlCliExitCode} from "./operator_control.mjs";

const repo = process.cwd();
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "wassup-phase2-"));
const copy = (root, relative) => {
  const source = path.join(repo, relative), target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.cpSync(source, target, {recursive: true});
};
const put = (root, relative, value) => {
  const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" || Buffer.isBuffer(value) ? value : `${JSON.stringify(value, null, 2)}\n`); return file;
};
assert.match(fs.readFileSync(path.join(repo, "build/tools/reset_episode.mjs"), "utf8"), /INTELLIGENCE_KEEP[^\n]*profile_pack_receipt\.json/, "episode reset must preserve cross-episode ProfilePack provenance");
function engineRoot() {
  const root = temp();
  for (const rel of ["build/config", "build/style_profiles", "build/schemas", "production/SUPERVISOR_POLICY.json"]) copy(root, rel);
  return root;
}
function gitCheckoutRoot() {
  const root = engineRoot();
  for (const rel of ["production/CHANNEL_PROFILE.md", "build/intelligence/channel_profile.json", "production/jobs/codespace-build1-writer-lease/.supervisor-lease/owner.json"]) copy(root, rel);
  const git = args => {
    const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
    assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${String(result.stderr || result.stdout || "").trim()}`);
  };
  git(["init", "--quiet"]);
  git(["config", "user.email", "profilepack-test@example.invalid"]);
  git(["config", "user.name", "ProfilePack Test"]);
  git(["add", "."]);
  git(["commit", "--quiet", "-m", "pristine checkout baseline"]);
  return root;
}
function pack(channelId = "phase2-channel", name = "Phase 2 Channel") {
  return {
    schemaVersion: 1,
    kind: "wassup-doc-profile-pack",
    packId: `${channelId}-pack-v1`,
    channelId,
    channel: {name},
    profileMarkdown: `# Channel profile\n\n- Name: ${name}\n- Format: evidence-led explainer\n`,
    intelligence: JSON.parse(fs.readFileSync(path.join(repo, "build/intelligence/channel_profile.json"), "utf8")),
    evidence: ["real channel setup evidence must be supplied by the operator before a real canary"],
  };
}

// ProfilePack: validates against the real channel schema/creative resolver, writes only channel-owned
// data, binds exact output hashes, is idempotent, and never pretends initialization is a real canary.
{
  const root = engineRoot(), doc = pack(), bytes = Buffer.from(`${JSON.stringify(doc, null, 2)}\n`);
  const synthetic = pack("synthetic-channel", "Synthetic Channel"); synthetic.intelligence = {...synthetic.intelligence, qualification: {synthetic: true}};
  assert.throws(() => initializeProfilePackWorkspace({root, pack: synthetic}), /refuses synthetic qualification/i, "real ProfilePack bootstrap must not accept qualification fixture intelligence");
  const engineBefore = sha(fs.readFileSync(path.join(root, "build/config/creative_contract_defaults.json")));
  const receipt = initializeProfilePackWorkspace({root, pack: doc, packBytes: bytes, sourceLabel: "profiles/phase2.json", now: () => "2026-09-02T18:00:00.000Z"});
  assert.equal(receipt.channelId, doc.channelId);
  assert.equal(receipt.realCanaryProof, false);
  assert.equal(validateProfilePackReceipt(root).ok, true);
  assert.equal(evaluateProfilePackRealCanary({root}).eligible, false, "ProfilePack initialization alone must never be relabeled as a real canary");
  assert.equal(sha(fs.readFileSync(path.join(root, "build/config/creative_contract_defaults.json"))), engineBefore, "ProfilePack initialization must not edit universal engine source");
  const second = initializeProfilePackWorkspace({root, pack: doc, packBytes: bytes, sourceLabel: "profiles/phase2.json"});
  assert.equal(second.packSha256, receipt.packSha256, "byte-identical ProfilePack initialization is idempotent");
  const activeEpisode = `EP${String(101).padStart(3, "0")}`;
  put(root, "production/inbox/pending/job.json", {jobId: "pending", episode: activeEpisode});
  const other = pack("other-channel", "Other Channel");
  assert.throws(() => initializeProfilePackWorkspace({root, pack: other}), /unfinished production work|incompatible/i, "ProfilePack cannot hot-swap an active workspace channel");
  fs.rmSync(root, {recursive: true, force: true});
}

// A real new-context workspace starts from the exact committed engine checkout, which intentionally
// contains default/project channel data plus a repo-owned engineering lease namespace. Initialization
// may replace only those pristine tracked channel defaults; modified channel data or a real published
// production job still fail closed.
{
  const root = gitCheckoutRoot(), doc = pack("fresh-real-channel", "Fresh Real Channel");
  doc.intelligence = {
    ...doc.intelligence,
    primary_niche: "fresh real context bootstrap regression",
    niche_id: "fresh-real-context",
    domain_strategy: null,
    audience: {...doc.intelligence.audience, region: "United Kingdom"},
    evidence: ["fixture evidence for bootstrap mechanics only; never production proof"],
  };
  const receipt = initializeProfilePackWorkspace({root, pack: doc});
  assert.equal(receipt.channelId, doc.channelId, "repo-owned lease infrastructure must not make an idle checkout look like active production");
  assert.equal(validateProfilePackReceipt(root).ok, true);
  assert.match(fs.readFileSync(path.join(root, "production/CHANNEL_PROFILE.md"), "utf8"), /- Name: Fresh Real Channel/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "build/intelligence/channel_profile.json"), "utf8")).niche_id, "fresh-real-context");
  assert.equal(evaluateProfilePackRealCanary({root}).eligible, false, "pristine-checkout bootstrap remains non-production evidence");
  fs.rmSync(root, {recursive: true, force: true});

  const modified = gitCheckoutRoot();
  fs.appendFileSync(path.join(modified, "production/CHANNEL_PROFILE.md"), "\noperator-owned edit\n");
  assert.throws(() => initializeProfilePackWorkspace({root: modified, pack: doc}), /refuses to overwrite existing channel-owned data/i,
    "ProfilePack must never overwrite channel data that differs from the pristine checkout baseline");
  fs.rmSync(modified, {recursive: true, force: true});

  const active = gitCheckoutRoot();
  put(active, "production/jobs/real-job/job.json", {jobId: "real-job", episode: `EP${String(201)}`, inputs: {audio: "narration.mp3", script: "script.md"}});
  assert.throws(() => initializeProfilePackWorkspace({root: active, pack: doc}), /unfinished production work/i,
    "a published production job must continue to block channel bootstrap");
  fs.rmSync(active, {recursive: true, force: true});

  const malformed = gitCheckoutRoot();
  put(malformed, "production/jobs/stranded-job/recovery.txt", "missing manifest\n");
  assert.throws(() => initializeProfilePackWorkspace({root: malformed, pack: doc}), /unfinished production work/i,
    "unknown or malformed production/jobs directories must fail closed rather than being mistaken for infrastructure");
  fs.rmSync(malformed, {recursive: true, force: true});
}

// Channel performance: every metric row is re-derived from retained raw first-party bytes, bound to
// one OAuth-owned UC channel plus the active local ProfilePack, and remains advisory/cross-channel safe.
{
  const root = engineRoot(), doc = pack();
  initializeProfilePackWorkspace({root, pack: doc});
  const platformChannelId = "UCaaaaaaaaaaaaaaaaaaaaaa";
  const ownerRel = "production/analytics/raw/owned-channel.json";
  const ownerFile = put(root, ownerRel, {kind: "youtube#channelListResponse", items: [{kind: "youtube#channel", id: platformChannelId, snippet: {title: doc.channel.name}}]});
  const ownership = {kind: "youtube-data-api-owned-channel-response", path: ownerRel, sha256: sha(fs.readFileSync(ownerFile)), request: {mine: true}};
  const observation = (index, {publishedAt = "2026-08-01T00:00:00.000Z", observedAt = "2026-08-10T00:00:00.000Z", metrics = null, includeMeasurementDate = true, ...overrides} = {}) => {
    const measurementDate = observedAt.slice(0, 10);
    const base = {
      schemaVersion: 2, kind: "youtube-performance-observation", channelId: doc.channelId, platformChannelId,
      videoId: `video-${index}`, publishedAt, observedAt,
      metrics: metrics || {impressions: 5000, views: 4000, browseCtr: 0.04, averageViewDurationSec: 240},
    };
    const videoRel = `production/analytics/raw/video-${index}-video.json`;
    const video = put(root, videoRel, {kind: "youtube#videoListResponse", pageInfo: {totalResults: 1, resultsPerPage: 1}, items: [{kind: "youtube#video", id: base.videoId, snippet: {publishedAt: base.publishedAt, channelId: platformChannelId, title: `Video ${index}`, channelTitle: doc.channel.name, liveBroadcastContent: "none"}}]});
    const analyticsRel = `production/analytics/raw/video-${index}-analytics.json`;
    const analyticsHeaders = [{name: "video"}, ...(includeMeasurementDate ? [{name: "day"}] : []), {name: "views"}, {name: "averageViewDuration"}];
    const analyticsRow = [base.videoId, ...(includeMeasurementDate ? [measurementDate] : []), base.metrics.views, base.metrics.averageViewDurationSec];
    const analytics = put(root, analyticsRel, {kind: "youtubeAnalytics#resultTable", columnHeaders: analyticsHeaders, rows: [analyticsRow]});
    const reachRel = `production/analytics/raw/video-${index}-reach.csv`;
    const reach = put(root, reachRel, includeMeasurementDate
      ? `date,channel_id,video_id,video_thumbnail_impressions,video_thumbnail_impressions_ctr\n${measurementDate},${platformChannelId},${base.videoId},${base.metrics.impressions},${base.metrics.browseCtr}\n`
      : `channel_id,video_id,video_thumbnail_impressions,video_thumbnail_impressions_ctr\n${platformChannelId},${base.videoId},${base.metrics.impressions},${base.metrics.browseCtr}\n`);
    const raw = [
      {kind: "youtube-data-api-video-response", path: videoRel, sha256: sha(fs.readFileSync(video))},
      {kind: "youtube-analytics-api-response", path: analyticsRel, sha256: sha(fs.readFileSync(analytics))},
      {kind: "youtube-reporting-api-export", path: reachRel, sha256: sha(fs.readFileSync(reach))},
    ];
    const sourceRel = `production/analytics/raw/video-${index}-normalized.json`;
    const normalized = {schemaVersion: 1, kind: "youtube-performance-normalization", channelId: base.channelId, platformChannelId: base.platformChannelId, videoId: base.videoId, publishedAt: base.publishedAt, observedAt: base.observedAt, metrics: base.metrics, provenance: {ownership, raw}};
    const source = put(root, sourceRel, normalized);
    return {...base, source: {kind: "youtube-analytics-export", path: sourceRel, sha256: sha(fs.readFileSync(source)), ownership, raw}, ...overrides};
  };
  for (let i = 1; i <= 3; i++) assert.equal(ingestChannelPerformance({root, observation: observation(i)}).inserted, true);
  const duplicate = observation(1);
  assert.equal(ingestChannelPerformance({root, observation: duplicate}).inserted, false, "exact duplicate observations are idempotent");
  const wrong = observation(4, {channelId: "foreign-channel"});
  assert.throws(() => ingestChannelPerformance({root, observation: wrong}), /does not match.*ProfilePack/i);
  const wrongPlatform = observation(5, {platformChannelId: "UCbbbbbbbbbbbbbbbbbbbbbb"});
  assert.throws(() => ingestChannelPerformance({root, observation: wrongPlatform}), /not present.*owned channel response/i, "platform channel binding must come from the retained mine=true owner response");
  const noVideoLifecycle = observation(8);
  noVideoLifecycle.source.raw = noVideoLifecycle.source.raw.filter(row => row.kind !== "youtube-data-api-video-response");
  assert.throws(() => ingestChannelPerformance({root, observation: noVideoLifecycle}), /requires exactly one retained first-party YouTube Data API video response/i, "metric rows without first-party video channel/publishedAt lifecycle provenance cannot enter the ledger");
  const futureObservedAt = observation(9, {publishedAt: "2026-09-05T00:00:00.000Z", observedAt: "2099-09-12T00:00:00.000Z", metrics: {impressions: 100, views: 100, browseCtr: 0.05, averageViewDurationSec: 30}});
  assert.throws(() => ingestChannelPerformance({root, observation: futureObservedAt, now: () => "2026-09-05T12:00:00.000Z"}), /observedAt.*future|future.*observedAt/i, "caller-supplied future observedAt cannot manufacture the seven-day maturity window");
  const unprovableObservedAt = observation(10, {includeMeasurementDate: false});
  assert.throws(() => ingestChannelPerformance({root, observation: unprovableObservedAt, now: () => "2026-09-05T12:00:00.000Z"}), /measurement.*date|date\/day measurement|observedAt.*first-party|first-party.*observedAt/i, "historical observedAt without a retained first-party measurement day cannot control maturity");
  const tampered = observation(6); fs.appendFileSync(path.join(root, tampered.source.raw[1].path), "tamper\n");
  assert.throws(() => ingestChannelPerformance({root, observation: tampered}), /raw provenance hash mismatch/i, "tampered raw first-party analytics cannot enter the ledger");
  const fabricated = observation(7); fabricated.metrics = {...fabricated.metrics, browseCtr: 0.9};
  assert.throws(() => ingestChannelPerformance({root, observation: fabricated}), /not derivable.*raw first-party/i, "caller metrics cannot diverge from retained raw first-party values");
  const reduced = reduceChannelPerformance({root});
  assert.equal(reduced.status, "MEASURED_SAMPLE");
  assert.equal(reduced.sample.matureVideos, 3);
  assert.equal(reduced.signals.browseCtr.status, "LOW");
  assert.equal(reduced.signals.averageViewDurationSec.status, "MEASURED");
  assert.equal(reduced.signals.averageViewDurationSec.value, 240);
  assert.equal(reduced.recommendations.length >= 1, true);
  assert.throws(() => reduceChannelPerformance({root, channelId: "foreign-channel"}), /other than the active/i);
  const decision = channelPerformanceDecisionContext({root});
  assert.equal(decision.advisoryOnly, true);
  assert.equal(decision.mayMutateCreativeContract, false);
  assert.equal(decision.mayCrossChannel, false);
  assert.equal(decision.activationBoundary, "POST_V1_MEASURED_CANARY_GATED");
  fs.rmSync(root, {recursive: true, force: true});
}

// A genuine Studio export remains a supported first-party input lane. The unit fixture is only a
// parser/contract shape: it carries no production claim and requires no live Google network/auth.
{
  const root = engineRoot(), doc = pack("studio-channel", "Studio Channel");
  initializeProfilePackWorkspace({root, pack: doc});
  const platformChannelId = "UCcccccccccccccccccccccc";
  const ownerRel = "production/analytics/raw/studio-owned-channel.json";
  const ownerFile = put(root, ownerRel, {kind: "youtube#channelListResponse", items: [{kind: "youtube#channel", id: platformChannelId, snippet: {title: doc.channel.name}}]});
  const ownership = {kind: "youtube-data-api-owned-channel-response", path: ownerRel, sha256: sha(fs.readFileSync(ownerFile)), request: {mine: true}};
  const videoId = "studio-video-1", publishedAt = "2026-08-01T00:00:00.000Z", observedAt = "2026-08-10T00:00:00.000Z";
  const metrics = {impressions: 15000, views: 4200, browseCtr: 0.055, averageViewDurationSec: 195};
  const videoRel = "production/analytics/raw/studio-video.json";
  const videoFile = put(root, videoRel, {kind: "youtube#videoListResponse", pageInfo: {totalResults: 1, resultsPerPage: 1}, items: [{kind: "youtube#video", id: videoId, snippet: {publishedAt, channelId: platformChannelId, title: "Studio video", channelTitle: doc.channel.name, liveBroadcastContent: "none"}}]});
  const rawRel = "production/analytics/raw/studio-export.csv";
  const rawFile = put(root, rawRel, `Date,Video,Impressions,Impressions click-through rate (%),Views,Average view duration\n2026-08-10,${videoId},15000,5.5%,4200,03:15\n`);
  const raw = [{kind: "youtube-data-api-video-response", path: videoRel, sha256: sha(fs.readFileSync(videoFile))},{kind: "youtube-studio-export", path: rawRel, sha256: sha(fs.readFileSync(rawFile))}];
  const sourceRel = "production/analytics/raw/studio-normalized.json";
  const normalized = {schemaVersion: 1, kind: "youtube-performance-normalization", channelId: doc.channelId, platformChannelId, videoId, publishedAt, observedAt, metrics, provenance: {ownership, raw}};
  const sourceFile = put(root, sourceRel, normalized);
  const observation = {schemaVersion: 2, kind: "youtube-performance-observation", channelId: doc.channelId, platformChannelId, videoId, publishedAt, observedAt, source: {kind: "youtube-studio-export", path: sourceRel, sha256: sha(fs.readFileSync(sourceFile)), ownership, raw}, metrics};
  assert.equal(ingestChannelPerformance({root, observation}).inserted, true, "Studio CSV metrics must remain ingestible when exact raw bytes and owned UC provenance are retained");
  fs.rmSync(root, {recursive: true, force: true});
}

// Operator backend: snapshot is a projection only; secret-bearing raw job fields are not exposed.
// Mutations require exact snapshot binding + Grocery Verdict EP002 exact-engine eligibility and delegate to
// existing package routes through a shell-free launcher rather than editing state directly.
{
  const root = temp(); copy(root, "production/SUPERVISOR_POLICY.json");
  const operatorEpisode = `EP${String(201).padStart(3, "0")}`;
  put(root, "production/jobs/job-a/job.json", {jobId: "job-a", episode: operatorEpisode, channel: "Operator Channel", state: {status: "claimed", lastProgressStage: "S07", warnings: ["SECRET=must-not-project"]}});
  put(root, "production/jobs/codespace-build1-writer-lease/.supervisor-lease/owner.json", {instanceId: "engineering-writer", pid: 12345, heartbeatAt: "2026-09-02T18:00:00.000Z"});
  put(root, "production/completed/broken/job.json", "{not-json\n");
  const eligible = () => ({status: "GROCERY_EP002_EXACT_ENGINE_ELIGIBLE", eligible: true, episode: "EP002", channel: "Grocery Verdict", currentEngine: {manifestAligned: true, manifestCommit: "a".repeat(40), fingerprint: "b".repeat(64)}, passed: {jobId: "grocery-ep002"}, failures: []});
  const ineligible = () => ({status: "NOT_YET_PROVEN", eligible: false, episode: "EP002", channel: "Grocery Verdict", currentEngine: null, passed: null, failures: ["not proven"]});
  const snapshot = projectOperatorState({root, realAcceptanceEvaluator: eligible, now: () => "2026-09-02T18:00:00.000Z"});
  assert.equal(snapshot.jobs.length, 2);
  assert.equal(snapshot.jobs.some(job => job.jobId === "codespace-build1-writer-lease"), false, "lease-only engineering infrastructure must not be projected or selectable as an unfinished production job");
  assert.equal(snapshot.jobs.some(job => job.status === "unreadable" && job.jobId === "broken"), true, "operator projection must surface malformed durable job directories instead of silently hiding them");
  assert.equal(JSON.stringify(snapshot).includes("must-not-project"), false, "operator projection must not expose arbitrary raw job warnings/secrets");
  assert.equal(snapshot.realProductionAcceptance.episode, "EP002");
  assert.equal(snapshot.realProductionAcceptance.channel, "Grocery Verdict");
  assert.equal(Object.prototype.hasOwnProperty.call(snapshot, "productionPromotion"), false, "operator state must not retain the legacy three-real/two-context promotion dependency");
  const request = {schemaVersion: 1, command: "run-once", expectedSnapshotSha256: snapshot.snapshotSha256, jobId: "job-a", episode: operatorEpisode};
  const blockedSnapshot = projectOperatorState({root, realAcceptanceEvaluator: ineligible, now: () => "2026-09-02T18:00:00.000Z"});
  assert.throws(() => planOperatorCommand({root, request: {...request, expectedSnapshotSha256: blockedSnapshot.snapshotSha256}, realAcceptanceEvaluator: ineligible}), /Grocery Verdict EP002.*exact current protected engine/i);
  const calls = [];
  const launcher = {run: value => { calls.push(value); return {status: 0, stdout: "Authorization: Bearer top-secret-value", stderr: ""}; }};
  const result = executeOperatorCommand({root, request, realAcceptanceEvaluator: eligible, launcher});
  assert.equal(result.execution.ok, true);
  assert.equal(operatorControlCliExitCode(result), 0, "successful delegated operator execution remains shell-successful");
  assert.equal(result.execution.stdout.includes("top-secret-value"), false, "operator command output must be secret-redacted before reaching a UI client");
  assert.deepEqual(calls, [{packageScript: "autopilot", argv: ["--once"]}], "guarded operator command delegates to the existing canonical package route");
  const failed = executeOperatorCommand({root, request, realAcceptanceEvaluator: eligible, launcher: {run: () => ({status: 9, stdout: "", stderr: "failed"})}});
  assert.equal(failed.execution.ok, false);
  assert.equal(operatorControlCliExitCode(failed), 2, "delegated operator execution failure must be nonzero at the CLI boundary");
  assert.throws(() => planOperatorCommand({root, request: {...request, expectedSnapshotSha256: "0".repeat(64)}, realAcceptanceEvaluator: eligible}), /snapshot is stale/i);
  fs.rmSync(root, {recursive: true, force: true});
}

console.log("test_phase2_backend: PASS (operator projection/guarded commands, ProfilePack provenance bootstrap, channel-attributed CTR/AVD learning anti-fabrication/isolation)");
