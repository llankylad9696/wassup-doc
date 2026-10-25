import crypto from "node:crypto";
import {currentMediaUrl} from "./media_url_migrations.mjs";
import fs from "node:fs";
import path from "node:path";
import {loadProviderContract, contractHash} from "./provider_contracts.mjs";
import {providerAdapterFingerprint, resolveProjectYoutubeExecutable} from "./provider_clients.mjs";
import {validateCandidateV2} from "./candidate_normalizer.mjs";
import {redactSensitiveText} from "./http.mjs";
import {excerptRemoteVideo, remoteVideoDurationMs, renditionRemoteImage} from "./remote_media.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const safeUrl = value => { try { const u = new URL(value); return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password ? u.toString() : null; } catch { return null; } };
const sanitizedRecipe = recipe => structuredClone(recipe);
const cleanMessage = value => redactSensitiveText(String(value || "provider transfer failed")).replace(/https?:\/\/[^\s/@]+:[^\s/@]+@/gi, "https://[REDACTED]@").slice(0, 600);
const typed = (code, message, details = {}) => Object.assign(new Error(cleanMessage(message)), {code, ...details});

async function assertRecipe(candidate, context, services) {
  const supportedLegacyIds = new Set(["pixabay", "unsplash", "youtube"]);
  let recipe = candidate?.transferRecipe;
  if (!recipe && supportedLegacyIds.has(candidate?.providerId)) {
    let resolved = null;
    try { resolved = typeof services.resolveLegacyRecipe === "function" ? await services.resolveLegacyRecipe({providerId: candidate.providerId, providerItemId: candidate.providerItemId, candidate: structuredClone(candidate), context}) : null; }
    catch (error) { throw typed(error?.code || "TRANSFER_RECIPE_MISSING", error?.message || "legacy exact-ID recipe resolution failed", {retryAfterMs: error?.retryAfterMs, nextEligibleAt: error?.nextEligibleAt}); }
    recipe = resolved || {
      providerId: candidate.providerId, providerItemId: candidate.providerItemId,
      recordUri: safeUrl(candidate.sourceUrl) ? new URL(candidate.sourceUrl).origin + new URL(candidate.sourceUrl).pathname : null,
      adapterHash: providerAdapterFingerprint(candidate.providerId), contractHash: candidate.provenance?.contractHash,
      sourceKind: ({video: "video", image: "image", audio: "audio"})[candidate.mediaType] || "other",
      renditionPolicy: "exact-item-rendition",
      providerMetadata: candidate.providerId === "pixabay" ? {pixabayItemId: candidate.providerItemId, ...(context?.selectedRendition ? {selectedRendition: context.selectedRendition} : {})}
        : candidate.providerId === "youtube" ? {youtubeVideoId: candidate.providerItemId} : {},
    };
  }
  const validationTarget = recipe ? {...candidate, transferRecipe: recipe} : candidate;
  const errors = validateCandidateV2(validationTarget);
  if (errors.length) throw typed(recipe ? "PROVIDER_SHAPE_ERROR" : "TRANSFER_RECIPE_MISSING", `candidate has no valid deterministic transfer recipe: ${errors.join("; ")}`);
  if (!recipe || recipe.providerId !== candidate.providerId || recipe.providerItemId !== candidate.providerItemId || recipe.contractHash !== candidate.provenance.contractHash) throw typed("TRANSFER_RECIPE_MISSING", "candidate has no valid transfer recipe");
  if (!context?.qualification || context.qualification.providerId !== candidate.providerId || context.qualification.status !== "QUALIFIED") throw typed("CAPABILITY_UNAVAILABLE", "current provider qualification is required for transfer");
  if (recipe.adapterHash !== providerAdapterFingerprint(candidate.providerId)) throw typed("CAPABILITY_UNAVAILABLE", "candidate transfer recipe is stale for the current adapter");
  return recipe;
}

function currentContract(context, candidate) {
  const contract = context.contract || loadProviderContract(context.root || process.cwd(), candidate.providerId);
  if (contract.providerId !== candidate.providerId || contract.routeState !== "QUALIFIED" || contractHash(contract) !== candidate.provenance.contractHash) throw typed("CAPABILITY_UNAVAILABLE", "candidate contract is stale or no longer qualified");
  if (context.qualification?.contractHash !== contractHash(contract)) throw typed("CAPABILITY_UNAVAILABLE", "current qualification does not bind the active provider contract");
  return contract;
}

