import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";
import {chapterDurationMatches} from "./p_chapter_audit.mjs";
import {readPArtifact} from "./p_stage_runtime.mjs";
import {validatePackagingPatterns, packagingPatternsRelativePath, buildYouTubeMetadata, buildCaptionPackage} from "./youtube_packaging.mjs";
import {buildCreditsDocument, writeCreditsDocuments} from "./clip_credits.mjs";
import {safeProjectFile, sha256File, atomicJson, FINAL_WATCHTHROUGH_PASS, FINAL_WATCHTHROUGH_REVIEW, finalWatchthroughSheetPath, validateFinalWatchthroughReview,
  ADVERTISER_FRIENDLY_CATEGORIES, advertiserFriendlyOpeningSampleTimes, advertiserFriendlyReviewPrompt, validateAdvertiserFriendlyReview} from "./final_watchthrough.mjs";
import {auditEpisodeStandards, resolveChannelStandardsPath} from "./channel_standards.mjs";
import {validateClipUseDecision} from "./clip_use_decision.mjs";
import {buildFairUseClipFields,loadFairUsePolicy,sourceCreditText,validateFairUseExcerptWindow} from "./fair_use_fallback.mjs";
import {parseYoutubeRightsStatement} from "./rights_licenses.mjs";
import {allocationUnitId,beatRowCounts} from "./shot_units.mjs";
import {loadPlatformCompliance, segmentsFromGraph, narrationSpans, assessOriginality, episodeSignature, assessTemplating, syntheticDisclosure, assessPackaging, buildMonetizationReadinessReport, complianceReceipt} from "./platform_compliance.mjs";
import {readEpisodeSignatures} from "./episode_signatures.mjs";
import {runFinalMediaQa, requireFinalMediaQaPass} from "./final_media_qa.mjs";
import {buildP12RenderedReviewReceipt,p12RenderedReviewWindows,resolveStaticSpanEvidence} from "./render_oracle.mjs";
import {appendFreshnessLedgerRow, assessFreshnessGate, episodeChoicesSignature, loadFreshnessPolicy, readFreshnessLedger} from "./channel_freshness.mjs";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — P12 carries snapshot --review sheet paths as review evidence.

export const P12_LICENSE_BASIS = Object.freeze({
  "public-domain": "public-domain",
  cc0: "public-domain",
  "no-known-restrictions": "public-domain",
  "pd-usgov": "federal-work",
  "cc-by": "open-license",
  "cc-by-sa": "open-license",
  "free-to-use": "licensed",
  "pexels-license": "licensed",
  "pixabay-content-license": "licensed",
  "unsplash-license": "licensed",
  owned: "licensed",
  "generated-user-authorized": "creator-permission",
});

function readFreshnessProfile(root, channelId) {
  const projectFile = safeProjectFile(root, "build/channel_project.json", "P12 channel project");
  const project = fs.existsSync(projectFile) ? JSON.parse(fs.readFileSync(projectFile, "utf8")) : {};
  const profileId = String(project.profileId || project.channelProfileId || channelId || "");
  const configFile = safeProjectFile(root, "build/config/channel_profiles.json", "P12 approved channel profile index");
  if (!fs.existsSync(configFile)) return null;
  const profile = JSON.parse(fs.readFileSync(configFile, "utf8")).profiles?.[profileId];
  return profile?.schemaVersion === "ChannelProfileV3" ? profile : null;
}

function readA04EpisodeChoices(root, episode, channelId) {
  const relative = `scripts/${episode}/episode_choices.json`, file = safeProjectFile(root, relative, "P12 A04 episode choices");
  if (!fs.existsSync(file) || !fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink()) fail("MISSING_FIELD", "P12 requires the current A04 EpisodeChoicesV1 binding");
  let binding;
  try { binding = JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) { fail("MISSING_FIELD", `P12 A04 episode choices are malformed: ${error.message}`); }
  const choices = binding?.episodeChoices;
  if (binding?.schemaVersion !== "A04EpisodeChoicesBindingV1" || binding.episodeId !== episode || binding.channelId !== channelId ||
      binding.episodeChoicesSignature !== episodeChoicesSignature(choices)) fail("STALE_CHECKPOINT", "P12 A04 episode choices are stale or do not match the active episode/channel");
  return {binding, choices, path: relative, sha256: sha256File(file)};
}

const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const fail = (code, message) => { throw Object.assign(new Error(message), {code, errorClass: code, action: code === "MISSING_FIELD" ? "DEFER" : "BLOCK_RUN"}); };
const read = (context, stageId, role, schema) => (context.services?.p12?.readPArtifact || readPArtifact)({context, stageId, role, schema});
export function outputManifestHash(context, stageId, role) {
  if (typeof context.services?.p12?.outputManifestBinding === "function") return context.services.p12.outputManifestBinding({stageId, role});
  const receiptPath = path.resolve(context.paths?.receipts || path.join(context.root, "build/runtime/pipeline", context.episode, "receipts"), `${stageId}.json`);
  if (!receiptPath.startsWith(`${path.resolve(context.root)}${path.sep}`) || !fs.existsSync(receiptPath)) fail("MISSING_FIELD", `P12 source receipt is missing: ${stageId}`);
  const receipt = JSON.parse(fs.readFileSync(receiptPath, "utf8")), row = receipt.outputs?.filter(item => item.role === role);
  if (row?.length !== 1 || !/^sha256:[a-f0-9]{64}$/.test(row[0].manifestHash || "")) fail("MISSING_FIELD", `P12 output manifest join is missing or ambiguous: ${stageId}/${role}`);
  const manifestHash = row[0].manifestHash.slice(7);
  const file = safeProjectFile(context.root, row[0].manifestPath, "P12 artifact manifest");
  if (!fs.existsSync(file) || sha256File(file) !== manifestHash) fail("STALE_CHECKPOINT", `P12 artifact manifest changed: ${stageId}/${role}`);
  return {path: row[0].manifestPath, sha256: manifestHash};
}

function hashBoundFile(root, relative) {
  const file = safeProjectFile(root, relative, "P12 source");
  if (!fs.existsSync(file) || !fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink()) fail("MISSING_FIELD", `P12 required source is missing or unsafe: ${relative}`);
  return {path: relative, sha256: sha256File(file)};
}

function p12AudioCredits(...plans) {
  const credits = [];
  for (const plan of plans) for (const cue of plan?.cues || []) {
    if (cue.candidateId === null) continue;
    const provenance = cue.provenance;
    const title = String(cue.title || cue.eventId || provenance?.providerRecordId || cue.cueId || "").trim();
    const url = String(provenance?.sourcePageUrl || provenance?.rightsUri || "").trim();
    const license = String(provenance?.license || "").trim();
    if (!provenance || !title || !url || !license) fail("MISSING_FIELD", `P12 selected audio cue ${cue.cueId || "(unknown)"} lacks title, source URL, or licence credit evidence`);
    credits.push({title, attribution: provenance.credit || "", url, license});
  }
  return credits;
}

function p12DataCredits({root, graph, dataValues} = {}) {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const credits = [], keys = new Set(), valueIds = new Set(), bundles = new Set();
  const add = ({title, attribution, url, license}, label) => {
    const row = {title: String(title || "").trim(), attribution: String(attribution || "").trim(), url: String(url || "").trim(), license: String(license || "").trim()};
    if (Object.values(row).some(value => !value)) fail("MISSING_FIELD", `P12 ${label} attribution is incomplete`);
    const key = JSON.stringify(row);
    if (!keys.has(key)) { keys.add(key); credits.push(row); }
  };
  for (const node of nodes) {
    const params = node?.treatmentParameters || {}, boundIds = params.dataValueBinding?.valueIds;
    if (boundIds !== undefined) {
      if (!Array.isArray(boundIds) || boundIds.some(value => typeof value !== "string" || !value)) fail("MISSING_FIELD", `P12 graph node ${node.nodeId || "(unknown)"} has invalid data-value bindings`);
      for (const valueId of boundIds) valueIds.add(valueId);
    }
    const binding = params.geodataBinding;
    if (binding === undefined) continue;
    if (!binding || typeof binding.bundleFile !== "string" || !/^[a-f0-9]{64}$/i.test(binding.sha256 || "")) fail("MISSING_FIELD", `P12 graph node ${node.nodeId || "(unknown)"} has invalid geodata binding`);
    if (bundles.has(binding.bundleFile)) continue;
    bundles.add(binding.bundleFile);
    const bundleFile = hashBoundFile(root, binding.bundleFile);
    if (bundleFile.sha256 !== binding.sha256) fail("STALE_CHECKPOINT", `P12 geodata bundle changed: ${binding.bundleFile}`);
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(safeProjectFile(root, binding.bundleFile, "P12 geodata bundle"), "utf8")); }
    catch (error) { fail("MISSING_FIELD", `P12 geodata bundle is invalid: ${error.message}`); }
    for (const [role, layer] of Object.entries(manifest.layers || {})) if (layer?.rights) {
      add({title: `Natural Earth ${role}`, attribution: layer.rights.attribution, url: layer.sourceUrl, license: layer.rights.license}, `Natural Earth ${role}`);
    }
    const tileManifestFile = manifest.mapTiles?.manifestFile;
    if (tileManifestFile) {
      const tileBinding = hashBoundFile(root, tileManifestFile);
      let tileManifest;
      try { tileManifest = JSON.parse(fs.readFileSync(safeProjectFile(root, tileManifestFile, "P12 map tile manifest"), "utf8")); }
      catch (error) { fail("MISSING_FIELD", `P12 map tile manifest is invalid: ${error.message}`); }
      if (!tileManifest.rights || tileManifest.registrationSha256 !== manifest.mapTiles.registrationSha256 || tileBinding.sha256.length !== 64) fail("STALE_CHECKPOINT", `P12 map tile rights binding is stale: ${tileManifestFile}`);
      add({title: `${tileManifest.plan?.sourceId || "Map"} basemap`, attribution: tileManifest.rights.attribution, url: tileManifest.plan?.documentation, license: tileManifest.rights.license}, "map tile");
    }
  }
  if (valueIds.size) {
    const rows = Array.isArray(dataValues?.values) ? dataValues.values.filter(row => valueIds.has(row.valueId)) : [];
    if (rows.length !== valueIds.size) fail("MISSING_FIELD", "P12 graph data values are missing or ambiguous");
    for (const row of rows) add({title: row.value?.label || row.query?.label || row.refId || row.valueId, attribution: row.rights?.attribution, url: row.provenance?.sourceUrl || row.rights?.evidenceRef, license: row.rights?.license}, `data value ${row.valueId}`);
  }
  return credits;
}

