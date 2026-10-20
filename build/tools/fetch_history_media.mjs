#!/usr/bin/env node
import {computeS12ReuseIdentity} from "./lib/s12_reuse_identity.mjs";
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import os from "node:os";
import crypto from "node:crypto";
import {createRequire} from "node:module";
import sharp from "sharp";
import {spawn, spawnSync} from "node:child_process";
import {loadEnv, credential} from "./lib/env.mjs";
import {readJson, writeJson, safeName, sha256File, timestamp, flagValue, renameWithRetry} from "./lib/files.mjs";
import {redactPersistedSecrets, redactSecretText} from "./lib/secret_redaction.mjs";
import {asEngineDefect,assertBatchHash,isProviderMaterializationError,mergeS14Annotations,ProviderMaterializationError,restoreS14ProgressAnnotations,writeCandidateBatchAtomic} from "./lib/candidate_batch_integrity.mjs";
import {candidateReviewArtifactsValidator} from "./lib/recovery_resolver.mjs";
import {download, redactSensitiveText, requestJson, setDefaultUserAgent} from "./lib/http.mjs";
import {searchProvider, providerCorpusFingerprint, CORPUS_STATE_UNKNOWN, assessCandidateRelevance} from "./lib/provider_clients.mjs";
import {ensureFreshRelevance} from "./lib/relevance_derivation.mjs";
import {validateSelection, requiredImageMinWidth, SHORTLIST_MAX} from "./lib/review.mjs";
import {effectiveActionRequirement} from "./lib/action_intent.mjs";
import {planBindingValid, planContentHash, stampPlanBinding} from "./lib/plan_binding.mjs";
import {candidateBatchPoolBinding,candidateBatchSemanticBinding,computeBatchHash} from "./lib/batch_hash.mjs";
import {hashCanonical} from "./lib/media_flow_identity.mjs";
import {dispatchS12CandidateFlow, harvestPoolFirst, poolBatchMatchesPlan, publishCompletePoolBatch, selectS12Flow} from "./lib/media_pool_adapter.mjs";
import {candidateIdentitySha256} from "./lib/candidate_identity.mjs";
import {buildReuseIdentityFromPaths} from "./lib/reuse_identity.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {autoLogInvocation} from "./lib/invocation_log.mjs";
import {flattenedQueries, normalizeSearchPasses, validateSearchPasses, apiTiers, relevantProviders as sharedRelevantProviders, minimumComparisons as sharedMinimumComparisons, adaptiveSearchCoverage, narrativeStockVideoCoverage, genericNarrativeVideoQueries, providerQueryJobs, fallbackProviderEntries, normalizeFallbackCandidate, GENERIC_STOCK_VIDEO_PROVIDERS} from "./lib/sourcing_policy.mjs";
import {mediaSearchConcurrencyPolicy, mediaSearchProviderConcurrency} from "./lib/provider_rate_limits.mjs";
import {summarizeS12ProviderTiming} from "./lib/s12_provider_timing.mjs";
import {buildProviderCoverageBinding,loadDegradedProviderIds,mediaSearchRegistry} from "./lib/provider_essentiality.mjs";
import {isFixtureEpisode, FIXTURE_PROVIDER_ID} from "./lib/fixture_episode.mjs";
import {episodeFrom} from "./lib/stage_journal.mjs";
import {CANONICAL_ROOT, findMatches as libraryFindMatches, registerEntry as libraryRegisterEntry, tagsFor as libraryTagsFor, measureLibraryFile, refetchLibraryEntry} from "./media_library.mjs";
import {consumeThenEvict, loadDiskBudgetConfig, recipeAwareHashStatus} from "./lib/disk_budget.mjs";
import {checkFaces} from "./lib/face_check.mjs";
import {classifyExpansionRequest,EXPANSION_REQUEST_STATE} from "./lib/review_frontier.mjs";
import {mediaObjectCachePaths} from "./lib/media_object_paths.mjs";
import {createSourceQueryTelemetry, sourceQueryDescriptor, validateSourceWorkItem, failSourceQueryContractIdentity} from "./lib/source_query_contract.mjs";
import {isModel3dFormat, model3dReviewArtifact, MODEL3D_REVIEW_ARTIFACT} from "./lib/model3d_asset_class.mjs";
import {renderTurntableContactSheet} from "./lib/model3d_turntable.mjs";
import {resolveYoutubeChannelPolicy} from "./lib/sot_plan.mjs";
import {repairCandidateBatch} from "./repair_candidate_batch_integrity.mjs";
import {inspectMediaPreflightFreshness} from "./lib/media_preflight_freshness.mjs";
import {isPreDispatchReviewGap} from "./lib/llm_limits.mjs";
import {disqualify} from "./lib/candidate_eligibility.mjs";
import {buildNarrativeVideoTopicPools, loadScriptBeatIndex} from "./lib/media_role_policy.mjs";
import {makeRegisteredYoutubeExcerpt} from "./lib/registered_youtube_excerpt.mjs";
import {consumePoolSlice, createPoolSliceConsumerQueue, mergePoolSliceS14Annotations, poolSliceReviewCallback, poolSliceStreamDirectory, poolStreamReviewDirectory, readPoolStreamingPolicy, resolvePoolStreamReviewDirectory} from "./lib/pool_slice_stream.mjs";
import {createCoalescedCheckpointWriter, readPoolSourcingPolicy} from "./lib/coalesced_checkpoint_writer.mjs";
import {preparePoolSliceReview, validatePoolSliceReviewOutput} from "./pool_slice_review.mjs";
import {requireStageContext} from "./lib/stage_context.mjs";
import {contentClassFor, providerFitsContentClass, providerProfileSupportsMediaType} from "./lib/sourcing_query_planner.mjs";
import {createS12PoolRouting} from "./lib/s12_pool_routing.mjs";
import {YT_DLP_JS_RUNTIME_ARGS} from "./lib/yt_dlp_args.mjs";

export {buildPoolSearchJobs, poolOutputMediaType, selectS12Flow} from "./lib/media_pool_adapter.mjs";
export {createS12PoolRouting} from "./lib/s12_pool_routing.mjs";

const require = createRequire(import.meta.url);

// BOUNDED HASH MEMO (2026-08-17): a shared source may fan out to dozens of beat aliases. The
// materializer used to hash that same source/object/artifact once per alias, even though this
// process never mutates those files in place. Memoize only within this run and bind the entry to
// the full file stat tuple; a rewrite, replacement, or truncation invalidates the entry before it
// can be reused. The cap prevents a pathological shortlist from turning this optimization into a
// second unbounded cache. Evidence still records and verifies the real SHA-256 value.
const HASH_MEMO_LIMIT = 4096;
const hashMemo = new Map();
function memoizedSha256File(file) {
  const absolute = path.resolve(file);
  let stat;
  try { stat = fs.statSync(absolute); }
  catch { return sha256File(absolute); }
  const signature = `${stat.dev}|${stat.ino}|${stat.size}|${stat.mtimeMs}|${stat.ctimeMs}`;
  const prior = hashMemo.get(absolute);
  if (prior?.signature === signature) return prior.hash;
  const hash = sha256File(absolute);
  if (hashMemo.size >= HASH_MEMO_LIMIT) hashMemo.delete(hashMemo.keys().next().value);
  hashMemo.set(absolute, {signature, hash});
  return hash;
}

// Library-sourced candidates carry an absolute local path (not an http(s) URL) in downloadUrl.
// Everywhere the pipeline would otherwise fetch a URL, route through this so a verified reuse
// never re-downloads anything -- it is already on disk.
function extnameOf(url) {
  return /^https?:\/\//i.test(url) ? path.extname(new URL(url).pathname) : path.extname(url);
}

// Pixabay's downloadUrl is a signed link that expires (see the 2026-08-02 apply-time incident note
// at its call site) -- Pixabay's own API supports a direct id lookup that reissues a fresh signed
// URL for the exact same asset, so this never changes WHICH media is used, only the transient link.
async function refreshPixabayUrl(providerId, mediaType, env) {
  const key = credential(env, "PIXABAY_API_KEY");
  if (!key) throw new Error("PIXABAY_API_KEY missing");
  const video = mediaType === "video";
  const data = await requestJson(`https://pixabay.com/api/${video ? "videos/" : ""}?key=${key}&id=${encodeURIComponent(providerId)}`);
  const hit = (data.hits || [])[0];
  if (!hit) throw new Error(`pixabay id ${providerId} not found on refresh`);
  if (video) {
    const renditions = Object.values(hit.videos || {}).filter(f => f?.url);
    const file = renditions.sort((a, b) => Math.abs(Number(a.width || 0) - 1920) - Math.abs(Number(b.width || 0) - 1920))[0];
    if (!file?.url) throw new Error(`pixabay id ${providerId} refresh returned no usable video rendition`);
    return file.url;
  }
  if (!hit.largeImageURL) throw new Error(`pixabay id ${providerId} refresh returned no largeImageURL`);
  return hit.largeImageURL;
}

async function materializeSource(url, dest, opts = {}) {
  if (/^https?:\/\//i.test(url)) return download(url, dest, opts);
  if (!fs.existsSync(url)) throw new Error(`library media file missing on disk: ${url}`);
  fs.mkdirSync(path.dirname(dest), {recursive: true});
  fs.copyFileSync(url, dest);
  const bytes = fs.statSync(dest).size;
  return {bytes, contentType: "", detectedKind: opts.expectedKind || ""};
}

// youtube-transformative candidates carry a watch URL, not a direct file -- yt-dlp resolves and
// downloads it. Same fallback resolution as study_competitor.mjs / provider_clients.mjs's youtube
// adapter (yt-dlp may only be reachable via `python -m yt_dlp` on this machine).
function resolveYtDlpBin() {
  if(process.env.YT_DLP_PATH&&fs.existsSync(process.env.YT_DLP_PATH))return {cmd:process.env.YT_DLP_PATH,pre:[]};
  const bare = spawnSync("yt-dlp", ["--version"], {shell:false, windowsHide:true, encoding:"utf8"});
  if (bare.status === 0) return {cmd:"yt-dlp", pre:[]};
  return {cmd:"python", pre:["-m", "yt_dlp"]};
}

function isYtDlpTransportFailure(error) {
  return /^(?:ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_SOCKET)$/i.test(String(error?.code || "")) ||
    /network|fetch failed|socket|timed out|terminated|other side closed/i.test(String(error?.message || error));
}

// 176-item apply batches include ~35+ distinct YouTube sources fetched serially with no resume --
// a single momentary 403 (YouTube-side signature/CDN hiccup, confirmed transient by immediate
// manual retries succeeding against the same ID) previously killed the whole batch and forced a
// full from-scratch re-download. Retry a bounded number of times with backoff before failing for
// real, since the failure class is genuinely transient, not a code or data bug.
export async function materializeYoutubeSource(url, dest, {maxDurationSec = 300, attempts = 3, resolveBin = resolveYtDlpBin, spawn = spawnSync, sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))} = {}) {
  const {cmd, pre} = resolveBin();
  fs.mkdirSync(path.dirname(dest), {recursive:true});
  let lastError = "";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const result = spawn(cmd, [...pre, ...YT_DLP_JS_RUNTIME_ARGS, url, "-f", "bv*[height<=1080]+ba/b[height<=1080]", "--merge-output-format", "mp4", "--match-filter", `duration<=${maxDurationSec}`, "-o", dest, "--no-warnings"], {shell:false, windowsHide:true, encoding:"utf8", timeout:180000, maxBuffer:64e6});
    if (result.status === 0 && fs.existsSync(dest)) {
      const bytes = fs.statSync(dest).size;
      return {bytes, contentType:"video/mp4", detectedKind:"video"};
    }
    if (result.error && !isYtDlpTransportFailure(result.error)) throw result.error;
    if (result.signal || result.status == null && !result.error) throw new Error(`yt-dlp exited abnormally${result.signal ? ` with signal ${result.signal}` : ""}`);
    lastError = redactSensitiveText(result.stderr || result.error?.message || "unknown error").slice(-800);
    if (fs.existsSync(dest)) fs.rmSync(dest, {force:true});
    if (attempt < attempts) await sleep(attempt * 5000);
  }
  throw new ProviderMaterializationError(`yt-dlp download failed after ${attempts} attempts: ${lastError}`, "PROVIDER_REQUEST_FAILED");
}

export function buildYoutubeReviewExcerptArgs({url, outputTemplate, maxSeconds = 9, ffmpegPath = null} = {}) {
  let parsed;
  try { parsed = new URL(String(url || "")); } catch { throw new Error("YouTube review excerpt requires an absolute watch URL"); }
  if (parsed.protocol !== "https:" || !/(^|\.)youtube\.com$|(^|\.)youtu\.be$/i.test(parsed.hostname)) throw new Error("YouTube review excerpt requires an HTTPS YouTube URL");
  const cap = Number(maxSeconds);
  if (!Number.isFinite(cap) || cap <= 0 || cap > 9) throw new Error("YouTube review excerpt length must be within the nine-second limit");
  if (!outputTemplate) throw new Error("YouTube review excerpt output template is required");
  return ["--ignore-config",...YT_DLP_JS_RUNTIME_ARGS,"--no-warnings","--no-playlist","--max-downloads","1","--download-sections",`*0.000-${cap.toFixed(3)}`,
    "--force-keyframes-at-cuts","--format","bv*[ext=mp4][vcodec^=avc1]+ba[ext=m4a][acodec^=mp4a]/b[ext=mp4]",
    "--format-sort","res,codec:h264,acodec:aac","--merge-output-format","mp4",...(ffmpegPath?["--ffmpeg-location",ffmpegPath]:[]),
    "--output",outputTemplate,url];
}

export async function materializeYoutubeReviewExcerpt(url, dest, {maxSeconds = 9, attempts = 3, resolveBin = resolveYtDlpBin, spawn = spawnSync,
  ffmpegPath = process.env.FFMPEG_PATH || require("ffmpeg-static"), ffprobePath = process.env.FFPROBE_PATH || require("ffprobe-static").path,
  sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))} = {}) {
  const {cmd,pre}=resolveBin(),parent=path.dirname(dest);
  fs.mkdirSync(parent,{recursive:true});
  const work=fs.mkdtempSync(path.join(parent,"youtube-review-"));
  const template=path.join(work,"excerpt.%(ext)s");
  const mutedFile=`${dest}.${process.pid}.${crypto.randomUUID()}.muted.tmp.mp4`;
  let lastError="";
  try {
    const sectionArgs=buildYoutubeReviewExcerptArgs({url,outputTemplate:template,maxSeconds,ffmpegPath});
    for(let attempt=1;attempt<=attempts;attempt++){
      const result=spawn(cmd,[...pre,...sectionArgs],{shell:false,windowsHide:true,encoding:"utf8",timeout:180000,maxBuffer:64e6});
      const files=fs.existsSync(work)?fs.readdirSync(work).filter(name=>/\.(?:mp4|mkv|webm)$/i.test(name)).map(name=>path.join(work,name)):[];
      if(result.status===0&&files.length){
        const source=files.sort((a,b)=>fs.statSync(b).size-fs.statSync(a).size)[0];
        if(fs.statSync(source).size>150_000_000)throw new ProviderMaterializationError("YouTube review excerpt exceeded its 150 MB S14 review budget","PROVIDER_CONTENT_TOO_LARGE");
        const stripped=spawn(ffmpegPath,["-y","-hide_banner","-loglevel","error","-i",source,"-map","0:v:0","-c:v","copy","-an","-movflags","+faststart",mutedFile],{shell:false,windowsHide:true,encoding:"utf8",timeout:180000,maxBuffer:64e6});
        if(stripped.error||stripped.status!==0||!fs.existsSync(mutedFile))throw new ProviderMaterializationError(`YouTube excerpt source-audio stripping failed: ${redactSensitiveText(stripped.stderr||stripped.error?.message||"ffmpeg produced no silent excerpt").slice(-500)}`,"PROVIDER_CONTENT_AUDIO_NOT_STRIPPED");
        const verification=spawn(ffprobePath,["-v","error","-show_entries","stream=codec_type","-of","json",mutedFile],{shell:false,windowsHide:true,encoding:"utf8",timeout:30000,maxBuffer:2e6});
        if(verification.error||verification.status!==0)throw new ProviderMaterializationError(`YouTube silent excerpt verification failed: ${redactSensitiveText(verification.stderr||verification.error?.message||"ffprobe failed").slice(-500)}`,"PROVIDER_CONTENT_AUDIO_NOT_STRIPPED");
        let streams;
        try{streams=JSON.parse(verification.stdout||"{}").streams;}catch{streams=null;}
        if(!Array.isArray(streams)||!streams.some(row=>row?.codec_type==="video")||streams.some(row=>row?.codec_type==="audio"))throw new ProviderMaterializationError("YouTube excerpt still contains source audio or has no video stream","PROVIDER_CONTENT_AUDIO_NOT_STRIPPED");
        fs.rmSync(dest,{force:true});renameWithRetry(mutedFile,dest,{removeSourceOnFailure:true});
        return {bytes:fs.statSync(dest).size,contentType:"video/mp4",detectedKind:"video",startSec:0,endSec:Number(maxSeconds),durationSec:Number(maxSeconds)};
      }
      if(result.error&&!isYtDlpTransportFailure(result.error))throw result.error;
      lastError=redactSensitiveText(result.stderr||result.error?.message||"yt-dlp produced no excerpt").slice(-800);
      for(const name of fs.readdirSync(work))fs.rmSync(path.join(work,name),{force:true});
      if(attempt<attempts)await sleep(attempt*5000);
    }
    throw new ProviderMaterializationError(`yt-dlp excerpt download failed after ${attempts} attempts: ${lastError}`,"PROVIDER_REQUEST_FAILED");
  } finally { fs.rmSync(work,{recursive:true,force:true}); fs.rmSync(mutedFile,{force:true}); }
}

// Not a blanket no-faces rule -- a person in a commercial/ad/article, a shopper in b-roll, or
// a branding mascot is fine. What's disallowed is specifically a YouTuber/reviewer presenting
// to camera (close talking-head framing). Sample frames across the whole downloaded clip (not
// just the eventual chosen window, which isn't decided until the reviewer writes
// selections.json) and reject if any sampled frame's largest detected face exceeds
// The channel's resolved domain strategy owns the presenter-face threshold and allowed purposes.
let YOUTUBE_POLICY = null;
function maxFaceAreaFraction() {
  const value = Number(YOUTUBE_POLICY?.faceCheck?.maxFaceAreaFraction);
  if (!Number.isFinite(value) || value <= 0 || value > 1) throw new Error("active domain strategy YouTube faceCheck.maxFaceAreaFraction is missing or invalid -- the presenter-face gate cannot evaluate without it");
  return value;
}

function rejectIfClipHasFace(mediaFile) {
  const threshold = maxFaceAreaFraction();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "yt-facecheck-"));
  try {
    const pattern = path.join(tmpDir, "frame_%02d.jpg");
    const result = spawnSync("ffmpeg", ["-y","-i",mediaFile,"-vf","fps=1/2","-frames:v","6",pattern], {encoding:"utf8", timeout:300000});
    if (result.status !== 0) throw new Error(`ffmpeg clip-window frame sampling failed: ${(result.stderr || result.error?.message || "").slice(-800)}`);
    const frames = fs.readdirSync(tmpDir).filter(name => name.endsWith(".jpg")).map(name => path.join(tmpDir, name));
    // Zero sampled frames means the gate inspected nothing (clip shorter than the fps=1/2 sample
    // interval, or an undecodable stream). Returning hasFace:false there would pass a presenter
    // talking-head clip unexamined -- the check must fail instead.
    if (!frames.length) throw new Error(`clip-window face check sampled 0 frames from ${mediaFile} -- the presenter-face gate cannot pass a clip it never inspected`);
    const results = checkFaces(frames);
    const maxFraction = Math.max(0, ...[...results.values()].map(row => row.maxFaceAreaFraction || 0));
    return {checked:frames.length, hasFace:maxFraction > threshold, maxFaceAreaFraction:maxFraction, threshold};
  } finally {
    fs.rmSync(tmpDir, {recursive:true, force:true});
  }
}

export function youtubePresenterFaceRejection(faceCheck, faceAllowed) {
  if (!faceCheck?.hasFace || faceAllowed) return null;
  return new ProviderMaterializationError(
    `youtube-transformative candidate rejected: presenter-style face detected in downloaded clip (checked ${faceCheck.checked} sampled frames, maxFaceAreaFraction=${Number(faceCheck.maxFaceAreaFraction||0).toFixed(3)} exceeds ${faceCheck.threshold}) -- this rejects a YouTuber/reviewer talking to camera, not incidental faces`,
    "PROVIDER_CONTENT_PRESENTER_FACE",
  );
}

// Entries registered before geometry was recorded (2026-08-08) have no width/duration on the index
// row. Measure those on read rather than leaving the gates blind, memoized so a library file shared
// by a dozen beats is probed once per run.
const libraryGeometry = new Map();
function geometryOf(entry, absolute) {
  if (Number(entry.width) > 0) return { width: entry.width, height: entry.height, duration: entry.duration ?? null };
  if (!libraryGeometry.has(absolute)) libraryGeometry.set(absolute, measureLibraryFile(absolute, entry.mediaType));
  return libraryGeometry.get(absolute);
}

/** Re-measure a persisted library candidate from the local file it already names. */
function refreshLibraryGeometry(candidate) {
  const absolute = candidate.downloadUrl || candidate.previewUrl;
  if (!absolute) return {};
  if (!libraryGeometry.has(absolute)) libraryGeometry.set(absolute, measureLibraryFile(absolute, candidate.mediaType));
  const { width, height, duration } = libraryGeometry.get(absolute);
  return { width, height, duration };
}

function libraryCandidate(entry, item) {
  const recipe = entry.refetchRecipe || {};
  const localFile = entry.smallAssetPath || entry.ownedRootFile || recipe.localFile || "";
  const absolute = localFile ? path.resolve(CANONICAL_ROOT, localFile) : "";
  const geometry = {
    width: Number(entry.width) || null,
    height: Number(entry.height) || null,
    duration: Number(entry.duration) || null,
  };
  const sourceUrl = absolute || recipe.sourceUrl || recipe.recordUrl || entry.sourceUrl || entry.recordUrl || "";
  const authoredQuery = Array.isArray(item?.queries) && item.queries.length
    ? item.queries[0]
    : item?.visualIntent || item?.intendedUse || (Array.isArray(item?.mustShow) ? item.mustShow[0] : "") || "library-reuse";
  const relevance = assessCandidateRelevance(authoredQuery, [entry.verifiedContent, entry.intendedUse, entry.recordUrl]);
  return {
    id: entry.id, provider: "library", providerId: entry.providerId || entry.id, query: authoredQuery,
    title: `Library reuse: ${(entry.verifiedContent || entry.intendedUse || "previously verified").slice(0, 80)}`,
    description: entry.verifiedContent || "", mediaType: entry.mediaType,
    previewUrl: sourceUrl, downloadUrl: sourceUrl, recordUrl: entry.recordUrl || recipe.recordUrl || "",
    sourceUrl: entry.recordUrl || recipe.recordUrl || recipe.sourceUrl || null,
    refetchRecipe: recipe,
    smallAssetPath: entry.smallAssetPath || null,
    sourceProvider: recipe.provider || entry.provider || null,
    sourceProviderId: recipe.providerId || entry.providerId || null,
    sourceSha256: recipe.sha256 || entry.sourceSha256 || null,
    creator: "Media library reuse", date: "",
    width: geometry.width, height: geometry.height, duration: geometry.duration,
    rawRights: entry.license, license: entry.license,
    rightsStatus: entry.rightsStatus ?? (entry.license ? "machine-recognized" : null), attribution: entry.attribution ?? "", downloadLocation: "",
    fetchedAt: new Date().toISOString(),
    relevanceQueryTerms: relevance.queryTerms, relevanceMatchedTerms: relevance.matchedTerms,
    relevanceNormalizedMatches: relevance.normalizedMatches, relevanceTermCount: relevance.queryTerms.length,
    relevanceMatchedTermCount: relevance.matchedTerms.length, relevanceCoverage: relevance.relevanceCoverage,
    relevanceScore: relevance.relevanceScore, relevanceWarning: relevance.relevanceWarning,
    libraryMatch: true, libraryEntryId: entry.id, libraryMatchScore: entry.matchScore,
  };
}

function hasRightsValue(value) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.entries(value).some(([key, entry]) =>
      !["provider", "providerId", "recordUrl", "sourceUrl"].includes(key) && entry != null && String(entry).trim() !== "");
}

// Keep the provider's real rights fields intact while giving the stage mapper one explicit object
// to consume. Missing rights are represented as null with a reason; they are never upgraded to a
// guessed license or a generic pass value.
function enrichCandidate(candidate = {}) {
  const sourceUrl = candidate.sourceUrl ?? candidate.recordUrl ?? null;
  let rights = hasRightsValue(candidate.rights) ? candidate.rights : null;
  let rightsReason = candidate.rightsReason ?? null;
  if (!rights) {
    const legacyRights = {
      provider: candidate.provider ?? null,
      providerId: candidate.providerId ?? null,
      recordUrl: candidate.recordUrl ?? sourceUrl,
      license: candidate.license ?? null,
      rightsStatus: candidate.rightsStatus ?? null,
      rawRights: candidate.rawRights ?? null,
      attribution: candidate.attribution ?? null,
    };
    if (hasRightsValue(legacyRights)) rights = legacyRights;
    else rightsReason = rightsReason || "candidate provider response did not include rights or license metadata";
  }
  return {
    ...candidate,
    sourceUrl,
    identitySha256: candidateIdentitySha256({...candidate, sourceUrl}),
    rights,
    rightsReason,
  };
}

