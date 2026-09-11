import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {PROFILE_PACK_RECEIPT, validateProfilePackReceipt} from "./profile_pack.mjs";
import {CHANNEL_PERFORMANCE_LEDGER, channelPerformanceDecisionContext, reduceChannelPerformance, validateChannelPerformanceEvidence} from "./channel_performance_learning.mjs";

export const CHANNEL_PERFORMANCE_ACCEPTANCE_KIND = "ctr-avd-learning-integration";
export const CHANNEL_PERFORMANCE_ACCEPTANCE_RELATIVE = "build/runtime/acceptance/build1-goal/ctr-avd-learning.json";
export const CHANNEL_PERFORMANCE_IMPORT_ROOT = "production/analytics/imports/";
export const CHANNEL_PERFORMANCE_RAW_IMPORT_ROOT = "production/analytics/imports/raw/";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const norm = value => String(value || "").replaceAll("\\", "/");
const atomicJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
};

function gitHead(root) {
  const result = spawnSync("git", ["-c", `safe.directory=${path.resolve(root)}`, "-C", root, "rev-parse", "HEAD"], {encoding: "utf8", windowsHide: true, shell: false});
  const head = result.status === 0 ? String(result.stdout || "").trim().toLowerCase() : null;
  if (!/^[a-f0-9]{40}$/.test(String(head || ""))) throw new Error("CTR/AVD acceptance requires a current Git HEAD");
  return head;
}

function gitTracked(root, relative) {
  const result = spawnSync("git", ["-c", `safe.directory=${path.resolve(root)}`, "-C", root, "ls-files", "--error-unmatch", "--", relative], {encoding: "utf8", windowsHide: true, shell: false});
  return result.status === 0;
}

function latestPerVideo(rows) {
  const latest = new Map();
  for (const row of rows || []) {
    const prior = latest.get(row.videoId);
    if (!prior || Date.parse(row.observedAt) > Date.parse(prior.observedAt)) latest.set(row.videoId, row);
  }
  return [...latest.values()].sort((a, b) => String(a.videoId).localeCompare(String(b.videoId)));
}