function currentPatterns(root, profile) {
  const relative = packagingPatternsRelativePath(profile), patternsFile = safeProjectFile(root, relative, "measured packaging research");
  if (!fs.existsSync(patternsFile) || !fs.lstatSync(patternsFile).isFile() || fs.lstatSync(patternsFile).isSymbolicLink()) fail("MISSING_FIELD", "P12 requires measured current-niche packaging research");
  let patterns;
  try { patterns = JSON.parse(fs.readFileSync(patternsFile, "utf8")); validatePackagingPatterns(patterns, {nicheId: profile.niche_id}); }
  catch (error) { fail("MISSING_FIELD", `P12 measured packaging research is invalid: ${error.message}`); }
  const sources = patterns.researchEvidence.sourceFiles;
  for (const source of sources) {
    const binding = hashBoundFile(root, source.path);
    if (binding.sha256 !== source.sha256) fail("STALE_CHECKPOINT", `P12 measured research source changed: ${source.path}`);
  }
  if (new Set(patterns.patterns.flatMap(row => row.sourceVideos.map(source => source.videoId))).size < 3) fail("MISSING_FIELD", "P12 requires at least three distinct measured source-bound packaging patterns");
  return {patterns, binding: hashBoundFile(root, relative)};
}

/** Collect only current, uniquely joined P-stage evidence; missing evidence is a typed hold. */
/** Image models the configured codex-in-house route may report (build/config/generated_image_profile.json; latest available). */
export function configuredThumbnailImageModels(root) {
  const file = safeProjectFile(root, "build/config/generated_image_profile.json", "generated image profile");
  const models = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).routes?.["codex-in-house"]?.models : null;
  if (!Array.isArray(models) || !models.length || models.some(model => typeof model !== "string" || !model)) fail("MISSING_FIELD", "P12 codex-in-house image models are not configured");
  return models;
}
/** The channel profile and its standards, verified against the hashes P00 froze into RunConfigV1. */
export function readFrozenChannelProfile(context) {
  const root = context?.root, frozen = context?.runConfig?.inputHashes || {}, relative = "build/intelligence/channel_profile.json";
  const verify = (name, file, label) => {
    if (!frozen[name]) fail("MISSING_FIELD", `P12 ${label} was not frozen by P00: ${name}`);
    if (!fs.existsSync(file) || `sha256:${sha256File(file)}` !== frozen[name]) fail("STALE_CHECKPOINT", `P12 ${label} changed after P00: ${name}`);
  };
  const file = safeProjectFile(root, relative, "channel-owned profile");
  verify(relative, file, "channel profile");
  const profile = JSON.parse(fs.readFileSync(file, "utf8"));
  if (profile?.channel_id || profile?.channel_standards_file || profile?.channelStandardsFile) { const standardsFile = resolveChannelStandardsPath(root, profile); verify(path.relative(root, standardsFile).replaceAll("\\", "/"), standardsFile, "channel standards"); }
  return {profile, binding: {path: relative, sha256: sha256File(file)}};
}
export async function collectP12DeliveryPackageInputs({context, assembly, chapterAudit, chapterReview, independentReview, audioEvidence} = {}) {
  if (!context?.root || context.stageId !== "P12" || !assembly?.finalHash) fail("MISSING_FIELD", "P12 supplier needs current assembly identity");
  const root = context.root, episode = context.episode;
  const script = read(context, "P01", "script-package", "ScriptPackageV2");
  const alignment = read(context, "P02", "narration-alignment", "NarrationAlignmentV1");
  const binding = read(context, "P02", "alignment-binding", "P02NarrationAlignmentV1");
  const allocation = read(context, "P08", "allocation", "StoryboardAllocationV1");
  const selectedAssets = read(context, "P08", "assets", "AssetMaterializationManifestV1");
  const census = read(context, "P08", "census", "SelectedMediaCensusV3");
  const overlays = read(context, "P08", "overlays", "OverlayResolutionV1");
  const checks = read(context, "P05", "checks", "PipelineArtifactSetV1");
  const checkedCandidates = read(context, "P05", "candidates", "PipelineArtifactSetV1");
  const sourceMaterializations = read(context, "P06", "source-materializations", "AssetMaterializationManifestV1");
  const music = read(context, "P09", "music", "MusicPlanV2"), sfx = read(context, "P09", "sfx", "SfxPlanV2");
  const audioAssets = read(context, "P09", "assets", "AssetMaterializationManifestV1");
  const chapterIndex = read(context, "P10", "chapter-input", "PChapterInputIndexV1");
  const graph = read(context, "P10", "graph", "RenderGraphV2"), closure = read(context, "P10", "closure", "AssetClosureV1");
  const renderAssets = read(context, "P10", "enhanced-assets", "AssetMaterializationManifestV1");
  const dataValueIds = new Set((graph.nodes || []).flatMap(node => node?.treatmentParameters?.dataValueBinding?.valueIds || []));
  const dataValues = dataValueIds.size ? read(context, "P04", "data-values", "DataValueSetV1") : null;
  const audioCredits = p12AudioCredits(music, sfx), dataCredits = p12DataCredits({root, graph, dataValues});
  const chapterManifest = JSON.parse(fs.readFileSync(safeProjectFile(root, `videos/${episode}/chapters/render_manifest.json`), "utf8"));
  const catalogReviewEvidence = [];
  for (const chapter of chapterManifest.chapters || []) {
    const relative = `videos/${episode}/chapters/${chapter.id}/catalog-review.snapshot.json`, file = safeProjectFile(root, relative, "P12 catalog review snapshot evidence");
    const chapterInput = chapterIndex.chapters.find(row => row.chapterId === chapter.id);
    if (!chapterInput) fail("MISSING_FIELD", `P12 catalog review evidence has no current chapter input: ${chapter.id}`);
    const hasCatalogItem = (graph.nodes || []).some(node => {
      if (node?.kind !== "visual" || !(Number(node.wordStartMs) < Number(chapterInput.presentationEndMs) && Number(node.wordEndMs) > Number(chapterInput.presentationStartMs))) return false;
      const parameters = node.treatmentParameters || {};
      return String(node.treatmentId || "").startsWith("catalog:") || Boolean(parameters.catalogItemId || parameters.catalogItem?.id || parameters.catalogItem?.registry || parameters.remotionSidecarLayer?.item?.id || parameters.remotionSidecarLayer?.item?.catalogItemId);
    });
    if (!fs.existsSync(file) || !fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink()) {
      if (hasCatalogItem) fail("MISSING_FIELD", `P12 catalog review snapshot is missing for catalog chapter: ${chapter.id}`);
      continue;
    }
    let snapshot;
    try { snapshot = JSON.parse(fs.readFileSync(file, "utf8")); } catch { fail("STALE_CHECKPOINT", `P12 catalog review snapshot evidence is malformed: ${chapter.id}`); }
    if (snapshot?.schemaVersion !== "CatalogReviewSnapshotV1" || snapshot.episodeId !== episode || snapshot.runId !== context.runId || snapshot.chapterId !== chapter.id || !["PASS","FAILED"].includes(snapshot.status) || !Array.isArray(snapshot.sheetPaths))
      fail("STALE_CHECKPOINT", `P12 catalog review snapshot identity is stale: ${chapter.id}`);
    if (hasCatalogItem && snapshot.status === "PASS" && !snapshot.sheetPaths.length) fail("MISSING_FIELD", `P12 catalog review returned no contact sheets for catalog chapter: ${chapter.id}`);
    const sheetPaths = [];
    for (const sheetPath of snapshot.sheetPaths) {
      if (typeof sheetPath !== "string") fail("STALE_CHECKPOINT", `P12 catalog review sheet path is malformed: ${chapter.id}`);
      const sheetFile = safeProjectFile(root, sheetPath, "P12 catalog review sheet");
      if (!fs.existsSync(sheetFile) || !fs.lstatSync(sheetFile).isFile() || fs.lstatSync(sheetFile).isSymbolicLink()) fail("STALE_CHECKPOINT", `P12 catalog review sheet is missing or unsafe: ${chapter.id}`);
      sheetPaths.push({path:sheetPath,sha256:sha256File(sheetFile)});
    }
    catalogReviewEvidence.push({chapterId:chapter.id,status:snapshot.status,evidence:{path:relative,sha256:sha256File(file)},sheetPaths,...(snapshot.error?{error:snapshot.error}:{})});
  }
  const finalRelative = assembly.finalPath;
  const finalFile = safeProjectFile(root, finalRelative, "assembled final");
  if (!fs.existsSync(finalFile) || sha256File(finalFile) !== assembly.finalHash) fail("STALE_CHECKPOINT", "P12 assembled final bytes changed before package collection");
  const probeFinal = context.services?.p12?.probeFinalDuration;
  let measuredFinalDuration;
  if (typeof probeFinal === "function") measuredFinalDuration = Number(await probeFinal({file: finalFile, path: finalRelative, assembly}));
  else {
    const probe = spawnSync(resolveHyperframesBinaries().ffprobePath, ["-v", "error", "-show_entries", "format=duration", "-of", "json", finalFile], {cwd: root, shell: false, windowsHide: true, encoding: "utf8", timeout: 30000});
    if (probe.error || probe.status !== 0) fail("RENDER_FAILURE", "P12 could not probe the current assembled final duration");
    measuredFinalDuration = Number(JSON.parse(probe.stdout || "{}").format?.duration);
  }
  if (!Number.isFinite(measuredFinalDuration) || measuredFinalDuration <= 0) fail("QA_BLOCK", "P12 assembled final has no valid measured duration");
  const {profile, binding: profileBinding} = readFrozenChannelProfile(context);
  const {patterns, binding: patternsBinding} = currentPatterns(root, profile);
  const p12 = context.services?.p12 || {};
  const children = chapterIndex.chapters.map(row => (context.services?.p12?.readPArtifact || readPArtifact)({context, stageId: "P10", role: `chapter-input:${row.chapterId}`, schema: "PChapterInputV1"}));
  const byId = new Map(children.map(row => [row.chapterId, row]));
  if (byId.size !== chapterIndex.chapters.length || chapterManifest.episodeId !== episode || chapterManifest.runId !== context.runId || chapterManifest.renderGraphHash !== graph.graphHash || graph.graphHash !== closure.graphHash ||
      chapterManifest.chapters.length !== chapterIndex.chapters.length || JSON.stringify(chapterManifest.chapters.map(row => row.id)) !== JSON.stringify(chapterIndex.chapters.map(row => row.chapterId))) {
    fail("STALE_CHECKPOINT", "P12 chapter index, graph, closure, and manifest do not join uniquely and completely");
  }
  const renderedChapters = chapterManifest.chapters.map(row => {
    const child = byId.get(row.id);
    if (!child || row.inputFingerprint !== chapterIndex.chapters.find(item => item.chapterId === row.id)?.sha256) fail("MISSING_FIELD", `P12 chapter ${row.id} lacks a unique current measured input join`);
    const file = safeProjectFile(root, row.path, "rendered chapter");
    if (!fs.existsSync(file) || sha256File(file) !== row.sha256) fail("STALE_CHECKPOINT", `P12 chapter bytes changed: ${row.id}`);
    if (!chapterDurationMatches(row.durationMs, row.expectedDurationMs, {fps: row.fps})) fail("QA_BLOCK", `P12 chapter ${row.id} measured duration differs from its P10 expected duration`);
    return {id: row.id, title: child.chapterTitle || child.chapterId, durationSec: row.durationMs / 1000, path: row.path, sha256: row.sha256};
  });
  const chapterDuration = renderedChapters.reduce((sum, row) => sum + row.durationSec, 0);
  if (Math.abs(chapterDuration - measuredFinalDuration) > 0.5) fail("QA_BLOCK", "P12 final probe duration does not reconcile with the measured P11 chapter set");
  const metadataDraft = p12.metadataDraft || (typeof p12.draftYouTubeMetadata === "function" ? await p12.draftYouTubeMetadata({context, patterns, patternBinding: {path: patternsBinding.path, sha256: patternsBinding.sha256, nicheId: profile.niche_id}, scriptPackage: script, renderedChapters, locale: profile.locale || profile.language || null}) : null);
  if (!metadataDraft || metadataDraft.episodeId !== episode || metadataDraft.runId !== context.runId || !metadataDraft.routeEvidence || metadataDraft.routeEvidence.taskName !== "youtube-metadata-draft") fail("MISSING_FIELD", "P12 qualified youtube-metadata-draft route output is unavailable");
  const manifestBindings = [
    ["P02", "narration-alignment"], ["P08", "allocation"], ["P08", "overlays"], ["P08", "assets"], ["P08", "census"],
    ["P09", "music"], ["P09", "sfx"], ["P10", "chapter-input"], ["P10", "graph"], ["P10", "closure"],
    ["P11", "chapter-audit"], ["P11", "chapter-render-manifest"],
  ].map(([stageId, role]) => ({stageId, role, ...outputManifestHash(context, stageId, role)}));
  if (manifestBindings.some(value => typeof value.sha256 !== "string" || !value.sha256)) fail("MISSING_FIELD", "P12 source manifest hash joins are incomplete");
  const generatedThumbnailManifest = typeof p12.produceThumbnails === "function" ? await p12.produceThumbnails({context, patterns: {...patterns, binding: patternsBinding}, patternBinding: {path: patternsBinding.path, sha256: patternsBinding.sha256, nicheId: profile.niche_id}, metadataDraft, selectedAssets, allocation}) : null;
  if (!generatedThumbnailManifest || generatedThumbnailManifest.variants?.length !== 3 || new Set(generatedThumbnailManifest.variants.map(row=>row.concept)).size!==3 || new Set(generatedThumbnailManifest.variants.map(row=>row.patternId)).size!==3 || new Set(generatedThumbnailManifest.variants.map(row=>row.sha256)).size!==3 || generatedThumbnailManifest.review?.verdict!=="PASS" || JSON.stringify([...generatedThumbnailManifest.review.observedMediaHashes].sort())!==JSON.stringify(generatedThumbnailManifest.variants.map(row=>row.sha256).sort())) fail("MISSING_FIELD", "P12 generated thumbnails are incomplete or unreviewed");
  for(const row of generatedThumbnailManifest.variants){const file=hashBoundFile(root,row.path);if(file.sha256!==row.sha256||row.generation?.provider!=="codex-subscription"||!configuredThumbnailImageModels(root).includes(row.generation?.model)||!row.generation.threadId||!row.generation.backgroundSha256||hashBoundFile(root,row.source).sha256!==row.generation.backgroundSha256)fail("MISSING_FIELD","P12 generated thumbnail lacks current registered generation evidence");}
  const renderedReviewReceiptEvidence=[];
  for(const chapter of chapterManifest.chapters||[]){
    const rendered=chapterAudit?.measurements?.renderedReview?.[chapter.id],receiptRelative=`videos/${episode}/chapters/${chapter.id}/reviewer-receipt.json`,receiptFile=safeProjectFile(root,receiptRelative,"P12 rendered-review receipt");
    if(!rendered?.beatTiming?.windows||!fs.existsSync(receiptFile)||!fs.lstatSync(receiptFile).isFile()||fs.lstatSync(receiptFile).isSymbolicLink())fail("MISSING_FIELD",`P12 rendered-review receipt or audit windows are missing for chapter ${chapter.id}`);
    let receipt;try{receipt=JSON.parse(fs.readFileSync(receiptFile,"utf8"));}catch{fail("STALE_CHECKPOINT",`P12 rendered-review receipt is malformed for chapter ${chapter.id}`);}
    const snapshotRelative=`videos/${episode}/chapters/${chapter.id}/review.snapshot.json`,snapshotFile=safeProjectFile(root,snapshotRelative,"P12 HyperFrames review snapshot");
    if(!fs.existsSync(snapshotFile)||!fs.lstatSync(snapshotFile).isFile()||fs.lstatSync(snapshotFile).isSymbolicLink())fail("MISSING_FIELD",`P12 HyperFrames review snapshot is missing for chapter ${chapter.id}`);
    const snapshot=JSON.parse(fs.readFileSync(snapshotFile,"utf8"));
    const sheets=(snapshot.sheets||[]).map(row=>({path:row.path,sha256:row.sha256}));
    const windows=p12RenderedReviewWindows(rendered),normalizeHashes=values=>[...(values||[])].map(value=>String(value).replace(/^sha256:/,"" )).sort();
    const receiptHash=sha256File(receiptFile),reviewKey=`renderedReviewReceipt:chapter:${chapter.id}`;
    let reviewerRecord,frameHashes,audioHashes;
    if(context.policy?.actualMediaReview){
      if(chapterReview?.inputHashes?.[reviewKey]!==`sha256:${receiptHash}`)fail("QA_BLOCK",`P12 actual-media reviewer did not receipt chapter ${chapter.id} rendered-review evidence`);
      reviewerRecord=chapterReview;
      const reference=chapterReview.mediaObservation?.manifest,manifestFile=reference?.path?safeProjectFile(root,reference.path,"P12 actual-media review manifest"):null;
      if(!manifestFile||!fs.existsSync(manifestFile)||sha256File(manifestFile)!==String(reference.sha256||"").replace(/^sha256:/,""))fail("STALE_CHECKPOINT",`P12 actual-media manifest is missing or stale for chapter ${chapter.id}`);
      const mediaManifest=JSON.parse(fs.readFileSync(manifestFile,"utf8")),source=mediaManifest.sourcePackets?.find(row=>row.itemId===`chapter:${chapter.id}`);
      if(!source)fail("QA_BLOCK",`P12 actual-media manifest omits chapter ${chapter.id}`);
      frameHashes=normalizeHashes(source.framePackets.map(row=>row.sha256));audioHashes=normalizeHashes(source.audioStems.map(row=>row.sha256));
    }else{
      const partHash=String(chapterReview?.inputHashes?.[`chapterReview/chapter:${chapter.id}`]||"").replace(/^sha256:/,"");
      const partFile=safeProjectFile(root,`build/runtime/qa_reuse/reviews/${partHash}.json`,"P12 chapter review part");
      if(!/^[a-f0-9]{64}$/.test(partHash)||!fs.existsSync(partFile)||sha256File(partFile)!==partHash)
        fail("QA_BLOCK",`P12 native chapter reviewer did not receipt chapter ${chapter.id} rendered-review evidence`);
      reviewerRecord=JSON.parse(fs.readFileSync(partFile,"utf8"));
      if(reviewerRecord?.inputHashes?.[reviewKey]!==`sha256:${receiptHash}`)fail("QA_BLOCK",`P12 native chapter reviewer did not receipt chapter ${chapter.id} rendered-review evidence`);
      frameHashes=normalizeHashes(Object.entries(reviewerRecord.inputHashes||{}).filter(([key])=>key.startsWith("frame:")).map(([,value])=>value));
      audioHashes=normalizeHashes(Object.entries(reviewerRecord.inputHashes||{}).filter(([key])=>key.startsWith("audio:")).map(([,value])=>value));
    }
    const expected=buildP12RenderedReviewReceipt({chapterId:chapter.id,snapshotSheets:sheets,auditWindows:windows,reviewerIdentity:receipt.reviewerIdentity,
      reviewerRequestId:receipt.reviewerRequestId,reviewerResponseId:receipt.reviewerResponseId,deliveredMedia:receipt.deliveredMedia});
    if(JSON.stringify(receipt)!==JSON.stringify(expected)||JSON.stringify(receipt.reviewerIdentity)!==JSON.stringify(reviewerRecord?.reviewerIdentity)||receipt.reviewerRequestId!==reviewerRecord?.requestId||receipt.reviewerResponseId!==reviewerRecord?.responseId||
       JSON.stringify(normalizeHashes(receipt.deliveredMedia?.framePacketHashes))!==JSON.stringify(frameHashes)||JSON.stringify(normalizeHashes(receipt.deliveredMedia?.audioPacketHashes))!==JSON.stringify(audioHashes)||
       receipt.deliveredMedia?.sourceSha256!==String(chapterManifest.chapters.find(row=>row.id===chapter.id)?.sha256||"").replace(/^sha256:/,"" )||sheets.some(row=>!receipt.deliveredMedia?.framePacketHashes?.map(value=>String(value).replace(/^sha256:/,"" )).includes(row.sha256)))
      fail("STALE_CHECKPOINT",`P12 reviewer receipt does not bind the actual reviewer, snapshot sheets, audit windows and transmitted media for chapter ${chapter.id}`);
    renderedReviewReceiptEvidence.push({chapterId:chapter.id,evidence:{path:receiptRelative,sha256:receiptHash},reviewerIdentity:receipt.reviewerIdentity,reviewerRequestId:receipt.reviewerRequestId,reviewerResponseId:receipt.reviewerResponseId,
      snapshotSheets:expected.snapshotSheets,auditWindows:expected.auditWindows,deliveredMedia:receipt.deliveredMedia});
  }
  const alignmentOutput = (()=>{const receiptFile=path.resolve(context.paths?.receipts||path.join(root,"build/runtime/pipeline",episode,"receipts"),"P02.json");if(!receiptFile.startsWith(`${path.resolve(root)}${path.sep}`)||!fs.existsSync(receiptFile))fail("MISSING_FIELD","P12 narration alignment receipt is missing");const receipt=JSON.parse(fs.readFileSync(receiptFile,"utf8")),rows=receipt.outputs?.filter(row=>row.role==="narration-alignment")||[];if(rows.length!==1)fail("MISSING_FIELD","P12 narration alignment receipt output is missing or ambiguous");const file=hashBoundFile(root,rows[0].path);return {path:rows[0].path,sha256:file.sha256};})();
  const mergedChecks=mergeRows([...checks.items||[],...read(context,"P06","checks","PipelineArtifactSetV1").items||[]],row=>`${row.candidateId}\0${row.requirementId}`,"P12 checked rows");
  const mergedCandidates=mergeRows([...checkedCandidates.items||[],...read(context,"P06","candidates","PipelineArtifactSetV1").items||[]],row=>row.candidateId,"P12 candidates");
  const opportunities=read(context,"P03","opportunities","PipelineArtifactSetV1").items;
  const overlayOptions=read(context,"P06","overlay-options","POverlayOptionSetV1").items;
  const captionPackage=buildCaptionPackage({alignment,scriptText:script.scriptText});
  const deliveryProfile=context.deliveryProfile?.profile;
  if(!deliveryProfile?.quality||!deliveryProfile?.video?.frameRate)fail("MISSING_FIELD","P12 final-media QA requires the P00-frozen delivery profile");
  const binaries=resolveHyperframesBinaries();
  const finalMediaQa=runFinalMediaQa({file:finalFile,durationSeconds:chapterDuration,profile:deliveryProfile,ffmpegPath:binaries.ffmpegPath,ffprobePath:binaries.ffprobePath,
    spawn:context.services?.p12?.spawn||spawnSync,captionsSrt:captionPackage.srt,narrationText:script.scriptText,
    staticSpanResolver:()=>resolveStaticSpanEvidence({root,runConfig:context.runConfig,renderGraph:graph,chapterInputs:children,chapterDurationsMs:chapterManifest.chapters.map(row=>row.durationMs),frameRate:deliveryProfile.video.frameRate})});
  const finalMediaQaPath=`build/runtime/pipeline/${episode}/runs/${context.runId}/delivery/final_media_qa.json`;
  atomicJson(root,finalMediaQaPath,finalMediaQa);
  const finalMediaQaBinding={path:finalMediaQaPath,sha256:sha256File(safeProjectFile(root,finalMediaQaPath,"P12 final-media QA artifact"))};
  requireFinalMediaQaPass(finalMediaQa,fail);
  const packageEvidence={reviewerEvidence:{scope:"P12_CHAPTERS",catalogReviewSnapshots:catalogReviewEvidence}};
  packageEvidence.reviewerEvidence.renderedReviewReceipts=renderedReviewReceiptEvidence;
  return {episodeId: episode, runId: context.runId, finalSha256: assembly.finalHash, alignmentArtifact: alignmentOutput, alignment, scriptText: script.scriptText, chapterManifest,
    renderedChapters, finalDurationSec: chapterDuration, measuredFinalDurationSec: measuredFinalDuration, allocation, selectedAssets, renderGraph: graph, renderAssets, audioPlan: {music, sfx}, census, musicManifest: music,
    sfxManifest: sfx, mixAttestation: audioEvidence, manifestBindings, profile, profileBinding, patterns: {...patterns, binding: patternsBinding}, metadataDraft, audioCredits, dataCredits,
    scriptPackage: script, chapterIndex, thumbnailManifest: generatedThumbnailManifest,
    clipUseRecords: buildP12ClipUseRecords({allocation, overlays, census, selectedAssets, checks: mergedChecks, candidates: mergedCandidates, sourceMaterializations, scriptPackage:script,opportunities,overlayOptions,root}), finalMediaQa: finalMediaQaBinding, chapterAudit, chapterReview, independentReview,
    reviewerEvidence:packageEvidence.reviewerEvidence};
}