// Keep the episode-scoped identity seam import-safe. The CLI below is deliberately
// direct-entry-only so offline callers can exercise these pure helpers without gate,
// invocation-log, provider, or media side effects.
export function sourcingKeyOf(item = {}, {episode = item?.episode || "", corpusFingerprint = null, root = "."} = {}) {
  const narrativeVideoPolicy = item.visualRole === "narrative-broll"
    ? {narrativeStockVideoPolicyVersion: 1, visualRole: item.visualRole, genericStockVideoQueries: item.genericStockVideoQueries}
    : {};
  const identity = {candidateRankingVersion:7,episode,corpusFingerprint,beatId:item.beatId,allocationId:item.allocationId,rung:item.rung,tier:item.tier,lane:item.lane,productionClass:item.productionClass,...narrativeVideoPolicy,mediaType:item.mediaType,
    ...(item.minWidth == null ? {} : {minWidth: item.minWidth}),
    timelineStartSec:item.timelineStartSec,timelineEndSec:item.timelineEndSec,mustShow:item.mustShow,mustAvoid:item.mustAvoid,narrativeContext:item.narrativeContext,visualIntent:item.visualIntent||item.intendedUse,searchPasses:item.searchPasses,fallbackLadder:item.fallbackLadder,outcome:item.outcome||"selected"};
  const identityInputs = {...identity};
  delete identityInputs.outcome;
  const reuseIdentitySha256 = typeof buildReuseIdentityFromPaths === "function"
    ? buildReuseIdentityFromPaths({
      scope: "s12:item-sourcing",
      engineRoot: root,
      projectRoot: root,
      engineFiles: ["build/tools/fetch_history_media.mjs", "build/tools/lib/provider_clients.mjs", "build/tools/lib/sourcing_policy.mjs"],
      configFiles: ["build/config/media_flow_selection.json", "build/config/documentary_sourcing_policy.json", "build/config/provider_registry.json", "build/config/provider_contracts.json", "build/config/free_first_routing.json"],
      routeRevision: {candidateRankingVersion: 7, mediaType: item.mediaType, searchPasses: item.searchPasses || [], fallbackLadder: item.fallbackLadder || []},
      inputs: {episode, corpusFingerprint, item: identityInputs},
    }).identitySha256
    : null;
  return JSON.stringify({...identity, ...(reuseIdentitySha256 ? {reuseIdentitySha256} : {})});
}

// A prior candidate row is reusable only when it is an object carrying an explicit, exact
// episode string. Missing, malformed, and foreign-episode rows are all ineligible; callers must
// fall through to a fresh current-episode record rather than inferring identity from filenames or
// allocation names.
export function priorRecordMatchesEpisode(rawPriorRecord, episode) {
  return Boolean(rawPriorRecord && typeof rawPriorRecord === "object" && !Array.isArray(rawPriorRecord) &&
    typeof rawPriorRecord.episode === "string" && rawPriorRecord.episode === episode);
}

const PROBE_TIMEOUT_MS = 60000;
export async function verifyMaterializedKind(file, expectedKind, {probe = spawnSync} = {}) {
  if(!fs.existsSync(file)||fs.statSync(file).size<=0)return false;
  if(expectedKind === "model3d") return isModel3dFormat(path.extname(file));
  if(expectedKind==="image") {
    try { const meta=await sharp(file).metadata(); return Boolean(meta?.width&&meta?.height); }
    catch { return false; }
  }
  if(expectedKind==="document") {
    const head=fs.readFileSync(file).subarray(0,8).toString("ascii");
    if(head.startsWith("%PDF-"))return true;
    return true; // documents may be image evidence; the downloader already sniffed it.
  }
  const result=probe("ffprobe",["-v","error","-show_entries","stream=codec_type","-of","json",file],{encoding:"utf8",timeout:PROBE_TIMEOUT_MS});
  if(result.error)throw result.error;
  if(result.signal||result.status==null||(result.status!==0&&result.status!==1))throw new Error(`ffprobe tool failed${result.signal?` with signal ${result.signal}`:` with exit code ${result.status}`}`);
  if(result.status!==0)return false; // ffprobe exit 1 means the downloaded bytes are not readable media.
  return (JSON.parse(result.stdout||"{}").streams||[]).some(stream=>stream.codec_type===expectedKind);
}

const directInvocation = process.argv[1]
  ? import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
  : false;
if (directInvocation) {
const ROOT = process.cwd();
verifyGateIntegrity("fetch_history_media.mjs");autoLogInvocation("fetch_history_media.mjs",process.argv.slice(2));
// A detached Windows parent/terminal may close the child output pipe while
// network work is still active. Output transport failure must never turn a
// valid sourcing run into a production failure or bypass atomic evidence.
let outputPipeClosed = false;
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", error => {
    if (error?.code === "EPIPE") outputPipeClosed = true;
    else throw error;
  });
}
const report = (method, ...values) => {
  if (!outputPipeClosed) console[method](...values);
};
const log = (...values) => report("log", ...values);
const error = (...values) => report("error", ...values);
const args = process.argv.slice(2);
const argValue = name => flagValue(args,name);
const resolvedEpisode = episodeFrom(ROOT, args.find(value => /^EP\d{3}$/i.test(value)) || process.env.EPISODE_ID || "");
const REVIEW = resolvePoolStreamReviewDirectory(ROOT, resolvedEpisode) || path.join(ROOT, "assets", "history", "_review");
const EPISODE_MEDIA_ROOT = path.join(ROOT, "build", "runtime", "episode-media");
const selectedModes=[["--candidates","candidates"],["--strips","strips"],["--apply-selections","apply"],["--repair-batch-integrity","repair-batch-integrity"]].filter(([flag])=>args.includes(flag));if(selectedModes.length!==1)throw new Error("choose exactly one mode: --candidates, --strips, --apply-selections, or --repair-batch-integrity");const mode=selectedModes[0][1];
if (args.includes("--pool-slice") && (mode !== "strips" || !resolvePoolStreamReviewDirectory(ROOT, resolvedEpisode))) throw new Error("pool slice materialization requires its sealed-slice review directory");
if (args.includes("--pool-slice")) requireStageContext("pool-s12-slice-materialization");
if (mode === "repair-batch-integrity") {
  YOUTUBE_POLICY = null;
  const result = repairCandidateBatch({
    root: ROOT,
    expectedBatchHash: argValue("--expected-batch-hash"),
    s12PreimageFile: argValue("--s12-preimage"),
  });
  report(result.ok ? "log" : "error", JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 2);
}
YOUTUBE_POLICY = resolveYoutubeChannelPolicy({root: ROOT});
const planFile = path.resolve(ROOT, argValue("--plan") || "build/media_plan.json");
const limit = Math.max(12, Math.min(40, Number(argValue("--limit") || 20)));
const registry = readJson(path.join(ROOT, "build", "config", "provider_registry.json"));
const env = loadEnv(ROOT);
// archive.org's bots.html and general API etiquette expect automated/AI-agent requests to
// self-identify; reuse the already-configured DOCUMENTARY_USER_AGENT for every provider call,
// not only Wikimedia (which sets it explicitly). See provider_docs_audit.json internet-archive entry.
setDefaultUserAgent(credential(env, "DOCUMENTARY_USER_AGENT") || "TQP-hyper-media-pipeline/1.0 (automated media sourcing)");
 if(planFile!==ROOT&&!planFile.startsWith(`${ROOT}${path.sep}`))throw new Error("media plan must stay inside the project");const preflightFreshness=inspectMediaPreflightFreshness({root:ROOT,episode:episodeFrom(ROOT,process.env.EPISODE_ID||"")||""}),preflight=preflightFreshness.stamp||{};
// STRIPS_CONCURRENCY (2026-07-30, user-directed: "is there no way we can leverage our current setup
// to speed up stripping etc"). --strips's materialization loop (download + ffmpeg per shortlisted
// candidate) was fully sequential -- one candidate at a time, no concurrency at all, unlike the
// search stage. It is network-download-bound and locally CPU-bound (ffmpeg), not LLM-API-rate-bound,
// so the fix here is real parallelism, not quota tuning. writeJson already uses a unique-per-call
// temp filename (2026-07-29 fix), so the shared strip_progress.json checkpoint is safe to write from
// concurrent jobs. 8 is a deliberate middle ground: enough to keep network downloads and ffmpeg
// overlapping without saturating a 12-core machine on ffmpeg alone.
const STRIPS_CONCURRENCY = 8;
const MATERIALIZE_PROVIDER_CONCURRENCY = Object.freeze({youtube:1,unsplash:1});
// Sourcing can contain many aliases of one provider asset across otherwise independent beats.
// Keep the global machine budget bounded while rotating providers, so a large Pixabay/Library
// alias group cannot occupy every transfer lane and starve documentary providers. This scheduler
// is deliberately independent of the query scheduler: it governs downloaded bytes and ffmpeg
// work, not search API traffic.
async function runProviderFairBounded(jobs, worker, {globalConcurrency, providerOf}) {
  const queues=new Map(), order=[];
  for (const job of jobs) {
    const provider=String(providerOf(job)||"unknown");
    if (!queues.has(provider)) { queues.set(provider,[]); order.push(provider); }
    queues.get(provider).push(job);
  }
  const activeByProvider=new Map(order.map(provider=>[provider,0]));
  const cap=provider=>MATERIALIZE_PROVIDER_CONCURRENCY[provider]||2;
  const results=new Array(jobs.length); let active=0,remaining=jobs.length,next=0;
  return await new Promise(resolve=>{
    const pump=()=>{
      while(active<globalConcurrency&&remaining>0){
        let provider=null,index=-1;
        for(let offset=0;offset<order.length;offset++){
          const candidate=(next+offset)%order.length, id=order[candidate];
          if(queues.get(id).length&&activeByProvider.get(id)<cap(id)){provider=id;index=candidate;break;}
        }
        if(provider===null)break;
        next=(index+1)%order.length;
        const job=queues.get(provider).shift(),jobIndex=jobs.indexOf(job);
        active++;remaining--;activeByProvider.set(provider,activeByProvider.get(provider)+1);
        Promise.resolve(worker(job)).then(value=>{results[jobIndex]={ok:true,value};},error=>{results[jobIndex]={ok:false,error};}).finally(()=>{
          active--;activeByProvider.set(provider,activeByProvider.get(provider)-1);
          if(!remaining&&!active)resolve(results);else pump();
        });
      }
      if(!remaining&&!active)resolve(results);
    };
    pump();
  });
}