export function evaluateChannelPerformanceAcceptance({root = process.cwd()} = {}) {
  const failures = [];
  const profile = validateProfilePackReceipt(root);
  if (!profile.ok) failures.push(...profile.errors);
  let evidence = null, reduction = null, decision = null;
  try { evidence = validateChannelPerformanceEvidence({root}); }
  catch (error) { failures.push(`performance evidence validation failed: ${error.message}`); }
  if (evidence && !evidence.ok) failures.push(...evidence.failures);
  try { reduction = reduceChannelPerformance({root, write: false}); }
  catch (error) { failures.push(`performance reduction failed: ${error.message}`); }
  try { decision = channelPerformanceDecisionContext({root}); }
  catch (error) { failures.push(`performance decision context failed: ${error.message}`); }
  const latest = latestPerVideo(evidence?.observations || []);
  if (latest.length < 3) failures.push("CTR/AVD acceptance requires at least three distinct videos with evidence-bound analytics observations");
  const platformChannelIds = [...new Set(latest.map(row => String(row?.platformChannelId || "")))].filter(Boolean);
  if (platformChannelIds.length !== 1 || !/^UC[A-Za-z0-9_-]{22}$/.test(platformChannelIds[0] || "")) failures.push("CTR/AVD acceptance requires one OAuth-owned YouTube UC channel binding across the entire cohort");
  for (const row of latest) {
    const sourcePath = norm(row?.source?.path);
    if (!sourcePath.startsWith(CHANNEL_PERFORMANCE_IMPORT_ROOT) || sourcePath.startsWith(CHANNEL_PERFORMANCE_RAW_IMPORT_ROOT)) failures.push(`${row.videoId}: normalized accepted input must live directly under ${CHANNEL_PERFORMANCE_IMPORT_ROOT}`);
    if (gitTracked(root, sourcePath)) failures.push(`${row.videoId}: accepted analytics normalization must be an external runtime import, not a Git-tracked fixture/source file`);
    if (!["youtube-analytics-export", "youtube-studio-export"].includes(row?.source?.kind)) failures.push(`${row.videoId}: source kind is not an approved YouTube analytics export`);
    const provenance = [row?.source?.ownership, ...(row?.source?.raw || [])].filter(Boolean);
    for (const item of provenance) {
      const provenancePath = norm(item?.path);
      if (!provenancePath.startsWith(CHANNEL_PERFORMANCE_RAW_IMPORT_ROOT)) failures.push(`${row.videoId}: retained raw first-party provenance must live under ${CHANNEL_PERFORMANCE_RAW_IMPORT_ROOT}`);
      if (gitTracked(root, provenancePath)) failures.push(`${row.videoId}: retained raw first-party provenance must be an external runtime import, not a Git-tracked fixture/source file`);
    }
  }
  if (reduction?.status !== "MEASURED_SAMPLE" || Number(reduction?.sample?.matureVideos || 0) < 3) failures.push("CTR/AVD acceptance requires at least three mature videos under the reducer's bounded maturity rule");
  if (!reduction?.signals?.browseCtr || reduction.signals.browseCtr.videos < 3 || ["INSUFFICIENT_SAMPLE", "UNKNOWN"].includes(reduction.signals.browseCtr.status)) failures.push("CTR/AVD acceptance requires measured Browse CTR across at least three mature videos");
  if (!reduction?.signals?.averageViewDurationSec || reduction.signals.averageViewDurationSec.videos < 3 || reduction.signals.averageViewDurationSec.status !== "MEASURED") failures.push("CTR/AVD acceptance requires measured average view duration across at least three mature videos");
  if (!decision || decision.advisoryOnly !== true || decision.mayMutateCreativeContract !== false || decision.mayCrossChannel !== false) failures.push("performance future-decision context lost its advisory/channel-isolated truth boundary");
  if (decision && reduction?.ledgerSha256 && decision.sourceLedgerSha256 !== reduction.ledgerSha256) failures.push("performance decision context is not bound to the current evidence ledger");
  return {
    schemaVersion: 1,
    status: failures.length ? "NOT_YET_PROVEN" : "REAL_CTR_AVD_INPUT_ELIGIBLE",
    eligible: failures.length === 0,
    failures,
    channelId: profile.ok ? profile.receipt.channelId : null,
    channelName: profile.ok ? profile.receipt.channelName : null,
    platformChannelId: platformChannelIds.length === 1 ? platformChannelIds[0] : null,
    profilePackSha256: profile.ok ? profile.receipt.packSha256 : null,
    ledgerSha256: evidence?.ledgerSha256 || null,
    videoIds: latest.map(row => row.videoId),
    sources: latest.map(row => ({
      videoId: row.videoId, platformChannelId: row.platformChannelId, path: norm(row.source.path), sha256: row.source.sha256, kind: row.source.kind,
      ownership: {...row.source.ownership, path: norm(row.source.ownership?.path)},
      raw: (row.source.raw || []).map(item => ({...item, path: norm(item.path)})),
    })),
    reduction,
    decision,
    truthBoundary: "Eligibility requires a hash-bound normalization that revalidates every submitted metric against retained raw first-party YouTube Analytics/Reporting or Studio bytes on one shared date/day measurement window, one retained first-party YouTube video response binding each videoId/publishedAt to the owned UC, plus one retained OAuth-owned UC channel response across >=3 mature videos with CTR and AVD. The reducer remains advisory and channel-isolated.",
  };
}