function mergeRows(rows,keyOf,label){const map=new Map();for(const row of rows){const key=keyOf(row);if(!key||key.endsWith("\0"))fail("SCHEMA_MISMATCH",`${label} contain a row without a unique key`);if(map.has(key)){if(JSON.stringify(map.get(key))!==JSON.stringify(row))fail("SCHEMA_MISMATCH",`${label} contain differing duplicate rows`);continue;}map.set(key,row);}return [...map.values()];}

export function buildP12ClipUseRecords({allocation, overlays, census, selectedAssets, checks, candidates, sourceMaterializations, scriptPackage,opportunities=[],overlayOptions=[],root=null}) {
  const censusRows = census.allocations || [], materialized = new Map((sourceMaterializations.assets || []).map(row => [row.candidateId, row]));
  const selected = new Map((selectedAssets.assets || []).map(row => [row.candidateId, row])), checkByPair = new Map(), candidateById = new Map();
  for(const row of candidates||[]){if(!row?.candidateId)fail("SCHEMA_MISMATCH","P12 candidate row lacks candidateId");if(candidateById.has(row.candidateId)){if(JSON.stringify(candidateById.get(row.candidateId))!==JSON.stringify(row))fail("SCHEMA_MISMATCH","P12 candidate rows contain differing duplicates");continue;}candidateById.set(row.candidateId,row);}
  for (const check of checks || []) { const key = `${check.candidateId}\0${check.requirementId}`; if (!check.candidateId || !check.requirementId) fail("SCHEMA_MISMATCH", "P12 checked source record lacks candidate/requirement identity"); if(checkByPair.has(key)){if(JSON.stringify(checkByPair.get(key))!==JSON.stringify(check))fail("SCHEMA_MISMATCH","P12 checked source duplicates differ");continue;} checkByPair.set(key, check); }
  for(const [id,row] of candidateById){if(!id)fail("SCHEMA_MISMATCH","P12 candidate lacks identity");void row;}
  const beatById=new Map((scriptPackage?.beats||[]).map(row=>[row.beatId,row])),opportunityById=new Map(opportunities.map(row=>[row.opportunityId,row]));
  const records = [];
  const beatRowCountsByBeat = beatRowCounts(allocation.beats || []);
  const uses = [];
  for (const row of allocation.beats || []) for (const requirementId of row.opportunityIds || []) uses.push({row, candidateId: row.candidateId, requirementId, beatId: row.beatId});
  const overlayRequirementByOption = new Map((overlayOptions || []).map(option => [option.optionId, option.requirementId]));
  for (const row of overlays.overlays || []) uses.push({row, candidateId: row.selectedCandidateId || row.candidateId, requirementId: row.opportunityId || overlayRequirementByOption.get(row.optionId), beatId: row.beatId});
  for (const use of uses) {
    const {candidateId, requirementId} = use; if (!candidateId || !requirementId) fail("MISSING_FIELD", "P12 selected use is missing candidateId or requirementId");
    const source = materialized.get(candidateId), selectedSource = selected.get(candidateId), candidate = candidateById.get(candidateId), check = checkByPair.get(`${candidateId}\0${requirementId}`);
    const rights = check?.checks?.find(row => row.type === "rights" && row.status === "PASS");
    const censusMatches = censusRows.filter(row => row.candidateId === candidateId && (row.requirementId === requirementId || row.allocationId === requirementId || row.beatId === use.beatId));
    const unitCensus = censusMatches.length > 1 && (allocation.beats || []).includes(use.row) ? censusMatches.filter(row => row.allocationId === allocationUnitId(use.row, beatRowCountsByBeat)) : censusMatches;
    if (!source || !selectedSource || !candidate || !rights?.evidenceRef?.sha256 || unitCensus.length !== 1 || !selectedSource.rightsReceiptHash || source.sourceHash !== selectedSource.sourceHash) fail("MISSING_FIELD", `P12 cannot uniquely join current checked rights and materialization for ${candidateId}/${requirementId}`);
    const license=String(candidate.rights?.license||"").toLowerCase(),basis=Object.hasOwn(P12_LICENSE_BASIS,license)?P12_LICENSE_BASIS[license]:license==="fair-use-transformative-excerpt"?"fair-use-assessed":null;
    if(!basis)fail("RIGHTS_REJECT",`P12 has no clip-use rights basis for license ${license}`);
    const rightsEvidence=[candidate.rights?.statement,candidate.rights?.evidenceUri].filter(Boolean).join(" ");if(!rightsEvidence)fail("RIGHTS_REJECT","P12 selected source has no rights statement or evidence URI");
    const timing=use.row.wordStartMs!==undefined&&use.row.wordEndMs!==undefined?{startSec:use.row.wordStartMs/1000,endSec:use.row.wordEndMs/1000}:null;
    if(!timing||!Number.isInteger(use.row.wordStartMs)||!Number.isInteger(use.row.wordEndMs))fail("MISSING_FIELD","P12 selected use lacks integer word timing");
    const record={schemaVersion:1,id:`${candidateId}/${requirementId}`,candidateId,requirementId,beatId:use.beatId,rightsBasis:basis,rightsEvidence,rightsEvidenceBinding:{checkHash:digest(JSON.stringify(check)),rightsEvidenceRef:rights.evidenceRef,census:unitCensus[0],rightsReceiptHash:selectedSource.rightsReceiptHash},mediaType:candidate.mediaType,decision:candidate.mediaType==="video"?"use-muted":"use",reasons:[],sourceAudioRetained:false,credit:{text:sourceCreditText(candidate),position:"bottom-left",attributionIsPermission:false},source:{provider:candidate.providerId,owner:candidate.providerId,title:candidate.providerItemId,url:candidate.sourceUrl,startSec:0,endSec:Number.isFinite(candidate.technical?.durationMs)?candidate.technical.durationMs/1000:null},localMedia:{file:selectedSource.path,sha256:selectedSource.sourceHash},used:{beatId:use.beatId,requirementId,startSec:timing.startSec,endSec:timing.endSec}};
    if(license==="fair-use-transformative-excerpt"){
      const requirement=opportunityById.get(requirementId),usedMs=use.row.wordEndMs-use.row.wordStartMs,window=check.checkedPair?.excerptWindow,{policy}=loadFairUsePolicy(root);
      const valid=validateFairUseExcerptWindow(window,{candidateId,requirementId,admissionHash:window?.admissionHash,sourceContentSha256:selectedSource.sourceHash,spanMs:window?.spanMs,minimumScore:window?.minimumScore,maximumPreviewMs:policy.fallbackRightsBasis[license].maximumPreviewSeconds*1000});
      if(!valid.ok)fail("MISSING_FIELD",`P12 fair-use record ${candidateId}/${requirementId} has no valid excerpt window`);
      const fields=buildFairUseClipFields({root,candidate,requirement,scriptPackage,usedMs,window}),sourceOwner=parseYoutubeRightsStatement(candidate.rights?.statement||candidate.rights?.rawRights)?.sourceName||candidate.providerId;
      Object.assign(record,fields);record.source.owner=sourceOwner;record.source.startSec=window.sourceStartMs/1000;record.source.endSec=(window.sourceStartMs+usedMs)/1000;
    }
    if(beatById.get(use.beatId)?.narration)record.narrationQuote=beatById.get(use.beatId).narration;
    try{validateClipUseDecision(record);}catch(error){fail("SCHEMA_MISMATCH",`P12 clip-use decision is invalid: ${error.message}`);}records.push(record);
  }
  if (new Set(records.map(row => `${row.candidateId}\0${row.requirementId}`)).size !== records.length) fail("SCHEMA_MISMATCH", "P12 source rights joins are ambiguous");
  return records;
}