// Candidate search is a shared, cross-item workload.  The old loop gave every item its own
// SEARCH_CONCURRENCY pool, so identical queries in neighboring beats raced before the provider
// cache could be written and a large plan could create thousands of in-flight calls.  Keep the
// total deliberately below the 12-lane machine budget, cap each provider independently, and
// rotate providers so one large provider queue cannot starve the others.
const QUERY_WINDOW_ITEMS = 8;
const QUERY_PROVIDER_CIRCUIT_MS = 30 * 60 * 1000;
// Keep these in step with provider_clients.mjs's normalized provider cache (v3) and the local
// candidate ranking key (v7).  They are part of the in-memory semantic key so a future adapter or
// ranking change cannot reuse a result produced under different query semantics.
const QUERY_ADAPTER_VERSION = 4;
const QUERY_RANKING_VERSION = 7;
const normalizeQueryForCache = value => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
const normalizeDomainForCache = value => String(value || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
function querySemanticKey(job) {
  const item = job.item || {};
  return JSON.stringify({
    provider: job.provider.id,
    query: normalizeQueryForCache(job.query),
    queryKind: job.queryKind || "",
    operation: job.operation || "",
    endpoint: job.endpoint || "",
    mediaType: job.searchMediaType || item.mediaType || "",
    limit: Number(job.itemLimit || 0),
    orientation: item.orientation || "landscape",
    youtubeMaxDuration: Number(item.youtubeMaxDurationSec || 0),
    domain: normalizeDomainForCache(item.domain),
    adapterVersion: QUERY_ADAPTER_VERSION,
    rankingVersion: QUERY_RANKING_VERSION,
    // Exact S15 source continuations may legitimately use the same candidate
    // id/query bytes for sibling allocations.  Their sealed sourceWorkId is the
    // scheduler/cache identity and must never be collapsed by a generic query key.
    sourceWorkId: job.sourceWorkId || null,
    queryHash: job.queryHash || null,
  });
}
function validQueryResult(result) {
  return result && Array.isArray(result.candidates) && Number.isFinite(Number(result.totalAvailable));
}
function providerWideFailure(error) {
  return /provider request deadline exhausted|yt-dlp exceeded|\b429\b|rate limit|fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket|terminated|^5\d\d\b/i.test(String(error?.message || error));
}
async function runCandidateQueryScheduler(jobs, caches = {}) {
  const results = new Array(jobs.length);
  const successful = caches.successful || new Map();
  const inFlight = caches.inFlight || new Map();
  const providerCircuits = caches.providerCircuits || new Map();
  const telemetry = caches.sourceQueryTelemetry || null;
  const queues = new Map();
  const providerOrder = [];
  for (let index = 0; index < jobs.length; index += 1) {
    const job = {...jobs[index], index};
    const providerId = job.provider.id;
    if (!queues.has(providerId)) { queues.set(providerId, []); providerOrder.push(providerId); }
    queues.get(providerId).push(job);
  }
  const activeByProvider = new Map(providerOrder.map(providerId => [providerId, 0]));
  const concurrencyPolicy = caches.concurrencyPolicy || mediaSearchConcurrencyPolicy(process.cwd());
  const providerCap = providerId => mediaSearchProviderConcurrency(concurrencyPolicy, providerId);
  let active = 0, remaining = jobs.length, nextProvider = 0;
  return new Promise(resolve => {
    const circuitError = providerId => {
      const circuit = providerCircuits.get(providerId);
      if (!circuit) return null;
      if (Date.now() >= circuit.until) { providerCircuits.delete(providerId); return null; }
      return new Error(`provider ${providerId} deferred until ${new Date(circuit.until).toISOString()} after infrastructure failure: ${circuit.message}`);
    };
    const drainCircuitQueue = providerId => {
      const error = circuitError(providerId);
      if (!error) return;
      const queue = queues.get(providerId) || [];
      while (queue.length) {
        const skipped = queue.shift();
        results[skipped.index] = {ok:false, error};
        remaining -= 1;
      }
    };
    const pump = () => {
      for (const providerId of providerOrder) drainCircuitQueue(providerId);
      while (active < concurrencyPolicy.maxGlobal && remaining > 0) {
        let selectedProvider = null, selectedIndex = -1;
        for (let offset = 0; offset < providerOrder.length; offset += 1) {
          const index = (nextProvider + offset) % providerOrder.length;
          const providerId = providerOrder[index];
          if (queues.get(providerId).length && activeByProvider.get(providerId) < providerCap(providerId)) {
            selectedProvider = providerId;
            selectedIndex = index;
            break;
          }
        }
        if (selectedProvider == null) break;
        nextProvider = (selectedIndex + 1) % providerOrder.length;
        const job = queues.get(selectedProvider).shift();
        const startedAt = new Date().toISOString();
        const startedMs = Date.now();
        remaining -= 1;
        if (telemetry) telemetry.logicalSourceWorkUnits = Number(telemetry.logicalSourceWorkUnits || 0) + 1;
        active += 1;
        activeByProvider.set(selectedProvider, activeByProvider.get(selectedProvider) + 1);
        const validateSourceJob = () => {
          const descriptor = sourceQueryDescriptor({providerId: job.provider.id, queryKind: job.queryKind, query: job.query, operation: job.operation, endpoint: job.endpoint, requireQueryKind: Boolean(job.queryKind)});
          if (job.sourceWorkId) validateSourceWorkItem({providerId: job.provider.id, queryKind: descriptor.queryKind, query: descriptor.normalizedQuery, operation: descriptor.operation, endpoint: descriptor.endpoint, requirementId: job.requirementId, sourceWorkId: job.sourceWorkId, recoveryId: job.recoveryId, recoveryToken: job.recoveryToken, strategyFingerprint: job.strategyFingerprint, workOrderHash: job.workOrderHash, budget: {maxResults: job.maxResults || job.itemLimit}});
        };
        let guardError = null;
        if (telemetry && job.sourceWorkId && !job._providerBoundaryTraced) {
          telemetry.dispatchTrace?.push({phase: "provider-bound", sourceWorkId: job.sourceWorkId, provider: job.provider.id, queryKind: job.queryKind, query: job.query, operation: job.operation, endpoint: job.endpoint});
          job._providerBoundaryTraced = true;
        }
        try { validateSourceJob(); } catch (error) { guardError = error; }
        const key = querySemanticKey(job);
        let work = successful.has(key) ? Promise.resolve(successful.get(key)) : inFlight.get(key);
        if (guardError) work = Promise.reject(guardError);
        if (!work) {
          // Repeat the check immediately before adapter invocation. The first check
          // guards cache/in-flight reuse; this one closes the last-millisecond gap.
          try { validateSourceJob(); } catch (error) { work = Promise.reject(error); }
        }
        if (!work) {
          work = searchProvider(job.provider.id, job.query, {
            limit: Number(job.maxResults || job.itemLimit),
            mediaType: job.searchMediaType,
            env,
            item: job.item,
            queryKind: job.queryKind,
            operation: job.operation,
            endpoint: job.endpoint,
            sourceQueryTrace: job.sourceWorkId ? {sourceWorkId: job.sourceWorkId, queryHash: job.queryHash || null} : null,
            telemetry,
            requestDeadlineMs: concurrencyPolicy.timeBudget.perProviderMs[job.provider.id] || 90_000,
            nativeQuery: job.nativeQuery,
          }).then(result => {
            if (!validQueryResult(result)) throw new Error("adapter returned an invalid normalized result envelope");
            successful.set(key, result);
            return result;
          });
          inFlight.set(key, work);
          work.finally(() => inFlight.delete(key)).catch(() => {});
        }
        work.then(value => { results[job.index] = {ok: true, value, startedAt, finishedAt: new Date().toISOString(), durationMs: Math.max(0, Date.now() - startedMs)}; }, error => {
          results[job.index] = {ok: false, error, startedAt, finishedAt: new Date().toISOString(), durationMs: Math.max(0, Date.now() - startedMs)};
          if (providerWideFailure(error) && !providerCircuits.has(selectedProvider)) {
            const until = Date.now() + QUERY_PROVIDER_CIRCUIT_MS;
            providerCircuits.set(selectedProvider, {until, message:String(error?.message || error).slice(0, 500)});
            log(`provider ${selectedProvider}: circuit open until ${new Date(until).toISOString()} after ${String(error?.message || error).slice(0, 240)}`);
            drainCircuitQueue(selectedProvider);
          }
        })
          .finally(() => {
            active -= 1;
            activeByProvider.set(selectedProvider, activeByProvider.get(selectedProvider) - 1);
            if (!remaining && !active) resolve(results);
            else pump();
          });
      }
      if (!remaining && !active) resolve(results);
    };
    if (!jobs.length) resolve(results);
    else pump();
  });
}

function assertBatch(sheet) {
  const actual = computeBatchHash(sheet);
  if (!sheet.batchHash || sheet.batchHash !== actual) throw new Error(`Candidate batch changed or is old-format (${sheet.batchHash || "missing"} != ${actual}). Re-run --candidates; stale shortlist/strip/selection evidence cannot be reused.`);
  if (!planBindingValid(sheet, planFile)) throw new Error("Media plan changed after candidate generation (beyond a timing-only replan). Re-run --candidates before reviewing or applying selections.");
  const poolBinding = candidateBatchPoolBinding(sheet);
  if (poolBinding) {
    const identityFile = path.join(REVIEW, "candidate_identity.json");
    if (!fs.existsSync(identityFile)) throw new Error("pool-first candidate semantic identity is missing; rerun the complete S12 batch before review or apply");
    const recordedIdentity = readJson(identityFile);
    if (JSON.stringify(recordedIdentity) !== JSON.stringify(candidateBatchSemanticBinding(sheet)))
      throw new Error("pool-first candidate semantic identity is stale; rerun the complete S12 batch before review or apply");
  }
  return actual;
}

if (!fs.existsSync(planFile)) throw new Error(`Media plan missing: ${planFile}. Start from build/media_plan.example.json.`);
const plan = readJson(planFile);
if(plan.schemaVersion!==3||!Array.isArray(plan.items)||!plan.items.length)throw new Error("Media plan must be schemaVersion 3 with non-empty items[]");
const selectedCandidateFlow=selectS12Flow(plan);
const planItemsByName = new Map(plan.items.map(item => [String(item.name), item]));
const API_TIERS=apiTiers(ROOT),sourceItems=plan.items.filter(item=>API_TIERS.has(item.tier));
if(!sourceItems.length)throw new Error("Media plan has no active API sourcing rungs");
const declaredEpisode=episodeFrom(ROOT,process.env.EPISODE_ID||"")||"",priorCandidates=fs.existsSync(path.join(ROOT,"assets","history","_review","candidates.json"))?readJson(path.join(ROOT,"assets","history","_review","candidates.json")):null,planSha256=sha256File(planFile),priorCandidatesSha256=priorCandidates?sha256File(path.join(ROOT,"assets","history","_review","candidates.json")):null,liveProviderIds=new Set((preflight.providers||[]).filter(p=>p.liveProbe===true&&p.status==="pass").map(p=>p.id)),coveragePriorCandidates=preflight.coverageBasis==="live-providers-only"?null:priorCandidates,coverageRegistry=mediaSearchRegistry(registry),{coverage,binding:coverageBinding}=buildProviderCoverageBinding({episode:declaredEpisode,plan,priorCandidates:coveragePriorCandidates,planSha256,priorCandidatesSha256,registry:coverageRegistry,liveProviderIds});
const currentBatchCoverageBinding=buildProviderCoverageBinding({episode:declaredEpisode,plan,priorCandidates:coveragePriorCandidates,planSha256,priorCandidatesSha256,registry:coverageRegistry,liveProviderIds:new Set()});
const currentBatchPreflight=preflight.coverageMode==="current-batch"&&preflight.priorCandidatesSha256===priorCandidatesSha256&&JSON.stringify(preflight.coverage)===JSON.stringify(currentBatchCoverageBinding.binding)&&Array.isArray(preflight.providers)&&preflight.providers.every(p=>p.status==="skipped"&&p.liveProbe===false&&p.coveredByCurrentBatch===true)&&currentBatchCoverageBinding.coverage.ok;
const acquisitionPreflight=preflight.coverageMode!=="current-batch"&&Array.isArray(preflight.providers)&&preflight.providers.length>0&&preflight.providers.every(p=>p.liveProbe===true&&p.status==="pass")&&(!Array.isArray(preflight.degraded)||preflight.degraded.every(p=>p.liveProbe===false&&["fail","skipped"].includes(p.status)&&p.essential===false))&&JSON.stringify(preflight.coverage)===JSON.stringify(coverageBinding)&&coverage.ok&&Date.now()<Date.parse(preflight.expiresAt);
const collectiveAcquisitionProviderIds=new Set(acquisitionPreflight?(preflight.providers||[]).filter(provider=>provider.liveProbe===true&&provider.status==="pass").map(provider=>provider.id):[]);
const acquisitionProviderIds=new Set(collectiveAcquisitionProviderIds);
const acquisitionAuthorizationActive = Boolean(acquisitionPreflight);
const preflightBindingFailures=[...preflightFreshness.failures];
if(preflight.planSha256!==planSha256)preflightBindingFailures.push("planSha256");
if(preflight.priorCandidatesSha256!==priorCandidatesSha256)preflightBindingFailures.push("priorCandidatesSha256");
if(!currentBatchPreflight&&!acquisitionPreflight)preflightBindingFailures.push("providerFieldsOrCoverage");
if(!coverage.ok)preflightBindingFailures.push("collectiveCoverage");
const uniquePreflightBindingFailures=[...new Set(preflightBindingFailures)];
const preflightFailure=uniquePreflightBindingFailures.length?(()=>{
  const genuineProviderFailure=preflight.status==="FAIL"||preflightFreshness.failures.includes("provider-fail");
  const classification=genuineProviderFailure?"provider-retryable":"provider-preflight-stale";
  const fingerprint=crypto.createHash("sha256").update(JSON.stringify({episode:declaredEpisode,stamp:preflightFreshness.fingerprint,planSha256,priorCandidatesSha256,failures:uniquePreflightBindingFailures})).digest("hex");
  return Object.assign(new Error(`media provider preflight is expired, incomplete, stale, or lacks collective coverage for the current episode/plan/providers; failed bindings: ${uniquePreflightBindingFailures.join(", ")}`),{classification,preflightFingerprint:fingerprint,preflightBindings:uniquePreflightBindingFailures});
})():null;
fs.mkdirSync(REVIEW, {recursive:true});

const providerMap = new Map(registry.providers.map(item => [item.id, item]));
const configured = provider => provider.keys.every(key => credential(env, key));
// SPARSE COVERAGE REPAIR (2026-08-18).  The supervisor may authorize one bounded acquisition
// repair after review proves that a named beat was not covered by one or more provider/query
// tuples.  This manifest is deliberately inert unless it is bound to the exact immutable batch
// that is about to be rewritten; a stale or malformed file must never widen ordinary sourcing.
const coverageRepairFile = path.join(REVIEW, "coverage_repair.json");
const coverageRepairDoc = (() => {
  if (!fs.existsSync(coverageRepairFile) || !priorCandidates?.batchHash) return null;
  try {
    const value = readJson(coverageRepairFile);
    if (value?.schemaVersion !== 1 || value.episode !== plan.episode || value.coverageState !== "incomplete" ||
        value.requestBatchHash !== priorCandidates.batchHash || !Array.isArray(value.gaps) || !value.gaps.length) return null;
    let staleRefusalNames = new Set();
    const gapsFile = path.join(REVIEW, "shortlist_gaps.json");
    if (fs.existsSync(gapsFile)) {
      const gapsDoc = readJson(gapsFile);
      if (gapsDoc?.episode === plan.episode && gapsDoc.batchHash === priorCandidates.batchHash && Array.isArray(gapsDoc.gaps)) {
        staleRefusalNames = new Set(gapsDoc.gaps.filter(gap => gap?.source === "review-quality" && isPreDispatchReviewGap(gap)).map(gap => String(gap.name)));
        if (staleRefusalNames.size) {
          const nextGaps = gapsDoc.gaps.filter(gap => !staleRefusalNames.has(String(gap?.name || "")));
          fs.writeFileSync(gapsFile, `${JSON.stringify({...gapsDoc, gaps: nextGaps, generatedAt: new Date().toISOString()}, null, 2)}\n`);
        }
      }
    }
    const gaps = value.gaps.filter(gap => gap && typeof gap.name === "string" && gap.name && Array.isArray(gap.missingAttempts) && !staleRefusalNames.has(gap.name));
    if (!gaps.length) {
      fs.rmSync(coverageRepairFile, {force: true});
      return null;
    }
    return gaps.length ? {...value, gaps} : null;
  } catch { return null; }
})();
const coverageRepairByName = new Map((coverageRepairDoc?.gaps || []).map(gap => [gap.name, gap]));
// BOUNDED ACTION-SOURCE REPAIR (2026-08-19). A typed S15 action residual may authorize one
// exact source-search pass after local materialized candidates have been proven insufficient.
// This is intentionally separate from provider-coverage repair: coverage is already complete;
// the manifest names the exact current-batch beat and the exact provider/query tuples to try.
// A stale manifest is inert and can never widen ordinary candidate acquisition.
const actionSourceRepairFile = path.join(REVIEW, "action_source_repair.json");
const actionSourceRepairDoc = (() => {
  if (!fs.existsSync(actionSourceRepairFile) || !priorCandidates?.batchHash) return null;
  try {
    const value = readJson(actionSourceRepairFile);
    if (value?.schemaVersion !== 1 || value.episode !== plan.episode ||
        value.requestBatchHash !== priorCandidates.batchHash || value.repairState !== "pending" ||
        Number(value.attempt) !== 1 || Number(value.maxAttempts) !== 1 ||
        !Array.isArray(value.rows) || !value.rows.length || value.rows.length > 4) return null;
    const rows = value.rows.filter(row => row && typeof row.name === "string" && row.name &&
      typeof row.provider === "string" && row.provider && typeof row.query === "string" &&
      row.query.trim().length >= 12 && row.queryRole === "visible-action" && Number(row.queryPass) === 2);
    if (!rows.length || rows.length !== value.rows.length) return null;
    const byName = new Map();
    for (const row of rows) {
      const queryHash = crypto.createHash("sha256").update(JSON.stringify({provider: row.provider, query: row.query, queryRole: row.queryRole})).digest("hex");
      if (row.queryHash && row.queryHash !== queryHash) return null;
      const list = byName.get(row.name) || [];
      list.push({...row, queryHash});
      byName.set(row.name, list);
    }
    return byName.size ? {...value, rows, byName} : null;
  } catch { return null; }
})();
const actionSourceRepairByName = actionSourceRepairDoc?.byName || new Map();
// TARGETED SOURCE REFRESH (2026-08-21). A terminal S15 result may prove that a small,
// current-batch set of semantic/assignment constraints needs genuinely different source media.
// This manifest is deliberately separate from provider-coverage and action-window repair: it
// names only the exact beat/provider/query rows authorized by the supervisor, preserves the
// prior candidate pool, and is inert unless it is bound to the immutable current batch.
const targetedSourceRefreshFile = path.join(REVIEW, "targeted_source_refresh.json");
const readTargetedSourceManifest = (file, acceptedRole) => {
  if (!fs.existsSync(file) || !priorCandidates?.batchHash) return null;
  try {
    const value = readJson(file);
    if (value?.schemaVersion !== 1 || value.episode !== plan.episode ||
        value.requestBatchHash !== priorCandidates.batchHash || value.refreshState !== "pending" ||
        Number(value.attempt) !== 1 || Number(value.maxAttempts) !== 1 ||
        !Array.isArray(value.rows) || !value.rows.length || value.rows.length > 24) return null;
    const rows = value.rows.filter(row => row && typeof row.name === "string" && row.name &&
      typeof row.provider === "string" && row.provider && typeof row.query === "string" &&
      row.query.trim().length >= 12 && Number(row.queryPass) === 4 && row.queryRole === acceptedRole);
    if (!rows.length || rows.length !== value.rows.length) return null;
    const byName = new Map();
    for (const row of rows) {
      const queryHash = crypto.createHash("sha256").update(JSON.stringify({provider: row.provider, query: row.query, queryRole: row.queryRole})).digest("hex");
      if (row.queryHash && row.queryHash !== queryHash) return null;
      const list = byName.get(row.name) || [];
      list.push({...row, queryHash});
      byName.set(row.name, list);
    }
    return byName.size ? {...value, rows, byName} : null;
  } catch { return null; }
};
const targetedSourceRefreshDoc = readTargetedSourceManifest(targetedSourceRefreshFile, "targeted-source-refresh");
const targetedSourceReplenishmentFile = path.join(REVIEW, "targeted_source_replenishment.json");
const targetedSourceReplenishmentDoc = readTargetedSourceManifest(targetedSourceReplenishmentFile, "targeted-source-replenishment");
const targetedSourceReplenishmentContinuationFile = path.join(REVIEW, "targeted_source_replenishment_continuation.json");
const targetedSourceReplenishmentContinuationDoc = readTargetedSourceManifest(targetedSourceReplenishmentContinuationFile, "targeted-source-replenishment-continuation");
const targetedSourceRefreshByName = targetedSourceRefreshDoc?.byName || new Map();
const targetedSourceReplenishmentByName = targetedSourceReplenishmentDoc?.byName || new Map();
const targetedSourceReplenishmentContinuationByName = targetedSourceReplenishmentContinuationDoc?.byName || new Map();
// A source query is the unit of provider work.  In particular, a conflict:any-of
// row has two admissible allocation names but exactly one sourceWorkId/queryHash;
// projecting that row into both names would launch two identical provider jobs.
// Keep the canonical allocationId on the row and let the downstream solver choose
// either allowed allocation from the one returned candidate.  Duplicate source
// rows are accepted only when their immutable work/query identity and request
// bytes agree; otherwise fail closed before any adapter is opened.
const targetedSourceRequestByName = targetedSourceRefreshByName.size ? targetedSourceRefreshByName : targetedSourceReplenishmentContinuationByName.size ? targetedSourceReplenishmentContinuationByName : targetedSourceReplenishmentByName;
const explicitTargetedSourceNames = new Set(targetedSourceRequestByName.keys());
const attemptKey = row => `${row?.provider || ""}\u0000${row?.query || ""}\u0000${row?.queryRole || ""}`;
const validRepairAttempt = row => {
  if (!row || typeof row.provider !== "string" || typeof row.query !== "string" || typeof row.queryRole !== "string") return false;
  const expectedHash = crypto.createHash("sha256").update(JSON.stringify({provider: row.provider, query: row.query, queryRole: row.queryRole})).digest("hex");
  return !row.queryHash || row.queryHash === expectedHash;
};
for (const [name, gap] of [...coverageRepairByName]) {
  const attempts = gap.missingAttempts.filter(validRepairAttempt);
  if (!attempts.length) coverageRepairByName.delete(name);
  else coverageRepairByName.set(name, {...gap, missingAttempts: attempts});
}
// Providers preflight already confirmed down-and-non-essential THIS run (see
// lib/provider_essentiality.mjs) are excluded here too, so --candidates doesn't spend real
// network timeouts retrying a provider preflight already proved unreachable moments ago. This is
// purely an efficiency skip -- the per-item candidate-floor check below remains the actual
// correctness gate regardless of what this set contains.
const degradedProviderIds = loadDegradedProviderIds(ROOT);

function balancedCandidates(entries, cap, {preferVideo = false} = {}) {
  const groups = new Map();
  for (const entry of entries) {
    // Preserve at least one reviewed option from every provider/search role
    // before spending the cap on near-duplicates from one wording variant.
    const key = `${entry.provider}\u0000${entry.queryRole || entry.query}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  const rank = entry => {
    const videoPriority = preferVideo && entry.mediaType === "video" ? 1000 : 0;
    if (entry.provider === "shared-library") return 1000 + videoPriority;
    const score = Number(entry.relevanceScore || 0);
    const coverage = Number(entry.relevanceCoverage || 0) * 100;
    return score + coverage - (entry.relevanceWarning ? 500 : 0) + videoPriority;
  };
  for (const queue of groups.values()) queue.sort((a, b) => rank(b) - rank(a));
  const queues = [...groups.values()].sort((a, b) => rank(b[0]) - rank(a[0]));
  const output = [];
  while (output.length < cap && queues.some(queue => queue.length)) {
    for (const queue of queues) {
      if (output.length >= cap) break;
      if (queue.length) output.push(queue.shift());
    }
  }
  return output;
}

function acceptedQualityCoverage(entry) {
  const narrative = entry.item.visualRole === "narrative-broll";
  if (narrative) {
    const expectedProviders = [...new Set(entry.jobs
      .filter(job => job.queryRole === "narrative-stock-context" && GENERIC_STOCK_VIDEO_PROVIDERS.includes(job.provider.id))
      .map(job => job.provider.id))];
    return narrativeStockVideoCoverage(entry.record.candidates, {
      minimumCandidates: sharedMinimumComparisons(entry.item),
      expectedProviders,
      isAccepted: candidate => !disqualify({...entry.item, mediaType: "video", visualRole: "narrative-broll"}, candidate),
    });
  }
  const eligible = entry.record.candidates.filter(candidate =>
    candidate.relevanceWarning !== true && Number(candidate.relevanceScore) >= 25 && !disqualify(entry.item, candidate));
  return adaptiveSearchCoverage(eligible, {
    minimumCandidates: sharedMinimumComparisons(entry.item),
    expectedProviders: entry.record.expectedProviders,
    queryRoles: entry.jobs.map(job => job.queryRole),
  });
}

// BOUNDED CLUSTER RECOVERY (2026-08-17). A review-quality gap already exhausted the normal
// three authored passes and the widened 80-result reservoir. Repeating those same queries only
// returns the same crowded assets. Add one deterministic, cluster-shared contextual query to the
// existing contextual-substitute pass for gap items only. The query is derived from the exact
// beat intent/required evidence, so it remains truthful and provider-neutral; identical cluster
// queries are deduplicated by querySemanticKey across allocations and providers retain their own
// adapter shaping. This is retrieval plumbing, not a review-floor or selection-policy change.
const RECOVERY_QUERY_STOPWORDS = new Set([
  "show", "visible", "action", "contextualizes", "while", "preserving", "narration", "clarity",
  "inspectable", "correctly", "attributed", "evidence", "readable", "framing", "moment", "specifically",
  "concerns", "category", "content", "plausibly", "connected", "truthful", "supporting",
  "without", "impersonating", "named", "brand", "package", "classic", "white", "this", "that",
  "bread", "photo", "video", "editorial", "detail", "close", "up", "process", "b-roll",
]);
function recoveryQueryTerms(item = {}) {
  const intent = String(item.visualIntent || item.intendedUse || "").split(":").slice(1).join(":");
  const required = Array.isArray(item.mustShow) ? item.mustShow.slice(0, 2).join(" ") : "";
  const text = `${intent} ${required}`.replace(/[^a-z0-9]+/gi, " ").toLowerCase();
  const terms = [];
  for (const token of text.split(/\s+/).filter(Boolean)) {
    if (token.length < 4 || RECOVERY_QUERY_STOPWORDS.has(token) || terms.includes(token)) continue;
    terms.push(token);
  }
  return terms.slice(0, 8);
}
function recoveryContextualQuery(item = {}) {
  const terms = recoveryQueryTerms(item);
  if (terms.length < 2) return null;
  const functionHint = item.actionRequirement?.mode === "required" ? "inspection process" : "evidence detail";
  const mediaHint = item.mediaType === "video" ? "video b-roll" : "editorial image";
  return `${terms.join(" ")} ${functionHint} ${mediaHint}`.replace(/\s+/g, " ").trim();
}

// A fixture episode sources from the fixture adapter and nothing else (2026-08-07).
//
// The plan routes by TIER (open-media-api, owned-library), not by provider id, so the fixture
// provider would never be selected on its own. The tempting fix -- giving it a real tier in the
// registry -- would make it eligible in REAL episodes, where its reserved-range guard throws:
// that turns a fixture safety check into a crash in production sourcing. Narrowing here instead
// keeps the eligibility rule in one function and leaves the registry honest about what the
// adapter is.
//
// Scoped on isFixtureEpisode(), from the HARDCODED guard module, which matches only the reserved
// synthetic range. A real episode cannot take this branch.
const FIXTURE_RUN = isFixtureEpisode(plan.episode);
function relevantProviders(item) {
  if (FIXTURE_RUN) {
    const fixtureProvider = registry.providers.find(provider => provider.id === FIXTURE_PROVIDER_ID);
    if (!fixtureProvider) throw new Error(`fixture episode ${plan.episode} but ${FIXTURE_PROVIDER_ID} is not in the provider registry -- a fixture run has nothing to source from`);
    // Still respects the item's mediaType: the adapter only advertises image and video, so an
    // item asking for anything else must fail the normal way (no provider, documented miss)
    // rather than silently receiving the wrong kind of media.
    return (fixtureProvider.capabilities || []).includes(item.mediaType) ? [fixtureProvider] : [];
  }
  return relevantProvidersReal(item);
}
function relevantProvidersReal(item) {
  // Brand-domain eligibility is determined by the canonical item.domain field. Exact source rows
  // project their typed domain query onto the dispatch item before this function is called; this
  // boundary never recognizes a recovery generation, allocation name, or provider-specific bypass.
  const hasValidDomain = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(String(item.domain || ""));
  const coverageRepair = coverageRepairByName.get(item.name);
  const repairProviders = coverageRepair ? new Set(coverageRepair.missingAttempts.map(attempt => attempt.provider)) : null;
  return sharedRelevantProviders(item, registry)
    .filter(provider => !degradedProviderIds.has(provider.id))
    .filter(provider => !repairProviders || repairProviders.has(provider.id))
    // A live acquisition stamp is the consumer's network allow-list. Optional routes that were
    // not part of that stamp (for example an unavailable local yt-dlp lane) are simply omitted
    // when the remaining live providers can cover the plan; they must not create unauthorized
    // query jobs and turn an otherwise valid partial-provider run into a hard failure. The
    // current-batch/no-network path deliberately keeps the full set so its flush guard still
    // fails closed if a stale gap tries to trigger fresh work without a live acquisition stamp.
    .filter(provider => !acquisitionAuthorizationActive || acquisitionProviderIds.has(provider.id))

    // The fixture adapter is registered so reserved synthetic episodes can exercise the real
    // pipeline, but it is not a production provider. Leaving it in a real episode made its
    // intentionally unavailable local corpus fingerprint invalidate every reusable candidate
    // record and added guaranteed-failing search jobs for every image/video allocation.
    .filter(provider => provider.id !== FIXTURE_PROVIDER_ID)
    .filter(provider => provider.id !== "brandfetch" || hasValidDomain);
}

async function buildCandidates() {
  const producerRunId=String(process.env.STAGE_RUN_ID||""),producerAgent=String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase();if(!producerRunId)throw new Error("candidate generation requires a machine-issued STAGE_RUN_ID");
  // 2026-07-18 (gate-reapproved): incremental reuse. Previously every --candidates run wiped the
  // ENTIRE prior batch (candidates.json AND all downloaded media/strips/previews) and re-searched
  // every provider for every plan item, even when only a handful of allocations actually changed
  // -- a real, repeated multi-minute cost this session on batches of 200-350 rungs where typically
  // only a few items changed. An item whose search-relevant fields are byte-identical to the prior
  // batch's record for the same name reuses that record verbatim (including any already-earned
  // reviewEvidence, whose batchHash gets stamped forward once the new batchHash is known below) --
  // zero network calls, zero re-download, zero re-hash for anything unchanged. media/strips/previews
  // are no longer wiped up front; --strips's own cache check (see materializeStrips) already only
  // reuses an artifact when its reviewEvidence.batchHash matches the CURRENT batch, so a stale
  // orphaned file from a removed allocation is simply never read again -- harmless disk residue,
  // not a correctness risk. No flag bypasses this; it activates automatically whenever the prior
  // batch's item record is provably unchanged.
  const priorCandidatesFile = path.join(REVIEW, "candidates.json");
  const priorSheet = fs.existsSync(priorCandidatesFile) ? (() => { try { return readJson(priorCandidatesFile); } catch { return null; } })() : null;
  // AUTO-WIDEN ON CONVERGENCE GAP (2026-07-29, user-directed: "the system should know what to
  // automatically do to fix this... dynamically"). author_stock_shortlist.mjs now writes
  // shortlist_gaps.json naming every beat whose candidate pool overlapped so heavily with other
  // beats' claimed picks that it couldn't offer enough genuinely distinct comparisons. Rather than
  // requiring a human to notice and manually re-trigger a fetch for exactly those beats, this run
  // reads the PRIOR gaps file and automatically forces those named items to bypass the unchanged-
  // record reuse shortcut and search with a deeper candidate pool -- self-correcting the exact
  // beats that need it, every run, with no manual diagnosis step.
  // ENTITY-INVENTORY WARM START (2026-07-30, Phase 2 of the media-first sourcing plan):
  // fetch_entity_inventory.mjs pools a broad, per-brand/topic search (subject, then thematic
  // context if thin) BEFORE this per-item loop runs. If it already found real candidates for this
  // item's entity/mediaType, offer them alongside this item's own per-item search below rather than
  // searching cold for every shot that mentions the same brand -- purely additive, never a
  // replacement: the per-item queries below still run exactly as before, and downstream dedup
  // (author_stock_shortlist.mjs's cross-beat uniqueness, llm_review_media.mjs's collision check)
  // already handles any overlap between the two pools. A missing/stale inventory file is not an
  // error -- this item's own search below is unaffected either way.
  const entityInventoryFile = path.join(REVIEW, "entity_inventory.json");
  const entityInventory = (() => {
    if (!fs.existsSync(entityInventoryFile)) return {};
    try { return readJson(entityInventoryFile).entities || {}; } catch { return {}; }
  })();
  const gapsFile = path.join(REVIEW, "shortlist_gaps.json");
  const reviewGapNames = (() => {
    if (!fs.existsSync(gapsFile)) return new Set();
    try {
      const value = readJson(gapsFile);
      // A widening request is meaningful only for the exact candidate batch whose shortlisting or
      // review exposed the gap.  The legacy file is intentionally durable so a failed S12 retry can
      // consume it, but that also means an older-episode/batch request can survive into a new episode.
      // Treating that stale hint as current forces fresh provider jobs even when the current batch is
      // completely reusable; a current-batch-only preflight then (correctly) refuses those network
      // calls.  Bind the hint to the immutable prior batch before it is allowed to invalidate reuse.
      if (!priorSheet?.batchHash || value.batchHash !== priorSheet.batchHash) return new Set();
      if (value.episode && value.episode !== plan.episode) return new Set();
      return new Set((value.gaps || []).map(g => g.name).filter(Boolean));
    } catch { return new Set(); }
  })();
  // A valid sparse coverage manifest supersedes the broader review-gap hint for this pass.  The
  // other semantic/assignment gaps remain untouched and are reused verbatim; only the manifest's
  // named beats are allowed to invalidate reuse and enter the S12 repair route.
const gapNames = (targetedSourceRefreshByName.size || targetedSourceReplenishmentContinuationByName.size || targetedSourceReplenishmentByName.size)
  ? new Set((targetedSourceRefreshByName.size ? targetedSourceRefreshByName : targetedSourceReplenishmentContinuationByName.size ? targetedSourceReplenishmentContinuationByName : targetedSourceReplenishmentByName).keys())
  : coverageRepairByName.size
    ? new Set(coverageRepairByName.keys())
    : actionSourceRepairByName.size
      ? new Set(actionSourceRepairByName.keys())
      : reviewGapNames;
  const checkpointFile = path.join(REVIEW, "candidate_checkpoint.json");
  const priorCheckpoint = fs.existsSync(checkpointFile) ? (() => {
    try {
      const value=readJson(checkpointFile);
      // The per-item __sourcingKey below is the real reuse boundary. A plan-wide hash
      // requirement would throw away hundreds of completed, byte-identical items when one
      // allocation changes fallback class—the exact large-batch failure this checkpoint fixes.
      return value.status==="interrupted-not-usable"?value:null;
    } catch { return null; }
  })() : null;
  // candidateRankingVersion 4->5 (2026-07-29, user-directed pooled sourcing): relevantProviders()
  // now pools EVERY enabled provider whose capabilities match an item's mediaType in one pass,
  // regardless of item.tier -- not just the 3-tier image group from the prior version bump. A
  // reused-unchanged item would otherwise silently keep its stale, narrow candidate set (e.g. a
  // video beat missing every historical-api/youtube-transformative candidate it should now see)
  // because nothing in sourcingKeyOf reflects that the PROVIDER-SELECTION CODE changed. Bumping
  // this version forces every item to re-search once under the new pooled logic, then incremental
  // reuse resumes being valid again. See candidateRankingVersion 3->4's comment for the precedent.
  // candidateRankingVersion 5->6 (2026-07-29, user-directed youtube ranking overhaul): a reused-
  // unchanged item would otherwise keep its stale YouTube candidate set, ranked/filtered by the old
  // shorts-URL+duration-floor exclusion, instead of the new aspect-ratio/channel-size/age/duration/
  // face preference ranking -- same precedent as the 4->5 bump above.
  // candidateRankingVersion 6->7 (2026-07-30, entity-inventory warm start): a reused-unchanged item
  // would otherwise never pick up entity_inventory.json's pooled candidates even after the
  // inventory becomes available, since nothing in sourcingKeyOf reflects that this NEW merge step
  // exists -- same precedent as the 5->6 bump above.
  // corpusFingerprint (2026-08-07): the key described the PLAN but never the candidate UNIVERSE, so
  // a batch stayed "unchanged" through a total change of what the providers could return. Proven by
  // the fixture: its corpus was swapped from generated placeholders to real media, every key was
  // byte-identical, and reuse served candidates pointing at deleted files. A candidateRankingVersion
  // bump fixes that one instance by hand and leaves the next one to be discovered the same way;
  // folding the fingerprint in makes a changed universe invalidate its own cache. Only providers
  // with an enumerable LOCAL corpus contribute one -- remote APIs return null and behave as before.
  // Narrative stock-video queries have their own item-scoped policy version in sourcingKeyOf, so
  // this sourcing change refreshes narrative candidate sets without invalidating unrelated roles.
  const corpusFingerprintOf = item => {
    const marks = {};
    for (const provider of relevantProviders(item)) {
      const mark = providerCorpusFingerprint(provider.id);
      if (mark) marks[provider.id] = mark;
    }
    return Object.keys(marks).length ? marks : null;
  };
  const sourcingKeyForItem = (item) => sourcingKeyOf(item, {episode: plan.episode, corpusFingerprint: corpusFingerprintOf(item)});
  // Outcome is part of the immutable batch identity, but a bounded terminal-gap conversion can
  // change only that field on an otherwise complete candidate record before the canonical plan is
  // regenerated.  Reusing the record verbatim then hides a now-selected API rung from review (the
  // reviewer intentionally ignores documented-miss records), while re-querying it would violate
  // the current-batch no-network contract.  Permit a rebind only when every other sourcing-key
  // field and the plan binding are identical and the existing pool already meets this item's
  // comparative floor.  The new batch hash is recomputed below, so this is not a stale-evidence
  // bypass; it is a metadata-only outcome correction with the same candidate bytes/provenance.
  const sameSourcingKeyExceptOutcome = (priorKey, currentKey) => {
    try {
      const prior = JSON.parse(String(priorKey || ""));
      const current = JSON.parse(String(currentKey || ""));
      if (!prior || !current || typeof prior !== "object" || typeof current !== "object") return false;
      delete prior.outcome;
      delete current.outcome;
      return JSON.stringify(prior) === JSON.stringify(current);
    } catch {
      return false;
    }
  };
  // Compatibility for records written while the synthetic-only fixture adapter leaked into real
  // provider selection. Its corpus never supplied a real-episode candidate (the adapter refuses
  // non-fixture episodes), so removing that one obsolete fingerprint is lossless. Every other key
  // field must remain byte-identical; no general stale-key waiver is introduced.
  const matchesFixtureLeakKey=(priorKey,currentKey)=>{
    if(FIXTURE_RUN||!priorKey)return false;
    try {
      const prior=JSON.parse(priorKey),current=JSON.parse(currentKey),marks=prior.corpusFingerprint;
      if(!marks||Object.keys(marks).length!==1||!Object.prototype.hasOwnProperty.call(marks,FIXTURE_PROVIDER_ID)||current.corpusFingerprint!==null)return false;
      delete prior.corpusFingerprint;delete current.corpusFingerprint;
      return JSON.stringify(prior)===JSON.stringify(current);
    } catch { return false; }
  };
  for(const stale of ["shortlist.json","selections.json","misses.json","review_attestation.json","candidate_failure.json","strip_progress.json","frontier_expansion.json"])fs.rmSync(path.join(REVIEW,stale),{force:true});
  const progressFile=path.join(REVIEW,"candidate_progress.json");
  const sheet = {schemaVersion:2, episode:plan.episode,producerAgent,producerRunId,plan:path.relative(ROOT, planFile), ...stampPlanBinding(planFile), generatedAt:timestamp(), items:{}, providerFailures:[]};
  const persistCheckpoint=(lastCompletedItem,failuresSoFar)=>writeJson(checkpointFile,{...sheet,status:"interrupted-not-usable",completedItems:Object.keys(sheet.items).length,totalItems:sourceItems.length,lastCompletedItem,failuresSoFar,updatedAt:timestamp()});
  writeJson(progressFile,{schemaVersion:1,status:"running-not-usable",episode:plan.episode,producerRunId,planSha256:sheet.planSha256,totalItems:sourceItems.length,completedItems:0,startedAt:timestamp()});
  let hardFailures = 0, reusedCount = 0;
  const reusedNames = new Set();
  const preservedRepairNames = new Set();
  const pendingEntries = [];
  const sourceQueryTelemetry = createSourceQueryTelemetry();
  const queryCaches = {successful: new Map(), inFlight: new Map(), providerCircuits: new Map(), sourceQueryTelemetry, concurrencyPolicy: mediaSearchConcurrencyPolicy(ROOT)};
  const flushCandidateWindow = async () => {
    if (!pendingEntries.length) return;
    const entries = pendingEntries.splice(0);
    const freshEntries = entries.filter(entry => entry.kind === "fresh");
    const queryJobs = freshEntries.flatMap(entry => entry.jobs);
    const unauthorizedProviders=[...new Set(queryJobs.filter(job=>!acquisitionProviderIds.has(job.provider.id)).map(job=>job.provider.id))];
    if(unauthorizedProviders.length) {
      throw new Error(`current-batch preflight authorizes zero-network candidate reuse only; fresh provider query job(s) require a live acquisition-window preflight for: ${unauthorizedProviders.join(", ")}`);
    }
    const executeQueryRows = async rows => {
      if (!rows.length) return;
      const results = await runCandidateQueryScheduler(rows.map(row => row.job), queryCaches);
      for (const [index, row] of rows.entries()) {
        const {entry, job} = row, attempt = results[index];
        if (attempt.ok) {
          const result = attempt.value;
          entry.record.providersAttempted.push({
            provider: job.provider.id, query: job.query, queryPass: job.queryPass, queryStage: job.queryStage ?? null, queryRole: job.queryRole,
            returnedCount: result.candidates.length, totalAvailable: result.totalAvailable,
            next: result.next || null, responseShape: result.responseShape, status: "ok",
            startedAt: attempt.startedAt, finishedAt: attempt.finishedAt, durationMs: attempt.durationMs,
          });
          entry.record.candidates.push(...result.candidates.map(candidate => ({...normalizeFallbackCandidate(candidate, job.searchMediaType === job.item.mediaType ? "" : job.searchMediaType), queryPass: job.queryPass, queryRole: job.queryRole})));
        } else {
          const failure = {
            item: entry.item.name, provider: job.provider.id, query: job.query, queryPass: job.queryPass, queryStage: job.queryStage ?? null, queryRole: job.queryRole,
            required: job.provider.required, error: attempt.error?.message || String(attempt.error),
            startedAt: attempt.startedAt, finishedAt: attempt.finishedAt, durationMs: attempt.durationMs,
          };
          entry.record.providersAttempted.push({...failure, status: "error"});
          sheet.providerFailures.push(failure);
        }
      }
    };
    const stagedEntries = freshEntries.filter(entry => entry.jobs.some(job => job.queryStage !== null && job.queryStage !== undefined && Number.isInteger(Number(job.queryStage))));
    const stageResults = new Map(stagedEntries.map(entry => [entry, 0]));
    const entriesNeedingAllQueries = freshEntries.filter(entry => !entry.adaptiveDepth && !stagedEntries.includes(entry));
    await executeQueryRows(entriesNeedingAllQueries.flatMap(entry => entry.jobs.map(job => ({entry, job}))));
    const stageNumbers = [...new Set(stagedEntries.flatMap(entry => entry.jobs.map(job => Number(job.queryStage)).filter(value => Number.isInteger(value) && value > 0)))].sort((a, b) => a - b);
    for (const stage of stageNumbers) {
      const rows = stagedEntries.flatMap(entry => stageResults.get(entry) >= sharedMinimumComparisons(entry.item) ? [] : entry.jobs
        .filter(job => Number(job.queryStage) === stage).map(job => ({entry, job})));
      await executeQueryRows(rows);
      for (const entry of stagedEntries) {
        if (stageResults.get(entry) >= sharedMinimumComparisons(entry.item)) continue;
        const currentStage = (entry.record.providersAttempted || []).filter(row => Number(row.queryStage) === stage && row.status === "ok");
        stageResults.set(entry, stageResults.get(entry) + currentStage.reduce((sum, row) => sum + Number(row.returnedCount || 0), 0));
      }
    }
    const adaptiveEntries = freshEntries.filter(entry => entry.adaptiveDepth && !stagedEntries.includes(entry));
    const passOf = job => Number(String(job.queryPass || "").match(/^\d+/)?.[0] || 0);
    const maxPass = Math.max(0, ...adaptiveEntries.flatMap(entry => entry.jobs.map(passOf)));
    for (let pass = 1; pass <= maxPass; pass += 1) {
      const rows = adaptiveEntries.flatMap(entry => entry.adaptiveDepthComplete ? [] : entry.jobs
        .filter(job => passOf(job) === pass).map(job => ({entry, job})));
      await executeQueryRows(rows);
      for (const entry of adaptiveEntries) {
        if (entry.adaptiveDepthComplete) continue;
        const coverage = acceptedQualityCoverage(entry);
        entry.adaptiveDepthComplete = coverage.complete;
        if (coverage.complete) sourceQueryTelemetry.adaptiveDepthStops = [
          ...(sourceQueryTelemetry.adaptiveDepthStops || []),
          {item: entry.item.name, reason: "reviewable-quality-floor-met", afterQueryPass: pass, coverage},
        ];
      }
    }
    // Query results for later entries may already be cached, but commits/checkpoints remain in
    // original plan order and stop at the earliest hard failure.
    for (const entry of entries) {
      const {item, currentSourcingKey} = entry;
      if (entry.kind === "reuse") {
        sheet.items[item.name] = {
          ...entry.priorRecord,
          __sourcingKey: currentSourcingKey,
          actionRequirement: item.actionRequirement,
          candidates: (entry.priorRecord.candidates || []).map(candidate => enrichCandidate(
            candidate.provider === "library" && !(Number(candidate.width) > 0)
              ? {...candidate, ...refreshLibraryGeometry(candidate)}
              : candidate)),
        };
        reusedNames.add(item.name);
        reusedCount++;
        continue;
      }
      const {record, outcome} = entry;
      const seen = new Set();
      const uniqueCandidates = record.candidates.filter(candidate => {
        const key = candidate.downloadUrl || candidate.recordUrl || candidate.id;
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      uniqueCandidates.sort((a, b) =>
        Number(Boolean(item.visualRole === "narrative-broll" && b.mediaType === "video")) - Number(Boolean(item.visualRole === "narrative-broll" && a.mediaType === "video")) ||
        Number(Boolean(a.relevanceWarning)) - Number(Boolean(b.relevanceWarning)) ||
        Number(b.relevanceScore || 0) - Number(a.relevanceScore || 0) ||
        Number(b.relevanceCoverage || 0) - Number(a.relevanceCoverage || 0)
      );
      record.candidates = balancedCandidates(uniqueCandidates, gapNames.has(item.name) ? 64 : 48, {preferVideo: item.visualRole === "narrative-broll"})
        .map((candidate, index) => ({...enrichCandidate(candidate), reviewIndex: index}));
      const minimumComparisons = sharedMinimumComparisons(item);
      const belowFloor = outcome === "selected" && record.candidates.length < minimumComparisons;
      if (belowFloor) log(`${item.name}: local candidate count ${record.candidates.length}/${minimumComparisons}; the completed episode topic pool will be included before the batch is accepted`);
      const entryFailures = entry.localHardFailures;
      if (!entry.localHardFailures) record.__sourcingKey = currentSourcingKey;
      sheet.items[item.name] = record;
      hardFailures += entryFailures;
      persistCheckpoint(item.name, hardFailures);
      writeJson(progressFile, {
        schemaVersion: 1, status: "running-not-usable", episode: plan.episode, producerRunId,
        planSha256: sheet.planSha256, totalItems: sourceItems.length,
        completedItems: Object.keys(sheet.items).length, lastCompletedItem: item.name,
        failuresSoFar: hardFailures, updatedAt: timestamp(),
      });
      log(item.name + ": " + record.candidates.length + " candidate(s) from " +
        new Set(record.candidates.map(candidate => candidate.provider)).size + " provider(s)");
      if (entryFailures) {
        writeJson(path.join(REVIEW, "candidate_failure.json"), {
          schemaVersion: 1, episode: plan.episode, plan: path.relative(ROOT, planFile),
          planSha256: sheet.planSha256, producerAgent, producerRunId,
          providerFailures: sheet.providerFailures,
          itemDiagnostics: Object.fromEntries(Object.entries(sheet.items).map(([name, value]) => [
            name, {providersAttempted: value.providersAttempted, unavailableProviders: value.unavailableProviders, candidateCount: value.candidates.length},
          ])),
          failedAt: timestamp(),
        });
        writeJson(progressFile, {
          schemaVersion: 1, status: "failed-not-usable", episode: plan.episode, producerRunId,
          planSha256: sheet.planSha256, totalItems: sourceItems.length,
          completedItems: Object.keys(sheet.items).length, failures: hardFailures,
          failureEvidence: path.relative(ROOT, path.join(REVIEW, "candidate_failure.json")),
          failedAt: timestamp(),
        });
        throw new Error(item.name + " cannot supply the required comparative review set. Progress through this item is checkpointed; fix its fallback outcome/plan and rerun.");
      }
    }
  };
  for (const item of sourceItems) {
    // The interrupted checkpoint is newer than the last immutable completed batch. Prefer it so
    // a stale full-batch row cannot shadow work durably completed by the most recent resumable run.
    const checkpointPriorRecord = priorCheckpoint?.items?.[item.name];
    const sheetPriorRecord = priorSheet?.items?.[item.name];
    const rawPriorRecord = priorRecordMatchesEpisode(checkpointPriorRecord, plan.episode)
      ? checkpointPriorRecord
      : priorRecordMatchesEpisode(sheetPriorRecord, plan.episode)
        ? sheetPriorRecord
        : undefined;
    // Candidate records are episode-scoped evidence. Reuse is valid only when the record
    // explicitly carries the current plan episode; never infer identity from an allocation name,
    // filename, path, title, index, or provider metadata. Legacy/malformed/mismatched records
    // are rejected from every reuse path and fall through to a fresh, current-episode record.
    const priorRecord = priorRecordMatchesEpisode(rawPriorRecord, plan.episode) ? rawPriorRecord : null;
    if (rawPriorRecord && !priorRecord)
      log(item.name + ": prior candidate record has missing, malformed, or mismatched episode; re-searching instead of reusing it");
    const currentSourcingKey = sourcingKeyForItem(item);
    // An explicit current targeted-source recovery is the canonical scope for its named beats.
    // Stale generic coverage/action projections may coexist after a terminal restart; they
    // must not turn the exact continuation into an overlap failure or broaden its producer.
    const coverageRepair = explicitTargetedSourceNames.has(item.name) ? null : coverageRepairByName.get(item.name);
    const actionSourceRepair = explicitTargetedSourceNames.has(item.name) ? null : actionSourceRepairByName.get(item.name);
    const targetedSourceRefresh = targetedSourceRequestByName.get(item.name);
    if ([coverageRepair, actionSourceRepair, targetedSourceRefresh].filter(Boolean).length > 1)
      throw new Error(`${item.name}: source repair scopes cannot overlap`);
    const repairBatchBound = Boolean(coverageRepair && coverageRepairDoc?.requestBatchHash === priorSheet?.batchHash && priorRecord);
    const actionSourceBatchBound = Boolean(actionSourceRepair && actionSourceRepairDoc?.requestBatchHash === priorSheet?.batchHash && priorRecord);
    const targetedSourceRefreshBatchBound = Boolean(targetedSourceRefresh &&
      (targetedSourceRefreshDoc?.requestBatchHash === priorSheet?.batchHash || targetedSourceReplenishmentDoc?.requestBatchHash === priorSheet?.batchHash || targetedSourceReplenishmentContinuationDoc?.requestBatchHash === priorSheet?.batchHash) && priorRecord);
    const retryKeys = new Set([
      ...(coverageRepair?.missingAttempts || []),
      ...(actionSourceRepair || []),
      ...(targetedSourceRefresh || []),
    ].map(attemptKey));
    const corpusUnknown = Object.values(corpusFingerprintOf(item) || {}).includes(CORPUS_STATE_UNKNOWN);
    if (priorRecord && corpusUnknown)
      log(item.name + ": a local provider could not report its corpus state -- re-searching rather than reusing on unverified sameness");
    const priorCandidateFloor = (priorRecord?.candidates || []).length >= sharedMinimumComparisons(item);
    const outcomeMatches = String(priorRecord?.outcome || "selected") === String(item.outcome || "selected");
    const outcomeRebindable = priorRecord && !outcomeMatches && priorSheet?.planSha256 === sheet.planSha256 &&
      sameSourcingKeyExceptOutcome(priorRecord.__sourcingKey, currentSourcingKey) && priorCandidateFloor;
    const reusableRecord = priorRecord && !corpusUnknown &&
      (outcomeMatches ? (priorRecord.outcome !== "selected" || priorCandidateFloor) : outcomeRebindable);
    if (priorRecord && !reusableRecord && !corpusUnknown)
      log(item.name + ": prior record held only " + (priorRecord.candidates || []).length +
        " candidate(s), below the comparative floor -- re-searching instead of reusing it");
    if (reusableRecord &&
        (priorRecord.__sourcingKey === currentSourcingKey || matchesFixtureLeakKey(priorRecord.__sourcingKey, currentSourcingKey) || outcomeRebindable) &&
        !gapNames.has(item.name)) {
      const normalizedPriorRecord = outcomeRebindable
        ? {...priorRecord, outcome: item.outcome || "selected", __sourcingKey: currentSourcingKey}
        : priorRecord;
      pendingEntries.push({kind: "reuse", item, priorRecord: normalizedPriorRecord, currentSourcingKey});
      if (pendingEntries.length >= QUERY_WINDOW_ITEMS) await flushCandidateWindow();
      continue;
    }
    const authoredSearchPasses = normalizeSearchPasses(item);
    const genericStockQueries = genericNarrativeVideoQueries(item);
    // Review gaps need a genuinely different retrieval question, not another request for the
    // same six authored strings. Keep the required three passes intact and add at most one
    // cluster-shared contextual query to pass 3. Non-gap items remain byte-identical and fully
    // eligible for the normal incremental reuse path.
    const recoveryQuery = coverageRepair || actionSourceRepair || targetedSourceRefresh ? null : (gapNames.has(item.name) ? recoveryContextualQuery(item) : null);
    const actionQueries = actionSourceRepair ? [...new Set(actionSourceRepair.map(row => row.query))] : [];
    const targetedSourceRefreshQueries = targetedSourceRefresh ? [...new Set(targetedSourceRefresh.map(row => row.query))] : [];
    const searchPasses = targetedSourceRefreshQueries.length && authoredSearchPasses.length === 3
      ? authoredSearchPasses.map((pass, index) => index === 2
        ? {...pass, queries: [...pass.queries, ...targetedSourceRefreshQueries.filter(query => !pass.queries.includes(query))]}
        : pass)
      : actionQueries.length && authoredSearchPasses.length === 3
      ? authoredSearchPasses.map((pass, index) => index === 1
        ? {...pass, queries: [...pass.queries, ...actionQueries.filter(query => !pass.queries.includes(query))]}
        : pass)
      : recoveryQuery && authoredSearchPasses.length === 3
        ? authoredSearchPasses.map((pass, index) => index === 2 && !pass.queries.includes(recoveryQuery)
          ? {...pass, queries: [...pass.queries, recoveryQuery]}
          : pass)
        : authoredSearchPasses;
    const queries = searchPasses.flatMap(pass => pass.queries);
    const searchErrors = validateSearchPasses({...item, searchPasses}, item.name || "media item");
    if (!item.name || !item.beatId || !item.allocationId || !Number.isInteger(Number(item.rung)) ||
        Number(item.rung) < 1 || !API_TIERS.has(item.tier) || !Array.isArray(item.fallbackLadder) ||
        item.fallbackLadder[Number(item.rung) - 1] !== item.tier || !item.mediaType || !item.lane ||
        !item.productionClass || !Number.isFinite(item.timelineStartSec) ||
        !Number.isFinite(item.timelineEndSec) || item.timelineEndSec <= item.timelineStartSec ||
        String(item.narrativeContext || "").trim().length < 40 ||
        String(item.visualIntent || item.intendedUse || "").trim().length < 30 ||
        !Array.isArray(item.mustShow) || !item.mustShow.length ||
        item.mustShow.some(value => String(value).trim().length < 8) ||
        !Array.isArray(item.mustAvoid) || !item.mustAvoid.length ||
        item.mustAvoid.some(value => String(value).trim().length < 8) || searchErrors.length) {
      throw new Error((item.name || "media item") + ": schema-v3 API rung search contract failed: " + searchErrors.join("; "));
    }
    item.queryFamilies = queries;
    const dispatchItem = item;
    const primaryProviders = relevantProviders(dispatchItem);
    const actionSourceProviders = actionSourceRepair
      ? [...new Set(actionSourceRepair.map(row => row.provider))]
        .map(id => providerMap.get(id))
        .filter(Boolean)
        .filter(provider => primaryProviders.some(candidate => candidate.id === provider.id))
      : null;
    const targetedSourceRefreshProviders = targetedSourceRefresh
      ? [...new Set(targetedSourceRefresh.map(row => row.provider))]
        .map(id => providerMap.get(id))
        .filter(Boolean)
        .filter(provider => primaryProviders.some(candidate => candidate.id === provider.id))
      : null;
    const fallbackEntries = !coverageRepair && !actionSourceRepair && !targetedSourceRefresh && gapNames.has(item.name)
      ? fallbackProviderEntries(item, relevantProviders)
      : [];
    const providers = [
      ...(targetedSourceRefreshProviders?.length ? targetedSourceRefreshProviders : actionSourceProviders?.length ? actionSourceProviders : primaryProviders).map(provider => ({provider, fallbackMediaType: null})),
      ...fallbackEntries,
    ];
    const routingClass = contentClassFor(item);
    const outcome = item.outcome || "selected";
    if (!["selected", "documented-miss"].includes(outcome))
      throw new Error(item.name + ": outcome must be selected or documented-miss");
    const preservedCandidates = (repairBatchBound || actionSourceBatchBound || targetedSourceRefreshBatchBound) ? [...(priorRecord.candidates || [])] : [];
    const preservedAttempts = (repairBatchBound || actionSourceBatchBound || targetedSourceRefreshBatchBound)
      ? (priorRecord.providersAttempted || []).filter(attempt => !retryKeys.has(attemptKey(attempt)))
      : [];
    const providerRouting = [...providerMap.values()].filter(provider => !["generated-last", "authoring", "deprecated"].includes(provider.tier)) /* W541: only media providers have capability profiles */.map(provider => {
      const selected = providers.some(entry => entry.provider.id === provider.id && !entry.fallbackMediaType);
      const hasRegistryMedia = provider.capabilities?.some(capability => [item.mediaType, ...(item.capabilities || [])].includes(capability));
      const hasProfileMedia = providerProfileSupportsMediaType(provider.id, item.mediaType);
      const fits = providerFitsContentClass(provider.id, item);
      const reason = selected ? `profile-fit:${routingClass}` : !provider.enabled ? "provider-disabled" : !hasRegistryMedia ? "registry-media-type-mismatch" : !hasProfileMedia ? "profile-media-type-mismatch" : !fits ? `content-class-mismatch:${routingClass}` : "not-selected-by-tier-or-repair-scope";
      return {provider: provider.id, contentClass: routingClass, mediaType: item.mediaType, decision: selected ? "route" : "skip", reason};
    });
    const record = {
      episode: plan.episode,
      beatId: item.beatId, allocationId: item.allocationId, rung: Number(item.rung), tier: item.tier,
      lane: item.lane, productionClass: item.productionClass, visualRole: item.visualRole || "",
      sourcingProfile: item.sourcingProfile || "contextual-default",
      evidenceIntent: item.evidenceIntent || null, timelineStartSec: item.timelineStartSec,
      timelineEndSec: item.timelineEndSec, fallbackLadder: item.fallbackLadder,
      excludedTierRationales: item.excludedTierRationales || {}, outcome,
      fallbackTerminal: item.fallbackTerminal || null, intendedUse: item.intendedUse,
      narrativeContext: item.narrativeContext, visualIntent: item.visualIntent || item.intendedUse,
      mustShow: item.mustShow, mustAvoid: item.mustAvoid, mediaType: item.mediaType,
      actionRequirement: item.actionRequirement, minWidth: item.minWidth ?? null,
      searchPasses, queries, youtubeQueries: item.youtubeQueries || [],
      genericStockVideoQueries: genericStockQueries,
      brandName: item.brandName || undefined,
      providerRouting,
      expectedProviders: (repairBatchBound || actionSourceBatchBound || targetedSourceRefreshBatchBound) && Array.isArray(priorRecord.expectedProviders) && priorRecord.expectedProviders.length
        ? priorRecord.expectedProviders
        : [...new Set(providers.map(({provider}) => provider.id))],
      providersAttempted: preservedAttempts,
      unavailableProviders: (repairBatchBound || actionSourceBatchBound || targetedSourceRefreshBatchBound) ? [...(priorRecord.unavailableProviders || [])] : [],
      candidates: preservedCandidates,
    };
    // A sparse repair must not silently change the local/entity candidate universe while retrying
    // one missing remote tuple. Those candidates were already part of the bound batch or remain
    // intentionally absent; adding a new pool here would turn a one-shot repair into broad search.
    if (!coverageRepair && !actionSourceRepair && !targetedSourceRefresh) {
      const libraryTags = [...new Set([
        ...libraryTagsFor(item.beatId), ...libraryTagsFor(item.allocationId), ...libraryTagsFor(item.intendedUse),
      ])];
      for (const libraryEntry of libraryFindMatches({tags: libraryTags, mustShow: item.mustShow, mediaType: item.mediaType}))
        record.candidates.push(libraryCandidate(libraryEntry, item));
      const entitySection = String(item.beatId || "").split("_shot")[0];
      const entityPool = entityInventory[entitySection]?.candidates?.[item.mediaType];
      if (Array.isArray(entityPool) && entityPool.length)
        for (const row of entityPool) record.candidates.push({...row, queryPass: 0, queryRole: "entity-pool-" + (row.rung || "literal-subject")});
    }
    const jobs = [];
    const itemLimit = gapNames.has(item.name) ? Math.min(40, limit * 2) : limit;
    let localHardFailures = 0;
    for (const {provider, fallbackMediaType} of providers) {
      if (!configured(provider)) {
        record.unavailableProviders.push({
          provider: provider.id,
          reason: "missing " + provider.keys.filter(key => !credential(env, key)).join(","),
        });
        localHardFailures++;
        continue;
      }
      const providerJobs = targetedSourceRefresh
        ? targetedSourceRefresh.filter(row => row.provider === provider.id).map(row => ({query: row.query, queryPass: row.queryPass, queryRole: row.queryRole}))
        : actionSourceRepair
        ? actionSourceRepair.filter(row => row.provider === provider.id).map(row => ({query: row.query, queryPass: row.queryPass, queryRole: row.queryRole}))
      : providerQueryJobs(provider,record,searchPasses,{includeGenericStockVideo: !fallbackMediaType});
      for (const {query, queryPass, queryRole, queryStage, queryKind, operation, endpoint, sourceWorkId, requirementId, workOrderHash, strategyFingerprint, strategy, cycle, mediaType, searchMediaType, resultLimit, queryHash, nativeQuery} of providerJobs) {
        if (coverageRepair && !retryKeys.has(attemptKey({provider: provider.id, query, queryRole}))) continue;
        const descriptor = sourceQueryDescriptor({providerId: provider.id, queryKind, query, operation, endpoint, requireQueryKind: Boolean(queryKind)});
        jobs.push({
          provider, query: descriptor.normalizedQuery, queryKind: descriptor.queryKind, operation: descriptor.operation, endpoint: descriptor.endpoint,
          sourceWorkId, requirementId, workOrderHash, strategyFingerprint, strategy, cycle, queryHash, mediaType,
          queryPass: fallbackMediaType ? queryPass + "-mediatype-fallback-" + fallbackMediaType : queryPass,
          queryRole, queryStage: Number.isInteger(Number(queryStage)) ? Number(queryStage) : null,
          searchMediaType: fallbackMediaType || searchMediaType || item.mediaType, item,
          nativeQuery,
          itemLimit: resultLimit || itemLimit,
        });
      }
    }
    if (coverageRepair || actionSourceRepair || targetedSourceRefresh) preservedRepairNames.add(item.name);
    pendingEntries.push({kind: "fresh", item, currentSourcingKey, record, jobs, itemLimit, outcome, localHardFailures,
      adaptiveDepth: outcome === "selected" && !gapNames.has(item.name) && !coverageRepair && !actionSourceRepair && !targetedSourceRefresh});
    if (pendingEntries.length >= QUERY_WINDOW_ITEMS) await flushCandidateWindow();
  }
  await flushCandidateWindow();
  const topicPolicy = readJson(path.join(ROOT, "build", "config", "media_review_policy.json"), {});
  const topicVideoTopN = Number(topicPolicy.initialReviewBudgetPerBeat);
  if (!Number.isInteger(topicVideoTopN) || topicVideoTopN < 1 || topicVideoTopN > SHORTLIST_MAX) throw new Error("media_review_policy.json initialReviewBudgetPerBeat must fit the bounded shortlist");
  const topicPool = buildNarrativeVideoTopicPools({
    items: sheet.items,
    beatIndex: loadScriptBeatIndex(ROOT, plan.episode),
    maxCandidatesPerAllocation: topicVideoTopN,
    minimumMatchScore: 25,
    isEligible: (record, candidate) => disqualify(record, candidate),
    root: ROOT,
  });
  for (const [name, record] of Object.entries(sheet.items || {})) {
    if (topicPool.roles[name]) record.visualRole = topicPool.roles[name];
    if (Array.isArray(topicPool.byName[name])) record.candidates = topicPool.byName[name];
  }
  const planItemByName = new Map(sourceItems.map(item => [item.name, item]));
  for (const [name, record] of Object.entries(sheet.items || {})) {
    const item = planItemByName.get(name);
    if (record.outcome !== "selected" || !item) continue;
    const uniqueCount = new Set((record.candidates || []).map(candidate => candidate?.id).filter(Boolean)).size;
    const minimum = sharedMinimumComparisons(item);
    if (uniqueCount < minimum) {
      error(`${name}: episode topic pool has only ${uniqueCount} unique candidate(s); at least ${minimum} are required for this ${item.tier} comparative selection. Record a reviewed miss and descend exactly one fallback rung.`);
      hardFailures += 1;
    }
  }
  if (topicPool.stats.narrativeAllocations) log(`NARRATIVE VIDEO TOPIC POOL: ${topicPool.poolCandidateCount} sourced clips; ${topicPool.stats.matchedAllocations}/${topicPool.stats.narrativeAllocations} narrative allocations matched; ${topicPool.stats.addedAliases} aliases added (top ${topicPool.maxCandidatesPerAllocation} per allocation, same batch, no search calls); ${topicPool.stats.durationRejected} duration exclusions; ${topicPool.stats.ineligible} rights/retrieval exclusions`);
  const telemetryPath = path.join(ROOT, "build", "runtime", "maintenance", `source_query_telemetry.${safeName(producerRunId)}.json`);
  writeJson(telemetryPath, {...sourceQueryTelemetry, schemaVersion: 1, episode: plan.episode, stage: "S12", producerRunId, planSha256, recordedAt: timestamp()});
  if (hardFailures) {
    writeJson(path.join(REVIEW,"candidate_failure.json"),{schemaVersion:1,episode:plan.episode,plan:path.relative(ROOT,planFile),planSha256:sha256File(planFile),producerAgent,producerRunId,providerFailures:sheet.providerFailures,itemDiagnostics:Object.fromEntries(Object.entries(sheet.items).map(([name,record])=>[name,{providersAttempted:record.providersAttempted,unavailableProviders:record.unavailableProviders,candidateCount:record.candidates.length}])),failedAt:timestamp()});
    writeJson(progressFile,{schemaVersion:1,status:"failed-not-usable",episode:plan.episode,producerRunId,planSha256:sheet.planSha256,totalItems:sourceItems.length,completedItems:Object.keys(sheet.items).length,failures:hardFailures,failureEvidence:path.relative(ROOT,path.join(REVIEW,"candidate_failure.json")),failedAt:timestamp()});
    throw new Error(`${hardFailures} provider/item failure(s). No usable candidate batch was committed; fix the failed provider or plan and rerun.`);
  }
  // Seal exactly what is persisted: writeJson redacts secret-looking strings, so hashing the unredacted sheet made
  // the written batch fail its own hash whenever a URL slug looked like a key (Video 1 S12, 2026-09-28).
  sheet.batchHash = computeBatchHash(redactPersistedSecrets(sheet));
  // Reused records are byte-identical to their prior batch's content, so any reviewEvidence they
  // already earned (strips/waveforms/previews already materialized and reviewed) remains valid --
  // stamp its batchHash forward to the new batch so materializeStrips's cache check (which compares
  // against the CURRENT batchHash) recognizes it as still-valid and does zero redundant work.
  for (const [name, record] of Object.entries(sheet.items || {})) {
    if (!reusedNames.has(name) && !preservedRepairNames.has(name) && !(record.candidates || []).some(candidate => candidate?.topicPoolMatch)) continue;
    for (const candidate of sheet.items[name]?.candidates || []) {
      if (candidate.reviewEvidence) candidate.reviewEvidence.batchHash = sheet.batchHash;
    }
  }
  writeJson(path.join(REVIEW, "candidates.json"), sheet);
  writeJson(path.join(REVIEW, "s12_provider_timing.json"), {
    schemaVersion: 1,
    episode: plan.episode,
    stage: "S12",
    producerRunId,
    planSha256: sheet.planSha256,
    batchHash: sheet.batchHash,
    candidateFileSha256: sha256File(path.join(REVIEW, "candidates.json")),
    recordedAt: timestamp(),
    providers: summarizeS12ProviderTiming(sheet.items),
  });
  writeJson(path.join(REVIEW, "candidate_identity.json"), candidateBatchSemanticBinding(sheet));
  fs.rmSync(progressFile,{force:true});
  fs.rmSync(checkpointFile,{force:true});
  log(`Review sheet: ${path.relative(ROOT, path.join(REVIEW,"candidates.json"))} batch=${sheet.batchHash} (${reusedCount} item(s) reused unchanged from the prior batch, ${sourceItems.length - reusedCount} freshly searched)`);
  log('NEXT: review thumbnails, write shortlist.json as {"batchHash":"...","items":{"item_name":["provider:id", ...]}}, then run --strips. Videos must be reviewed as strips before selection. KEEP THIS LIST MINIMAL (2026-07-17): --strips materializes (downloads + processes) every id listed here, including large videos -- list ONLY the candidate(s) you are seriously choosing between, never the full rejected/audit-trail set. Rejected candidates cited in misses.json/selections.json rejected[] are validated by their id existing in candidates.json, NOT by having a materialized strip -- do not pad shortlist.json with them, it multiplies --strips runtime for no benefit.');
}

async function buildPoolCandidates() {
  const producerRunId = String(process.env.STAGE_RUN_ID || "");
  const producerAgent = String(process.env.PRODUCTION_AGENT || "unknown").toLowerCase();
  if (!producerRunId) throw new Error("pool-first candidate generation requires a machine-issued STAGE_RUN_ID");
  const s12ReuseIdentitySha256 = computeS12ReuseIdentity(ROOT);
  const candidatesFile = path.join(REVIEW, "candidates.json");
  const poolCheckpointFile = path.join(REVIEW, "pool_candidate_checkpoint.json");
  const priorPoolSheet = priorCandidates;
  if (currentBatchPreflight && poolBatchMatchesPlan(priorPoolSheet, plan, s12ReuseIdentitySha256) &&
      priorPoolSheet.batchHash === computeBatchHash(priorPoolSheet) && planBindingValid(priorPoolSheet, planFile)) {
    assertBatch(priorPoolSheet);
    log(`S12 pool-first: reusing complete current entity pool ${priorPoolSheet.batchHash}; provider egress skipped`);
    return;
  }
  if (!acquisitionAuthorizationActive) {
    throw new Error("pool-first S12 requires a fresh live acquisition preflight when its complete current pool batch cannot be reused");
  }

  const priorCheckpoint = fs.existsSync(poolCheckpointFile) ? readJson(poolCheckpointFile) : null;
  const streamPolicy = readPoolStreamingPolicy(ROOT);
  const poolSourcingPolicy = readPoolSourcingPolicy(ROOT);
  const {providersFor, queryJobsForSlot} = createS12PoolRouting({registry, acquisitionProviderIds, configured, relevantProviders});
  const poolTempRoot = path.join(EPISODE_MEDIA_ROOT, plan.episode, "pool-hash");
  const poolStreamRows = new Map();
  let poolStreamManifestFile = null;
  let poolStreamIdentity = null;
  let poolStreamProducerRunId = null;
  let poolStreamManifestLoaded = false;
  let poolStreamConsumerStatus = streamPolicy.enabled ? "streaming" : "batch-fallback-disabled";
  let poolSliceQueue = null;
  const writePoolStreamManifest = status => {
    if (!poolStreamManifestFile) return;
    fs.mkdirSync(path.dirname(poolStreamManifestFile), {recursive: true});
    writeJson(poolStreamManifestFile, {
      schemaVersion: 1,
      kind: "pool-slice-stream.v1",
      status,
      episode: plan.episode,
      flowIdentitySha256: plan.flowIdentitySha256,
      sourcePlanSha256: plan.sourcePlanSha256,
      coverageEntitiesSha256: plan.coverageEntitiesSha256,
      inputIdentitySha256: poolStreamIdentity,
      producerRunId: poolStreamProducerRunId,
      downstreamWorkStatus: poolStreamConsumerStatus,
      slices: [...poolStreamRows.values()].sort((a, b) => a.sliceKey.localeCompare(b.sliceKey)),
      updatedAt: timestamp(),
    });
  };
  const runPackageRoute = (script, routeArgs, env) => new Promise(resolve => {
    const npmExecPath = String(process.env.npm_execpath || "").trim();
    if (!npmExecPath) { resolve({status: null, error: new Error("npm package route is unavailable")}); return; }
    let settled = false;
    const finish = result => { if (settled) return; settled = true; resolve(result); };
    const child = spawn(process.execPath, [npmExecPath, "run", script, "--", ...routeArgs], {
      cwd: ROOT,
      encoding: "utf8",
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      env,
    });
    const forwardSafeOutput = (source, destination) => {
      let pending = "";
      source.setEncoding("utf8");
      source.on("data", chunk => {
        pending += chunk;
        const newline = pending.lastIndexOf("\n");
        if (newline >= 0) {
          destination.write(redactSecretText(pending.slice(0, newline + 1), {env}));
          pending = pending.slice(newline + 1);
        }
      });
      source.on("end", () => { if (pending) destination.write(redactSecretText(pending, {env})); });
    };
    forwardSafeOutput(child.stdout, process.stdout);
    forwardSafeOutput(child.stderr, process.stderr);
    child.once("error", error => finish({status: null, error}));
    child.once("close", (status, signal) => finish({status, signal}));
  });
  const consumeSealedPoolSlice = async ({seal, reviewDirectory}) => {
    if (poolStreamConsumerStatus.startsWith("batch-fallback-")) return {ok: false, skipped: true};
    const runStage = async (stage, route) => {
      let review = null;
      if (stage === "S15") {
        review = preparePoolSliceReview({root: ROOT, episode: plan.episode, reviewDirectory});
        if (!review.names.length) return {ok: validatePoolSliceReviewOutput(review), empty: true};
      }
      const env = {
        ...process.env,
        POOL_STREAM_REVIEW_DIR: reviewDirectory,
        POOL_STREAM_INPUT_IDENTITY: seal.inputIdentitySha256,
        POOL_STREAM_SLICE_KEY: seal.sliceKey,
      };
      const result = await runPackageRoute(route.script, route.args, env);
      if (result.status === 0) {
        if (review && !validatePoolSliceReviewOutput(review)) return {ok: false, error: "S15 pool-slice review output is incomplete or stale"};
        return {ok: true};
      }
      return {ok: false, error: `${stage} pool-slice route exited ${result.status ?? result.error?.code ?? "unknown"}`};
    };
    const consumed = await consumePoolSlice({
      root: ROOT,
      episode: plan.episode,
      seal,
      plan,
      reviewDirectory,
      producerAgent,
      producerRunId: poolStreamProducerRunId,
      planContentSha256: planContentHash(plan),
      runStage,
    });
    if (!consumed?.ok || consumed.empty) return consumed;
    const mini = readJson(path.join(reviewDirectory, "candidates.json"));
    const selections = readJson(path.join(reviewDirectory, "selections.json"));
    if (!mini || mini.batchHash !== computeBatchHash(mini) || selections?.batchHash !== mini.batchHash || !selections.candidateVerdicts || typeof selections.candidateVerdicts !== "object")
      throw new Error("completed pool-slice review has no current S15 verdicts");
    const sealedById = new Map(seal.candidates.map(candidate => [candidate.id, candidate]));
    const passingCandidates = [];
    for (const [name, miniItem] of Object.entries(mini.items || {})) {
      const allocationId = String(miniItem.allocationId || "");
      if (!allocationId || !Array.isArray(miniItem.candidates)) continue;
      const byId = new Map(miniItem.candidates.map(candidate => [candidate.id, candidate]));
      for (const verdict of Array.isArray(selections.candidateVerdicts[name]) ? selections.candidateVerdicts[name] : []) {
        if (!verdict || verdict.shadowOnly === true || verdict.passesFloor !== true && verdict.passesTolerance !== true || typeof verdict.id !== "string") continue;
        const candidate = byId.get(verdict.id);
        const sealed = sealedById.get(verdict.id);
        const artifactSha256 = String(candidate?.reviewEvidence?.artifactSha256 || "").toLowerCase();
        if (!candidate || !sealed || !/^[a-f0-9]{64}$/.test(artifactSha256) ||
            String(verdict.contentHash || verdict.artifactHash || "").toLowerCase() !== artifactSha256 ||
            String(candidate.reviewEvidence?.batchHash || "") !== mini.batchHash ||
            !sealed.allocationAliases.some(alias => alias.allocationId === allocationId)) continue;
        const alias = sealed.allocationAliases.find(row => row.allocationId === allocationId);
        passingCandidates.push({
          allocationId,
          beatId: String(alias.beatId || alias.coverageEntityId || alias.allocationId),
          candidateId: sealed.id,
          passing: true,
          reviewedContentSha256: sealed.contentSha256,
          reviewDecisionSha256: hashCanonical({schemaVersion: "pool-slice-review-decision.v1", sealSha256: seal.sealSha256, batchHash: mini.batchHash, allocationId, candidateId: sealed.id, artifactSha256, verdict}),
        });
      }
    }
    return {...consumed, passingCandidates};
  };
  poolSliceQueue = createPoolSliceConsumerQueue({
    maxConcurrent: poolSourcingPolicy.maxConcurrentSliceConsumers,
    consume: consumeSealedPoolSlice,
    onResult: ({seal}, consumed) => {
      const current = poolStreamRows.get(seal.sliceKey);
      if (consumed?.skipped) {
        poolStreamRows.set(seal.sliceKey, {...current, reviewStatus: "batch-fallback-skipped-after-failure", consumerFailureCode: "POOL_SLICE_CONSUMER_SKIPPED_AFTER_FAILURE"});
        writePoolStreamManifest("streaming-consumer-failed-batch-fallback");
        return undefined;
      }
      poolStreamRows.set(seal.sliceKey, {
        ...current,
        reviewStatus: consumed?.ok ? "s13-s15-stream-consumed" : "batch-fallback-consumer-failed",
        ...(consumed?.stateFile ? {consumerStatePath: path.relative(ROOT, consumed.stateFile).replaceAll("\\", "/")} : {}),
        ...(consumed?.failedStage ? {consumerFailedStage: consumed.failedStage} : {}),
        ...(!consumed?.ok ? {consumerFailureCode: String(consumed?.failureCode || consumed?.code || "POOL_SLICE_CONSUMER_FAILED")} : {}),
        ...(consumed?.error ? {consumerFailure: redactSecretText(consumed.error, {root: ROOT}).slice(0, 500)} : {}),
      });
      if (!consumed?.ok) poolStreamConsumerStatus = "batch-fallback-consumer-failed";
      writePoolStreamManifest(consumed?.ok ? "streaming-consumers-complete-for-slice" : "streaming-consumer-failed-batch-fallback");
      return consumed?.ok ? {ok: true, passingCandidates: consumed.passingCandidates || []} : undefined;
    },
  });
  const publishSealedPoolSlice = async (seal, {resumed}) => {
    try {
    poolStreamIdentity = seal.inputIdentitySha256;
    const streamDirectory = poolSliceStreamDirectory(ROOT, plan.episode, poolStreamIdentity);
    fs.mkdirSync(streamDirectory, {recursive: true});
    poolStreamManifestFile = path.join(streamDirectory, "stream.json");
    if (!poolStreamManifestLoaded) {
      poolStreamManifestLoaded = true;
      const priorManifest = fs.existsSync(poolStreamManifestFile) ? readJson(poolStreamManifestFile) : null;
      const sameInputs = priorManifest?.kind === "pool-slice-stream.v1" && priorManifest.episode === plan.episode &&
        priorManifest.flowIdentitySha256 === plan.flowIdentitySha256 && priorManifest.sourcePlanSha256 === plan.sourcePlanSha256 &&
        priorManifest.coverageEntitiesSha256 === plan.coverageEntitiesSha256 && priorManifest.inputIdentitySha256 === poolStreamIdentity;
      if (sameInputs && Array.isArray(priorManifest.slices)) {
        poolStreamProducerRunId = String(priorManifest.producerRunId || "").trim() || null;
        for (const row of priorManifest.slices) {
          const artifactFile = path.resolve(ROOT, String(row?.artifactPath || ""));
          const relative = path.relative(streamDirectory, artifactFile);
          if (!/^[a-f0-9]{64}$/.test(String(row?.sliceKey || "")) || !/^[a-f0-9]{64}$/.test(String(row?.artifactSha256 || "")) ||
              relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) ||
              !fs.existsSync(artifactFile) || sha256File(artifactFile) !== row.artifactSha256) continue;
          const artifact = readJson(artifactFile);
          if (artifact?.kind !== "pool-slice-stream-artifact.v1" || artifact.sourceSealSha256 !== row.sourceSealSha256 ||
              artifact.payloadSha256 !== row.payloadSha256 || hashCanonical(artifact.payload) !== row.payloadSha256) continue;
          poolStreamRows.set(row.sliceKey, row);
        }
      }
      poolStreamProducerRunId ||= String(process.env.STAGE_RUN_ID || "").trim() || null;
      writePoolStreamManifest("streaming-initializing");
    }
    const safePayload = redactPersistedSecrets(seal);
    const payloadSha256 = hashCanonical(safePayload);
    const artifact = {
      schemaVersion: 1,
      kind: "pool-slice-stream-artifact.v1",
      sourceSealSha256: seal.sealSha256,
      payloadSha256,
      payload: safePayload,
    };
    const artifactFile = path.join(streamDirectory, `${seal.sealSha256}.json`);
    writeJson(artifactFile, artifact);
    poolStreamRows.set(seal.sliceKey, {
      sliceKey: seal.sliceKey,
      inputIdentitySha256: seal.inputIdentitySha256,
      entityId: seal.entityId,
      mediaType: seal.mediaType,
      providerId: seal.providerId,
      passId: seal.passId,
      sourceSealSha256: seal.sealSha256,
      payloadSha256,
      artifactPath: path.relative(ROOT, artifactFile).replaceAll("\\", "/"),
      artifactSha256: sha256File(artifactFile),
      resumed: resumed === true,
      reviewStatus: streamPolicy.enabled ? "consumer-pending" : "batch-fallback-disabled",
    });
    writePoolStreamManifest(streamPolicy.enabled ? "streaming-consumers-running" : "streaming-batch-fallback");
    if (!streamPolicy.enabled) return undefined;
    if (!poolStreamProducerRunId) {
      poolStreamConsumerStatus = "batch-fallback-missing-stage-run-id";
      poolStreamRows.set(seal.sliceKey, {...poolStreamRows.get(seal.sliceKey), reviewStatus: "batch-fallback-missing-stage-run-id"});
      writePoolStreamManifest("streaming-consumer-refused-batch-fallback");
      return undefined;
    }
    // Consumer failures are recorded against this seal; keep dispatching independent slices.
    const reviewDirectory = poolStreamReviewDirectory(ROOT, plan.episode, seal.inputIdentitySha256, seal.sliceKey);
    return await poolSliceQueue.enqueue({seal, reviewDirectory});
    } catch (error) {
      poolStreamConsumerStatus = "batch-fallback-stream-artifact-error";
      try { writePoolStreamManifest("streaming-artifact-error-batch-fallback"); } catch {}
      report("error", `S12 sealed-slice consumer setup failed; continuing with batch fallback: ${redactSecretText(error?.message || error, {root: ROOT})}`);
      return undefined;
    }
  };
  const hashCandidateContent = async (candidate, job) => {
    const sourceUrl = candidate.downloadUrl || candidate.sourceUrl || candidate.previewUrl;
    let url;
    try { url = new URL(sourceUrl); } catch { throw Object.assign(new Error("pool candidate has no valid source URL"), {code: "POOL_CANDIDATE_SOURCE_UNAVAILABLE"}); }
    if (url.protocol !== "https:" || url.username || url.password) {
      throw Object.assign(new Error("pool candidate source is not a credential-free HTTPS URL"), {code: "POOL_CANDIDATE_SOURCE_UNAVAILABLE"});
    }
    fs.mkdirSync(poolTempRoot, {recursive: true});
    const suffix = extnameOf(url.toString()) || ".bin";
    const tempFile = path.join(poolTempRoot, `${process.pid}-${crypto.randomUUID()}${suffix}`);
    try {
      if (candidate.provider === "youtube") {
        const excerptFile = `${tempFile.replace(/\.[^.]+$/, "")}.excerpt.mp4`;
        try {
          const excerpt = await materializeYoutubeReviewExcerpt(url.toString(), excerptFile, {maxSeconds: Math.min(9, Number(YOUTUBE_POLICY.maximumClipSeconds) || 9)});
          const mediaSha256 = memoizedSha256File(excerptFile);
          const clipWindow = rejectIfClipHasFace(excerptFile);
          const purpose = String(candidate.faceCheckPurpose || "b-roll").toLowerCase();
          const faceAllowed = (YOUTUBE_POLICY.faceCheck?.allowFacesForPurposes || []).map(value => String(value).toLowerCase()).includes(purpose);
          const rejection = youtubePresenterFaceRejection(clipWindow, faceAllowed);
          if (rejection) throw rejection;
          const providerMetadata = candidate.providerMetadata || {};
          const channel = String(candidate.creator || candidate.ytDlpMetadata?.channel || providerMetadata.ytDlpMetadata?.channel || "").trim();
          const ytDlpMetadata = providerMetadata.ytDlpMetadata || candidate.ytDlpMetadata;
          const thumbnail = providerMetadata.thumbnailFaceCheck || candidate.thumbnailFaceCheck;
          const segmentDuration = Math.min(Number(excerpt.durationSec || excerpt.endSec || 9), 9);
          const registeredYoutubeExcerpt = makeRegisteredYoutubeExcerpt({
            candidateId: candidate.id,
            sourceUrl: url.toString(),
            sourceVideoId: String(candidate.providerId || ""),
            ytDlpMetadata,
            trimmedSegment: {startSec: 0, endSec: segmentDuration, durationSec: segmentDuration, method: "yt-dlp --download-sections", mediaSha256},
            faceCheck: {
              thumbnail: thumbnail && {...thumbnail},
              clipWindow: {...clipWindow, status: "passed", purpose, allowedForPurpose: faceAllowed},
            },
            credit: {text: `CREDIT: ${channel || candidate.providerId}`, position: "bottom-left", opacity: Number(YOUTUBE_POLICY.creditOverlay?.opacityWhileVisible || 0.63)},
            mutedAudio: true,
            sourceAudioRetained: false,
          });
          const excerptCacheRoot = path.join(EPISODE_MEDIA_ROOT, plan.episode, "youtube-excerpts");
          const excerptCacheFile = path.join(excerptCacheRoot, `${mediaSha256}.mp4`);
          fs.mkdirSync(excerptCacheRoot, {recursive: true});
          if (fs.existsSync(excerptCacheFile)) {
            if (memoizedSha256File(excerptCacheFile) !== mediaSha256) throw new Error("cached episode YouTube excerpt bytes do not match their registered content hash");
          } else {
            const cachedTemp = `${excerptCacheFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
            try {
              fs.copyFileSync(excerptFile, cachedTemp);
              if (memoizedSha256File(cachedTemp) !== mediaSha256) throw new Error("transient episode YouTube excerpt changed while it was being cached");
              renameWithRetry(cachedTemp, excerptCacheFile, {removeSourceOnFailure: true});
            } finally { fs.rmSync(cachedTemp, {force: true}); }
          }
          return {contentSha256: mediaSha256, youtubeExcerptEvidence: registeredYoutubeExcerpt};
        } finally {
          fs.rmSync(excerptFile, {force: true});
        }
      }
      await download(url.toString(), tempFile, {maxBytes: 800_000_000, timeoutMs: 90_000, expectedKind: job.mediaType});
      return memoizedSha256File(tempFile);
    } finally {
      fs.rmSync(tempFile, {force: true});
      try { if (fs.existsSync(poolTempRoot) && fs.readdirSync(poolTempRoot).length === 0) fs.rmdirSync(poolTempRoot); } catch {}
    }
  };

  const progressFile = path.join(REVIEW, "candidate_progress.json");
  const searchConcurrency = mediaSearchConcurrencyPolicy(ROOT);
  writeJson(progressFile, {
    schemaVersion: 1,
    status: "running-not-usable",
    flowId: plan.flowId,
    episode: plan.episode,
    flowIdentitySha256: plan.flowIdentitySha256,
    sourcePlanSha256: plan.sourcePlanSha256,
    coverageEntitiesSha256: plan.coverageEntitiesSha256,
    producerRunId,
    startedAt: timestamp(),
  });
  const checkpointWriter = createCoalescedCheckpointWriter({
    intervalMs: poolSourcingPolicy.checkpointCoalesceMs,
    write: checkpoint => writeJson(poolCheckpointFile, checkpoint),
  });
  let result;
  try {
  result = await harvestPoolFirst({
    plan,
    providersFor,
    queryJobsForSlot,
    isApiSlot: item => API_TIERS.has(item.tier),
    search: async job => {
      const searchMediaType = job.searchMediaType || job.mediaType;
      const result = await searchProvider(job.providerId, job.query, {
        limit: job.maxResults,
        mediaType: searchMediaType,
        env,
        item: {...job.sourceSlot, mediaType: searchMediaType},
        queryKind: job.queryKind || undefined,
        operation: job.operation || undefined,
        endpoint: job.endpoint || undefined,
        requestDeadlineMs: searchConcurrency.timeBudget.perProviderMs[job.providerId] || 90_000,
      });
      return {...result, candidates: result.candidates.map(candidate => normalizeFallbackCandidate(candidate, searchMediaType))};
    },
    hashCandidateContent,
    onSliceSealed: poolSliceReviewCallback(streamPolicy, publishSealedPoolSlice),
    priorCheckpoint,
    writeCheckpointLazy: factory => checkpointWriter.writeFactory(factory),
    maxResults: limit,
    concurrency: searchConcurrency.maxGlobal,
    defaultProviderConcurrency: searchConcurrency.defaultPerProvider,
    providerConcurrency: searchConcurrency.perProvider,
    timeBudget: searchConcurrency.timeBudget,
    sliceReviewWaitMs: poolSourcingPolicy.sliceReviewWaitMs,
    producerAgent,
    producerRunId,
    planPath: path.relative(ROOT, planFile),
    planContentSha256: planContentHash(plan),
    s12ReuseIdentitySha256,
  });
  } finally {
    checkpointWriter.flush();
  }
  await poolSliceQueue.drain();

  if (result.status !== "succeeded") {
    writePoolStreamManifest(`${result.status}-not-usable`);
    const failureFile = path.join(REVIEW, "candidate_failure.json");
    writeJson(failureFile, {
      schemaVersion: 1,
      status: `${result.status}-not-usable`,
      flowId: plan.flowId,
      episode: plan.episode,
      producerRunId,
      sourcePlanSha256: plan.sourcePlanSha256,
      coverageEntitiesSha256: plan.coverageEntitiesSha256,
      providerFailures: result.providerFailures,
      eligibleAt: result.latestEligibleAt || null,
      failedAt: timestamp(),
    });
    writeJson(progressFile, {
      schemaVersion: 1,
      status: `${result.status}-not-usable`,
      flowId: plan.flowId,
      episode: plan.episode,
      producerRunId,
      sourcePlanSha256: plan.sourcePlanSha256,
      coverageEntitiesSha256: plan.coverageEntitiesSha256,
      failureEvidence: path.relative(ROOT, failureFile),
      eligibleAt: result.latestEligibleAt || null,
      completedRequests: Object.keys(result.checkpoint?.completedJobs || {}).length,
      totalRequests: Object.keys(result.checkpoint?.completedJobs || {}).length + result.providerFailures.length,
      updatedAt: timestamp(),
    });
    const error = new Error(result.status === "deferred"
      ? `pool-first S12 has provider work deferred until ${result.latestEligibleAt || "a new eligibility record"}`
      : "pool-first S12 acquisition did not complete its required provider/pass matrix");
    error.code = result.status === "deferred" ? "S12_POOL_HARVEST_DEFERRED" : "S12_POOL_HARVEST_FAILED";
    error.defer = result.status === "deferred" ? {eligibleAt: result.latestEligibleAt, providers: result.providerFailures} : undefined;
    throw error;
  }

  publishCompletePoolBatch(result, batch => {
    const persisted = redactPersistedSecrets(batch);
    persisted.batchHash = computeBatchHash(persisted);
    const merged = mergePoolSliceS14Annotations({root: ROOT, episode: plan.episode, inputIdentitySha256: poolStreamIdentity, batch: persisted, slices: [...poolStreamRows.values()]});
    writeJson(candidatesFile, merged.batch);
    writeJson(path.join(REVIEW, "s12_provider_timing.json"), {
      schemaVersion: 1,
      episode: plan.episode,
      stage: "S12",
      producerRunId,
      planSha256: merged.batch.sourcePlanSha256,
      batchHash: merged.batch.batchHash,
      candidateFileSha256: sha256File(candidatesFile),
      recordedAt: timestamp(),
      providers: summarizeS12ProviderTiming(merged.batch.items, merged.batch.providerPassMatrix, result.checkpoint?.completedJobs || {}),
    });
    writeJson(path.join(REVIEW, "candidate_identity.json"), candidateBatchSemanticBinding(merged.batch));
    if (merged.reusedCandidates) log(`S12 pool-first: carried ${merged.reusedCandidates} hash-verified S14 slice annotation(s) into the complete batch`);
  });
  if (poolStreamConsumerStatus === "streaming") poolStreamConsumerStatus = "stream-consumed-awaiting-final-assignment";
  if (poolStreamConsumerStatus === "batch-fallback-disabled") poolStreamConsumerStatus = "batch-fallback-disabled";
  writePoolStreamManifest(poolStreamConsumerStatus === "stream-consumed-awaiting-final-assignment" ? "s12-complete-stream-consumed" : "s12-complete-batch-fallback");
  fs.rmSync(progressFile, {force: true});
  fs.rmSync(path.join(REVIEW, "candidate_failure.json"), {force: true});
  log(`S12 pool-first: published complete entity-first batch (provider/pass rows=${result.batch.providerPassMatrix.length}, allocation aliases=${Object.keys(result.batch.items).length})`);
}

