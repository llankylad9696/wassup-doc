// Credited fair-use excerpt policy: loading, admission mode, strike guard and the runtime caps. A leaf module (no stage imports)
// so the P07 mix gate and the P10 compile gate apply one copy of the caps (user 2026-10-23: "stays well within youtube's policies
// always" - the caps are enforced where shots are chosen, not only where the episode is compiled).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {FAIR_USE_RIGHTS_BASIS, isFallbackRightsBasis} from "./rights_licenses.mjs";

const fail = (code, message) => Object.assign(new Error(message), {code});
const hashBytes = value => crypto.createHash("sha256").update(value).digest("hex");
export const FAIR_USE_POLICY_FILE = "build/config/credited_excerpt_policy.json";
export const fairUseBounds = policy => policy?.fallbackRightsBasis?.[FAIR_USE_RIGHTS_BASIS];
// "relevance" (user ruling 2026-10-23): fair-use competes with open licences on the judge grade. The earlier mode admitted it
// only where no open-licence candidate covered the requirement. Every reader asks fairUseFallbackOnly so the modes never mix.
export const FAIR_USE_ADMISSION_MODES = Object.freeze(["relevance", "no-open-licence-candidate-for-requirement"]);
export const fairUseFallbackOnly = policy => fairUseBounds(policy)?.admission === "no-open-licence-candidate-for-requirement";
const CAP_FIELDS = ["maximumClipSeconds", "maximumTotalSecondsPerSourcePerEpisode", "maximumEpisodeRuntimeShare", "maximumYoutubeRuntimeShare", "maximumContinuousThirdPartySeconds"];

export function loadFairUsePolicy(root) {
  const bytes = fs.readFileSync(path.resolve(root, FAIR_USE_POLICY_FILE)), policy = JSON.parse(bytes.toString("utf8")), row = fairUseBounds(policy);
  const guard = policy.strikeGuard?.classes;
  if (!policy.allowedRightsBasis?.includes(FAIR_USE_RIGHTS_BASIS) || !FAIR_USE_ADMISSION_MODES.includes(row?.admission)
    || !Array.isArray(guard) || !guard.length || guard.some(entry => !entry?.id || !Array.isArray(entry.terms) || !entry.terms.length)
    || !Array.isArray(row.mediaTypes) || !row.mediaTypes.length
    || [...CAP_FIELDS.map(key => policy[key]), row.maximumPreviewSeconds, row.maximumSourceDurationSec, row.maximumHeight].some(value => !Number.isFinite(value) || value <= 0)
    || policy.maximumYoutubeRuntimeShare > policy.maximumEpisodeRuntimeShare)
    throw fail("SCHEMA_MISMATCH", "credited excerpt policy does not declare valid fair-use bounds");
  return {policy, sha256: hashBytes(bytes)};
}
// User 2026-10-23 (verbatim): "Turn off automated YouTube audiovisual downloads; keep YouTube for metadata/research only and use
// creator-permission or licensed YouTube clips only when I supply them." Downloading YouTube audiovisual media conflicts with
// YouTube's Terms/API developer policies whatever the copyright basis, so the youtube media route is out of every automated
// discovery, recovery and transfer unless the policy itself permits it. Fails closed: no policy file or no discovery block = blocked.
export function automatedDownloadBlockedProviders(root) {
  if (!fs.existsSync(path.resolve(root, FAIR_USE_POLICY_FILE))) return ["youtube"];
  const discovery = JSON.parse(fs.readFileSync(path.resolve(root, FAIR_USE_POLICY_FILE), "utf8")).discovery;
  const allowed = discovery?.automatedYouTubeAudiovisualDownload === true || Object.values(discovery?.automatedYouTubeAudiovisualDownloadByRightsBasis || {}).some(value => value === true);
  return allowed ? [] : ["youtube"];
}
// A root without the policy cannot admit any fair-use pair (buildFairUseAdmission fails closed), so the strict order applies.
export const fairUseFallbackOnlyAt = root => !fs.existsSync(path.resolve(root, FAIR_USE_POLICY_FILE)) || fairUseFallbackOnly(loadFairUsePolicy(root).policy);