function beatWindow(beat, words, cursor) {
  const tokens = String(beat.narration || "").toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  if (!tokens.length) fail("MISSING_FIELD", `P12 beat ${beat.beatId} has no retained narration`);
  const observed = words.map(row => String(row.text || "").toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)?.join("") || "");
  const expected = tokens.map(value => value.replace(/[^\p{L}\p{N}]/gu, ""));
  const matches = [];
  for (let start = cursor; start <= observed.length - expected.length; start += 1) if (expected.every((word, index) => observed[start + index] === word)) matches.push(start);
  if (matches.length !== 1) fail("MISSING_FIELD", `P12 beat ${beat.beatId} does not have a unique consecutive P02 word join`);
  const start = matches[0], end = start + expected.length - 1;
  return {start, end, startMs: words[start].startMs, endMs: words[end].endMs};
}

function runMediaCommand(binary, args, label) {
  const result = spawnSync(binary, args, {shell: false, windowsHide: true, encoding: "utf8", timeout: 120000});
  if (result.error || result.status !== 0) fail("RENDER_FAILURE", `${label}: ${String(result.stderr || result.error?.message || "media command failed").slice(-500)}`);
}

// P10 enhancement re-binds an asset to new bytes, while the thumbnail reference is the P08 selected asset: the cut set carries both the
// rendered hash and the pre-enhancement P08 hash of every asset the render graph uses (joined by candidate).
export function p12CutAssetHashes({renderGraph, renderAssets, selectedAssets} = {}) {
  const renderAssetsById = new Map((renderAssets?.assets || []).map(row => [row.assetId, row]));
  const selectedByCandidate = new Map((selectedAssets?.assets || []).map(row => [row.candidateId, row]));
  return (renderGraph?.nodes || []).filter(node => node?.assetId).flatMap(node => {
    const rendered = renderAssetsById.get(node.assetId);
    return [rendered?.sourceHash, rendered?.candidateId ? selectedByCandidate.get(rendered.candidateId)?.sourceHash : null].filter(value => typeof value === "string");
  });
}