// Every ffmpeg/ffprobe call here carries a timeout for the same reason extractVideoSegments and
// yt-dlp do: a corrupt download can wedge the process forever, and with STRIPS_CONCURRENCY workers
// all blocked the whole --strips run stalls with no error and no checkpoint movement. A timeout
// leaves status !== 0, so the existing checks below turn it into a real failure.
// 720p: the lowest height that still resolves acceptably when scaled to the 1080p canvas (1.5x).
// Below this a clip is routed to inset framing rather than shown full frame — see the note at the
// video probe below. This is a ranking/routing threshold, not an acceptance gate.
const VIDEO_FULL_FRAME_MIN_HEIGHT = 720;
const FFMPEG_TIMEOUT_MS = 300000;

function probeDuration(file) {
  const result = spawnSync("ffprobe", ["-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",file], {encoding:"utf8", timeout:PROBE_TIMEOUT_MS});
  if (result.status !== 0) throw new Error(`ffprobe failed for ${file}: ${result.stderr || result.error?.message || ""}`);
  return Math.max(1, Number(result.stdout.trim()) || 1);
}

function makeStrip(file, dest) {
  const duration = probeDuration(file);
  const fps = Math.min(1, 6 / duration);
  const result = spawnSync("ffmpeg", ["-y","-i",file,"-vf",`fps=${fps},scale=320:-2,tile=6x1:padding=4:margin=4`,`-frames:v`,`1`,dest], {encoding:"utf8", timeout:FFMPEG_TIMEOUT_MS});
  if (result.status !== 0) throw new Error(`ffmpeg strip failed for ${file}: ${(result.stderr || result.error?.message || "").slice(-800)}`);
}