/** Resolve and materialize one selected source into bounded transient storage. */
export async function materializePProviderTransfer({context = {}, candidate, purpose = "selected", destination, limits = {}, services = {}} = {}) {
  const recipe = await assertRecipe(candidate, context, services);
  const contract = currentContract(context, candidate);
  const maxBytes = Number(limits.maxBytes || 100 * 1024 * 1024);
  const maxDurationMs = Number(limits.maxDurationMs || 120000);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || !Number.isSafeInteger(maxDurationMs) || maxDurationMs < 1) throw new TypeError("transfer limits must be positive safe integers");
  if (typeof destination !== "string" || !destination.trim()) throw new TypeError("a transient transfer destination is required");
  const startedAt = Date.now();
  const beforeIdentity = sha(JSON.stringify(candidate));
  // W725: a frozen candidate keeps its recorded URL; the transfer fetches from where the archive serves the file today.
  let transferUrl = currentMediaUrl(candidate.directUrl);
  let materializedDestination = destination;
  let transferKind = recipe.sourceKind, derivativeWindow = null;
  const env = services.env || context.env || process.env;
  const requestJson = services.requestJson;

  if (["model3d", "terrain", "document", "data"].includes(recipe.sourceKind)) {
    if (typeof services.materializeTyped !== "function") throw typed("CAPABILITY_UNAVAILABLE", `${recipe.sourceKind} transfer requires a type-specific materializer with sidecar and rights support`);
    const result = await services.materializeTyped({candidate: structuredClone(candidate), recipe: sanitizedRecipe(recipe), contract, destination, maxBytes, maxDurationMs});
    if (!result || result.itemId !== candidate.providerItemId || !result.sidecarsVerified || !result.rightsVerified) throw typed("PROVIDER_SHAPE_ERROR", "typed transfer omitted exact identity, sidecar dependencies, or rights verification");
    if (candidate.providerId === "sketchfab") {
      if (recipe.sourceKind !== "model3d" || !["glb", "gltf"].includes(result.modelFormat) || typeof result.modelFile !== "string" || !result.bundleSha256 || !result.credit?.license || !result.credit?.attribution || !result.credit?.sourceUrl)
        throw typed("PROVIDER_SHAPE_ERROR", "Sketchfab transfer omitted its glTF model, bundle hash, or source credit");
      materializedDestination = result.modelFile;
    } else if (result.modelFile) materializedDestination = result.modelFile;
    transferUrl = null;
  } else if (candidate.providerId === "unsplash") {
    if (purpose === "selected" && !context.triggerEvidence) throw typed("TRANSFER_TRIGGER_REQUIRED", "Unsplash selected transfer requires trigger evidence");
    const key = env.UNSPLASH_ACCESS_KEY;
    if (!key) throw typed("AUTH_UNAVAILABLE", "Unsplash credential is unavailable at transfer dispatch");
    const triggerUrl = safeUrl(recipe.providerMetadata.downloadLocation);
    if (!triggerUrl) throw typed("TRANSFER_RECIPE_MISSING", "Unsplash download location identity is missing or unsafe");
    if (typeof requestJson !== "function") throw typed("CAPABILITY_UNAVAILABLE", "Unsplash trigger request seam is unavailable");
    const sleep = services.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
    if (services.unsplashPreviousTriggerAt != null) {
      const elapsed = Date.now() - Number(services.unsplashPreviousTriggerAt);
      if (elapsed < 1500) await sleep(1500 - Math.max(0, elapsed));
    }
    let tracked;
    try { tracked = await requestJson(triggerUrl, {headers: {authorization: `Client-ID ${key}`, accept: "application/json", "accept-version": "v1"}, signal: services.signal}, Math.min(maxDurationMs, 30000)); }
    catch (error) { throw typed(error?.code || "TRANSPORT_FAILURE", error?.message || "Unsplash trigger request failed", {retryAfterMs: error?.retryAfterMs, nextEligibleAt: error?.nextEligibleAt}); }
    transferUrl = tracked?.url;
    if (!safeUrl(transferUrl)) throw typed("PROVIDER_SHAPE_ERROR", "Unsplash download trigger returned no safe transfer URL");
  } else if (candidate.providerId === "pixabay" && typeof services.refreshPixabay === "function") {
    let refreshed;
    try { refreshed = await services.refreshPixabay({providerItemId: candidate.providerItemId, recipe: sanitizedRecipe(recipe), env, contract}); }
    catch (error) { throw typed(error?.code || "TRANSPORT_FAILURE", error?.message || "Pixabay exact-ID refresh failed", {retryAfterMs: error?.retryAfterMs, nextEligibleAt: error?.nextEligibleAt}); }
    if (refreshed?.code || refreshed?.status === "deferred") throw typed(refreshed.code || "TRANSPORT_FAILURE", refreshed.message || "Pixabay exact-ID refresh failed", {retryAfterMs: refreshed.retryAfterMs, nextEligibleAt: refreshed.nextEligibleAt});
    if (String(refreshed?.providerItemId) !== candidate.providerItemId) throw typed("STALE_CHECKPOINT", "Pixabay refresh returned a different item identity");
    const expectedRendition = context.selectedRendition || recipe.providerMetadata.selectedRendition;
    if (!expectedRendition || refreshed?.selectedRendition !== expectedRendition) throw typed("STALE_CHECKPOINT", "Pixabay refresh did not return the selected rendition");
    transferUrl = refreshed?.directUrl;
    if (!safeUrl(transferUrl)) throw typed("PROVIDER_SHAPE_ERROR", "Pixabay exact-ID refresh returned no safe selected rendition");
  } else if (candidate.providerId === "youtube") {
    if (typeof services.spawn !== "function") throw typed("CAPABILITY_UNAVAILABLE", "YouTube materializer requires the spawn seam");
    const resolved = typeof services.resolveYoutubeExecutable === "function" ? await services.resolveYoutubeExecutable({root: context.root || process.cwd()}) : resolveProjectYoutubeExecutable();
    const executable = typeof resolved === "string" ? resolved : resolved?.command;
    const argsPrefix = typeof resolved === "string" ? [] : resolved?.argsPrefix || [];
    if (typeof executable !== "string" || !executable) throw typed("CAPABILITY_UNAVAILABLE", "project-local YouTube executable is unavailable");
    const clipEnd = Number(limits.endSec || 30); const maxClipSec = Number(limits.maxClipSec || 120);
    const rendition = context.selectedRendition || recipe.providerMetadata.selectedRendition || "";
    const maxHeight = Number(rendition.match(/^(\d{3,4})p$/i)?.[1] || limits.maxHeight || 0);
    if (!Number.isSafeInteger(maxHeight) || maxHeight < 144 || maxHeight > 4320) throw typed("CAPABILITY_UNAVAILABLE", "YouTube transfer requires a bounded selected rendition");
    const maxSourceSec=Number(limits.maxSourceDurationSec||maxClipSec);if(!Number.isSafeInteger(maxSourceSec)||maxSourceSec<maxClipSec)throw typed("CAPABILITY_UNAVAILABLE","YouTube source duration bound is invalid");
    const args = [...argsPrefix, "--ignore-config", "--no-playlist", "--max-filesize", String(maxBytes), "--download-sections", `*${Number(limits.startSec || 0)}-${clipEnd}`, "--match-filter", `duration<=${maxSourceSec}`, "-f", `bv[height<=${maxHeight}][ext=mp4]/bv[height<=${maxHeight}]`, "-o", destination, "--print-json", `https://www.youtube.com/watch?v=${encodeURIComponent(candidate.providerItemId)}`];
    if (clipEnd <= Number(limits.startSec || 0) || clipEnd - Number(limits.startSec || 0) > maxClipSec) throw typed("CAPABILITY_UNAVAILABLE", "YouTube clip window is invalid or exceeds its bound");
    const result = await services.spawn(executable, args, {timeout: maxDurationMs, maxBuffer: 1024 * 1024, shell: false});
    if (result?.error || result?.status !== 0 && result?.code !== 0) throw typed("TRANSPORT_FAILURE", "YouTube local materializer failed", {exitCode: result?.status ?? result?.code ?? null});
    let outputItemId = result?.providerItemId || result?.videoId || null;
    if (!outputItemId && typeof result?.stdout === "string") { try { outputItemId = JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1)).id || null; } catch {} }
    if (String(outputItemId || "") !== candidate.providerItemId) throw typed("STALE_CHECKPOINT", "YouTube transfer returned a different source item identity");
    transferKind = "clip";
    transferUrl = null;
  }

  if (transferUrl) {
    const cleanUrl = safeUrl(transferUrl);
    if (!cleanUrl) throw typed("PROVIDER_SHAPE_ERROR", "source transfer URL is unsafe");
    if (typeof services.download !== "function") throw typed("CAPABILITY_UNAVAILABLE", "generic HTTP download seam is unavailable");
    let result;
    try { result = await services.download(cleanUrl, destination, {maxBytes, timeoutMs: maxDurationMs, signal: services.signal, headers: {accept: "*/*"}}); }
    // Keep errorClass: EP001 P05 2026-10-15 lost it here, so one aborted download (PROVIDER_TRANSFER_FAILED) failed the whole
    // 33-minute stage as nonretryable instead of deferring its pair.
    catch (error) {
      // W729: an original over the transfer ceiling is not lost: a video yields one bounded clip and an image one downscaled
      // rendition, both read remotely (range requests / streamed decode), so the full original never lands on disk.
      const oversized = limits.oversized;
      if (error?.code !== "PROVIDER_CONTENT_TOO_LARGE" || !oversized || !/^https:/i.test(cleanUrl) || !["video", "image"].includes(recipe.sourceKind))
        throw typed(error?.code || "TRANSPORT_FAILURE", error?.message || "provider media transfer failed", {retryAfterMs: error?.retryAfterMs, nextEligibleAt: error?.nextEligibleAt, ...(error?.errorClass ? {errorClass: error.errorClass} : {})});
      fs.rmSync(destination, {force: true});
      try {
        if (recipe.sourceKind === "video") {
          // W730: the window comes from the judged moments of the remote scan (oversized.window); the fixed share is only the fallback
          // when no scan located the shot.
          const window = oversized.window;
          let startSec, durationSec;
          if (Number(window?.durationSec) > 0 && Number(window?.startSec) >= 0) ({startSec, durationSec} = window);
          else {
            const durationMs = Number(candidate.technical?.durationMs) > 0 ? Number(candidate.technical.durationMs) : await (services.remoteVideoDurationMs || remoteVideoDurationMs)(cleanUrl);
            startSec = Math.floor(durationMs / 1000 * Number(oversized.videoClipStartShare || 0));
            durationSec = Math.max(1, Math.min(Number(oversized.videoClipSec), Math.floor(durationMs / 1000) - startSec));
          }
          await (services.excerptRemoteVideo || excerptRemoteVideo)(cleanUrl, destination, {startSec, durationSec, maxBytes, timeout: Math.max(maxDurationMs, 120000)});
          transferKind = "clip"; derivativeWindow = {sourceStartMs: Math.round(startSec * 1000), sourceDurationMs: Math.round(durationSec * 1000)};
        } else {
          await (services.renditionRemoteImage || renditionRemoteImage)(cleanUrl, destination, {maxEdge: Number(oversized.imageMaxEdge), timeout: Math.max(maxDurationMs, 300000)});
          transferKind = "rendition"; derivativeWindow = {sourceStartMs: 0, sourceDurationMs: null};
        }
      } catch (remoteError) { throw typed(remoteError?.code || "TRANSPORT_FAILURE", remoteError?.message || "remote oversized transfer failed"); }
      result = null;
    }
    if (result?.contentType && /text\/html/i.test(result.contentType)) throw typed("PROVIDER_SHAPE_ERROR", "refusing to save a watch-page HTML document as media");
    if (Number(result?.bytes) > maxBytes) throw typed("CAPABILITY_UNAVAILABLE", "provider transfer exceeded the configured byte limit");
  }
  const stat = await statIfPresent(materializedDestination, services.stat || fs.promises.stat.bind(fs.promises));
  if (stat && stat.size > maxBytes) throw typed("CAPABILITY_UNAVAILABLE", "materialized source exceeds the configured byte limit");
  const sourceHash = candidate.contentHash;
  const materializedHash = stat ? await fileHash(materializedDestination) : null;
  const candidateAfter = sha(JSON.stringify(candidate));
  if (beforeIdentity !== candidateAfter) throw typed("STALE_CHECKPOINT", "transfer attempted to mutate the frozen candidate identity");
  const record = {
    schemaVersion: "PProviderTransferReceiptV1", providerId: candidate.providerId, providerItemId: candidate.providerItemId,
    purpose, sourceKind: recipe.sourceKind, transferKind, sourceAssetHash: sourceHash,
    derivativeHash: ["clip", "rendition"].includes(transferKind) ? materializedHash : null, materializedHash, derivativeWindow,
    bytes: stat?.size ?? null, elapsedMs: Math.max(0, Date.now() - startedAt),
    recipe: sanitizedRecipe(recipe), contractHash: contractHash(contract), adapterHash: providerAdapterFingerprint(candidate.providerId),
    completedAt: new Date().toISOString(),
  };
  return {destination: materializedDestination, metadata: {providerId: record.providerId, providerItemId: record.providerItemId, bytes: record.bytes, elapsedMs: record.elapsedMs, sourceAssetHash: sourceHash, materializedHash}, receipt: record};
}

async function statIfPresent(destination, stat) { try { return await stat(destination); } catch { return null; } }
async function fileHash(file) { const data = await fs.promises.readFile(file); return sha(data); }