function quotedNarrationShare(records, scriptText) {
  const count = value => (String(value || "").match(/[\p{L}\p{N}]+/gu) || []).length;
  const total = count(scriptText);
  if (!total) fail("MISSING_FIELD", "P12 monetization readiness requires the retained script text to measure quoted narration share");
  const quoted = (records || []).filter(row => row?.rightsBasis === "fair-use-assessed").reduce((sum, row) => sum + count(row.narrationQuote), 0);
  return Math.min(1, quoted / total);
}

/** Write final package artifacts through explicitly qualified, evidence-producing adapters. */
export async function writeP12DeliveryPackageArtifacts(input = {}) {
  const produce = input.context?.services?.p12?.writeQualifiedDeliveryArtifacts;
  if (typeof produce !== "function") fail("MISSING_FIELD", "qualified P12 metadata, standards, credits, thumbnail, and upload-master producers are unavailable");
  const packageInput = input.input;
  if (!packageInput?.metadataDraft || !packageInput?.thumbnailManifest || !packageInput?.patterns || !packageInput?.chapters || !Array.isArray(packageInput.clipUseRecords)) fail("MISSING_FIELD", "P12 deterministic metadata and credits inputs are incomplete");
  const patterns = packageInput.patterns;
  const thumbnails = (packageInput.thumbnailManifest.variants || []).map(row => {
    const pattern = patterns.patterns?.find(value => value.id === row.patternId);
    if (!pattern) fail("MISSING_FIELD", `P12 thumbnail ${row.variantId || row.patternId} has no measured pattern`);
    return {...row, variantId: row.variantId || row.promptVariantId || row.patternId, patternAnatomy: pattern.thumbnailAnatomy, patternSourceVideoIds: row.sourceVideoIds};
  });
  const {binding:_binding,...patternDoc}=patterns;
  const {policy, policyHash, channelId} = loadPlatformCompliance({root: input.context.root, profile: packageInput.profile});
  const segments = segmentsFromGraph({graph: packageInput.renderGraph, manifest: packageInput.renderAssets, root: input.context.root});
  const synthetic = syntheticDisclosure({segments, audioPlan: packageInput.audioPlan, policy});
  const quotedWordShare = quotedNarrationShare(packageInput.clipUseRecords, packageInput.scriptText);
  const originality = assessOriginality({segments, narration: narrationSpans(packageInput.alignment), runtimeMs: packageInput.alignment?.audio?.durationMs,
    quotedWordShare, policy});
  const checks = [{rule: "quotedWordShare", status: originality.violations.some(row => row.rule === "maxQuotedNarrationShare") ? "FAIL" : "PASS", actual: quotedWordShare, limit: policy.originality.maxQuotedNarrationShare}];
  const deterministicMetadata = buildYouTubeMetadata({episode: input.context.episode, finalSha256: input.assembly?.finalHash,
    draft: {...packageInput.metadataDraft,packagingPatterns:patternDoc}, locale: packageInput.profile.locale || packageInput.profile.language, chapters: input.chapters,
    thumbnailManifest: {thumbnails, packagingPatterns: packageInput.patterns.binding}, credits: "", sourceRecords: packageInput.clipUseRecords, audioCredits: packageInput.audioCredits || [], dataCredits: packageInput.dataCredits || [],
    burnedInCaptions: packageInput.profile.captionPolicy?.burnedInCaptions === true, keyTermEmphasis: "technical-lower-third", compliance: {policy, synthetic}});
  const thumbnailTexts = thumbnails.map(row => row.text);
  const thumbnailSourceHashes = thumbnails.map(row => {
    const packet = row.generation?.packet;
    if (packet?.referenceImage && typeof packet.referenceImage.sha256 === "string") return packet.referenceImage.sha256;
    if (!packet?.path) return null;
    const packetFile = safeProjectFile(input.context.root, packet.path, "P12 thumbnail generation packet");
    if (!fs.existsSync(packetFile) || !fs.lstatSync(packetFile).isFile() || fs.lstatSync(packetFile).isSymbolicLink() || sha256File(packetFile) !== packet.sha256)
      fail("STALE_CHECKPOINT", `P12 thumbnail generation packet is missing or stale: ${packet.path}`);
    let packetDoc;
    try { packetDoc = JSON.parse(fs.readFileSync(packetFile, "utf8")); }
    catch (error) { fail("MISSING_FIELD", `P12 thumbnail generation packet is invalid: ${error.message}`); }
    return packetDoc.referenceImage?.sha256 || null;
  });
  const cutAssetHashes = p12CutAssetHashes({renderGraph: packageInput.renderGraph, renderAssets: packageInput.renderAssets, selectedAssets: packageInput.selectedAssets});
  const packagingViolations = [];
  for (const variant of packageInput.metadataDraft.titleVariants || []) {
    packagingViolations.push(...assessPackaging({title: variant.text, description: deterministicMetadata.description, tags: deterministicMetadata.tags,
      thumbnailTexts, thumbnailSourceHashes, cutAssetHashes, policy}).violations);
  }
  const packaging = {violations: packagingViolations};
  const visualNodes = (packageInput.renderGraph?.nodes || []).map((node, index) => ({node, index})).filter(({node}) => !node.kind || node.kind === "visual")
    .sort((a, b) => {
      const time = node => Number(node.wordStartMs ?? (Number(node.startSec) * 1000));
      return time(a.node) - time(b.node) || a.index - b.index;
    }).map(({node}) => node);
  const freshnessProfile = readFreshnessProfile(input.context.root, channelId);
  let freshnessPolicy = null, freshnessLedger = [], a04Binding = null, episodeChoices = null, freshnessGate = null;
  if (freshnessProfile) {
    freshnessPolicy = loadFreshnessPolicy({root: input.context.root});
    freshnessLedger = readFreshnessLedger({root: input.context.root, channelSlug: channelId});
    a04Binding = readA04EpisodeChoices(input.context.root, input.context.episode, channelId);
    const treatmentIdToFamily = new Map((freshnessProfile.formatMenu.treatmentFamilies || []).flatMap(row => (row.treatmentIds || []).map(id => [id, row.id])));
    const treatmentFamilies = [...new Set(visualNodes.map(node => node.treatmentFamily || treatmentIdToFamily.get(node.treatmentId) || node.treatmentId).filter(Boolean).map(String))];
    const audioRows = [...(packageInput.audioPlan?.music?.cues || []), ...(packageInput.audioPlan?.music?.tracks || []), ...(packageInput.audioPlan?.music?.tracks ? [] : packageInput.audioPlan?.music ? [packageInput.audioPlan.music] : [])];
    const musicCueFamilies = [...new Set(audioRows.map(row => row.family || row.mood || row.cueFamily || row.role || row.cueId || row.candidateId).filter(Boolean).map(String))];
    const thumbnailCompositionClasses = [...new Set((packageInput.thumbnailManifest.variants || []).map((row, index) => row.compositionClass || a04Binding.choices.thumbnailCompositionClasses[index] || row.concept || row.patternId).filter(Boolean).map(String))];
    const titleFormula = String(packageInput.metadataDraft.titleVariants?.[0]?.formulaId || packageInput.metadataDraft.titleVariants?.[0]?.patternId || a04Binding.choices.titleFormula);
    episodeChoices = {...a04Binding.choices,
      treatmentFamilies: treatmentFamilies.length ? treatmentFamilies : a04Binding.choices.treatmentFamilies,
      musicCueFamilies: musicCueFamilies.length ? musicCueFamilies : a04Binding.choices.musicCueFamilies,
      thumbnailCompositionClasses: thumbnailCompositionClasses.length ? thumbnailCompositionClasses : a04Binding.choices.thumbnailCompositionClasses,
      titleFormula,
    };
    freshnessGate = assessFreshnessGate({episodeChoices, ledgerRows: freshnessLedger, policy: freshnessPolicy, episodeId: input.context.episode});
    if (!freshnessGate.ok) fail("FRESHNESS_GATE_FAIL", `P12 channel freshness gate failed: ${freshnessGate.violations.map(row => `${row.dimension}.${row.rule}`).join(", ")}`);
  }
  const signature = episodeSignature({treatmentSequence: visualNodes.map(node => node.treatmentId), title: packageInput.metadataDraft.titleVariants?.[0]?.text || "",
    scriptText: packageInput.scriptText, thumbnailTexts, episodeChoices, policy});
  const priorSignatures = readEpisodeSignatures({root: input.context.root, channelId, limit: policy.templating.compareLastEpisodes})
    .filter(row => row.episodeId !== input.context.episode).map(row => row.signature);
  const priorChoiceSignatures = freshnessLedger.filter(row => row.episodeId !== input.context.episode).map(row => ({episodeId: row.episodeId, episodeChoices: row.episodeChoices}));
  const templating = assessTemplating({signature, priorSignatures: [...priorSignatures, ...priorChoiceSignatures], policy, freshnessPolicy, episodeId: input.context.episode});
  let policySnapshotState;
  try { policySnapshotState = JSON.parse(fs.readFileSync(path.join(input.context.root, "build/runtime/maintenance/youtube_policy_snapshots.json"), "utf8")); }
  catch (error) {
    if (error.code !== "ENOENT") fail("PLATFORM_COMPLIANCE_MISSING", `YouTube policy source snapshots are unavailable: ${error.message}`);
    try { policySnapshotState = JSON.parse(fs.readFileSync(path.join(input.context.root, "build/config/youtube_policy_snapshots.json"), "utf8")); }
    catch (fallbackError) { fail("PLATFORM_COMPLIANCE_MISSING", `YouTube policy snapshot baseline is unavailable: ${fallbackError.message}`); }
  }
  if (policySnapshotState?.schemaVersion !== 1 || !Array.isArray(policySnapshotState.sources)) fail("PLATFORM_COMPLIANCE_MISSING", "YouTube policy source snapshot state is malformed");
  const policySourceSnapshots = policySnapshotState.sources.map(row => ({url: row.url, snapshotDate: row.snapshotDate || null, sha256: row.sha256 || null, status: row.status || null}));
  let policySources;
  try { policySources = JSON.parse(fs.readFileSync(path.join(input.context.root, "build/config/platform_compliance_policy.json"), "utf8")).sources; }
  catch (error) { fail("PLATFORM_COMPLIANCE_MISSING", `YouTube policy source definitions are unavailable: ${error.message}`); }
  if (!Array.isArray(policySources) || !policySources.length) fail("PLATFORM_COMPLIANCE_MISSING", "YouTube policy source definitions are malformed");
  const clipRecords = packageInput.clipUseRecords || [], audioCredits = packageInput.audioCredits || [], dataCredits = packageInput.dataCredits || [];
  const creditsDocumentText = buildCreditsDocument({episode: input.context.episode, records: clipRecords}).markdown;
  const audioPlan = packageInput.audioPlan || {};
  const audioCopyrightAssets = ["tracks", "cues"].flatMap(key => Array.isArray(audioPlan[key]) ? audioPlan[key] : [])
    .concat(["music", "sfx", "ambience"].flatMap(key => Array.isArray(audioPlan[key]?.cues) ? audioPlan[key].cues : []));
  const readinessReport = buildMonetizationReadinessReport({segments, runtimeMs: packageInput.alignment?.audio?.durationMs, originality, templating, synthetic, packaging, policy,
    alignment: packageInput.alignment, titleVariants: packageInput.metadataDraft.titleVariants || [], thumbnailTexts,
    metadataDescription: deterministicMetadata.description, pinnedCommentDraft: deterministicMetadata.sourceCredits?.pinnedCommentDraft || "",
    advertiserFriendlyReview: packageInput.advertiserFriendlyReview || input.watchthrough?.review?.advertiserFriendlyReview || null,
    copyrightAssets: [...clipRecords, ...audioCopyrightAssets, ...audioCredits, ...dataCredits], clipUseRecords: clipRecords, audioCredits, dataCredits,
    creditsDocumentText, policySourceSnapshots, policySources, finalSha256: input.assembly?.finalHash,
    angleStatement: episodeChoices?.angleStatement || null, differentiationNote: episodeChoices?.differentiationNote || null, episodeChoices, freshnessGate,
    provenance: packageInput.manifestBindings || []});
  const platformComplianceReceipt = complianceReceipt({episodeId: input.context.episode, runId: input.context.runId, policyHash, policy, originality, templating, synthetic, packaging,
    readinessReport, policySourceSnapshots, checks});
  if (platformComplianceReceipt.status !== "PASS") {
    const failingRules = [...new Set(platformComplianceReceipt.checks.filter(row => row.status === "FAIL").map(row => row.rule))];
    fail("PLATFORM_COMPLIANCE_VIOLATION", `P12 platform compliance failed: ${failingRules.join(", ") || "unknown rule"}`);
  }
  const creditsDocuments = writeCreditsDocuments({root: input.context.root, episode: input.context.episode, records: packageInput.clipUseRecords});
  const collect = input.context.services.p12.collectStandardsInputs;
  if (typeof collect !== "function") fail("MISSING_FIELD", "P12 standards input collector is unavailable");
  const raw = await collect({context: input.context, packageInput});
  const standardsInputs = bindP12StandardsBeatIds(raw, packageInput.scriptPackage, packageInput.alignment, packageInput.chapterIndex);
  standardsInputs.storyboard = {durationSec: packageInput.finalDurationSec, beats: standardsInputs.beatsDoc.beats};
  if (input.watchthrough?.pass?.finalSha256 !== input.assembly?.finalHash || input.watchthrough?.review?.finalSha256 !== input.assembly?.finalHash) fail("MISSING_FIELD", "P12 standards audit requires the authenticated current-final beat watch-through");
  standardsInputs.reviewPass = input.watchthrough.review;
  standardsInputs.inputHashes = {...(standardsInputs.inputHashes || {}), final: input.assembly.finalHash,
    ...Object.fromEntries((packageInput.manifestBindings || []).map(row => [row.path, row.sha256]))};
  const standards = auditEpisodeStandards(standardsInputs);
  if (standards.status !== "PASS" || standards.episode !== input.context?.episode || standards.inputHashes?.final !== input.assembly?.finalHash) fail("QA_BLOCK", `P12 channel standards rejected current/unbound semantic evidence: ${(standards.errors || []).join("; ")}`);
  const standardsRelative = `videos/${input.context.episode}/standards_audit.json`;
  atomicJson(input.context.root, standardsRelative, standards);
  const standardsArtifact = {role:"standards",path:standardsRelative,sha256:sha256File(safeProjectFile(input.context.root,standardsRelative,"P12 standards audit"))};
  const result = await produce({...input, deterministicMetadata, creditsDocuments, standardsArtifact, platformComplianceReceipt, episodeSignature: signature});
  if (!result || !Array.isArray(result.artifacts)) fail("SCHEMA_MISMATCH", "qualified P12 delivery artifact producer returned an invalid package");
  for (const key of ["schemaVersion", "episode", "finalSha256", "language", "locale", "titleVariants", "description", "status", "tags", "hashtags", "chapters", "packagingPatterns", "thumbnailVariants", "captionDelivery"]) {
    if (JSON.stringify(result.youtubeMetadata?.[key]) !== JSON.stringify(deterministicMetadata[key])) fail("STALE_CHECKPOINT", `P12 metadata artifact does not preserve the deterministic ${key} derived from the qualified draft`);
  }
  const required = ["metadata", "chapters", "thumbnails", "standards", "captionsSrt", "captionsVtt", "endScreen", "cards", "youtubeMetadata", "platformComplianceReceipt", "rightsJson", "rightsMarkdown", "creditsMarkdown", "creditsDocx", "pinnedCommentDraft", "finalWatchthrough", "finalWatchthroughReview", "uploadMaster"];
  const roles = result.artifacts.map(row => row?.role);
  if (roles.length !== required.length || new Set(roles).size !== roles.length || required.some(role => !roles.includes(role))) fail("MISSING_FIELD", "P12 package producer must return exactly the current eighteen delivery roles");
  for (const [role, file] of [["creditsMarkdown", creditsDocuments.markdown], ["creditsDocx", creditsDocuments.docx]]) {
    const artifact = result.artifacts.find(row => row.role === role), relative = path.relative(input.context.root, file).replaceAll("\\", "/");
    if (artifact.path !== relative || artifact.sha256 !== sha256File(file)) fail("STALE_CHECKPOINT", `P12 ${role} does not bind the current checked source-credit document`);
  }
  const returnedStandards = result.artifacts.find(row => row.role === "standards"), standardsFile = safeProjectFile(input.context.root, returnedStandards.path, "standards audit artifact");
  if (returnedStandards.path!==standardsArtifact.path || returnedStandards.sha256!==standardsArtifact.sha256 || !fs.existsSync(standardsFile) || sha256File(standardsFile) !== standardsArtifact.sha256 || JSON.stringify(JSON.parse(fs.readFileSync(standardsFile, "utf8"))) !== JSON.stringify(standards)) fail("STALE_CHECKPOINT", "P12 standards artifact is not the unchanged current audit result");
  if (standardsArtifact.path!==result.artifacts.find(row=>row.role==="standards")?.path||standardsArtifact.sha256!==result.artifacts.find(row=>row.role==="standards")?.sha256||sha256File(safeProjectFile(input.context.root,standardsRelative,"P12 standards audit"))!==standardsArtifact.sha256) fail("STALE_CHECKPOINT", "P12 standards artifact changed after producer return");
  const activeRun=input.context.runId,stageRun=input.context.stageRunId;
  if(result.metadata?.status!=="PASS"||result.metadata?.episode!==input.context.episode||result.metadata?.pipelineRunId!==activeRun||result.metadata?.runId!==stageRun||result.metadata?.stageRunId!==stageRun||result.metadata?.finalSha256!==input.assembly?.finalHash) fail("STALE_CHECKPOINT", "P12 delivery result metadata is stale or not bound to the current stage and final");
  if (freshnessProfile && episodeChoices && freshnessGate && freshnessPolicy) {
    const dossier = {schemaVersion: "FreshnessAppealDossierV1", channelId, episodeId: input.context.episode, runId: input.context.runId,
      finalSha256: input.assembly.finalHash, angleStatement: episodeChoices.angleStatement, differentiationNote: episodeChoices.differentiationNote,
      episodeChoices, episodeChoicesSignature: episodeChoicesSignature(episodeChoices), freshnessGate, originality: originality.metrics,
      disclosure: {containsSyntheticMedia: synthetic.containsSyntheticMedia, reasons: synthetic.reasons, requiredDescriptionLines: synthetic.descriptionLines},
      provenance: [...(packageInput.manifestBindings || []), ...(packageInput.profileBinding ? [packageInput.profileBinding] : [])],
      policySourceSnapshots, createdAt: new Date().toISOString()};
    atomicJson(input.context.root, `videos/${input.context.episode}/appeal_dossier.json`, dossier);
    const ledger = appendFreshnessLedgerRow({root: input.context.root, channelSlug: channelId, channelId, episodeId: input.context.episode,
      deliveredAt: new Date().toISOString(), finalSha256: input.assembly.finalHash, episodeChoices, policy: freshnessPolicy});
    result.freshnessLedger = {path: ledger.path, rowHash: ledger.row.rowHash, appended: ledger.appended};
    result.appealDossier = {path: `videos/${input.context.episode}/appeal_dossier.json`, sha256: sha256File(safeProjectFile(input.context.root, `videos/${input.context.episode}/appeal_dossier.json`, "P12 appeal dossier"))};
  }
  return result;
}