function makeWaveform(file, dest) {
  const result = spawnSync("ffmpeg", ["-y","-i",file,"-filter_complex","aformat=channel_layouts=mono,showwavespic=s=1200x240:colors=0xC6A15B","-frames:v","1",dest], {encoding:"utf8", timeout:FFMPEG_TIMEOUT_MS});
  if (result.status !== 0) throw new Error(`ffmpeg waveform failed for ${file}: ${(result.stderr || result.error?.message || "").slice(-800)}`);
}

function extractVideoSegments(source, segments, dest) {
  const args = ["-y"];
  for (const segment of segments) args.push("-ss", String(segment.start), "-to", String(segment.end), "-i", source);
  const inputs = segments.map((_, index) => `[${index}:v:0][${index}:a:0]`).join("");
  const filter = `${inputs}concat=n=${segments.length}:v=1:a=1[outv][outa]`;
  const result = spawnSync("ffmpeg", [...args, "-filter_complex", filter, "-map", "[outv]", "-map", "[outa]", "-c:v", "libx264", "-c:a", "aac", "-movflags", "+faststart", dest], {encoding:"utf8", timeout:600000});
  if (result.status !== 0) throw new Error(`segment extraction failed: ${result.stderr.slice(-1200)}`);
}

const sha256Text=value=>crypto.createHash("sha256").update(String(value)).digest("hex");
function stableSourceUrl(value) {
  try {
    const url=new URL(String(value||""));url.hash="";
    // Query parameters may select real bytes (width/crop/format/quality), so preserve them by
    // default. Remove only recognized expiring authorization fields; a false miss is cheap, while
    // a false alias could apply/review the wrong rendition.
    for(const key of [...url.searchParams.keys()])if(/^(?:x-amz-|signature$|sig$|token$|access_token$|download_token$|expires$|expiration$|policy$|key-pair-id$|googleaccessid$)/i.test(key))url.searchParams.delete(key);
    url.searchParams.sort();return url.toString();
  }
  catch { return String(value||""); }
}
function reviewUrlOf(selected) {
  if (selected.provider === "library") return String(selected.refetchRecipe?.sourceUrl || selected.refetchRecipe?.recordUrl || selected.downloadUrl || "");
  // Image previews are the intentional review rendition. Full-size downloads can exceed the
  // review cap without adding useful comparison detail; preserve the original preview-first path.
  const imageLike=selected.mediaType==="image"||selected.mediaType==="document";
  return String((imageLike?selected.previewUrl||selected.downloadUrl:selected.downloadUrl||selected.previewUrl)||"");
}
function localCandidateSource(selected,sourceUrl=reviewUrlOf(selected)) {
  const url=sourceUrl;
  if(!url)return null;
  const candidatePath=url.startsWith("file:")?new URL(url).pathname.replace(/^\/([A-Za-z]:)/,"$1"):url;
  if(/^https?:/i.test(candidatePath))return null;
  try { return fs.existsSync(candidatePath)&&fs.statSync(candidatePath).isFile()?fs.realpathSync(candidatePath):null; }
  catch { return null; }
}
// This is a *request* identity, not a claim that two remotes already have equal bytes. The
// resulting object name is content-addressed after transfer; the request key only deduplicates
// an immutable provider record/rendition within this candidate batch. Query strings are excluded
// because Pixabay-style signed URLs are intentionally transient.
function materializeSourceIdentity(selected,sourceUrl=reviewUrlOf(selected)) {
  const local=localCandidateSource(selected,sourceUrl);
  return sha256Text(JSON.stringify({
    v:1,provider:String(selected.provider||""),providerId:String(selected.providerId||""),mediaType:String(selected.mediaType||""),
    recordUrl:stableSourceUrl(selected.recordUrl||selected.downloadLocation||sourceUrl),sourceUrl:stableSourceUrl(sourceUrl),
    rendition:{width:Number(selected.width||0),height:Number(selected.height||0),duration:Number(selected.duration||0)},
    local:local?{realpath:local,sha256:memoizedSha256File(local)}:null,
  }));
}
function linkOrCopyAtomic(source,dest) {
  if(fs.existsSync(dest)&&memoizedSha256File(dest)===memoizedSha256File(source))return;
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  const tmp=`${dest}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try { fs.linkSync(source,tmp); } catch { fs.copyFileSync(source,tmp); }
  fs.rmSync(dest,{force:true});renameWithRetry(tmp,dest,{removeSourceOnFailure:true});
}
async function reviewSourceObject(selected,{mediaDir,batchHash,expectedKind=selected.mediaType}) {
  // Preview endpoints are preferred for review cost, but a provider may publish a valid
  // full-size download while its thumbnail route is unavailable. Try each declared rendition
  // once, preserving a distinct cache identity for the bytes actually reviewed.
  const reviewUrls = [...new Set([reviewUrlOf(selected), selected.downloadUrl, selected.previewUrl].map(value => String(value || "").trim()).filter(Boolean))];
  let lastError = null;
  for (const reviewUrl of reviewUrls) {
    const sourceKey=materializeSourceIdentity(selected,reviewUrl),namespace=mediaObjectCachePaths({root:ROOT,batchHash,sourceKey,episode:plan.episode}),{objectDir,indexFile}=namespace;
    fs.mkdirSync(objectDir,{recursive:true});
    const reusable=async()=>{
      try {
        const index=readJson(indexFile),file=path.resolve(objectDir,index.file||"");
        if(index.schemaVersion!==1||index.batchHash!==batchHash||index.sourceKey!==sourceKey||index.mediaType!==selected.mediaType||!file.startsWith(`${objectDir}${path.sep}`)||!fs.existsSync(file)||memoizedSha256File(file)!==index.mediaSha256||!(await verifyMaterializedKind(file,index.detectedKind||expectedKind)))return null;
        return {file,objectDir,sourceKey,batchHash,mediaSha256:index.mediaSha256,detectedKind:index.detectedKind};
      } catch { return null; }
    };
    const cached=await reusable();if(cached)return cached;
    const ext=extnameOf(reviewUrl)|| (selected.mediaType==="video"?".mp4":selected.mediaType==="audio"?".mp3":selected.mediaType==="model3d"?".glb":".bin");
    const temp=mediaObjectCachePaths({root:ROOT,batchHash,sourceKey,episode:plan.episode,ext,pid:process.pid,nonce:crypto.randomUUID()}).temporaryFile;
    try {
      const recipe=selected.provider==="library"?selected.refetchRecipe:null;
      const provider=recipe?.provider||selected.provider;
      const transfer=recipe
        ? await refetchLibraryEntry({...selected,id:selected.libraryEntryId,refetchRecipe:{...recipe,sha256:selected.sourceSha256||recipe.sha256}}, {root:ROOT,destination:temp,fetcher:async(refetchRecipe,destination)=>{
            let url=refetchRecipe.sourceUrl||refetchRecipe.recordUrl;
            if(refetchRecipe.provider==="pixabay"&&refetchRecipe.providerId)url=await refreshPixabayUrl(refetchRecipe.providerId,selected.mediaType,env);
            const result=refetchRecipe.provider==="youtube"
              ? await materializeYoutubeSource(url,destination,{maxDurationSec:Number(selected.youtubeMaxDurationSec)||YOUTUBE_POLICY.maximumSourceDurationSec})
              : await materializeSource(url,destination,{maxBytes:selected.mediaType==="video"?150_000_000:selected.mediaType==="audio"?250_000_000:40_000_000,timeoutMs:selected.mediaType==="video"?120000:180000,expectedKind});
            return result;
          }}).then(row=>({bytes:row.bytes,detectedKind:expectedKind} ))
        : provider==="youtube"
        ? await materializeYoutubeSource(selected.downloadUrl||reviewUrl,temp,{maxDurationSec:Number(selected.youtubeMaxDurationSec)||YOUTUBE_POLICY.maximumSourceDurationSec})
        : await materializeSource(reviewUrl,temp,{maxBytes:selected.mediaType==="video"?150_000_000:selected.mediaType==="audio"?250_000_000:40_000_000,timeoutMs:selected.mediaType==="video"?120000:180000,expectedKind});
      if(!(await verifyMaterializedKind(temp,transfer.detectedKind||expectedKind)))throw Object.assign(new Error(`materialized ${selected.mediaType} object failed kind verification`),{errorClass:"provider-materialization-error",code:"PROVIDER_CONTENT_KIND_INVALID"});
      const mediaSha256=memoizedSha256File(temp),file=mediaObjectCachePaths({root:ROOT,batchHash,sourceKey,episode:plan.episode,mediaSha256,ext}).sourceFile;
      if(fs.existsSync(file)){
        if(memoizedSha256File(file)!==mediaSha256||!(await verifyMaterializedKind(file,transfer.detectedKind||expectedKind)))fs.rmSync(file,{force:true});
        else { fs.rmSync(temp,{force:true});writeJson(indexFile,{schemaVersion:1,batchHash,sourceKey,mediaType:selected.mediaType,detectedKind:transfer.detectedKind||selected.mediaType,mediaSha256,file:path.basename(file),updatedAt:timestamp()});return {file,objectDir,sourceKey,batchHash,mediaSha256,detectedKind:transfer.detectedKind||selected.mediaType}; }
      }
      renameWithRetry(temp,file,{removeSourceOnFailure:true});
      writeJson(indexFile,{schemaVersion:1,batchHash,sourceKey,mediaType:selected.mediaType,detectedKind:transfer.detectedKind||selected.mediaType,mediaSha256,file:path.basename(file),updatedAt:timestamp()});
      return {file,objectDir,sourceKey,batchHash,mediaSha256,detectedKind:transfer.detectedKind||selected.mediaType};
    } catch(error) {
      fs.rmSync(temp,{force:true});
      if (!isProviderMaterializationError(error)) throw error;
      lastError = error;
    }
  }
  throw lastError || new Error(`no materialization URL is available for ${selected.id || "candidate"}`);
}
// Raw source objects are shared by every alias in a current shortlist batch. Cache the costly
// *review* rendition beside that object too: strips, waveforms, previews, and the YouTube
// presenter-face result are functions of immutable bytes plus media type, never of a beat's
// editorial verdict. Each alias still receives its own path and candidate-local evidence below.
async function reviewArtifactObject(selected,shared) {
  const artifactType=selected.mediaType==="video"?"strip":selected.mediaType==="audio"?"waveform":selected.mediaType==="model3d"?MODEL3D_REVIEW_ARTIFACT:"preview";
  const artifactPaths=mediaObjectCachePaths({root:ROOT,batchHash:shared.batchHash,sourceKey:shared.sourceKey,episode:plan.episode,mediaSha256:shared.mediaSha256,artifactType,ext:artifactType==="strip"?".jpg":".png",pid:process.pid,nonce:crypto.randomUUID()}),metadataFile=artifactPaths.reviewMetadataFile;
  let prior=null;
  try {
    const value=readJson(metadataFile);
    if(value.schemaVersion===1&&value.sourceKey===shared.sourceKey&&value.mediaSha256===shared.mediaSha256&&value.mediaType===selected.mediaType&&value.artifactType===artifactType)prior=value;
  } catch { /* corrupt/missing cache metadata is regenerated */ }
  let faceCheck=prior?.faceCheck&&typeof prior.faceCheck==="object"?prior.faceCheck:null;
  const purpose=String(selected.youtubePurpose||"transformative-broll").trim().toLowerCase();
  const faceAllowed=(YOUTUBE_POLICY.faceCheck?.allowFacesForPurposes||[]).map(value=>String(value).toLowerCase()).includes(purpose);
  const faceCheckRequired=selected.provider==="youtube"&&YOUTUBE_POLICY.faceCheck?.mandatory!==false&&!faceAllowed;
  if(faceCheckRequired&&!faceCheck)faceCheck=rejectIfClipHasFace(shared.file);
  const artifactMeta=(file,artifactSha256,extra={})=>({schemaVersion:1,sourceKey:shared.sourceKey,mediaSha256:shared.mediaSha256,mediaType:selected.mediaType,artifactType,file:file?path.basename(file):null,artifactSha256:artifactSha256||null,faceCheck:faceCheck||null,...extra,updatedAt:timestamp()});
  const faceRejection=selected.provider==="youtube"?youtubePresenterFaceRejection(faceCheck,faceAllowed):null;
  if(faceRejection) {
    writeJson(metadataFile,artifactMeta(null,null));
    throw faceRejection;
  }
  const reusable=async()=>{
    if(!prior?.file||!prior?.artifactSha256)return null;
    const file=path.resolve(shared.objectDir,prior.file);
    if(!file.startsWith(`${shared.objectDir}${path.sep}`)||!fs.existsSync(file)||memoizedSha256File(file)!==prior.artifactSha256||!(await verifyMaterializedKind(file,"image")))return null;
    return {file,artifactSha256:prior.artifactSha256,artifactType,faceCheck};
  };
  const ensureYoutubeReviewMedia=async()=>{
    if(selected.provider!=="youtube")return null;
    const cachedReview=prior?.reviewMedia;
    if(cachedReview?.file&&cachedReview?.sha256){
      const reviewFile=path.resolve(shared.objectDir,cachedReview.file);
      if(reviewFile.startsWith(`${shared.objectDir}${path.sep}`)&&fs.existsSync(reviewFile)&&memoizedSha256File(reviewFile)===cachedReview.sha256&&await verifyMaterializedKind(reviewFile,"video"))return {...cachedReview,file:reviewFile};
    }
    const reviewFile=path.join(shared.objectDir,`${path.basename(artifactPaths.reviewFile,".jpg")}.youtube-review.mp4`);
    const reviewUrl=selected.downloadUrl||selected.sourceUrl||selected.recordUrl;
    const excerpt=await materializeYoutubeReviewExcerpt(reviewUrl,reviewFile,{maxSeconds:Number(YOUTUBE_POLICY.maximumClipSeconds)||9});
    if(!(await verifyMaterializedKind(reviewFile,"video")))throw Object.assign(new Error("yt-dlp review excerpt failed video verification"),{errorClass:"provider-materialization-error",code:"PROVIDER_CONTENT_KIND_INVALID"});
    const reviewDuration=probeDuration(reviewFile);
    const reviewMedia={file:path.basename(reviewFile),sha256:memoizedSha256File(reviewFile),bytes:excerpt.bytes,startSec:0,endSec:Math.min(excerpt.endSec,reviewDuration),durationSec:reviewDuration,downloadPath:"yt-dlp --download-sections"};
    prior={...(prior||{}),reviewMedia};
    writeJson(metadataFile,artifactMeta(prior.file?path.resolve(shared.objectDir,prior.file):null,prior.artifactSha256||null,{...(prior.contactSheet?{contactSheet:prior.contactSheet}:{}),reviewMedia}));
    return {...reviewMedia,file:reviewFile};
  };
  const cached=await reusable();if(cached){cached.reviewMedia=await ensureYoutubeReviewMedia();return cached;}
  if (artifactType === MODEL3D_REVIEW_ARTIFACT) {
    const temp=artifactPaths.reviewTemporaryFile;
    const file=artifactPaths.reviewFile;
    try {
      const contact = await renderTurntableContactSheet({
        modelFile: shared.file,
        outputFile: temp,
        root: ROOT,
        angles: Number(selected.turntableAngles || selected.reviewAngles || 8),
        downscaleTextures: selected.downscaleTextures === true || selected.treatmentParams?.downscaleTextures === true,
      });
      if (!(await verifyMaterializedKind(temp, "image"))) throw Object.assign(new Error("canonical turntable contact sheet failed image verification"),{errorClass:"provider-materialization-error",code:"PROVIDER_CONTENT_KIND_INVALID"});
      const artifactSha256=memoizedSha256File(temp);
      if (fs.existsSync(file) && memoizedSha256File(file)===artifactSha256 && await verifyMaterializedKind(file,"image")) fs.rmSync(temp,{force:true});
      else { fs.rmSync(file,{force:true}); renameWithRetry(temp,file,{removeSourceOnFailure:true}); }
      writeJson(metadataFile,artifactMeta(file,artifactSha256,{contactSheet:{width:contact.width,height:contact.height,angles:contact.angles,columns:contact.columns,triangles:contact.triangles,maxTextureDimension:contact.maxTextureDimension,browser:contact.browser}}));
      return {file,artifactSha256,artifactType,faceCheck};
    } catch(error) { fs.rmSync(temp,{force:true}); throw error; }
  }
  if(artifactType==="preview") {
    const artifactSha256=shared.mediaSha256;
    writeJson(metadataFile,artifactMeta(shared.file,artifactSha256));
    return {file:shared.file,artifactSha256,artifactType,faceCheck};
  }
  const ext=artifactType==="strip"?".jpg":".png";
  const temp=artifactPaths.reviewTemporaryFile;
  const file=artifactPaths.reviewFile;
  try {
    if(artifactType==="strip")makeStrip(shared.file,temp);else makeWaveform(shared.file,temp);
    if(!(await verifyMaterializedKind(temp,"image")))throw Object.assign(new Error(`canonical ${artifactType} failed image verification`),{errorClass:"provider-materialization-error",code:"PROVIDER_CONTENT_KIND_INVALID"});
    const artifactSha256=memoizedSha256File(temp);
    if(fs.existsSync(file)&&memoizedSha256File(file)===artifactSha256&&await verifyMaterializedKind(file,"image"))fs.rmSync(temp,{force:true});
    else { fs.rmSync(file,{force:true});renameWithRetry(temp,file,{removeSourceOnFailure:true}); }
    const reviewMedia=await ensureYoutubeReviewMedia();
    writeJson(metadataFile,artifactMeta(file,artifactSha256,{...(reviewMedia?{reviewMedia:{...reviewMedia,file:path.basename(reviewMedia.file)}}:{})}));
    return {file,artifactSha256,artifactType,faceCheck,reviewMedia};
  } catch(error) { fs.rmSync(temp,{force:true});throw error; }
}

async function materializeStrips() {
  const candidatesFile = path.join(REVIEW, "candidates.json");
  const sealedSheet = readJson(candidatesFile);
  const batchHash = assertBatch(sealedSheet);
  // All S14 writes happen on a disposable view; merge only allowlisted annotations into the
  // sealed S12 batch after its immutable hash is checked again.
  const sheet = structuredClone(sealedSheet);
  const shortlistFile = path.join(REVIEW, "shortlist.json");
  let shortlist = null;
  let shortlistSha256 = null;
  // A prototype "exact successor mode" branch referenced exactMode/exactAllocationId/exactCandidateId/exactFrontierSha,
  // none of which were ever defined: the first live S14 crashed with "exactMode is not defined" (Video 1, 2026-09-27).
  // S14 always materializes the current shortlist; S15 owns exact recovery through its own sealed frontier.
  {
    if (!fs.existsSync(shortlistFile)) throw new Error(`Missing ${shortlistFile}. Format: {"item_name":["provider:id", ...]}`);
    const shortlistDoc = readJson(shortlistFile);
    if (shortlistDoc.batchHash !== batchHash || !shortlistDoc.items || typeof shortlistDoc.items !== "object") throw new Error("shortlist.json must reference the exact candidates.json batchHash and contain items{}. Recreate it from the current batch.");
    shortlist = shortlistDoc.items;
    shortlistSha256 = sha256File(shortlistFile);
  }
  const stripProgressFile = path.join(REVIEW, "strip_progress.json");
  let stripProgress = {
    schemaVersion: 1,
    status: "running-not-usable",
    episode: sheet.episode,
    producerRunId: String(process.env.STAGE_RUN_ID || ""),
    batchHash,
    shortlistSha256,
    totalCandidates: Object.values(shortlist).reduce((sum, ids) => sum + (Array.isArray(ids) ? ids.length : 0), 0),
    completedCandidates: 0,
    lastCompletedCandidate: null,
    entries: {},
    updatedAt: timestamp(),
  };
  if (fs.existsSync(stripProgressFile)) {
    const prior = readJson(stripProgressFile);
    if (prior.batchHash === batchHash && prior.shortlistSha256 === shortlistSha256 && prior.entries && typeof prior.entries === "object") {
      stripProgress = {...stripProgress, ...prior, producerRunId: String(process.env.STAGE_RUN_ID || prior.producerRunId || "")};
      for (const [key, saved] of Object.entries(prior.entries)) {
        const [name, id] = key.split("\u0000");
        const candidate = sheet.items?.[name]?.candidates?.find(row => row.id === id);
          if (candidate && saved && typeof saved === "object") restoreS14ProgressAnnotations(candidate, saved);
      }
    } else {
      fs.rmSync(stripProgressFile,{force:true});
    }
  }
  const recordStripCandidate = (name, selected) => {
    const key = `${name}\u0000${selected.id}`;
    stripProgress.entries[key] = {
      localReviewMedia: selected.localReviewMedia || null,
      localStrip: selected.localStrip || null,
      localWaveform: selected.localWaveform || null,
      localPreview: selected.localPreview || null,
      localTurntableContactSheet: selected.localTurntableContactSheet || null,
      actualReviewDuration: selected.actualReviewDuration ?? null,
      reviewEvidence: selected.reviewEvidence || null,
      reviewSkipped: selected.reviewSkipped || null,
    };
    stripProgress.completedCandidates = Object.keys(stripProgress.entries).length;
    stripProgress.lastCompletedCandidate = {name,id:selected.id};
    stripProgress.updatedAt = timestamp();
  };
  const persistStripCandidate = (name, selected) => {
    recordStripCandidate(name, selected);
    writeJson(stripProgressFile, stripProgress);
  };
  // 2026-07-18: if selections.json already exists (the normal order this project uses: author
  // picks, then materialize), cross-check every skip against it below so a skip on the ACTUAL
  // selected pick is impossible to miss -- previously this looked identical to a routine skip on
  // a rejected candidate, and the failure only surfaced much later as a cryptic "review artifact
  // missing" error during history:review, sending the agent (Claude or Codex) in circles rerunning
  // --strips, which can never fix a hard size-cap skip. See also verify_media_review.mjs's
  // matching surfaced error for the same root cause at review-verification time.
  const selectionsFile = path.join(REVIEW, "selections.json");
  const currentPicks = fs.existsSync(selectionsFile) ? readJson(selectionsFile).items || {} : {};
  const mediaDir = path.join(REVIEW, "media"), stripsDir = path.join(REVIEW, "strips"), previewsDir = path.join(REVIEW, "previews");
  for (const dir of [mediaDir,stripsDir,previewsDir]) fs.mkdirSync(dir,{recursive:true});
  // FLATTEN + PARALLELIZE (2026-07-30): validate every shortlist entry up front (same fail-fast
  // behavior as before -- an invalid entry throws before any work starts), then run all
  // (name, id) jobs through the bounded concurrency pool instead of one sequential nested loop.
  const materializeJobs = [];
  for (const [name, ids] of Object.entries(shortlist)) {
    const record = sheet.items[name];
    if (!record || !Array.isArray(ids) || !ids.length) throw new Error(`Invalid shortlist entry ${name}`);
    for (const id of ids) materializeJobs.push({ name, id, record });
  }
  // ADAPTIVE FRONTIER EXPANSION PAIRS (2026-08-08). The shortlist fixes the review budget before
  // anything is known about the whole-video assignment, and strips are only ever made for shortlisted
  // candidates -- so a candidate outside the initial K could never be materialized, therefore never
  // reviewed, therefore permanently invisible to the conflict-directed frontier that exists to look
  // past that K. The frontier records the exact pairs its solver conflict needs; they are added here
  // and nowhere else. Only named pairs, never the whole pool: eager materialization would cost far
  // more than the review calls it saves, on beats that were never in conflict.
  // REFRESH DERIVED RELEVANCE (2026-08-08). relevanceScore is computed at fetch time and frozen into
  // candidates.json, so a fix to the relevance SCORER has no effect on an already-fetched batch --
  // which is how a lexical-normalization fix could be live and correct and still leave the shortlist
  // choosing from the old scores. These fields are derived, and computeBatchHash deliberately
  // excludes them (see lib/batch_hash.mjs's immutableItemPayload), so recomputing them in place is
  // safe: batchHash is unchanged, and every strip, reviewEvidence and cached verdict stays valid.
  // The shortlist stage owns this guarantee (it is the stage that RANKS on relevance); this call is
  // the same shared idempotent operation, so a sheet already refreshed there does no work here.
  const freshness = ensureFreshRelevance(sheet);
  if (freshness.refreshed) log(`RELEVANCE REFRESHED: ${freshness.changed} candidate score(s) changed under derivation ${freshness.version}; batchHash is unaffected (relevance is a derived field)`);

  const expansionFile = path.join(REVIEW, "frontier_expansion.json");
  if (fs.existsSync(expansionFile)) {
    const request = readJson(expansionFile);
    const expansion=classifyExpansionRequest({request,batchHash,episode:sheet.episode});
    if (expansion.state === EXPANSION_REQUEST_STATE.STALE) {
      log(`IGNORING ${expansionFile}: batchHash ${request.batchHash} is not the current ${batchHash} -- a stale expansion request must never materialize media for a batch it was not computed against.`);
    } else if(expansion.state===EXPANSION_REQUEST_STATE.INVALID_CURRENT){
      throw new Error(`frontier_expansion.json is invalid for current episode ${sheet.episode}: ${expansion.reason} -- re-run the independent review stage to regenerate it`);
    } else {
      let added = 0;
      for (const pair of request.pairs || []) {
        const record = sheet.items[pair.name];
        if (!record) throw new Error(`frontier_expansion.json names unknown beat "${pair.name}"`);
        if (!record.candidates?.some((c) => c.id === pair.candidateId)) throw new Error(`frontier_expansion.json names candidate "${pair.candidateId}" that is not in the pool for "${pair.name}"`);
        if (materializeJobs.some((j) => j.name === pair.name && j.id === pair.candidateId)) continue;
        materializeJobs.push({ name: pair.name, id: pair.candidateId, record });
        added++;
      }
      if (added) log(`FRONTIER EXPANSION: materializing ${added} conflict-directed candidate/beat pair(s) beyond the shortlist`);
    }
  }
  // Exact action-window recovery may name one additional candidate already present in the
  // immutable current batch.  It is deliberately separate from frontier_expansion.json:
  // action evidence is temporal and must not be confused with solver-conflict widening.  The
  // supervisor writes this file only for the bounded existing-pool action recovery, so merging
  // these named pairs here cannot authorize provider search or broaden any other beat.
  const actionRecoveryFile = path.join(REVIEW, "action_window_recovery.json");
  if (fs.existsSync(actionRecoveryFile)) {
    const action = readJson(actionRecoveryFile);
    if (action.schemaVersion === 1 && action.batchHash === batchHash && (!action.episode || action.episode === sheet.episode) && Array.isArray(action.rows)) {
      let added = 0;
      for (const row of action.rows) {
        const record = sheet.items?.[row?.name];
        if (!record || !Array.isArray(row?.candidateIds)) continue;
        for (const candidateId of row.candidateIds) {
          if (!record.candidates?.some(candidate => candidate?.id === candidateId))
            throw new Error(`action_window_recovery.json names candidate "${candidateId}" that is not in the pool for "${row.name}"`);
          if (materializeJobs.some(job => job.name === row.name && job.id === candidateId)) continue;
          materializeJobs.push({name: row.name, id: candidateId, record});
          added++;
        }
      }
      if (added) log(`ACTION WINDOW RECOVERY: materializing ${added} current-batch candidate/beat pair(s)`);
    }
  }
  // A CACHED DOWNLOAD MUST STILL BE THE SOURCE IT CLAIMS TO BE (2026-08-07).
  //
  // The three materialize branches below cached on PRESENCE alone -- "the file exists, so it is
  // current". That is only true while a candidate id maps to immutable bytes forever. It does not
  // here: a fixture corpus was swapped from generated placeholders to real stock media, and
  // every already-downloaded review copy survived the swap. The strip was then honestly regenerated
  // FROM THE STALE COPY, so its mtime looked current while its content was the old placeholder --
  // and the semantic reviewer, correctly, described a title card and scored it 0. Chasing that as a
  // semantic failure would have been chasing a ghost; the reviewer never saw the real media.
  //
  // Where the source is locally readable, its hash is recorded and re-checked, so changed source
  // bytes re-materialize. A remote URL cannot be hashed without re-fetching it (which is the very
  // cost this cache exists to avoid), so it keeps presence-caching -- with the corpus fingerprint in
  // the sourcing key as the invalidation path for any provider that CAN enumerate its corpus.
  //
  // Fail closed: an artifact carrying no recorded source hash re-materializes once to establish one,
  // rather than being trusted on the strength of existing.
  const cachedCopyIsCurrent = (selected, file) => {
    if (!fs.existsSync(file)) return false;
    const source = localCandidateSource(selected);
    if (!source) return true; // remote: nothing cheap to compare against
    const recorded = selected.reviewEvidence?.sourceSha256;
    if (!recorded) return false; // no recorded provenance -- re-materialize and record it
    return memoizedSha256File(source) === recorded;
  };
  const sourceHashOf = (selected) => {
    const source = localCandidateSource(selected);
    return source ? memoizedSha256File(source) : null;
  };
  // CACHE-FIRST SCHEDULING (2026-08-17): the previous implementation checked this exact
  // condition only inside materializeOne(), after opening/verifying the shared source object and
  // canonical strip for its source group. On an unchanged 582-entry shortlist that still walked
  // every unique source (and often re-hashed/ffprobed it) before discovering every alias was
  // already valid. Resolve the same evidence predicate before grouping so an unchanged resume
  // schedules zero provider/source work; only genuinely new or invalid pairs enter the bounded
  // materialization pool. This is an optimization only: the predicate remains repeated inside
  // materializeOne() to close races where another worker writes the evidence between planning and
  // execution.
  const cachedReviewArtifactIsCurrent = (selected, id) => {
    const existingArtifactRel = selected.mediaType === "video" ? selected.localStrip : selected.mediaType === "audio" ? selected.localWaveform : selected.mediaType === "model3d" ? selected.localTurntableContactSheet : selected.localPreview;
    if (selected.reviewEvidence?.batchHash !== batchHash || selected.reviewEvidence?.candidateId !== id || !existingArtifactRel) return false;
    const existingArtifactAbs = path.resolve(ROOT, existingArtifactRel);
    const local = localCandidateSource(selected);
    const sourceUnchanged = !local || (selected.reviewEvidence.sourceSha256 && memoizedSha256File(local) === selected.reviewEvidence.sourceSha256);
    return Boolean(sourceUnchanged && fs.existsSync(existingArtifactAbs) && memoizedSha256File(existingArtifactAbs) === selected.reviewEvidence.artifactSha256);
  };
  const sourceGroups=new Map(), pendingMaterializeJobs=[];
  let cachedAliases=0;
  for(const job of materializeJobs){
    const selected=job.record.candidates.find(candidate=>candidate.id===job.id);
    if(!selected)throw new Error(`${job.name}: candidate ${job.id} not found`);
    if (cachedReviewArtifactIsCurrent(selected, job.id)) {
      recordStripCandidate(job.name, selected);
      cachedAliases++;
      continue;
    }
    pendingMaterializeJobs.push(job);
    const sourceKey=materializeSourceIdentity(selected);
    if(!sourceGroups.has(sourceKey))sourceGroups.set(sourceKey,{sourceKey,provider:selected.provider,selected,jobs:[]});
    sourceGroups.get(sourceKey).jobs.push(job);
  }
  if (cachedAliases) log(`REVIEW CACHE: reused ${cachedAliases} current-batch alias(es) without source/object/ffmpeg work`);
  writeJson(stripProgressFile, stripProgress);
  const materializeOne=async ({ name, id, record }, shared, canonical) => {
      const selected = record.candidates.find(candidate => candidate.id === id);
      if (!selected) throw new Error(`${name}: candidate ${id} not found`);
      const item = planItemsByName.get(String(name));
      if (!item) throw new Error(`${name}: current media-plan item is missing`);
      // 2026-07-18: skip re-materializing (re-hashing, re-running ffmpeg) a candidate that already
      // has valid reviewEvidence bound to the CURRENT batchHash with its artifact file intact and
      // unchanged. Previously this loop always regenerated the strip/waveform/preview and re-hashed
      // the media file for every shortlisted candidate on every --strips invocation, even ones
      // already fully reviewed -- real wasted time (ffmpeg + sha256 over the whole shortlist) on
      // every partial fix-and-retry cycle, the exact pattern this session hit repeatedly for a
      // handful of items out of ~250. A cached, still-valid entry needs zero work here.
      if (cachedReviewArtifactIsCurrent(selected, id)) {
        log(`REVIEW CACHED ${name} ${id}`);
        persistStripCandidate(name, selected);
        return;
      }
      const stem = `${safeName(name)}_${safeName(id)}`;
      try {
        // Stale fields must never survive a failed re-materialization and masquerade as current
        // review evidence on the next resume. The shared object remains immutable and retryable.
        selected.reviewSkipped=null;selected.reviewEvidence=null;
        selected.youtubePurpose=String(item.youtubePurpose||item.sourcePurpose||item.purpose||selected.youtubePurpose||"transformative-broll").trim().toLowerCase();
        if (selected.mediaType === "video") {
          const ext = extnameOf(selected.downloadUrl) || ".mp4";
          const mediaFile = path.join(mediaDir, `${stem}${ext}`);
          // Review only needs a handful of representative frames -- a multi-hundred-MB archive
          // master (a full TV episode, not a clip) is never going to win review anyway, so cap
          // review downloads well below the 4GB production ceiling and skip it fast instead of
          // spending many minutes fully downloading something that was never going to be picked.
          if (!cachedCopyIsCurrent(selected, mediaFile) || memoizedSha256File(mediaFile)!==shared.mediaSha256) linkOrCopyAtomic(shared.file,mediaFile);
          if (selected.provider === "youtube" && canonical.faceCheck) {
            const faceCheck = canonical.faceCheck;
            selected.faceCheckEvidence = `clip-window face-check for ${selected.youtubePurpose}: ${faceCheck.checked} frames sampled, maxFaceAreaFraction=${(faceCheck.maxFaceAreaFraction||0).toFixed(3)} (threshold ${faceCheck.threshold})`;
          }
          const stripFile = path.join(stripsDir, `${stem}.jpg`);
          linkOrCopyAtomic(canonical.file,stripFile);
          const reviewFile=selected.provider==="youtube"?canonical.reviewMedia?.file:mediaFile;
          if(selected.provider==="youtube"&&(!reviewFile||!canonical.reviewMedia?.sha256))throw Object.assign(new Error("YouTube video review requires a hash-bound yt-dlp excerpt"),{errorClass:"provider-materialization-error",code:"PROVIDER_CONTENT_KIND_INVALID"});
          selected.localReviewMedia = path.relative(ROOT, reviewFile);
          selected.localStrip = path.relative(ROOT, stripFile);
          selected.actualReviewDuration=selected.provider==="youtube"?Number(canonical.reviewMedia.durationSec):undefined;
          selected.reviewEvidence = {batchHash,candidateId:selected.id,sourceKey:shared.sourceKey,sourceSha256:sourceHashOf(selected),mediaSha256:selected.provider==="youtube"?canonical.reviewMedia.sha256:shared.mediaSha256,artifactSha256:canonical.artifactSha256,...(selected.provider==="youtube"?{reviewMediaSha256:canonical.reviewMedia.sha256,reviewExcerpt:{startSec:canonical.reviewMedia.startSec,endSec:canonical.reviewMedia.endSec,method:canonical.reviewMedia.downloadPath}}:{})};
        } else if (selected.mediaType === "audio") {
          const ext = extnameOf(selected.downloadUrl) || ".mp3";
          const mediaFile = path.join(mediaDir, `${stem}${ext}`);
          if (!cachedCopyIsCurrent(selected, mediaFile) || memoizedSha256File(mediaFile)!==shared.mediaSha256) linkOrCopyAtomic(shared.file,mediaFile);
          const waveformFile = path.join(stripsDir, `${stem}_waveform.png`);
          linkOrCopyAtomic(canonical.file,waveformFile);
          selected.localReviewMedia = path.relative(ROOT,mediaFile);
          selected.localWaveform = path.relative(ROOT,waveformFile);
          selected.actualReviewDuration = probeDuration(mediaFile);
          selected.reviewEvidence = {batchHash,candidateId:selected.id,sourceKey:shared.sourceKey,sourceSha256:sourceHashOf(selected),mediaSha256:shared.mediaSha256,artifactSha256:canonical.artifactSha256};
        } else if (selected.mediaType === "model3d") {
          if (canonical.artifactType !== MODEL3D_REVIEW_ARTIFACT) throw new Error(`${selected.id}: model3d review requires a ${MODEL3D_REVIEW_ARTIFACT}`);
          const contactSheetFile = path.join(stripsDir, `${stem}_turntable.png`);
          if (!cachedCopyIsCurrent(selected, contactSheetFile) || memoizedSha256File(contactSheetFile)!==canonical.artifactSha256) linkOrCopyAtomic(canonical.file,contactSheetFile);
          selected.localTurntableContactSheet = path.relative(ROOT, contactSheetFile);
          selected.reviewEvidence = {batchHash,candidateId:selected.id,sourceKey:shared.sourceKey,sourceSha256:sourceHashOf(selected),mediaSha256:shared.mediaSha256,artifactSha256:canonical.artifactSha256};
        } else {
          const previewFile = path.join(previewsDir, `${stem}.jpg`);
          if (!cachedCopyIsCurrent(selected, previewFile) || memoizedSha256File(previewFile)!==canonical.artifactSha256) linkOrCopyAtomic(canonical.file,previewFile);
          selected.localPreview = path.relative(ROOT, previewFile);
          selected.reviewEvidence = {batchHash,candidateId:selected.id,sourceKey:shared.sourceKey,sourceSha256:sourceHashOf(selected),mediaSha256:shared.mediaSha256,artifactSha256:canonical.artifactSha256};
        }
        log(`REVIEW READY ${name} ${id}`);
      } catch (error) {
        if (!isProviderMaterializationError(error)) throw asEngineDefect(error, `S14 ${name}/${id}`);
        // Provider and content failures remain candidate-local; implementation defects fail S14.
        selected.reviewSkipped = String(error.message || error).slice(0, 300);
        if (currentPicks[name]?.pick === id) {
          log(`\n*** SELECTED PICK EXCEEDS REVIEW CAP -- ${name} (${id}) ***\n*** ${selected.reviewSkipped} ***\n*** This selection can NEVER pass history:review -- re-running --strips will not fix it. Choose a different, smaller real candidate in selections.json for this item, then re-run --strips. ***\n`);
        } else {
          log(`REVIEW SKIPPED ${name} ${id}: ${selected.reviewSkipped}`);
        }
      } finally {
        persistStripCandidate(name, selected);
      }
  };
  const materializationResults = await runProviderFairBounded([...sourceGroups.values()], async group => {
    let shared,canonical;
    try {
      shared=await reviewSourceObject(group.selected,{mediaDir,batchHash,expectedKind:group.selected.mediaType==="document"?"image":group.selected.mediaType});
      canonical=await reviewArtifactObject(group.selected,shared);
    }
    catch(error) {
      if (!isProviderMaterializationError(error)) throw asEngineDefect(error, `S14 source ${group.selected.id}`);
      for(const job of group.jobs){
        const selected=job.record.candidates.find(candidate=>candidate.id===job.id);
        selected.reviewEvidence=null;selected.reviewSkipped=String(error.message||error).slice(0,300);persistStripCandidate(job.name,selected);
      }
      return;
    }
    for(const job of group.jobs)await materializeOne(job,shared,canonical);
  },{globalConcurrency:STRIPS_CONCURRENCY,providerOf:group=>group.provider});
  const failedMaterializations = materializationResults.filter(result => !result?.ok);
  if (failedMaterializations.length) throw asEngineDefect(failedMaterializations[0].error, "S14 materialization worker");
  assertBatchHash(sheet, batchHash, "S14 working candidate batch");
  const outputSheet = mergeS14Annotations(sealedSheet, sheet);
  assertBatchHash(outputSheet, batchHash, "S14 annotation overlay");
  writeCandidateBatchAtomic(candidatesFile, outputSheet, {root: ROOT, expectedBatchHash: batchHash});
  if (args.includes("--pool-slice")) {
    const persisted = readJson(candidatesFile);
    if (persisted?.batchHash !== batchHash || computeBatchHash(persisted) !== batchHash) throw asEngineDefect(new Error("sealed-slice S14 candidate identity changed during materialization"), "S14 persisted completion");
    for (const [name, ids] of Object.entries(shortlist)) for (const id of ids) {
      const candidate = persisted.items?.[name]?.candidates?.find(row => row.id === id);
      if (!candidate || (candidate.reviewEvidence?.batchHash !== batchHash && !candidate.reviewSkipped)) throw asEngineDefect(new Error(`sealed-slice S14 has no current artifact or typed skip for ${name}/${id}`), "S14 persisted completion");
    }
  } else {
    const completion = candidateReviewArtifactsValidator(ROOT, sheet.episode);
    if (!completion.ok) throw asEngineDefect(new Error(completion.reason), "S14 persisted completion");
  }
  fs.rmSync(stripProgressFile,{force:true});
  log('NEXT: inspect every shortlisted preview/strip and write selections.json as {"batchHash":"...","reviewerRole":"independent-media-critic","items":{...}} with stable candidate IDs, scorecards, verifiedContent, rights evidence, and rejected[] records.');
}

async function applySelections() {
  const sheet = readJson(path.join(REVIEW, "candidates.json"));
  const batchHash = assertBatch(sheet);
  const selectionFile = path.join(REVIEW, "selections.json");
  if (!fs.existsSync(selectionFile)) throw new Error(`Missing ${selectionFile}`);
  const selectionDoc = readJson(selectionFile);
  if (selectionDoc.batchHash !== batchHash || selectionDoc.reviewerRole !== "independent-media-critic" || !selectionDoc.items || typeof selectionDoc.items !== "object") throw new Error("selections.json must reference the exact batchHash, declare reviewerRole independent-media-critic, and contain items{}. Stale or self-authored selection evidence is refused.");
  if (!selectionDoc.assignmentState || selectionDoc.assignmentState.candidateBatchHash !== batchHash || selectionDoc.assignmentState.status !== "COMPLETE" || Object.keys(selectionDoc.assignmentState.provisionalSelections || {}).length || Number(selectionDoc.assignmentState.finalSelections) !== Object.keys(selectionDoc.items).length) throw new Error("cannot apply an incomplete or provisional global assignment; finish the bounded review/assignment recovery first");
  const selections = selectionDoc.items;
   const attestationFile=path.join(REVIEW,"review_attestation.json");if(!fs.existsSync(attestationFile))throw new Error("independent review attestation missing; run npm run history:review in a separate stage before apply");const attestation=readJson(attestationFile),attestationSha256=sha256File(attestationFile),receiptFile=path.join(REVIEW,"treatment_ladder_receipt.json"),receipt=fs.existsSync(receiptFile)?readJson(receiptFile):null,expectedCompletionState=Object.values(sheet.items||{}).some(record=>record.outcome==="documented-miss")?"COMPLETE_WITH_TERMINAL_MISSES":"COMPLETE";if(attestation.schemaVersion!==2||attestation.batchHash!==batchHash||attestation.selectionFileSha256!==sha256File(selectionFile)||attestation.candidateFileSha256!==sha256File(path.join(REVIEW,"candidates.json"))||attestation.candidateProducerRunId!==sheet.producerRunId||attestation.reviewerRunId===sheet.producerRunId||attestation.reviewerRunId===String(process.env.STAGE_RUN_ID||"")||attestation.completionState!==expectedCompletionState)throw new Error("independent review attestation is stale, self-reviewed, incomplete, or has the wrong completion state for the current sourced/miss mix");
  const visualAssignments=attestation.visualAssignments;
  const plannedAllocationIds=[...new Set(plan.items.filter(item=>item.lane==="visual-primary").map(item=>String(item.allocationId||"")).filter(Boolean))].sort();
  const appliedAllocationIds=(visualAssignments||[]).map(row=>String(row?.allocationId||""));
  if(!Array.isArray(visualAssignments)||visualAssignments.length!==plannedAllocationIds.length||new Set(appliedAllocationIds).size!==appliedAllocationIds.length||plannedAllocationIds.some(id=>!appliedAllocationIds.includes(id)))throw new Error("S15 visual assignment does not cover each current visual-primary allocation exactly once");
  if(visualAssignments.some(row=>row.status!=="resolved"||!row.selectedRung||!row.outcome))throw new Error("S16 refuses queued, provisional, blocked, or held visual ladder outcomes");
  if(!receipt||receipt.resultingBatchHash!==batchHash||!planBindingValid({planSha256:receipt.resultingPlanSha256,planContentSha256:receipt.resultingPlanContentSha256},planFile)||receipt.receiptSha256!==attestation.treatmentLadder?.receiptSha256)throw new Error("current treatment ladder receipt is missing or stale for S15 visual assignment");
  if(process.env.W181_SHADOW_ONLY==="1"){
    const markerFile=path.join(ROOT,".shadow-channel.json");
    if(!fs.existsSync(markerFile))throw new Error("W181 shadow apply requires the copied-channel marker");
    const marker=readJson(markerFile);
    if(marker.kind!=="copied-channel-state"||marker.mediaBytesCopied!==false||marker.orderId!=="W181-S16-S18-FINISH"||String(marker.episode||"").toUpperCase()!==String(plan.episode||"").toUpperCase())throw new Error("W181 shadow apply marker is missing or does not authorize this copied episode");
    const assets=[];
    for(const assignment of visualAssignments.filter(row=>["reviewed-footage","still-motion"].includes(row.outcome))){
      const item=plan.items.find(row=>String(row.allocationId||"")===String(assignment.allocationId));
      const record=item&&sheet.items?.[item.name];
      const candidate=(record?.candidates||[]).find(row=>String(row.id||"")===String(assignment.candidateId||""));
      const selection=selectionDoc.items?.[item?.name];
      if(!item||!candidate||!selection||selection.pick!==candidate.id||selection.selectionState==="PROVISIONALLY_SELECTED")throw new Error(`${assignment.allocationId}: shadow apply cannot bind its reviewed candidate to a final selection`);
      const candidateMediaHash=String(candidate.mediaSha256||candidate.sha256||candidate.reviewEvidence?.mediaSha256||candidate.reviewEvidence?.artifactSha256||"").toLowerCase();
      const shadowVerdict=(selectionDoc.candidateVerdicts?.[item.name]||[]).find(row=>row?.shadowOnly===true&&row.orderId===marker.orderId&&row.id===candidate.id&&row.allocationId===assignment.allocationId&&row.passesTolerance===true&&String(row.contentHash||row.artifactHash||"").toLowerCase()===String(assignment.candidateSha256||"").toLowerCase());
      const fileSha256=candidateMediaHash||String(shadowVerdict?assignment.candidateSha256:"").toLowerCase();
      if(!/^[a-f0-9]{64}$/.test(fileSha256))throw new Error(`${assignment.allocationId}: shadow candidate has no content hash`);
      assets.push({name:item.name,beatId:item.beatId,allocationId:item.allocationId,candidateId:candidate.id,fileSha256,candidateBatchHash:batchHash,mediaType:candidate.mediaType,shadowOnly:true});
    }
    const manifestFile=path.join(ROOT,"assets","history","history_manifest.json");
    const nextManifest={schemaVersion:2,episode:plan.episode,assets,visualAssignments,shadowOnly:{orderId:"W181-S16-S18-FINISH",mediaBytesWritten:false,syntheticAssignments:true}};
    writeJson(manifestFile,nextManifest);
    const terminalMisses=plan.items.filter(item=>item.outcome==="generated-selected").map(item=>({name:item.name,allocationId:item.allocationId,beatId:item.beatId}));
    writeJson(path.join(REVIEW,"terminal_miss_attestation.json"),{schemaVersion:1,episode:plan.episode,terminalMisses,planSha256:sha256File(planFile),bindings:{"assets/history/history_manifest.json":sha256File(manifestFile),"assets/history/_review/review_attestation.json":attestationSha256},producedAt:timestamp(),producerRunId:String(process.env.STAGE_RUN_ID||""),shadowOnly:true,orderId:"W181-S16-S18-FINISH"});
    log(`W181 shadow-only S16 apply recorded ${visualAssignments.length} terminal visual assignments; ${assets.length} reviewed media references; no media bytes downloaded or written`);
    return;
  }
  const selectionFileSha256 = sha256File(selectionFile);
  const manifestFile = path.join(ROOT, "assets", "history", "history_manifest.json");
  const manifest = fs.existsSync(manifestFile) ? readJson(manifestFile) : {schemaVersion:2, assets:[]};
  let failures = 0;
  const prepared = [];
  for (const item of sourceItems.filter(entry => (entry.outcome || "selected") === "selected")) {
    const record = sheet.items[item.name];
    const selection = selections[item.name];
    const selected = record?.candidates.find(entry => entry.id === selection?.pick);
    if (!selected) { error(`FAIL ${item.name}: selection pick missing/not found`); failures++; continue; }
    const artifact = selected.mediaType === "video" ? selected.localStrip : selected.mediaType === "audio" ? selected.localWaveform : selected.mediaType === "model3d" ? model3dReviewArtifact(selected).file : selected.localPreview;
    const artifactStatus = artifact && selected.reviewEvidence ? recipeAwareHashStatus({root: ROOT, file: artifact, expectedSha256: selected.reviewEvidence.artifactSha256, evidence: selected.reviewEvidence}) : {ok: false, status: "missing"};
    if (!artifact || !selected.reviewEvidence || selected.reviewEvidence.batchHash !== batchHash || selected.reviewEvidence.candidateId !== selected.id || (!artifactStatus.ok && artifactStatus.status !== "evicted-with-recipe")) { error(`FAIL ${item.name}: current-batch review artifact is ${artifactStatus.status}; rerun --strips and inspect the current artifact`); failures++; continue; }
    // Same reviewed-denominator rule the independent gate uses (lib/review.mjs minimumRejected).
    const semanticallyReviewedCount = (selectionDoc.candidateVerdicts?.[item.name] || []).length;
    const errors = validateSelection(selection, selected, record.candidates, {...record, root: ROOT, youtubePolicy: YOUTUBE_POLICY, youtubePurpose: record.youtubePurpose || record.sourcePurpose || record.purpose || selected.youtubePurpose, semanticallyReviewedCount});
    if (selected.mediaType !== record.mediaType) errors.push(`candidate media type ${selected.mediaType} does not match required ${record.mediaType}`);
    // REQUIREMENT PARITY (2026-08-08). validateSelection above enforces the resolution floor from
    // the RECORD's copy of the requirement. If that copy ever disagrees with the plan item apply
    // measures against below, the reviewer was answering a different question than the one being
    // gated -- exactly the propagation defect this change exists to close. Refuse rather than pick
    // a side: a disagreement means the batch is stale and --candidates must be re-run.
    if ((record.minWidth ?? null) !== (item.minWidth ?? null)) errors.push(`reviewed record minWidth ${record.minWidth ?? "unset"} disagrees with the plan's ${item.minWidth ?? "unset"}; re-run history:candidates so selection and apply enforce the same requirement`);
    if (selected.relevanceWarning && String(selection.relevanceOverride || "").trim().length < 40) errors.push("relevance-warning candidate cannot be selected without a 40+ character visible-content relevanceOverride proving the exact requested subject");
    if (selected.mediaType === "video") {
      // THE COVERAGE QUESTION DEPENDS ON THE BEAT'S TYPED INTENT (2026-08-08), exactly as
      // lib/review.mjs's validateSelection already decides it. This was a second, ungated copy of
      // that check: it demanded a full ACTION WINDOW from every video, so the 14 beats whose typed
      // intent says no action is required -- treated category b-roll, the majority of this channel's
      // coverage -- were refused for honestly reporting no window, and the only way through was for
      // the reviewer to invent an interval. That is the fabricated evidence these gates exist to
      // catch. See build/tools/CLAUDE.md: two copies of a check drifting apart is this repo's single
      // most repeated failure.
      //
      // NOT WEAKENED. When action IS required the window is still mandatory and must cover the
      // allocation. When it is not, the clip must still be long enough to fill the slot without
      // looping -- that is a fact about the MEDIA's duration, which is what actually protects the
      // edit here, rather than a fact about an action nobody asked for.
      const requiredSeconds = Number(record.timelineEndSec) - Number(record.timelineStartSec);
      const mode = effectiveActionRequirement(record)?.mode;
      const actionRequired = mode === undefined ? true : mode === "required"; // fail closed on an un-migrated plan
      if (actionRequired) {
        const usableSeconds = Number(selection.actionVisibleUntil) - Number(selection.actionVisibleFrom);
        if (!Number.isFinite(requiredSeconds) || requiredSeconds <= 0 || !Number.isFinite(usableSeconds) || usableSeconds + 0.25 < requiredSeconds) errors.push(`reviewed usable video ${Number.isFinite(usableSeconds) ? usableSeconds.toFixed(3) : "invalid"}s does not cover the full ${Number.isFinite(requiredSeconds) ? requiredSeconds.toFixed(3) : "invalid"}s allocation; choose a longer clip or revise/split this allocation before census`);
      } else {
        const clipSeconds = Number(selected.actualReviewDuration ?? selected.duration);
        if (!Number.isFinite(requiredSeconds) || requiredSeconds <= 0 || !Number.isFinite(clipSeconds) || clipSeconds <= 0 || clipSeconds + 0.25 < requiredSeconds) errors.push(`clip duration ${Number.isFinite(clipSeconds) ? clipSeconds.toFixed(3) : "invalid"}s cannot cover the ${Number.isFinite(requiredSeconds) ? requiredSeconds.toFixed(3) : "invalid"}s allocation without looping; choose a longer clip or revise/split this allocation before census`);
      }
    }
    if (errors.length) { error(`FAIL ${item.name}: ${errors.join("; ")}`); failures++; continue; }
    const rawExt = extnameOf(selected.downloadUrl).toLowerCase().slice(0,8);
    const allowedExt = selected.mediaType === "video" ? /\.(?:mp4|webm|mov|ogv)$/ : selected.mediaType === "audio" ? /\.(?:mp3|wav|ogg|flac|m4a)$/ : selected.mediaType === "model3d" ? /\.(?:gltf|glb|stl|hdr|exr|jpe?g|png|tiff?)$/ : selected.mediaType === "document" ? /\.(?:pdf|jpe?g|png|webp|tiff?)$/ : /\.(?:jpe?g|png|webp|gif|tiff?)$/;
    const ext = allowedExt.test(rawExt) ? rawExt : selected.mediaType === "video" ? ".mp4" : selected.mediaType === "audio" ? ".mp3" : selected.mediaType === "model3d" ? ".glb" : selected.mediaType === "document" ? ".jpg" : ".jpg";
    const dest = path.join(EPISODE_MEDIA_ROOT, plan.episode, "selected", `${safeName(item.name)}${ext}`);
    prepared.push({item,record,selection,selected,artifact,dest,entryBase:{
      name:item.name, beatId:item.beatId, file:path.relative(ROOT,dest), intendedUse:item.intendedUse,
      source:selected.provider, sourceId:selected.providerId, sourceUrl:selected.recordUrl, directUrl:selected.downloadUrl,
      title:selected.title, creator:selected.creator, date:selected.date, license:selection.rightsVerdict,
      rightsEvidence:selection.rightsEvidence, attribution:selected.attribution, query:selected.query,
      factSupported:selection.factSupported||null, storyFunction:selection.storyFunction||null, sourceClass:selection.sourceClass||null, citationEvidence:selection.citationEvidence||null,
      relevance:{scorecard:selection.scorecard, reason:selection.reason, reviewedBy:process.env.PRODUCTION_AGENT || "unknown", candidatesConsidered:record.candidates.length},
      verifiedContent:selection.verifiedContent,
      mustShowEvidence:selection.mustShowEvidence,
      mustAvoidEvidence:selection.mustAvoidEvidence,
      candidateId:selected.id, candidateBatchHash:batchHash, candidatePlanSha256:sheet.planSha256,
      selectionFile:path.relative(ROOT,selectionFile), selectionFileSha256,
      reviewAttestationFile:path.relative(ROOT,attestationFile), reviewAttestationSha256:attestationSha256,
      candidateProducerAgent:attestation.candidateProducerAgent, candidateProducerRunId:attestation.candidateProducerRunId,
      reviewerAgent:attestation.reviewerAgent, reviewerRunId:attestation.reviewerRunId,
      reviewArtifact:artifact, reviewArtifactSha256:selected.reviewEvidence.artifactSha256,
      rejectedCandidates:selection.rejected,
      ...(selected.mediaType === "video" ? {stripReviewed:true,actionVisibleFrom:selection.actionVisibleFrom,actionVisibleUntil:selection.actionVisibleUntil,hasCameraMotion:selection.hasCameraMotion,segments:selection.segments||null} : {}),
      ...(selected.mediaType === "audio" ? {waveformReviewed:true,auditioned:true,audibleFrom:selection.audibleFrom,audibleUntil:selection.audibleUntil} : {}),
      selectedAt:timestamp()
    }});
  }
  if (failures) throw new Error(`${failures} selection(s) failed validation; nothing was downloaded or changed.`);

  const staging = path.join(REVIEW, `.apply-${process.pid}-${Date.now()}`);
  fs.mkdirSync(staging,{recursive:true});
  const committed = [];
  let unsplashCallCount = 0;
  let unsplashLastCallAt = 0;
  const applySourceDir = path.join(staging,".sources");
  const applySourcePromises = new Map();
  fs.mkdirSync(applySourceDir,{recursive:true});

  // A selected provider asset may serve several allocations. Download/refresh/track its raw bytes
  // once inside this transaction, then give every allocation its own staged copy and transform.
  // The cache dies with the staging directory: cross-run reuse would need provider version/ETag
  // proof and must never be inferred from a durable provider ID alone.
  const applySourceFor = job => {
    const sourceKey=materializeSourceIdentity(job.selected,job.selected.downloadUrl||reviewUrlOf(job.selected));
    if(applySourcePromises.has(sourceKey))return applySourcePromises.get(sourceKey);
    const promise=(async()=>{
      const libraryRecipe=job.selected.provider==="library"?job.selected.refetchRecipe:null;
      const sourceProvider=libraryRecipe?.provider||job.selected.provider;
      if(sourceProvider==="unsplash"){
        const downloadLocation=libraryRecipe?.downloadLocation||job.selected.downloadLocation;
        if(!downloadLocation)throw new Error(`${job.item.name}: Unsplash selection lacks mandatory download_location`);
        const key=credential(env,"UNSPLASH_ACCESS_KEY");if(!key)throw new Error("UNSPLASH_ACCESS_KEY missing during selection apply");
        const spacing=Math.max(0,1500-(Date.now()-unsplashLastCallAt));
        if(unsplashCallCount>0&&spacing>0)await new Promise(resolve=>setTimeout(resolve,spacing));
        unsplashCallCount++;unsplashLastCallAt=Date.now();
        const tracked=await requestJson(downloadLocation,{headers:{authorization:`Client-ID ${key}`,accept:"application/json","accept-version":"v1"}});
        if(!tracked?.url)throw new Error(`${job.item.name}: Unsplash download trigger returned an unexpected response`);
      }
      let downloadUrl=libraryRecipe?.sourceUrl||job.selected.downloadUrl;
      if(sourceProvider==="pixabay"){
        try { downloadUrl=await refreshPixabayUrl(job.selected.providerId,job.selected.mediaType,env); }
        catch { /* refresh failed -- the original URL will surface the real transfer error */ }
      }
      const ext=extnameOf(downloadUrl)||(job.selected.mediaType==="video"?".mp4":job.selected.mediaType==="audio"?".mp3":job.selected.mediaType==="model3d"?".glb":".bin");
      const temp=path.join(applySourceDir,`.${sourceKey}.${process.pid}.${crypto.randomUUID()}.tmp${ext}`);
      const file=path.join(applySourceDir,`${sourceKey}${ext}`);
      try {
        let transfer;
        if(libraryRecipe) {
          const row=await refetchLibraryEntry({...job.selected,id:job.selected.libraryEntryId,refetchRecipe:{...libraryRecipe,sha256:job.selected.sourceSha256||libraryRecipe.sha256}}, {root:ROOT,destination:temp,fetcher:async(recipe,destination)=>{
            const url=sourceProvider==="pixabay"&&recipe.providerId?await refreshPixabayUrl(recipe.providerId,job.selected.mediaType,env):recipe.sourceUrl||recipe.recordUrl;
            return sourceProvider==="youtube"
              ? await materializeYoutubeSource(url,destination,{maxDurationSec:Number(job.item.youtubeMaxDurationSec)||YOUTUBE_POLICY.maximumSourceDurationSec})
              : await materializeSource(url,destination,{maxBytes:1_200_000_000,timeoutMs:240000,expectedKind:job.selected.mediaType});
          }});
          transfer={bytes:row.bytes,detectedKind:job.selected.mediaType};
        } else transfer=sourceProvider==="youtube"
          ? await materializeYoutubeSource(downloadUrl,temp,{maxDurationSec:Number(job.item.youtubeMaxDurationSec)||YOUTUBE_POLICY.maximumSourceDurationSec})
          : await materializeSource(downloadUrl,temp,{maxBytes:1_200_000_000,timeoutMs:240000,expectedKind:job.selected.mediaType});
        if(!(await verifyMaterializedKind(temp,transfer.detectedKind||job.selected.mediaType)))throw new Error(`${job.item.name}: downloaded source failed ${transfer.detectedKind||job.selected.mediaType} verification`);
        renameWithRetry(temp,file,{removeSourceOnFailure:true});
        return {file,transfer,sourceKey,mediaSha256:sha256File(file)};
      } catch(error) { fs.rmSync(temp,{force:true});throw error; }
    })();
    applySourcePromises.set(sourceKey,promise);
    return promise;
  };

  const applyOne=async job=>{
      const staged = path.join(staging,path.basename(job.dest));
      const source=await applySourceFor(job);
      linkOrCopyAtomic(source.file,staged);
      const transfer=source.transfer;
      if (transfer.detectedKind === "document" && !/\.pdf$/i.test(job.dest)) job.dest = job.dest.replace(/\.[^.]+$/, ".pdf");
      if (transfer.detectedKind === "image" && /\.pdf$/i.test(job.dest)) job.dest = job.dest.replace(/\.pdf$/i, ".jpg");
      let actualMedia = {};
      if (transfer.detectedKind === "image") {
        const meta = await sharp(staged).metadata();
        if (!meta.width || !meta.height) throw new Error(`${job.item.name}: downloaded image has no decodable dimensions`);
        // DEFENSE IN DEPTH, DELIBERATELY RETAINED. The same floor is now enforced before selection
        // (lib/candidate_eligibility.mjs) and at review/apply validation from candidate metadata --
        // but metadata is the PROVIDER's claim about the file, and this is the only place the real
        // decoded pixels are measured. It uses the one shared definition so the two can never drift.
        const minimum=requiredImageMinWidth(job.item,job.selected);if(meta.width<minimum)throw new Error(`${job.item.name}: image width ${meta.width}px is below planned minimum ${minimum}px`);
        const png=Boolean(meta.hasAlpha)||/svg|png|webp/i.test(meta.format||"");const normalized=`${staged}.normalized.${png?"png":"jpg"}`;let pipeline=sharp(staged).rotate();pipeline=png?pipeline.png({compressionLevel:9}):pipeline.jpeg({quality:94,mozjpeg:true});await pipeline.toFile(normalized);fs.rmSync(staged,{force:true});job.dest=job.dest.replace(/\.[^.]+$/,`.${png?"png":"jpg"}`);job.staged=normalized;actualMedia={kind:"image",width:meta.width,height:meta.height,format:png?"png":"jpeg"};
      } else if (["video","audio"].includes(transfer.detectedKind)) {
        const probe = spawnSync("ffprobe",["-v","error","-show_entries","format=duration:stream=codec_type,codec_name,width,height","-of","json",staged],{encoding:"utf8", timeout:PROBE_TIMEOUT_MS});
        if (probe.status !== 0) throw new Error(`${job.item.name}: ffprobe rejected downloaded ${job.selected.mediaType}: ${(probe.stderr || probe.error?.message || "").slice(-400)}`);
        const info = JSON.parse(probe.stdout || "{}");
        const duration = Number(info.format?.duration || 0);
        if (!(duration > 0)) throw new Error(`${job.item.name}: downloaded ${job.selected.mediaType} has no positive duration`);
        // VIDEO RESOLUTION: A ROUTING SIGNAL, NOT A REJECTION (2026-08-06, revised same day).
        //
        // Video had no resolution check at all, on either axis. Measured across the diagnostic
        // run: 20 of 77 clips were sub-720p, three at 400x300, which gen.mjs then upscaled 3.6x
        // onto a 1080p canvas and shipped visibly soft.
        //
        // The first version of this check THREW on anything under 720p. That was wrong. A small
        // clip is not unusable -- it is unusable AT FULL FRAME. The fix belongs in framing, not in
        // acquisition: lib/media_geometry.mjs routes any source that would upscale past the fail
        // ratio to `inset-card`, presented near native size on a channel backdrop. Shown small and
        // deliberately, a 400x300 archival clip reads as an artifact; stretched, it reads as a
        // mistake. Rejecting it outright would also have thrown away genuinely irreplaceable
        // archival material for a reason that has a good editorial answer.
        //
        // So this records the measurement and warns; it never refuses. The floor still matters for
        // CANDIDATE RANKING -- given two otherwise equal clips, prefer the one that can run full
        // frame -- which is a scoring input, not a gate.
        if (transfer.detectedKind === "video") {
          const visual = (info.streams || []).find((s) => s.codec_type === "video" && Number(s.height) > 0);
          if (!visual) throw new Error(`${job.item.name}: downloaded video has no decodable visual stream`);
          if (Number(visual.height) < VIDEO_FULL_FRAME_MIN_HEIGHT) {
            console.warn(`  note: ${job.item.name} is ${visual.width}x${visual.height} (under ${VIDEO_FULL_FRAME_MIN_HEIGHT}p) — it will be framed as an inset on a branded backdrop rather than shown full frame.`);
          }
        }
        actualMedia = {kind:transfer.detectedKind,duration,streams:info.streams};
        if (job.selected.mediaType === "video" && Number.isFinite(job.selection.actionVisibleUntil) && job.selection.actionVisibleUntil > duration + 0.25) throw new Error(`${job.item.name}: reviewed action window exceeds downloaded duration ${duration.toFixed(2)}s`);
        if (job.selected.mediaType === "video" && Array.isArray(job.selection.segments) && job.selection.segments.length) {
          const segmented = `${staged}.segments.mp4`;
          extractVideoSegments(staged, job.selection.segments, segmented);
          fs.rmSync(staged, {force:true});
          renameWithRetry(segmented, staged,{removeSourceOnFailure:true});
          const segmentedProbe = spawnSync("ffprobe", ["-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",staged], {encoding:"utf8", timeout:PROBE_TIMEOUT_MS});
          if (segmentedProbe.status !== 0) throw new Error(`${job.item.name}: ffprobe rejected the segmented video: ${(segmentedProbe.stderr || segmentedProbe.error?.message || "").slice(-400)}`);
          actualMedia.segmented = true;
          actualMedia.sourceSegments = job.selection.segments;
          actualMedia.duration = Number(segmentedProbe.stdout.trim()) || actualMedia.duration;
        }
      } else if (transfer.detectedKind === "model3d" || job.selected.mediaType === "model3d") {
        if (!isModel3dFormat(path.extname(staged))) throw new Error(`${job.item.name}: model3d source must be a supported model, HDRI, or texture format`);
        actualMedia = {kind:"model3d",format:path.extname(staged).slice(1).toLowerCase(),sizeBytes:fs.statSync(staged).size};
      }
      if(!job.staged)job.staged = staged;
      job.entry = {...job.entryBase,file:path.relative(ROOT,job.dest),fileSha256:sha256File(job.staged),actualMedia,sourceIdentity:source.sourceKey,sourceMediaSha256:source.mediaSha256};
  };

  const terminalAttestationFile=path.join(REVIEW,"terminal_miss_attestation.json");
  const evidenceSnapshots=new Map([manifestFile,terminalAttestationFile].map(file=>[file,fs.existsSync(file)?fs.readFileSync(file):null]));
  const restoreEvidenceSnapshot=(file,bytes)=>{
    if(bytes===null){fs.rmSync(file,{force:true});return;}
    const temp=`${file}.${process.pid}.${crypto.randomUUID()}.restore.tmp`;fs.writeFileSync(temp,bytes);fs.rmSync(file,{force:true});renameWithRetry(temp,file,{removeSourceOnFailure:true});
  };

  try {
    const applyResults=await runProviderFairBounded(prepared,applyOne,{globalConcurrency:4,providerOf:job=>job.selected.provider});
    const applyFailures=applyResults.map((result,index)=>result?.ok?null:`${prepared[index].item.name}: ${result?.error?.message||"apply failed"}`).filter(Boolean);
    if(applyFailures.length)throw new Error(`selection apply failed for ${applyFailures.length} allocation(s): ${applyFailures.join(" | ")}`);

    for (const job of prepared) {
      const backup = `${job.dest}.pre-apply-${process.pid}`;
      if (fs.existsSync(job.dest)) renameWithRetry(job.dest,backup);
      try { renameWithRetry(job.staged,job.dest,{removeSourceOnFailure:true}); }
      catch (error) { if (fs.existsSync(backup)) renameWithRetry(backup,job.dest); throw error; }
      committed.push({dest:job.dest,backup});
    }
    // 2026-07-21 (incident remediation): apply used to keep every prior manifest entry whose
    // name wasn't in *this* batch, so a plan revision that renamed/reclassified beats (e.g.
    // "hook_1" -> "hook_shot001_stock", or a beat downgraded to designed-takeover) left dead
    // entries in history_manifest.json forever -- silently, since validate_storyboard.mjs looks
    // entries up by name and never notices orphans, but audit_all.mjs's PROVENANCE ledger
    // cross-check walks every entry and can fail on old ones with no matching ledger record.
    // Prune against the CURRENT plan's full name set (not just this batch) so every apply run
    // self-cleans instead of accumulating orphans across plan revisions. A name staying in the
    // plan is not enough on its own: a gap-resolution can flip that same-named item's outcome
    // from "selected" to "documented-miss" (its rung fell back further down the ladder) without
    // ever removing the name, which left the stale "selected" asset entry in history_manifest.json
    // forever -- silently passing every downstream selected-asset check for a rung that is no
    // longer actually selected.
    const currentlySelectedNames = new Set(plan.items.filter(entry => entry.outcome === "selected").map(entry => entry.name));
    const nextManifest = {...manifest,schemaVersion:2,episode:plan.episode,assets:[...(manifest.assets || []).filter(asset => currentlySelectedNames.has(asset.name) && !prepared.some(job => job.item.name === asset.name)),...prepared.map(job => job.entry)]};
    writeJson(manifestFile,nextManifest);
    // S17's branch authority is not an incidental manifest counter.  Bind the terminal residual
    // set to the exact applied manifest and independent review evidence so recovery can only skip
    // generation after the owning producer has made a current, machine-readable attestation.
    // sourceItems contains only API rungs, so filtering it could never see a generated terminal
    // appended by the bounded small-gap resolver. Read the full current plan for the S17 boundary;
    // generated rows are not applied as sourced files, but they are real terminal allocations that
    // must be carried into the residual generation/review branch.
    const terminalMisses=plan.items.filter(item=>item.outcome==="generated-selected").map(item=>({name:item.name,allocationId:item.allocationId,beatId:item.beatId}));
    const terminalAttestation={schemaVersion:1,episode:plan.episode,terminalMisses,planSha256:sha256File(planFile),bindings:{"assets/history/history_manifest.json":sha256File(manifestFile),"assets/history/_review/review_attestation.json":attestationSha256},producedAt:timestamp(),producerRunId:String(process.env.STAGE_RUN_ID||"")};
    writeJson(terminalAttestationFile,terminalAttestation);
    // The review verdict and hashes are now durable. Candidate media/preview bytes are no longer
    // needed by S16; keep only their provider+sha recipe so an exact repair can re-fetch them.
    try {
      consumeThenEvict({root: ROOT, config: loadDiskBudgetConfig(ROOT), lifetime: ["transient-candidate"], stage: "S15-review-apply", episode: plan.episode, recipeByPath: relative => {
        const row = plan.items.flatMap(item => sheet.items?.[item.name]?.candidates || []).find(candidate => [candidate.localPreview, candidate.localStrip, candidate.localWaveform, candidate.localTurntableContactSheet].some(value => String(value || "").replaceAll("\\", "/") === relative));
        return row ? {provider: row.provider, sourceUrl: row.downloadUrl || row.previewUrl || row.recordUrl, sha256: row.contentHash || row.reviewEvidence?.mediaSha256 || row.reviewEvidence?.artifactSha256} : null;
      }});
    } catch (error) { log(`candidate consume-then-evict deferred: ${error.message}`); }
    for (const job of prepared) {
      log(`SELECTED ${job.item.name} <- ${job.selected.id}`);
      // Remember a genuinely applied, independently-reviewed selection for future reuse -- both
      // in this project and in siblings sharing the canonical library path. Convenience cache,
      // not a production gate -- never fail an otherwise-successful apply over this.
      try {
        libraryRegisterEntry({sourceFile: job.dest, provider: job.selected.provider === "library" ? job.selected.sourceProvider : job.selected.provider, providerId: job.selected.provider === "library" ? job.selected.sourceProviderId : job.selected.providerId, recordUrl: job.selected.recordUrl, sourceUrl: job.selected.provider === "library" ? job.selected.refetchRecipe?.sourceUrl : job.selected.downloadUrl, downloadLocation: job.selected.provider === "library" ? job.selected.refetchRecipe?.downloadLocation : job.selected.downloadLocation, sourceSha256: job.entry?.sourceMediaSha256, rightsEvidence: job.selection.rightsEvidence, rightsStatus: job.selected.rightsStatus, attribution: job.selected.attribution, license: job.selection.rightsVerdict, mediaType: job.selected.mediaType, beatId: job.item.beatId, allocationId: job.item.allocationId, intendedUse: job.item.intendedUse, mustShow: job.item.mustShow, verifiedContent: job.selection.verifiedContent, storyFunction: job.selection.storyFunction, addedFromProject: path.basename(ROOT), addedFromEpisode: plan.episode});
      } catch (error) {
        log(`(media library) registration skipped for ${job.item.name}: ${error.message}`);
      }
    }
    // Evidence and all non-throwing registrations are complete. Backups are no longer rollback
    // authority; remove them best-effort so cleanup itself can never invalidate a committed batch.
    for(const item of committed)try{if(fs.existsSync(item.backup))fs.rmSync(item.backup,{force:true});}catch{/* harmless stale backup */}
  } catch (error) {
    for (const item of committed.reverse()) {
      if (fs.existsSync(item.dest)) fs.rmSync(item.dest,{force:true});
      if (fs.existsSync(item.backup)) renameWithRetry(item.backup,item.dest);
    }
    for(const [file,bytes] of evidenceSnapshots)restoreEvidenceSnapshot(file,bytes);
    throw error;
  } finally {
    fs.rmSync(staging,{recursive:true,force:true});
  }
  log(`Manifest: ${path.relative(ROOT,manifestFile)}`);
}