const pick = (value, dotted) => dotted.split(".").reduce((row, key) => row?.[key], value);
const escapeRe = value => value.replace(/[.*+?^${}()|[\]\\]/g, match => "\\" + match);
// Strike guard: claimant identities whose footage draws Content ID claims or takedowns (networks, footage houses, studios,
// leagues, labels). A match refuses the fair-use basis; open-licence and public-domain records are never touched.
export function strikeGuardMatch(candidate, policy) {
  const guard = policy?.strikeGuard; if (!guard || !guard.appliesTo?.includes(String(candidate?.rights?.license || "").toLowerCase())) return null;
  const text = (guard.matchFields || []).map(field => pick(candidate, field)).filter(value => typeof value === "string" && value.trim()).join("\n");
  for (const row of guard.classes || []) for (const term of row.terms || []) if (new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(term)}(?![\\p{L}\\p{N}])`, "iu").test(text)) return {classId: row.id, term, reason: row.reason};
  return null;
}

/**
 * Cap violations for timed fair-use uses. uses: [{startMs, endMs, sourceKey, providerId}] for every fair-use shot; runtimeMs: the
 * episode (or allocated) runtime. Runs of fair-use shots closer than 250 ms count as one continuous stretch of third-party picture.
 */
export function fairUseCapViolations({policy, uses = [], runtimeMs}) {
  const violations = [], clip = policy.maximumClipSeconds * 1000, perSource = policy.maximumTotalSecondsPerSourcePerEpisode * 1000, run = policy.maximumContinuousThirdPartySeconds * 1000;
  const rows = uses.map(row => ({...row, ms: row.endMs - row.startMs})).sort((a, b) => a.startMs - b.startMs);
  for (const row of rows) if (!Number.isSafeInteger(row.ms) || row.ms <= 0 || row.ms > clip) violations.push({key: "fairUse.clipSeconds", actual: row.ms / 1000, target: policy.maximumClipSeconds, sourceKey: row.sourceKey, startMs: row.startMs});
  const totals = new Map(); for (const row of rows) totals.set(row.sourceKey, (totals.get(row.sourceKey) || 0) + row.ms);
  for (const [sourceKey, ms] of totals) if (ms > perSource) violations.push({key: "fairUse.perSourceSeconds", actual: ms / 1000, target: policy.maximumTotalSecondsPerSourcePerEpisode, sourceKey});
  const total = rows.reduce((sum, row) => sum + row.ms, 0), youtube = rows.filter(row => row.providerId === "youtube").reduce((sum, row) => sum + row.ms, 0);
  if (runtimeMs > 0 && total > Math.floor(policy.maximumEpisodeRuntimeShare * runtimeMs)) violations.push({key: "fairUse.runtimeShare", actual: total / runtimeMs, target: policy.maximumEpisodeRuntimeShare});
  if (runtimeMs > 0 && youtube > Math.floor(policy.maximumYoutubeRuntimeShare * runtimeMs)) violations.push({key: "fairUse.youtubeRuntimeShare", actual: youtube / runtimeMs, target: policy.maximumYoutubeRuntimeShare});
  let start = null, end = null;
  const closeRun = () => { if (start !== null && end - start > run) violations.push({key: "fairUse.continuousSeconds", actual: (end - start) / 1000, target: policy.maximumContinuousThirdPartySeconds, startMs: start}); };
  for (const row of rows) { if (start === null || row.startMs - end >= 250) { closeRun(); start = row.startMs; end = row.endMs; } else end = Math.max(end, row.endMs); }
  closeRun();
  return violations;
}

/** P07 allocation view: the caps over allocated shots, runtime = the allocated span. Empty when the root has no policy. */
export function assessFairUseAllocation({root, beats = [], candidates = []}) {
  if (!root || !fs.existsSync(path.resolve(root, FAIR_USE_POLICY_FILE))) return [];
  const {policy} = loadFairUsePolicy(root), byId = new Map(candidates.map(row => [row.candidateId, row]));
  const uses = beats.flatMap(beat => { const candidate = byId.get(beat.candidateId); return isFallbackRightsBasis(candidate?.rights?.license) ? [{startMs: beat.wordStartMs, endMs: beat.wordEndMs, sourceKey: `${candidate.providerId}:${candidate.providerItemId}`, providerId: candidate.providerId}] : []; });
  const starts = beats.map(row => row.wordStartMs).filter(Number.isFinite), ends = beats.map(row => row.wordEndMs).filter(Number.isFinite);
  return uses.length ? fairUseCapViolations({policy, uses, runtimeMs: starts.length ? Math.max(...ends) - Math.min(...starts) : 0}) : [];
}