function bindP12StandardsBeatIds(input, scriptPackage, alignment, chapterIndex) {
  const beats = scriptPackage?.beats || [], authoringBeats = input?.beatsDoc?.beats || [], chapters = scriptPackage?.chapters || [], indexIds = new Set((chapterIndex?.chapters || []).map(row => row.chapterId));
  const expectedIds = beats.map(row => row.beatId);
  if (!expectedIds.length || expectedIds.some(id => !id) || new Set(expectedIds).size !== expectedIds.length || authoringBeats.length !== expectedIds.length) fail("MISSING_FIELD", "P12 standards beat projection has missing or ambiguous retained authoring records");
  const chapterByBeat = new Map();
  for (const chapter of chapters) for (const beatId of chapter.beatIds || []) {
    if (chapterByBeat.has(beatId)) fail("SCHEMA_MISMATCH", `P12 standards beat ${beatId} maps to multiple retained chapters`);
    chapterByBeat.set(beatId, chapter.chapterId);
  }
  const byId = new Map(authoringBeats.map(row => [row?.id || row?.beatId, row]));
  if (byId.size !== authoringBeats.length || expectedIds.some(id => !byId.has(id)) || authoringBeats.some(row => !expectedIds.includes(row?.id || row?.beatId))) fail("MISSING_FIELD", "P12 standards contain an unbound semantic beat ID");
  let cursor = 0;
  const projection = beats.map(beat => {
    const chapterId = chapterByBeat.get(beat.beatId), chapter = chapterIndex?.chapters?.find(row => row.chapterId === chapterId);
    if (!chapterId || !indexIds.has(chapterId) || !chapter) fail("MISSING_FIELD", `P12 standards beat ${beat.beatId} has no unique P10 chapter join`);
    const timing = beatWindow(beat, alignment?.words || [], cursor); cursor = timing.end + 1;
    return {...byId.get(beat.beatId), id: beat.beatId, beatId: beat.beatId, narration: beat.narration, chapterId,
      timelineStartSec: timing.startMs / 1000, durationSec: (timing.endMs - timing.startMs) / 1000};
  });
  return {...input, beatsDoc: {...input.beatsDoc, beats: projection}};
}