if (mode === "candidates") {
  try {
    if (preflightFailure) throw preflightFailure;
    await dispatchS12CandidateFlow({plan, legacy: () => buildCandidates(), pool: () => buildPoolCandidates()});
  }
  catch (error) {
    if (error?.classification) {
      console.error(`FAILURE_CLASSIFICATION=${error.classification}`);
      if (error.preflightFingerprint && Array.isArray(error.preflightBindings)) {
        console.error(`PREFLIGHT_FINGERPRINT=${error.preflightFingerprint}`);
        console.error(`PREFLIGHT_BINDINGS_FAILED=${error.preflightBindings.join(",")}`);
        const invocationId=String(process.env.PREFLIGHT_INVOCATION_ID||"");
        if (/^[a-f0-9-]{36}$/i.test(invocationId)) {
          const failureRoot=path.join(ROOT,"build","runtime","media_preflight_failures");
          fs.mkdirSync(failureRoot,{recursive:true});
          fs.writeFileSync(path.join(failureRoot,`${invocationId}.json`),JSON.stringify({schemaVersion:1,invocationId,episode:declaredEpisode,classification:error.classification,fingerprint:error.preflightFingerprint,bindings:error.preflightBindings,recordedAt:new Date().toISOString()}));
        }
      }
      process.exitCode=error.classification==="provider-preflight-stale"?77:error.classification==="provider-retryable"?75:1;
    } else throw error;
  }
}
else if (mode === "strips") {
  try { await materializeStrips(); }
  catch (error) {
    if (error?.failureClassification === "tool-crash" || error?.errorClass === "engine-defect") console.error("FAILURE_CLASSIFICATION=tool-crash");
    throw error;
  }
}
else await applySelections();
}