export function verifyChannelPerformanceAcceptance(root, {doc, head, evaluator = evaluateChannelPerformanceAcceptance} = {}) {
  const live = evaluator({root}), failures = [];
  if (live.eligible !== true) failures.push(...(live.failures || ["real CTR/AVD inputs are not eligible"]));
  if (String(doc?.gitHead || "").toLowerCase() !== String(head || "").toLowerCase()) failures.push("CTR/AVD acceptance receipt is not bound to current exact HEAD");
  if (doc?.channelId !== live.channelId) failures.push("CTR/AVD acceptance channel differs from live ProfilePack channel");
  if (doc?.channelName !== live.channelName) failures.push("CTR/AVD acceptance channel name differs from live ProfilePack channel");
  if (doc?.platformChannelId !== live.platformChannelId) failures.push("CTR/AVD acceptance owned YouTube UC channel differs from live raw provenance");
  if (doc?.profilePackSha256 !== live.profilePackSha256) failures.push("CTR/AVD acceptance ProfilePack hash differs from live channel provenance");
  if (doc?.ledgerSha256 !== live.ledgerSha256) failures.push("CTR/AVD acceptance ledger hash differs from current validated analytics evidence");
  if (JSON.stringify(doc?.videoIds || []) !== JSON.stringify(live.videoIds || [])) failures.push("CTR/AVD acceptance video cohort differs from the current validated mature input cohort");
  return {ok: failures.length === 0, failures, live};
}

export function writeChannelPerformanceAcceptance({root = process.cwd(), head = null, evaluator = evaluateChannelPerformanceAcceptance, now = () => new Date().toISOString()} = {}) {
  const currentHead = String(head || gitHead(root)).toLowerCase();
  const live = evaluator({root});
  if (live.eligible !== true) return {ok: false, failures: live.failures, receipt: null};
  const evidenceByPath = new Map();
  const bindEvidence = row => {
    const prior = evidenceByPath.get(row.path);
    if (prior && prior.sha256 !== row.sha256) throw new Error(`CTR/AVD evidence path ${row.path} is bound to conflicting hashes`);
    evidenceByPath.set(row.path, row);
  };
  bindEvidence({path: PROFILE_PACK_RECEIPT, sha256: sha(fs.readFileSync(path.join(root, ...PROFILE_PACK_RECEIPT.split("/"))))});
  bindEvidence({path: CHANNEL_PERFORMANCE_LEDGER, sha256: sha(fs.readFileSync(path.join(root, ...CHANNEL_PERFORMANCE_LEDGER.split("/"))))});
  for (const row of live.sources) {
    bindEvidence({path: row.path, sha256: row.sha256});
    bindEvidence({path: row.ownership.path, sha256: row.ownership.sha256});
    for (const raw of row.raw || []) bindEvidence({path: raw.path, sha256: raw.sha256});
  }
  const evidence = [...evidenceByPath.values()].sort((a, b) => a.path.localeCompare(b.path));
  const receipt = {
    schemaVersion: 1,
    status: "PASS",
    kind: CHANNEL_PERFORMANCE_ACCEPTANCE_KIND,
    gitHead: currentHead,
    checks: [
      {id: "hash-bound-normalization-and-raw-first-party-inputs", status: "PASS"},
      {id: "oauth-owned-uc-channel-binding", status: "PASS"},
      {id: "three-mature-video-pattern", status: "PASS"},
      {id: "ctr-and-avd-measured", status: "PASS"},
      {id: "channel-isolated-advisory-decision-consumer", status: "PASS"},
    ],
    evidence,
    channelId: live.channelId,
    channelName: live.channelName,
    platformChannelId: live.platformChannelId,
    profilePackSha256: live.profilePackSha256,
    ledgerSha256: live.ledgerSha256,
    videoIds: live.videoIds,
    acceptedAt: now(),
    productionProven: false,
    truthBoundary: "Real-input CTR/AVD learning integration acceptance only. Normalized metrics are admissible only when re-derived from retained raw first-party YouTube bytes on one shared date/day measurement window, each videoId/publishedAt is bound by retained first-party YouTube video metadata to the OAuth-owned UC channel, and the owner response is retained; this receipt cannot cross channels, mutate creative authority, or mark the engine production-proven.",
  };
  const checked = verifyChannelPerformanceAcceptance(root, {doc: receipt, head: currentHead, evaluator});
  if (!checked.ok) return {ok: false, failures: checked.failures, receipt: null};
  const file = path.join(root, ...CHANNEL_PERFORMANCE_ACCEPTANCE_RELATIVE.split("/"));
  atomicJson(file, receipt);
  return {ok: true, failures: [], receipt, file: CHANNEL_PERFORMANCE_ACCEPTANCE_RELATIVE};
}