/** Require a fresh sample-level observer over the exact current assembled MP4. */
export async function prepareP12FinalWatchthrough({context, assembly, scriptPackage, alignment, allocation, chapterIndex, reviewer} = {}) {
  const finalPath = safeProjectFile(context.root, assembly?.finalPath, "P12 final watch-through source");
  if (!fs.existsSync(finalPath)) fail("MISSING_FIELD", "P12 final watch-through source is missing");
  const before = sha256File(finalPath);
  if (before !== assembly.finalHash) fail("STALE_CHECKPOINT", "P12 final changed before watch-through sampling");
  const callback = context.services?.p12?.runFinalWatchthroughReview;
  if (typeof callback !== "function" || typeof reviewer !== "function") fail("MISSING_FIELD", "P12 qualified sample-level actual-media observer is unavailable");
  const beats = scriptPackage?.beats || [], words = alignment?.words || [], chapterRows = chapterIndex?.chapters || [];
  const beatIds = beats.map(row => row.beatId), chapterForBeat = new Map();
  for (const chapter of scriptPackage?.chapters || []) for (const beatId of chapter.beatIds || []) { if (chapterForBeat.has(beatId)) fail("SCHEMA_MISMATCH", `P12 beat ${beatId} maps to multiple P01 chapters`); chapterForBeat.set(beatId, chapter.chapterId); }
  if (!beatIds.length || beatIds.some(id => !id) || new Set(beatIds).size !== beatIds.length || !chapterRows.length || !words.length ||
      beats.some(row => !chapterForBeat.has(row.beatId) || !chapterRows.some(chapter => chapter.chapterId === chapterForBeat.get(row.beatId)))) fail("MISSING_FIELD", "P12 watch-through semantic sheet does not bind exact P01, P02, and P10 identities");
  const sourceHashes = {};
  for (const [stageId, role] of [["P01", "script-package"], ["P02", "narration-alignment"], ["P08", "allocation"], ["P10", "chapter-input"]]) {
    const binding = outputManifestHash(context, stageId, role); sourceHashes[binding.path] = binding.sha256;
  }
  const finalRelative = `videos/${context.episode}/${context.episode}_FINAL.mp4`, sampleRootRelative = `videos/${context.episode}/_final_watchthrough`,
    sampleRoot = safeProjectFile(context.root, sampleRootRelative, "P12 sampled-media folder"), binaries = resolveHyperframesBinaries();
  fs.mkdirSync(sampleRoot, {recursive: true});
  const allocationByBeat = new Map(); for (const row of [...(allocation?.beats || [])].sort((a, b) => a.wordStartMs - b.wordStartMs)) { if (!allocationByBeat.has(row.beatId)) allocationByBeat.set(row.beatId, []); allocationByBeat.get(row.beatId).push(row); }
  const samples = [], frames = [], packets = [], reviewInputHashes = {}; let cursor = 0;
  for (let index = 0; index < beats.length; index += 1) {
    const beat = beats[index], joined = beatWindow(beat, words, cursor); cursor = joined.end + 1;
    if (!Number.isInteger(joined.startMs) || !Number.isInteger(joined.endMs) || joined.endMs <= joined.startMs) fail("SCHEMA_MISMATCH", `P12 beat ${beat.beatId} has invalid P02 timing`);
    const window = [joined.startMs / 1000, joined.endMs / 1000], span = window[1] - window[0], times = [...new Set([0.2, 0.5, 0.8].map(offset => Number((window[0] + span * offset).toFixed(3))))];
    const sampleFrames = [], framePaths = times.map((_, frameIndex) => `${sampleRootRelative}/sample-${String(index + 1).padStart(4, "0")}-${frameIndex + 1}.jpg`);
    const audioRelative = `${sampleRootRelative}/sample-${String(index + 1).padStart(4, "0")}.wav`, audioFile = safeProjectFile(context.root, audioRelative, "P12 sampled narration");
    const injected = context.services?.p12?.extractFinalWatchthroughSamples;
    if (typeof injected === "function") {
      const supplied = await injected({context, beat, window, times, finalFile: finalPath, framePaths, audioPath: audioRelative});
      if (supplied?.audioPath !== audioRelative || JSON.stringify(supplied?.framePaths || []) !== JSON.stringify(framePaths)) fail("SCHEMA_MISMATCH", `P12 sample adapter returned a different media census for ${beat.beatId}`);
    }
    for (let frameIndex = 0; frameIndex < times.length; frameIndex += 1) {
      const relative = framePaths[frameIndex], output = safeProjectFile(context.root, relative, "P12 sampled frame");
      if (typeof injected !== "function") runMediaCommand(binaries.ffmpegPath, ["-hide_banner", "-loglevel", "error", "-y", "-ss", times[frameIndex].toFixed(3), "-i", finalPath, "-frames:v", "1", "-q:v", "2", output], "P12 final frame extraction");
      if (!fs.existsSync(output) || !fs.statSync(output).size) fail("RENDER_FAILURE", `P12 frame extraction produced no bytes for ${beat.beatId}`);
      const frame = {path: relative, sha256: sha256File(output), timestampSeconds: times[frameIndex]}; sampleFrames.push(frame); frames.push(frame);
    }
    if (typeof injected !== "function") {
      runMediaCommand(binaries.ffmpegPath, ["-hide_banner", "-loglevel", "error", "-y", "-ss", window[0].toFixed(3), "-i", finalPath, "-t", span.toFixed(3), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", audioFile], "P12 narration sample extraction");
    }
    if (!fs.existsSync(audioFile) || !fs.lstatSync(audioFile).isFile() || !fs.statSync(audioFile).size) fail("RENDER_FAILURE", `P12 audio extraction produced no bytes for ${beat.beatId}`);
    const audio = {path: audioRelative, sha256: sha256File(audioFile), mediaType: "audio/wav"};
    const allocationRows = allocationByBeat.get(beat.beatId) || [];
    const semantic = {beat: beat.beatId, scriptBeatId: beat.beatId, chapterId: chapterForBeat.get(beat.beatId), narration: beat.narration, window,
      intent: {visual_intent: allocationRows.map(row => row.rationale || "").join(" | "), treatmentId: allocationRows.map(row => row.treatmentId || "").join(","), sourceCandidateId: allocationRows.map(row => row.candidateId || "").join(","),
        advertiserFriendlyCategories: ADVERTISER_FRIENDLY_CATEGORIES, advertiserFriendlyBeatMap: [{beatId: beat.beatId, startMs: joined.startMs, endMs: joined.endMs}]}, frames: sampleFrames, audio};
    reviewInputHashes[beat.beatId] = digest(JSON.stringify({frames: sampleFrames.map(row => row.sha256), audio: audio.sha256}));
    samples.push(semantic); packets.push({sampleId: beat.beatId, frames: sampleFrames.map(row => ({path: row.path, sha256: row.sha256, mediaType: "image/jpeg"})), audio});
  }
  const wholeVideoSampleCount = samples.length;
  const runtimeMs = Number(alignment?.audio?.durationMs ?? Math.max(...words.map(word => Number(word.endMs)).filter(Number.isFinite)));
  let openingWindow;
  try { openingWindow = advertiserFriendlyOpeningSampleTimes(runtimeMs); }
  catch (error) { fail("MISSING_FIELD", error.message); }
  const openingBeatMap = samples.map(sample => ({beatId: sample.beat, startMs: Math.round(sample.window[0] * 1000), endMs: Math.round(sample.window[1] * 1000)}));
  const openingNarration = words.filter(word => Number(word.startMs) < openingWindow.endMs && Number(word.endMs) > 0)
    .map(word => String(word.text ?? word.word ?? word.token ?? "").trim()).filter(Boolean).join(" ");
  if (!openingNarration || !openingBeatMap.length) fail("MISSING_FIELD", "P12 advertiser-friendly opening review lacks retained narration or beat timing");
  const openingBeatId = "__ADVERTISER_FRIENDLY_OPENING__";
  if (beatIds.includes(openingBeatId)) fail("SCHEMA_MISMATCH", "P12 advertiser-friendly opening sample ID collides with a retained beat");
  const openingTimes = openingWindow.times, openingFrames = [], openingFramePaths = openingTimes.map((_, index) => `${sampleRootRelative}/opening-${String(index + 1).padStart(3, "0")}.jpg`);
  const openingAudioRelative = `${sampleRootRelative}/opening.wav`, openingAudioFile = safeProjectFile(context.root, openingAudioRelative, "P12 advertiser-friendly opening audio");
  const injected = context.services?.p12?.extractFinalWatchthroughSamples;
  if (typeof injected === "function") {
    const supplied = await injected({context, beat: {beatId: openingBeatId, narration: openingNarration}, window: [0, openingWindow.endMs / 1000], times: openingTimes,
      finalFile: finalPath, framePaths: openingFramePaths, audioPath: openingAudioRelative});
    if (supplied?.audioPath !== openingAudioRelative || JSON.stringify(supplied?.framePaths || []) !== JSON.stringify(openingFramePaths)) fail("SCHEMA_MISMATCH", "P12 opening-review sample adapter returned a different media census");
  }
  for (let index = 0; index < openingTimes.length; index += 1) {
    const relative = openingFramePaths[index], output = safeProjectFile(context.root, relative, "P12 advertiser-friendly opening frame");
    if (typeof injected !== "function") runMediaCommand(binaries.ffmpegPath, ["-hide_banner", "-loglevel", "error", "-y", "-ss", openingTimes[index].toFixed(3), "-i", finalPath, "-frames:v", "1", "-q:v", "2", output], "P12 advertiser-friendly opening frame extraction");
    if (!fs.existsSync(output) || !fs.statSync(output).size) fail("RENDER_FAILURE", `P12 opening frame extraction produced no bytes at ${openingTimes[index]} seconds`);
    const frame = {path: relative, sha256: sha256File(output), timestampSeconds: openingTimes[index]}; openingFrames.push(frame); frames.push(frame);
  }
  if (typeof injected !== "function") runMediaCommand(binaries.ffmpegPath, ["-hide_banner", "-loglevel", "error", "-y", "-ss", "0", "-i", finalPath, "-t", (openingWindow.endMs / 1000).toFixed(3), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", openingAudioFile], "P12 advertiser-friendly opening audio extraction");
  if (!fs.existsSync(openingAudioFile) || !fs.lstatSync(openingAudioFile).isFile() || !fs.statSync(openingAudioFile).size) fail("RENDER_FAILURE", "P12 advertiser-friendly opening audio extraction produced no bytes");
  const openingAudio = {path: openingAudioRelative, sha256: sha256File(openingAudioFile), mediaType: "audio/wav"};
  const openingSample = {beat: openingBeatId, scriptBeatId: beats[0].beatId, chapterId: chapterForBeat.get(beats[0].beatId), narration: openingNarration,
    window: [0, openingWindow.endMs / 1000], intent: {visual_intent: advertiserFriendlyReviewPrompt({endMs: openingWindow.endMs, beatMap: openingBeatMap}),
      advertiserFriendlyCategories: ADVERTISER_FRIENDLY_CATEGORIES, advertiserFriendlyBeatMap: openingBeatMap}, frames: openingFrames, audio: openingAudio, scan: "contiguous-opening-1fps"};
  reviewInputHashes[openingBeatId] = digest(JSON.stringify({frames: openingFrames.map(row => row.sha256), audio: openingAudio.sha256}));
  samples.push(openingSample); packets.push({sampleId: openingBeatId, frames: openingFrames.map(row => ({path: row.path, sha256: row.sha256, mediaType: "image/jpeg"})), audio: openingAudio});
  const sheet = {schemaVersion: 1, episode: context.episode, generatedAt: new Date().toISOString(), producerRunId: context.stageRunId, final: finalRelative, finalSha256: before,
    sourceHashes, samples};
  const sheetRelative = finalWatchthroughSheetPath(context.episode); atomicJson(context.root, sheetRelative, sheet);
  const observed = await callback({context, sheet, packets, exactMediaHashes: [...frames.map(row => row.sha256), ...samples.map(row => row.audio.sha256)], reviewer,
    advertiserFriendlyReviewPrompt: openingSample.intent.visual_intent, advertiserFriendlyOpening: {sampleId: openingBeatId, startMs: 0, endMs: openingWindow.endMs,
      frameTimestampsSeconds: openingTimes, openingFrameHashes: openingFrames.map(row => row.sha256), openingAudioSha256: openingAudio.sha256,
      wholeVideoSampleCount, beatIds}});
  if (sha256File(finalPath) !== before || observed?.finalSha256 !== before || observed?.reviewSheetSha256 !== sha256File(safeProjectFile(context.root, sheetRelative, "P12 watch-through sheet"))) fail("STALE_CHECKPOINT", "P12 final or watch-through sheet changed during observer review");
  const review = observed.review, verdicts = review?.verdicts || [], sampleIds = samples.map(row => row.beat), verdictIds = verdicts.map(row => row.beat);
  if (!review || review.reviewerRunId === context.stageRunId || review.reviewerRunId === sheet.producerRunId || verdicts.length !== samples.length ||
      JSON.stringify([...verdictIds].sort()) !== JSON.stringify([...sampleIds].sort()) ||
      JSON.stringify((observed.observedMediaHashes || []).map(value => String(value).replace(/^sha256:/, "")).sort()) !== JSON.stringify([...frames.map(row => row.sha256), ...samples.map(row => row.audio.sha256)].sort()) ||
      verdicts.some(row => !["PASS", "FAIL"].includes(row.verdict) || typeof row.narrationVisualMatch !== "boolean" || typeof row.textOverflow !== "boolean" || String(row.note || "").trim().length < 40 || String(row.observedNarration || "").trim().length < 8 || !row.authoredBy?.model || row.reviewInputSha256 !== reviewInputHashes[row.beat] || !/^[a-f0-9]{64}$/i.test(String(row.reviewInputSha256 || ""))) ||
      JSON.stringify(review.inputHashes || {}) !== JSON.stringify(reviewInputHashes)) fail("QA_BLOCK", "P12 actual-media watch-through review lacks complete authenticated sample observations");
  const advertiserFriendlyReview = observed.advertiserFriendlyReview || review.advertiserFriendlyReview;
  if (!advertiserFriendlyReview) fail("MISSING_FIELD", "P12 independent watch-through reviewer did not return the required structured advertiser-friendly review");
  const advertiserValidation = validateAdvertiserFriendlyReview(advertiserFriendlyReview, {finalSha256: before, runtimeMs, producerRunId: sheet.producerRunId,
    reviewerRunId: review.reviewerRunId, openingFrames, openingAudioSha256: openingAudio.sha256, wholeVideoSampleCount, beatIds});
  if (!advertiserValidation.ok) {
    if (advertiserValidation.defect) throw Object.assign(new Error(`P12 advertiser-friendly review found a timestamped opening/sampled policy issue: ${advertiserValidation.defect.problem}`),
      {code: "QA_BLOCK", errorClass: "QA_BLOCK", action: "BLOCK_RUN", defect: advertiserValidation.defect, advertiserFriendlyFindings: advertiserValidation.findings});
    fail("QA_BLOCK", `P12 advertiser-friendly review is invalid: ${advertiserValidation.errors.join("; ")}`);
  }
  review.advertiserFriendlyReview = advertiserFriendlyReview;
  review.finalSha256 = before; review.episode = context.episode; review.schemaVersion = 1; review.reviewSheetSha256 = observed.reviewSheetSha256; review.sourceHashes = sourceHashes; review.inputHashes = reviewInputHashes;
  atomicJson(context.root, FINAL_WATCHTHROUGH_REVIEW, review);
  const validation = validateFinalWatchthroughReview({episode: context.episode, sheet, review, reviewerRunId: review.reviewerRunId, expectedSheetSha256: observed.reviewSheetSha256, sourceHashes});
  if (!validation.ok) fail("QA_BLOCK", `P12 final watch-through failed: ${validation.errors.join("; ")}`);
  const reviewSha = sha256File(safeProjectFile(context.root, FINAL_WATCHTHROUGH_REVIEW, "P12 watch-through review"));
  const pass = {schemaVersion: 1, episode: context.episode, status: "PASS", verifiedAt: new Date().toISOString(), final: finalRelative, runId: context.runId, pipelineRunId: context.runId,
    stageRunId: context.stageRunId, finalSha256: before, producerRunId: validation.producerRunId, reviewerRunId: validation.reviewerRunId,
    reviewSheet: {path: sheetRelative, sha256: observed.reviewSheetSha256}, review: {path: FINAL_WATCHTHROUGH_REVIEW, sha256: reviewSha}, sampleCount: validation.sampleCount, sourceHashes};
  atomicJson(context.root, FINAL_WATCHTHROUGH_PASS, pass);
  return {sheet, review, pass};
}
