import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {verifyDelivery} from "../p12_delivery.mjs";
import {DELIVERY_FILES, atomicJson, binding, readJson} from "./delivery_integrity.mjs";
import {auditFinalMedia} from "../audit_final_media.mjs";
import {finalizeEpisode, writeRetentionReceipt} from "../p13_finalize.mjs";
import {purgeEpisodeMedia, purgeP13RunMedia, purgeTransientEpisodeMedia, readEpisodeMediaPurgeReceipt, validateEpisodeMediaPurgeReceipt} from "./episode_media_retention.mjs";
import {validateClose} from "./delivery_integrity.mjs";
import {validate as validateSchema} from "./schema_check.mjs";
import {autoRevokeOnBuildCompletion, assertNoActiveBuildDelegation} from "./build_delegation.mjs";
import {createPRouteClients} from "./p_route_clients.mjs";
import {loadDeliveryProfile} from "./delivery_profiles.mjs";
import {renameWithRetry} from "./files.mjs";
import {validateRenderGraph} from "./render_graph.mjs";
import {CRITIC_DEFECT_CONTRACT, validateCriticDefect} from "./p12_critic_defect.mjs";
import {inspectProfileProbe} from "./delivery_profiles.mjs";
import {finalWatchthroughSheetPath, safeProjectFile} from "./final_watchthrough.mjs";
import {producePDeliveryPackage} from "./p_delivery_packaging.mjs";
import {parsePModelJson} from "./p_model_json.mjs";
import {validateLunaReceipt} from "./p_luna_routes.mjs";
import {validatePActualMediaReviewRecord,mergePChapterReviews,readPChapterReviewParts,createPFinalWatchthroughReviewTransport,inspectPFinalWatchthroughCapability} from "./p_actual_media_review.mjs";
import {collectP12DeliveryPackageInputs, writeP12DeliveryPackageArtifacts, prepareP12FinalWatchthrough} from "./p12_delivery_supplier.mjs";
import {readPArtifact} from "./p_stage_runtime.mjs";
import {recordChannelMemoryAtP13} from "./channel_media_memory.mjs";
import {appendEpisodeSignature} from "./episode_signatures.mjs";
import {fingerprintSelectedAssets} from "./p_visual_integrity.mjs";
import {validatePChapterInputIndex, readPChapterInputs} from "./p_chapter_inputs.mjs";
import {draftP12YouTubeMetadata, writeQualifiedP12DeliveryArtifacts, collectP12StandardsInputs, produceP12Thumbnails} from "./p12_delivery_writer.mjs";
import {buildCommunityPost, buildStudioSheet, resolvePackageArtifacts} from "./studio_upload_sheet.mjs";
import {buildEpisodeReport} from "./episode_close_report.mjs";
import {buildP12RenderedReviewReceipt,evaluateRenderOracle,measureRenderOracle,p12RenderedReviewWindows,resolveStaticSpanEvidence} from "./render_oracle.mjs";
import {appendReuseLedgerRow,readReuseLedger,summarizeReuseLedger,reuseComponentDigests,reuseIdentitySha256} from "./reuse_ledger.mjs";
import {reuseValueHash} from "./reuse_identity.mjs";
import {assessRenderGraphVisualMix,requireVisualMixTargets} from "./media_role_policy.mjs";
import {loadChannelTargetLock} from "./p00_context.mjs";
import {loadTreatmentRegistry} from "./treatment_registry.mjs";

const hashPattern = /^[a-f0-9]{64}$/i;
// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — P12 delivers snapshot --review sheets with the measured chapter-window receipt.
const schema = name => JSON.parse(fs.readFileSync(new URL(`../../schemas/${name}.schema.json`, import.meta.url), "utf8"));
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
export function acceptsP12ConcatCache({cached,concatKey,finalPath,root}){
  return cached?.schemaVersion===1&&cached.inputHash===concatKey&&cached.finalPath===finalPath&&hashPattern.test(cached.finalHash||"")&&fs.existsSync(safeFile(root,finalPath))&&projectSha(root,finalPath)===cached.finalHash&&cached.oracle?.ok===true&&cached.oracle.subjectSha256===cached.finalHash&&cached.attestation?.outputSha256===cached.finalHash;
}
const fileHash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const require = createRequire(import.meta.url);
const ffmpegBinary = () => { try { const value=require("ffmpeg-static");const file=typeof value==="string"?value:value?.path;return file&&fs.existsSync(file)?file:"ffmpeg";}catch{return "ffmpeg";} };
const safeFile = (root, relative) => {
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || path.win32.isAbsolute(relative) || relative.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..")) throw new Error("unsafe P delivery path");
  const base = path.resolve(root), target = path.resolve(base, relative);
  if (!target.startsWith(`${base}${path.sep}`)) throw new Error("P delivery path escapes project root");
  return target;
};
const assertSchema = (value, name) => {
  const errors = validateSchema(value, schema(name));
  if (errors.length) throw new Error(`${name} rejected: ${errors.join("; ")}`);
};
const writeJson = (root, relative, value) => atomicJson(root, relative, value);
const readBound = (root, value, label) => {
  if (!value || typeof value.path !== "string" || !hashPattern.test(value.sha256 || "")) throw new Error(`${label} binding is malformed`);
  const file = safeFile(root, value.path);
  if (!fs.existsSync(file) || fileHash(file) !== value.sha256) throw new Error(`${label} binding is stale`);
  return file;
};
const output = (role, relativePath, payload, payloadSchema) => ({role, relativePath, payload, schema: payloadSchema});

function normalizeFindingIdentity(value){
  if(Array.isArray(value))return value.map(normalizeFindingIdentity);
  if(!value||typeof value!=="object")return value;
  return Object.fromEntries(Object.keys(value).sort().filter(key=>!/[\/]?(?:timestamp|reviewer|producer|request|response|session|identity|trace|duration|usage)/i.test(key)).map(key=>[key,normalizeFindingIdentity(value[key])]));
}

/** Content identity for a review/audit result; finding order is intentionally retained. */
export function buildQaReuseIdentity({scope,mediaManifest,policy,rubric,route,reviewerIdentity,producerIdentity,findings=[]}={}){
  if(!scope||!Array.isArray(mediaManifest?.items)||!mediaManifest.items.length||!reviewerIdentity||!producerIdentity)throw new TypeError("QA reuse identity requires scope, artifacts, route identities, and producer/reviewer identities");
  if((reviewerIdentity.sessionId&&reviewerIdentity.sessionId===producerIdentity.sessionId)||(reviewerIdentity.requestId&&reviewerIdentity.requestId===producerIdentity.requestId))throw new TypeError("QA reuse identity requires distinct producer and reviewer identities");
  const artifacts=mediaManifest.items.map(item=>({itemId:item.itemId,sha256:String(item.sha256||"").replace(/^sha256:/,""),kind:item.kind||item.type||null})).sort((a,b)=>a.itemId.localeCompare(b.itemId));
  if(artifacts.some(item=>!item.itemId||!hashPattern.test(item.sha256)))throw new TypeError("QA reuse identity requires current artifact hashes");
  const components={scope,artifacts,policyHash:reuseValueHash(policy??{}),rubricHash:reuseValueHash(rubric??{}),route:route?{provider:route.provider,model:route.model,transport:route.transport||null}:null,reviewerRoute:{provider:reviewerIdentity.provider,model:reviewerIdentity.model},producerRoute:{provider:producerIdentity.provider,model:producerIdentity.model},findings:normalizeFindingIdentity(findings)};
  const componentDigests=reuseComponentDigests(components);
  return {components,componentDigests,identitySha256:reuseIdentitySha256(componentDigests)};
}

function qaRequestIdentity({scope,mediaManifest,policy,rubric,route,reviewerIdentity,producerIdentity,episode,runId}){
  // Requests bind exact media bytes and frozen review configuration. Session,
  // account, run, and attempt identities remain in the cached provenance.
  const media=mediaManifest.items.map(item=>({itemId:item.itemId,kind:item.kind||item.type||null,sha256:item.sha256,frames:(item.framePackets||[]).map(row=>row.sha256),audio:(item.audioStems||[]).map(row=>row.sha256)}));
  const reviewerRoute=reviewerIdentity?{provider:reviewerIdentity.provider,model:reviewerIdentity.model,transport:reviewerIdentity.transport||null}:null;
  const components={scope,episode,media,policy,rubric:rubric||null,route:route?{provider:route.provider,model:route.model,transport:route.transport||null,reasoningEffort:route.reasoningEffort||null}:null,reviewerRoute,producerRoute:{provider:producerIdentity.provider,model:producerIdentity.model},implementationHash:fileHash(new URL(import.meta.url))};
  const componentDigests=reuseComponentDigests(components);
  return {componentDigests,identitySha256:reuseIdentitySha256(componentDigests)};
}

function readQaCache(file,requestIdentity){
  try{
    const doc=JSON.parse(fs.readFileSync(file,"utf8"));
    if(doc.schemaVersion!==2||doc.requestIdentitySha256!==requestIdentity.identitySha256||!doc.review||typeof doc.review!=="object"||doc.reviewHash!==reuseValueHash(doc.review))return null;
    return doc.review;
  }catch{return null;}
}

function writeQaCache(file,requestIdentity,review){
  const serialized=JSON.stringify({schemaVersion:2,requestIdentitySha256:requestIdentity.identitySha256,reviewHash:reuseValueHash(review),review},null,2)+"\n";
  if(/(?:\b(?:sk|ghp|gho|xox[baprs])-|bearer\s+)[a-z0-9._-]{12,}|(?:password|secret|token|api[-_ ]?key|authorization)\s*[:=]\s*\S+/i.test(serialized))throw Object.assign(new Error("P12 review cache contains secret-shaped content"),{code:"QA_BLOCK"});
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp,serialized,{flag:"wx"});
  renameWithRetry(temp,file,{removeSourceOnFailure:true});
}

function requireService(context, name, services) {
  const fn = services?.[name] || context?.services?.p12?.[name];
  if (typeof fn !== "function") throw new Error(`P12 service adapter is unavailable: ${name}`);
  return fn;
}

/** Validate a complete independent review for the exact requested media census. */
export async function adaptIndependentDeliveryQa({context, scope, mediaManifest, reviewer, producerIdentity,chapterUnit=false} = {}) {
  if (!context?.episode || !context?.runId || !context?.stageRunId || !scope || !Array.isArray(mediaManifest?.items) || !mediaManifest.items.length) throw new TypeError("P12 independent QA requires current stage identity and complete media manifest");
  if (typeof reviewer !== "function") reviewer = requireService(context, "review", context.services?.p12);
  const expectedIds = mediaManifest.items.map(item => item.itemId);
  if (expectedIds.some(value => typeof value !== "string" || !value) || new Set(expectedIds).size !== expectedIds.length) throw new Error("P12 QA media manifest has missing or duplicate item identities");
  for(const item of mediaManifest.items)for(const row of [item,...(item.framePackets||[]),...(item.audioStems||[])])if(row.path)readBound(context.root,{...row,sha256:String(row.sha256||"").replace(/^sha256:/,"")},"P12 current review media");
  if(scope==="P12_CHAPTERS"&&!context.policy?.actualMediaReview&&!chapterUnit){
    const parts=[];
    for(const item of mediaManifest.items){
      const review=await adaptIndependentDeliveryQa({context,scope,mediaManifest:{items:[item]},reviewer,producerIdentity,chapterUnit:true});
      const bytes=`${JSON.stringify(review,null,2)}\n`,sha256=hash(bytes),file=safeFile(context.root,`build/runtime/qa_reuse/reviews/${sha256}.json`);
      fs.mkdirSync(path.dirname(file),{recursive:true});
      if(fs.existsSync(file)){if(fileHash(file)!==sha256)throw Object.assign(new Error("immutable chapter review changed"),{code:"STALE_CHECKPOINT"});}else fs.writeFileSync(file,bytes,{flag:"wx"});
      parts.push({review,sha256});
    }
    const merged=mergePChapterReviews(parts);assertSchema(merged,"PIndependentReviewV1");
    const checked=validatePActualMediaReviewRecord({context,review:merged,scope,items:mediaManifest.items,producerIdentity});
    if(!checked.ok)throw Object.assign(new Error(checked.errors.join("; ")),{code:"QA_BLOCK"});
    return merged;
  }
  const expectedReviewer=reviewer.reviewerIdentity||context.services?.p12?.reviewerIdentity||null;
  const expectedRoute=reviewer.route||context.services?.p12?.reviewRoute||null;
  const requestIdentity=expectedReviewer&&expectedRoute||context.policy?.productionLunaTransport?qaRequestIdentity({scope,mediaManifest,policy:context.policy,rubric:context.policy?.qaRubric||context.policy?.rubric,route:expectedRoute,reviewerIdentity:expectedReviewer,producerIdentity,episode:context.episode,runId:context.runId}):null;
  const cacheFile=requestIdentity?path.join(context.root,"build/runtime/qa_reuse",`${requestIdentity.identitySha256}.json`):null;
  let review=cacheFile?readQaCache(cacheFile,requestIdentity):null;
  // A cached review from another run or producer must pass the current
  // provenance gate before reuse; content identity alone is insufficient.
  if(review&&(review.runId!==context.runId||review.producerIdentity?.sessionId!==producerIdentity?.sessionId||review.producerIdentity?.requestId!==producerIdentity?.requestId))review=null;
  const reused=!!review;
  if(!review)review=await reviewer({scope, mediaManifest, episodeId: context.episode, runId: context.runId, producerIdentity});
  assertSchema(review, "PIndependentReviewV1");
  const actualIds = review.findings.map(row => row.itemId);
  const observedHashes = mediaManifest.items.map(item => item.sha256.startsWith("sha256:") ? item.sha256 : `sha256:${item.sha256}`);
  if (review.episodeId !== context.episode || review.runId !== context.runId || review.scope !== scope || review.verdict !== "PASS" ||
      (review.producerIdentity?.sessionId!=null&&review.reviewerIdentity?.sessionId!=null&&review.producerIdentity?.sessionId===review.reviewerIdentity?.sessionId) || review.producerIdentity?.requestId === review.reviewerIdentity?.requestId ||
      (producerIdentity && (review.producerIdentity?.sessionId !== producerIdentity.sessionId || review.producerIdentity?.requestId !== producerIdentity.requestId)) ||
      JSON.stringify([...new Set(actualIds)].sort()) !== JSON.stringify([...expectedIds].sort()) || actualIds.length !== expectedIds.length ||
      JSON.stringify([...review.observedMediaHashes].sort()) !== JSON.stringify(observedHashes.sort())) {
    throw Object.assign(new Error(`P12 ${scope} independent QA did not pass complete current coverage`), {code: "QA_BLOCK"});
  }
  const branchCheck=validatePActualMediaReviewRecord({context,review,scope,items:mediaManifest.items,producerIdentity:producerIdentity||review.producerIdentity});
  if(!branchCheck.ok)throw Object.assign(new Error(`P12 ${scope} review evidence is invalid: ${branchCheck.errors.join("; ")}`),{code:"QA_BLOCK"});
  const identity=buildQaReuseIdentity({scope,mediaManifest,policy:context.policy,rubric:context.policy?.qaRubric||context.policy?.rubric,route:review.route,reviewerIdentity:review.reviewerIdentity,producerIdentity:review.producerIdentity,findings:review.findings});
  if(cacheFile&&!reused)writeQaCache(cacheFile,requestIdentity,review);
  const ledgerPath=path.join(context.root,"build/runtime/qa_reuse.jsonl");
  appendReuseLedgerRow({ledgerPath,row:{step:"qa-review",unitId:`${scope.toLowerCase()}-${identity.identitySha256.slice(0,16)}`,identitySha256:identity.identitySha256,outcome:reused?"hit":"ran",missReason:null,componentDigests:identity.componentDigests}});
  const summary=summarizeReuseLedger(readReuseLedger({ledgerPath})).steps["qa-review"];
  console.log(`P12 QA reuse hit rate: ${summary.hit}/${summary.total} (${Math.round(summary.hitRate*100)}%)`);
  return review;
}

/** Bind the guarded concat result and route it as the P12 assembly. */
export function adaptS26RunRoute({context, assembly, root = context?.root, publish = true} = {}) {
  if (!context || context.stageId !== "P12" || !assembly || assembly.episodeId !== context.episode || assembly.runId !== context.runId || assembly.stageRunId !== context.stageRunId || !hashPattern.test(assembly.graphHash || "") || !hashPattern.test(assembly.chapterManifestHash || "") || !hashPattern.test(assembly.finalHash || "")) throw new TypeError("P12 assembly identity is incomplete or stale");
  const summaryPath = DELIVERY_FILES.summary;
  const summary = `# Run Summary â€” ${context.episode}\n\n## SLICE â€” PASS\n## AUDIT â€” PASS\n## RENDER â€” PASS\n## VISUALQA â€” PASS\n## CONCAT â€” PASS\n## YTMETA â€” PASS\n\nP12 assembly ${assembly.assemblyRunId} completed for graph ${assembly.graphHash}.\n`;
  const summaryFile = safeFile(root, summaryPath);
  fs.mkdirSync(path.dirname(summaryFile), {recursive: true});
  const summaryHash = hash(summary);
  const identity = {
    schemaVersion: "PAssemblyIdentityV1", episodeId: context.episode, stage: "P12", runId: context.runId, stageRunId: context.stageRunId,
    assemblyRunId: assembly.assemblyRunId, graphHash: assembly.graphHash, chapterManifestHash: assembly.chapterManifestHash,
    summaryHash, classification: "fresh-final-pass", finalHash: assembly.finalHash,
  };
  assertSchema(identity, "PAssemblyIdentityV1");
  const identityPath = DELIVERY_FILES.identity;
  const route = {episode: context.episode, assemblyRunId: assembly.assemblyRunId, runSummary: {path: summaryPath, sha256: identity.summaryHash},
    runSummaryIdentity: {path: identityPath, sha256: hash(JSON.stringify(identity, null, 2) + "\n")}, classification: "fresh-final-pass", next: "P13"};
  if (publish) {
    if (!fs.existsSync(summaryFile)||fileHash(summaryFile)!==summaryHash){const temp=`${summaryFile}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,summary,{flag:"wx"});renameWithRetry(temp,summaryFile,{removeSourceOnFailure:true});}
    writeJson(root, identityPath, identity);
    writeJson(root, `build/runtime/pipeline/${context.episode}/runs/${context.runId}/delivery/assembly.json`, identity);
    route.runSummaryIdentity = binding(root, identityPath);
    writeJson(root, DELIVERY_FILES.route, route);
  }
  return {identity, route, summary: {path: summaryPath, sha256: summaryHash}};
}

export function adaptS25GuardedConcat({context, chapters, qa, concat} = {}) {
  if (!context || context.stageId !== "P12" || qa?.verdict !== "PASS" || !Array.isArray(chapters) || !chapters.length) throw Object.assign(new Error("P12 guarded concat requires complete passing chapter QA"), {code: "QA_BLOCK"});
  const run = concat || context.services?.p12?.concat;
  if (typeof run !== "function") throw new Error("P12 guarded concat adapter is unavailable");
  return run({context, chapters, qa, scope: "CONCAT"});
}

export async function adaptS28DeliveryVerification({context, verify = verifyDelivery} = {}) {
  if (!context || context.stageId !== "P12" || typeof verify !== "function") throw new TypeError("P12 delivery verification adapter requires a P12 context");
  const verification = await verify({root: context.root, episode: context.episode});
  if (verification?.episode !== context.episode || verification?.status !== "delivery-verified" || !hashPattern.test(verification.final?.sha256 || "")) throw Object.assign(new Error("P12 delivery verifier did not produce current passing evidence"), {code: "QA_BLOCK"});
  return verification;
}

/** P12: QA chapters, guarded concat, route, review the assembled master, package, then verify. */
export async function produceP12(context, services = context?.services?.p12) {
  if (!context || context.stageId !== "P12") throw new TypeError("P12 producer requires current P12 stage context");
  const root = context.root, episode = context.episode;
  const chapterManifest = services?.chapterManifest || readPArtifact({context, stageId: "P11", role: "chapter-render-manifest", schema: "ChapterRenderManifestV1"});
  const graph = services?.renderGraph || readPArtifact({context, stageId: "P10", role: "graph", schema: "RenderGraphV2"});
  if(context.runConfig?.inputHashes?.["build/config/channel_target_locks.json"]){
    const allocation=readPArtifact({context,stageId:"P08",role:"allocation",schema:"StoryboardAllocationV1"});
    const candidates=readPArtifact({context,stageId:"P06",role:"candidates",schema:"PipelineArtifactSetV1"}).items;
    const assetManifest=readPArtifact({context,stageId:"P10",role:"enhanced-assets",schema:"AssetMaterializationManifestV1"});
    const {targets}=loadChannelTargetLock({root,profile:context.profile});
    requireVisualMixTargets(assessRenderGraphVisualMix({graph,assetManifest,candidates,expectedAllocation:allocation,registry:loadTreatmentRegistry(root),targets}));
  }
  if (chapterManifest?.episodeId !== episode || chapterManifest?.runId !== context.runId || chapterManifest?.renderGraphHash !== graph?.graphHash || !Array.isArray(chapterManifest?.chapters) || !chapterManifest.chapters.length) throw new Error("P12 requires the current P11 chapter manifest and locked render graph");
  assertSchema(chapterManifest, "ChapterRenderManifestV1");
  if (JSON.stringify(chapterManifest) !== JSON.stringify(readJson(root, `videos/${episode}/chapters/render_manifest.json`))) throw Object.assign(new Error("P12 P11 manifest artifact differs from the current chapter compatibility file"), {code: "STALE_CHECKPOINT"});
  const chapterAudit = await requireService(context, "auditChapters", services)({context, chapterManifest, graph});
  assertSchema(chapterAudit, "PChapterAuditV1");
  if (chapterAudit.episodeId !== episode || chapterAudit.runId !== context.runId || chapterAudit.renderGraphHash !== graph.graphHash || chapterAudit.chapterManifestHash !== fileHash(safeFile(root, `videos/${episode}/chapters/render_manifest.json`)) ||
      chapterAudit.chapters.length !== chapterManifest.chapters.length || chapterAudit.chapters.some(row => row.pass !== true)) throw Object.assign(new Error("P12 chapter semantic/visual QA failed or is stale"), {code: "QA_BLOCK"});
  const producerIdentity = services?.producerIdentity || {model: "p-stage-runtime", provider: "engine", sessionId: context.runId, requestId: `${context.runId}:P11`};
  const reviewMedia = requireService(context, "reviewMedia", services);
  const chapterItems = await reviewMedia({context, scope: "P12_CHAPTERS", chapterManifest, graph});
  const chapterReview = await adaptIndependentDeliveryQa({context, scope: "P12_CHAPTERS", mediaManifest: {items: chapterItems}, reviewer: requireService(context, "review", services), producerIdentity});
  const concatResult = await adaptS25GuardedConcat({context, chapters: chapterManifest.chapters, qa: chapterReview, concat: requireService(context, "concat", services)});
  const assemblyCheckpoint = {schemaVersion: "P12AssemblyCheckpointV1", episodeId: episode, stageRunId: context.stageRunId, runId: context.runId,
    assemblyRunId: concatResult.assemblyRunId, graphHash: graph.graphHash, chapterManifestHash: fileHash(safeFile(root, `videos/${episode}/chapters/render_manifest.json`)),
    finalPath: concatResult.finalPath, finalHash: concatResult.finalHash, status: "ASSEMBLED_PENDING_PACKAGE"};
  const assemblyCheckpointPath = `build/runtime/pipeline/${episode}/runs/${context.runId}/delivery/assemblies/${reuseValueHash(assemblyCheckpoint)}.json`;
  const assemblyCheckpointFile = safeFile(root, assemblyCheckpointPath);
  fs.mkdirSync(path.dirname(assemblyCheckpointFile), {recursive: true});
  const checkpointBytes = `${JSON.stringify(assemblyCheckpoint, null, 2)}\n`;
  if (fs.existsSync(assemblyCheckpointFile) && fs.readFileSync(assemblyCheckpointFile, "utf8") !== checkpointBytes) throw Object.assign(new Error("P12 assembly checkpoint changed for the same run identity"), {code: "STALE_CHECKPOINT"});
  if (!fs.existsSync(assemblyCheckpointFile)) fs.writeFileSync(assemblyCheckpointFile, checkpointBytes, {flag: "wx"});
  const finalItems = await reviewMedia({context, scope: "P12_FINAL", chapterManifest, graph, finalPath: concatResult.finalPath});
  const finalReview = await adaptIndependentDeliveryQa({context, scope: "P12_FINAL", mediaManifest: {items: finalItems}, reviewer: requireService(context, "review", services), producerIdentity: concatResult.producerIdentity || producerIdentity});
  for(const {review} of readPChapterReviewParts(root,chapterReview))if(review.reviewerIdentity.requestId===finalReview.reviewerIdentity.requestId||review.reviewerIdentity.sessionId&&review.reviewerIdentity.sessionId===finalReview.reviewerIdentity.sessionId)throw Object.assign(new Error("P12 chapter and final reviewers are not independent"),{code:"QA_BLOCK"});
  const supplier = services || context.services?.p12;
  const watchthroughInputs = services?.watchthroughInputs || {
    scriptPackage: readPArtifact({context, stageId: "P01", role: "script-package", schema: "ScriptPackageV2"}),
    alignment: readPArtifact({context, stageId: "P02", role: "narration-alignment", schema: "NarrationAlignmentV1"}),
    allocation: readPArtifact({context, stageId: "P08", role: "allocation", schema: "StoryboardAllocationV1"}),
    chapterIndex: readPArtifact({context, stageId: "P10", role: "chapter-input", schema: "PChapterInputIndexV1"}),
  };
  const watchthrough = await requireService(context, "prepareP12FinalWatchthrough", supplier)({context, assembly: assemblyCheckpoint, ...watchthroughInputs,
    reviewer: requireService(context, "review", supplier)});
  const audioEvidence = await requireService(context, "auditFinalMedia", services)({context, assembly: assemblyCheckpoint, independentReview: finalReview});
  await requireService(context, "packageDelivery", services)({context, assembly: assemblyCheckpoint, independentReview: finalReview, chapterReview, chapterAudit, audioEvidence, watchthrough});
  const routeInput = {...assemblyCheckpoint, schemaVersion: "PAssemblyIdentityV1", stage: "P12", summaryHash: "0".repeat(64), classification: "fresh-final-pass"};
  const preparedRoute = adaptS26RunRoute({context, assembly: routeInput, root, publish: false});
  const creative = await requireService(context, "creativeAcceptance", services)({context, assembly: preparedRoute.identity, independentReview: finalReview});
  assertSchema(creative, "PIndependentReviewV1");
  if (creative.scope !== "P12_CREATIVE" || creative.verdict !== "PASS" || creative.reviewerIdentity?.model !== "claude-opus-5-5" || creative.producerIdentity?.sessionId === creative.reviewerIdentity?.sessionId || creative.producerIdentity?.requestId === creative.reviewerIdentity?.requestId) throw Object.assign(new Error("P12 Opus creative acceptance is missing, stale, or not independent"), {code: "QA_BLOCK"});
  const routed = adaptS26RunRoute({context, assembly: preparedRoute.identity, root, publish: true});
  const verification = await adaptS28DeliveryVerification({context, verify: requireService(context, "verifyDelivery", services)});
  const immutableVerificationPath = `build/runtime/pipeline/${episode}/runs/${context.runId}/delivery/verification.json`;
  writeJson(root, immutableVerificationPath, verification);
  const reviewSet = {schemaVersion: "PIndependentReviewSetV1", episodeId: episode, runId: context.runId, reviews: [chapterReview, finalReview, creative]};
  assertSchema(reviewSet, "PIndependentReviewSetV1");
  const assemblyOutput = {...routed.identity, summaryHash: fileHash(safeFile(root, DELIVERY_FILES.summary))};
  return {outputs: [
    output("chapter-audit", `build/runtime/pipeline/${episode}/runs/${context.runId}/delivery/chapter_audit.json`, chapterAudit, "PChapterAuditV1"),
    output("reviews", `build/runtime/pipeline/${episode}/runs/${context.runId}/delivery/reviews.json`, reviewSet, "PIndependentReviewSetV1"),
    output("assembly", `build/runtime/pipeline/${episode}/runs/${context.runId}/delivery/assembly.json`, assemblyOutput, "PAssemblyIdentityV1"),
    output("verification", immutableVerificationPath, verification, "DeliveryVerificationV3"),
  ], workUnits: []};
}

function currentP12Verification(context, verification) {
  const file = safeFile(context.root, `build/runtime/pipeline/${context.episode}/runs/${context.runId}/delivery/verification.json`);
  if (!fs.existsSync(file)) throw new Error("P13 requires the immutable P12 delivery verification");
  const persisted = readJson(context.root, `build/runtime/pipeline/${context.episode}/runs/${context.runId}/delivery/verification.json`);
  if (persisted.episode !== context.episode || persisted.status !== "delivery-verified" || hash(JSON.stringify(persisted)) !== hash(JSON.stringify(verification))) throw new Error("P13 verification differs from the immutable P12 receipt");
  return {file, sha256: fileHash(file)};
}

/** P13 validates the delivery receipt once, then resumes only the durable purge/close leg. */
export async function adaptS29S30FinalizeClose({context, verification, retention, services = context?.services?.p13} = {}) {
  if (!context || context.stageId !== "P13" || verification?.episode !== context.episode || verification.status !== "delivery-verified") throw new TypeError("P13 requires current P12 delivery verification");
  const root = context.root, episode = context.episode, runId = context.runId;
  const verificationBinding = currentP12Verification(context, verification);
  const completionFile = safeFile(root, DELIVERY_FILES.complete);
  let completion;
  if (fs.existsSync(completionFile)) {
    completion = readJson(root, DELIVERY_FILES.complete);
    if (completion.episode !== episode || completion.status !== "production-delivery-complete" || completion.deliveryVerification?.sha256 !== verificationBinding.sha256) throw new Error("P13 persisted completion is stale for current P12 verification");
  }
  const verificationHash = verificationBinding.sha256;
  const freezeRelative = `build/runtime/pipeline/${episode}/runs/${runId}/finalization/freeze.json`, freezeFile = safeFile(root, freezeRelative);
  let freeze;
  if (fs.existsSync(freezeFile)) {
    freeze = readJson(root, freezeRelative);
    if (freeze.episodeId !== episode || freeze.runId !== runId || freeze.verificationHash !== verificationHash ||
        freeze.final?.path !== verification.final?.path || freeze.final?.sha256 !== verification.final?.sha256 || !Array.isArray(freeze.chapterPaths) || !freeze.chapterPaths.length ||
        !Array.isArray(freeze.chapters) || hash(JSON.stringify(freeze.chapters)) !== freeze.chapterSetHash ||
        JSON.stringify(freeze.chapterPaths) !== JSON.stringify(freeze.chapters.map(row => row.path)) ||
        JSON.stringify(freeze.deliveryPackage || null) !== JSON.stringify(verification.packaging?.p12Package || null) ||
        freeze.chapterManifest?.path !== `videos/${episode}/chapters/render_manifest.json` ||
        !fs.existsSync(safeFile(root, freeze.chapterManifest.path)) || fileHash(safeFile(root, freeze.chapterManifest.path)) !== freeze.chapterManifest.sha256) {
      throw Object.assign(new Error("P13 immutable pre-purge freeze is stale or incomplete"), {code: "STALE_CHECKPOINT"});
    }
  } else {
    if (!verification.final?.path || !fs.existsSync(safeFile(root, verification.final.path)) || fileHash(safeFile(root, verification.final.path)) !== verification.final.sha256) throw new Error("P13 cannot freeze a missing or changed delivered final MP4");
    const manifestRelative = `videos/${episode}/chapters/render_manifest.json`, manifest = readJson(root, manifestRelative);
    if (manifest.episodeId !== episode || manifest.runId !== runId || !Array.isArray(manifest.chapters) || !manifest.chapters.length) throw new Error("P13 freeze requires the current complete P11 chapter set");
    const deliveryPackage = verification.packaging?.p12Package || null;
    if (deliveryPackage) {
      const packageFile = safeFile(root, deliveryPackage.path);
      if (!fs.existsSync(packageFile) || !fs.lstatSync(packageFile).isFile() || fs.lstatSync(packageFile).isSymbolicLink() || fileHash(packageFile) !== deliveryPackage.sha256) {
        throw Object.assign(new Error("P13 cannot freeze a missing or changed P12 delivery package"), {code: "STALE_CHECKPOINT"});
      }
      const packageDoc = readJson(root, deliveryPackage.path);
      if (packageDoc.schemaVersion !== "P12DeliveryPackageV1" || packageDoc.episodeId !== episode || packageDoc.runId !== runId || packageDoc.finalSha256 !== verification.final.sha256) {
        throw Object.assign(new Error("P13 cannot freeze a stale P12 delivery package"), {code: "STALE_CHECKPOINT"});
      }
    }
    const chapters = manifest.chapters.map(row => {
      const file = safeFile(root, row.path);
      if (!fs.existsSync(file) || !fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink() || fileHash(file) !== row.sha256) throw Object.assign(new Error(`P13 cannot freeze missing or changed chapter bytes: ${row.path}`), {code: "STALE_CHECKPOINT"});
      return {path: row.path, sha256: row.sha256, bytes: fs.statSync(file).size};
    });
    freeze = {schemaVersion: "P13DeliveryFreezeV1", episodeId: episode, runId, verificationHash,
      verification: verificationBinding, final: verification.final, chapterManifest: {path: manifestRelative, sha256: fileHash(safeFile(root, manifestRelative))},
      deliveryPackage, chapterSetHash: hash(JSON.stringify(chapters)), chapterPaths: chapters.map(row => row.path), chapters, frozenAt: new Date().toISOString()};
    fs.mkdirSync(path.dirname(freezeFile), {recursive: true});
    try { fs.writeFileSync(freezeFile, `${JSON.stringify(freeze, null, 2)}\n`, {flag: "wx"}); }
    catch (error) { if (error.code !== "EEXIST") throw error; throw Object.assign(new Error("P13 freeze was concurrently written; resume and validate its immutable binding"), {code: "STALE_CHECKPOINT"}); }
  }
  if (!completion) {
    completion = (services?.finalizeEpisode || finalizeEpisode)({verification, retention: retention || {retainFinalVideo: true}, root}).completion;
  }
  const completionHash = fileHash(completionFile);
  (services?.revokeDelegation || autoRevokeOnBuildCompletion)({root, episode, actor: "P13", evidence: {episode, stage: "P13", deliveryVerification: verificationBinding}});
  (services?.assertNoActiveBuildDelegation || assertNoActiveBuildDelegation)(root, "P13");
  // The user retains the complete edit window until an episode-specific clear confirmation.
  // Freeze records chapter hashes; P13 does not remove bytes, regardless of clear state.
  for (const row of freeze.chapters) if (fileHash(safeFile(root, row.path)) !== row.sha256)
    throw Object.assign(new Error(`P13 chapter changed after freeze: ${row.path}`), {code: "STALE_CHECKPOINT"});
  const existingPurgePath = `build/runtime/pipeline/${episode}/runs/${runId}/finalization/purge.json`;
  let purge = fs.existsSync(safeFile(root, existingPurgePath)) ? readJson(root, existingPurgePath) : null;
  if (purge && (purge.episodeId !== episode || purge.runId !== runId || purge.completionHash !== completionHash || purge.verificationHash !== verificationBinding.sha256 || purge.status !== "RETAINED_AWAITING_CLEAR" || hash((purge.removedPaths || []).join("\n")) !== purge.removedPathsHash)) {
    throw Object.assign(new Error("P13 purge receipt is stale or does not bind its complete durable path set"), {code: "STALE_CHECKPOINT"});
  }
  if (!purge) {
    const body = {schemaVersion: "P13MediaPurgeReceiptV1", episodeId: episode, runId, completionHash, verificationHash: verificationBinding.sha256,
      final: completion.final, status: "RETAINED_AWAITING_CLEAR", removedPaths: [],
      removedPathsHash: hash(""), completedAt: new Date().toISOString()};
    assertSchema(body, "P13MediaPurgeReceiptV1");
    writeJson(root, existingPurgePath, body);
    purge = body;
  }
  if (purge.completionHash !== completionHash || purge.verificationHash !== verificationBinding.sha256) throw new Error("P13 retention evidence is stale");
  const p13Purge = {...purge, receiptHash: fileHash(safeFile(root, existingPurgePath))};
  const retentionWriter=services?.writeRetentionReceipt||writeRetentionReceipt;
  const retentionReceipt = retentionWriter({root, episode, verification, completion, runId, p13Purge});
  assertSchema(retentionReceipt, "PRetentionReceiptV1");
  (services?.validateClose || validateClose)(root, episode);
  const close = {schemaVersion: "PProjectCloseV3", episodeId: episode, runId, stage: "P13", status: "complete", completionHash,
    verificationHash: verificationBinding.sha256, final: completion.final, purgeReceiptHash: fileHash(safeFile(root, existingPurgePath)),
    retentionReceiptHash: fileHash(safeFile(root, `build/retention/receipts/${episode}.json`)), closedAt: new Date().toISOString()};
  assertSchema(close, "PProjectCloseV3");
  writeJson(root, "build/project_close.json", close);
  writeJson(root, `build/runtime/pipeline/${episode}/runs/${runId}/finalization/close.json`, close);
  writeJson(root, `build/runtime/pipeline/${episode}/R/finalization/close.json`, close);
  return {completion, purge, retentionReceipt, close};
}

/** P13 producer reads its verification only from the committed P12 receipt. */
export async function produceP13(context, services = context?.services?.p13) {
  if (!context || context.stageId !== "P13") throw new TypeError("P13 producer requires current P13 stage context");
  const p12ReceiptFile = safeFile(context.root, `build/runtime/pipeline/${context.episode}/receipts/P12.json`);
  if (!fs.existsSync(p12ReceiptFile)) throw new Error("P13 requires a committed P12 receipt");
  const p12Receipt = readJson(context.root, `build/runtime/pipeline/${context.episode}/receipts/P12.json`);
  if (p12Receipt.episodeId !== context.episode || p12Receipt.jobId !== context.jobId || p12Receipt.runId !== context.runId || p12Receipt.stageId !== "P12" || !p12Receipt.stageRunId || p12Receipt.gate?.status !== "PASS") throw new Error("P13 P12 receipt is stale or failed");
  const verificationRelative = `build/runtime/pipeline/${context.episode}/runs/${context.runId}/delivery/verification.json`;
  const verificationOutput = p12Receipt.outputs?.find(row => row.role === "verification");
  if (!verificationOutput || verificationOutput.path !== verificationRelative || verificationOutput.payloadSchema !== "DeliveryVerificationV3" || verificationOutput.sha256?.replace(/^sha256:/, "") !== fileHash(safeFile(context.root, verificationRelative))) throw new Error("P13 P12 receipt does not bind its immutable verification output");
  const verification = readJson(context.root, verificationRelative);
  const assembly = readJson(context.root, `build/runtime/pipeline/${context.episode}/runs/${context.runId}/delivery/assembly.json`);
  if (verification.episode !== context.episode || verification.status !== "delivery-verified" || verification.assemblyRunId !== assembly.assemblyRunId) throw new Error("P13 requires a valid current P12 delivery receipt");
  currentP12Verification(context, verification);
  const packageBinding = verification.packaging?.p12Package;
  if (!packageBinding || typeof packageBinding.path !== "string" || !hashPattern.test(String(packageBinding.sha256 || "").replace(/^sha256:/u, ""))) {
    throw new Error("P13 verified package field packaging.p12Package is missing or malformed");
  }
  const packageFile = safeFile(context.root, packageBinding.path);
  if (!fs.existsSync(packageFile) || !fs.lstatSync(packageFile).isFile() || fs.lstatSync(packageFile).isSymbolicLink() ||
      fileHash(packageFile) !== packageBinding.sha256.replace(/^sha256:/u, "")) throw new Error("P13 verified package field packaging.p12Package is missing or stale");
  const packageDoc = readJson(context.root, packageBinding.path);
  if (packageDoc.schemaVersion !== "P12DeliveryPackageV1" || packageDoc.episodeId !== context.episode || packageDoc.runId !== context.runId ||
      packageDoc.finalSha256 !== verification.final.sha256.replace(/^sha256:/u, "")) throw new Error("P13 verified package identity is stale");
  const verifiedPackage = resolvePackageArtifacts({root: context.root, episode: context.episode,
    packageDoc: {...packageDoc, verifiedFinal: verification.final}});
  const studioSheet = buildStudioSheet({root: context.root, episode: context.episode, packageDoc: verifiedPackage});
  const communityPost = buildCommunityPost({packageDoc: verifiedPackage});
  const report = buildEpisodeReport({root: context.root, episode: context.episode, runId: context.runId});
  const closeFiles = [
    {path: `videos/${context.episode}/STUDIO_UPLOAD_SHEET.md`, contents: studioSheet},
    {path: `videos/${context.episode}/COMMUNITY_POST.md`, contents: communityPost},
  ];
  for (const row of closeFiles) {
    const file = safeProjectFile(context.root, row.path, "P13 close output");
    fs.mkdirSync(path.dirname(file), {recursive: true});
    if (fs.existsSync(file) && (!fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink())) throw new Error(`P13 close output is not a regular file: ${row.path}`);
    fs.writeFileSync(file, row.contents, "utf8");
  }
  const closePaths = [...closeFiles.map(row => row.path), report.jsonPath, report.markdownPath];
  const closeManifest = {schemaVersion: "CloseOutputsV1", files: closePaths.map(relative => ({path: relative, sha256: fileHash(safeProjectFile(context.root, relative, "P13 close output hash"))}))};
  const closeManifestPath = `videos/${context.episode}/CLOSE_OUTPUTS.json`;
  writeJson(context.root, closeManifestPath, closeManifest);
  // Selected media may be purged by finalization. Reuse P10's source-hash cache, filling any gaps now.
  const fingerprints = new Map();
  const selected = services?.recordChannelMemory ? null : readPArtifact({context,stageId:"P08",role:"assets",schema:"AssetMaterializationManifestV1"});
  for (const asset of (selected?.assets||[]).filter(row => ["image","video"].includes(row.kind||row.assetKind))) {
    try {
      const found = await fingerprintSelectedAssets({root:context.root,assetManifest:{assets:[asset]}});
      for (const [sourceHash,fingerprint] of found) fingerprints.set(sourceHash,fingerprint);
    } catch (error) {
      console.warn(`P13 optional visual fingerprint unavailable for ${asset.assetId}: ${error.code||"FINGERPRINT_FAILED"}`);
    }
  }
  const result = await adaptS29S30FinalizeClose({context, verification, retention: context.policy, services});
  // W511: channel learning memory (usage ledger + P05 accepted/rejected ledger). Append-only and idempotent, so a resumed
  // P13 re-runs it safely; a memory failure blocks close rather than silently dropping the episode's usage.
  await (services?.recordChannelMemory || (() => recordChannelMemoryAtP13({context, readArtifact: readPArtifact, fingerprints})))(context);
  const signatureRelative = `videos/${context.episode}/delivery/episode_signature.json`, signatureFile = safeFile(context.root, signatureRelative);
  if (!fs.existsSync(signatureFile) || !fs.lstatSync(signatureFile).isFile() || fs.lstatSync(signatureFile).isSymbolicLink()) throw Object.assign(new Error("P13 requires the P12 episode signature beside its compliance receipt"), {code: "MISSING_FIELD"});
  const signatureDoc = readJson(context.root, signatureRelative);
  if (signatureDoc.schemaVersion !== "EpisodeSignatureV1" || signatureDoc.episodeId !== context.episode || signatureDoc.runId !== context.runId || !signatureDoc.signature || typeof signatureDoc.signature !== "object") throw Object.assign(new Error("P13 P12 episode signature is stale or malformed"), {code: "STALE_CHECKPOINT"});
  const channelId = context.profile?.channel_id || context.profile?.channelId;
  appendEpisodeSignature({root: context.root, channelId, episodeId: context.episode, runId: context.runId, signature: signatureDoc.signature});
  return {outputs: [
    output("completion", `build/runtime/pipeline/${context.episode}/runs/${context.runId}/finalization/completion.json`, result.completion, "DeliveryCompleteV3"),
    output("purge-receipt", `build/runtime/pipeline/${context.episode}/runs/${context.runId}/finalization/purge.json`, result.purge, "P13MediaPurgeReceiptV1"),
    output("retention-receipt", `build/retention/receipts/${context.episode}.json`, result.retentionReceipt, "PRetentionReceiptV1"),
    output("close", `build/runtime/pipeline/${context.episode}/R/finalization/close.json`, result.close, "PProjectCloseV3"),
  ], workUnits: []};
}

export function deliveryVerificationBinding(root, episode) { return binding(root, `build/runtime/pipeline/${episode}/runs/${readJson(root, `build/runtime/pipeline/${episode}/current.json`).runId}/delivery/verification.json`); }

function collectP13RunMediaPaths({root,episode,runId,chapterPaths=[]}={}) {
  const mediaExtensions=new Set([".aac",".aif",".aiff",".avif",".bmp",".flac",".gif",".jpeg",".jpg",".m4a",".m4v",".mkv",".mov",".mp3",".mp4",".oga",".ogg",".opus",".pmtiles",".png",".geojson",".tif",".tiff",".wav",".webm",".webp",".woff2"]);
  const base=path.resolve(root),workRelative=`videos/${episode}/_work/${runId}`,workRoot=safeProjectFile(base,workRelative,"P13 run media root"),casRoot=safeProjectFile(base,`videos/${episode}/_work/cas`,`P13 episode media store`),chapterRoot=safeProjectFile(base,`videos/${episode}/chapters`,`P13 chapter media root`),paths=new Set(chapterPaths);
  const runRelative=`build/runtime/pipeline/${episode}/runs/${runId}`,runRoot=safeProjectFile(base,runRelative,"P13 stage media root");
  const priorRelative=`build/runtime/pipeline/${episode}/runs/${runId}/finalization/run_media_purge.json`,priorFile=safeFile(base,priorRelative);
  if(fs.existsSync(priorFile)){
    const prior=readJson(base,priorRelative);
    if(prior.episode!==episode||prior.runId!==runId||!Array.isArray(prior.artifacts))throw Object.assign(new Error("P13 run-media purge checkpoint identity is stale"),{code:"STALE_CHECKPOINT"});
    for(const row of prior.artifacts){if(typeof row.path!=="string")throw new Error("P13 run-media purge checkpoint contains an invalid path");paths.add(row.path);}
  }
  const visit=directory=>{
    if(!fs.existsSync(directory))return;
    const stat=fs.lstatSync(directory);
    if(!stat.isDirectory()||stat.isSymbolicLink())throw new Error("P13 run media storage is not a regular contained directory");
    for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
      const full=path.join(directory,entry.name),child=fs.lstatSync(full);
      if(child.isSymbolicLink())throw new Error("P13 run media storage contains an unsafe symbolic link");
      if(child.isDirectory())visit(full);
      else if(child.isFile()&&mediaExtensions.has(path.extname(entry.name).toLowerCase()))paths.add(path.relative(base,full).replaceAll("\\","/"));
      else if(!child.isFile())throw new Error("P13 run media storage contains a non-file entry");
    }
  };
  visit(workRoot);
  visit(casRoot);
  visit(runRoot);
  visit(chapterRoot);
  return [...paths].sort();
}

function command(binary, args, label, options = {}) {
  const result = spawnSync(binary, args, {cwd: options.cwd, env: options.env || process.env, encoding: "utf8", shell: false,
    windowsHide: true, timeout: options.timeout || 3_600_000, maxBuffer: 24 * 1024 * 1024});
  if (result.error || result.status !== 0) throw Object.assign(new Error(`${label} failed: ${String(result.stderr || result.error?.message || `exit ${result.status}`).slice(-1200)}`), {code: "RENDER_FAILURE"});
  return result;
}

function projectSha(root, relative) { return crypto.createHash("sha256").update(fs.readFileSync(safeFile(root, relative))).digest("hex"); }
function ffmpegPath() { return ffmpegBinary(); }
function ffprobePath() { try { const candidate = require("ffprobe-static"); const file = typeof candidate === "string" ? candidate : candidate?.path; return file && fs.existsSync(file) ? file : "ffprobe"; } catch { return "ffprobe"; } }

function auditP12Chapters({context, chapterManifest, graph} = {}) {
  const {root, episode, runId} = context;
  const manifestRelative = `videos/${episode}/chapters/render_manifest.json`;
  const manifestHash = projectSha(root, manifestRelative);
  const graphCheck = validateRenderGraph(graph);
  if (!graphCheck.ok || graph.episodeId !== episode || chapterManifest.episodeId !== episode || chapterManifest.runId !== runId || chapterManifest.renderGraphHash !== graph.graphHash) {
    throw Object.assign(new Error(`P12 chapter graph/manifest validation failed: ${graphCheck.errors.join("; ")}`), {code: "QA_BLOCK"});
  }
  const profileEntry = loadDeliveryProfile(root), profile = {...profileEntry.profile, id: profileEntry.id, sha256: profileEntry.sha256};
  const chapterInputIndex = readPArtifact({context, stageId: "P10", role: "chapter-input", schema: "PChapterInputIndexV1"});
  const chapterChildren = readPChapterInputs({root, index: chapterInputIndex, context});
  const indexCheck = validatePChapterInputIndex(chapterInputIndex, {children: chapterChildren, context});
  if (!indexCheck.ok) throw Object.assign(new Error(`P12 chapter input index is stale: ${indexCheck.errors.join("; ")}`), {code: "STALE_CHECKPOINT"});
  const chapterInputById = new Map(chapterChildren.map(row => [row.chapterId, row]));
  const probe = file => JSON.parse(command(ffprobePath(), ["-v", "error", "-show_entries", "format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate", "-of", "json", file], `ffprobe ${path.basename(file)}`).stdout);
  const expectedIds = chapterManifest.chapters.map(row => row.id);
  if (!expectedIds.length || new Set(expectedIds).size !== expectedIds.length) throw Object.assign(new Error("P12 chapter manifest is empty or repeats a chapter"), {code: "QA_BLOCK"});
  const chapters = chapterManifest.chapters.map(row => {
    const errors = [];
    if (typeof row.id !== "string" || row.path !== `videos/${episode}/chapters/${row.id}/render.mp4`) errors.push("chapter path is not canonical");
    const file = safeFile(root, row.path);
    if (!fs.existsSync(file) || !fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink() || !fs.statSync(file).size || projectSha(root, row.path) !== row.sha256) errors.push("render bytes are missing, empty, unsafe, or stale");
    const input = chapterInputById.get(row.id), indexEntry = chapterInputIndex.chapters.find(item => item.chapterId === row.id);
    if (!input || !indexEntry || row.inputFingerprint !== indexEntry.sha256 || row.expectedDurationMs !== input.presentationEndMs - input.presentationStartMs ||
        !Number.isInteger(row.durationMs) || Math.abs(row.durationMs - row.expectedDurationMs) > Math.max(1000 / Number(row.fps), 40)) errors.push("render measurements do not match the exact P10 chapter input");
    let mediaProbe = null;
    if (fs.existsSync(file)) {
      try { mediaProbe = probe(file); } catch (error) { errors.push(error.message); }
    }
    const profileProbe = mediaProbe ? inspectProfileProbe(mediaProbe, profile) : {ok: false, issues: ["chapter media could not be probed"]};
    if (!profileProbe.ok) errors.push(...profileProbe.issues);
    if (!mediaProbe?.streams?.some(stream => stream.codec_type === "audio")) errors.push("chapter has no audio stream");
    const checks = [
      {id: "structure", status: errors.length ? "FAIL" : "PASS"},
      {id: "sequence", status: expectedIds.indexOf(row.id) >= 0 ? "PASS" : "FAIL"},
      {id: "text", status: input?.schemaVersion === "PChapterInputV1" ? "PASS" : "FAIL"},
      {id: "layout", status: profileProbe.ok ? "PASS" : "FAIL"},
      {id: "content", status: graphCheck.ok && input && graph.nodes.some(node => node.wordStartMs < input.presentationEndMs && node.wordEndMs > input.presentationStartMs) ? "PASS" : "FAIL"},
      {id: "media", status: mediaProbe?.streams?.some(stream => stream.codec_type === "audio") && profileProbe.ok ? "PASS" : "FAIL"},
    ];
    const pass = checks.every(check => check.status === "PASS");
    if (!pass) throw Object.assign(new Error(`P12 chapter QA failed for ${row.id}: ${errors.join("; ") || "chapter graph coverage is incomplete"}`), {code: "QA_BLOCK"});
    return {chapterId: row.id, inputHash: row.inputFingerprint, checks, pass};
  });
  return {schemaVersion: "PChapterAuditV1", episodeId: episode, runId, renderGraphHash: graph.graphHash, chapterManifestHash: manifestHash, chapters, findings: []};
}

function p12ReviewItems({context, scope, chapterManifest, finalPath} = {}) {
  const root = context.root, episode = context.episode;
  const chapterAudit = scope === "P12_CHAPTERS" ? readPArtifact({context,stageId:"P11",role:"chapter-audit",schema:"PChapterAuditV1"}) : null;
  const packet = (itemId, relative) => {
    const sourceSha256 = projectSha(root, relative), safeId = itemId.replace(/[^A-Za-z0-9._-]+/g, "_");
    const packetRoot = `videos/${episode}/_work/${context.runId}/p12-review/${scope.toLowerCase()}`;
    const sourceFile = safeFile(root, relative), durationDoc = JSON.parse(command(ffprobePath(), ["-v", "error", "-show_entries", "format=duration", "-of", "json", sourceFile], "P12 review media duration probe", {cwd: root}).stdout);
    const durationSeconds = Number(durationDoc.format?.duration);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw Object.assign(new Error(`P12 review media has no valid duration: ${relative}`), {code: "QA_BLOCK"});
    const framePackets = [0.1, 0.5, 0.9].map((fraction, index) => {
      const framePath = `${packetRoot}/${safeId}-frame-${index + 1}.jpg`, frameFile = safeFile(root, framePath);
      fs.mkdirSync(path.dirname(frameFile), {recursive: true});
      command(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-y", "-ss", String(Math.min(durationSeconds * fraction, Math.max(0, durationSeconds - 0.04))), "-i", sourceFile, "-frames:v", "1", "-q:v", "2", frameFile], "P12 review frame extraction", {cwd: root});
      return {path: framePath, sha256: projectSha(root, framePath), mediaType: "image/jpeg"};
    });
    const audioPath = `${packetRoot}/${safeId}.wav`, audioFile = safeFile(root, audioPath);
    command(ffmpegPath(), ["-hide_banner", "-loglevel", "error", "-y", "-i", safeFile(root, relative), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", audioFile], "P12 review audio stem extraction", {cwd: root});
    return {itemId, path: relative, sha256: `sha256:${sourceSha256}`, mediaType: "video/mp4",
      framePackets,
      audioStems: [{path: audioPath, sha256: projectSha(root, audioPath), source: "P11-audited-chapter-audio", mediaType: "audio/wav"}]};
  };
  if (scope === "P12_CHAPTERS") return chapterManifest.chapters.map(chapter => {
    const base=packet(`chapter:${chapter.id}`,chapter.path),chapterDir=`videos/${episode}/chapters/${chapter.id}`,
      snapshotPath=`${chapterDir}/review.snapshot.json`,snapshot=readJson(root,snapshotPath),
      renderedReview=chapterAudit?.measurements?.renderedReview?.[chapter.id];
    if(snapshot?.schemaVersion!=="PChapterReviewSnapshotV1"||snapshot.episodeId!==episode||snapshot.runId!==context.runId||snapshot.chapterId!==chapter.id||snapshot.status!=="PASS"||!Array.isArray(snapshot.sheets)||!snapshot.sheets.length||!renderedReview?.beatTiming?.windows)
      throw Object.assign(new Error(`P12 chapter ${chapter.id} lacks current snapshot sheets or rendered audit windows`),{code:"STALE_CHECKPOINT"});
    const sheets=snapshot.sheets.map(row=>{
      const file=safeFile(root,row.path),digest=fileHash(file),bytes=fs.readFileSync(file);
      if(digest!==row.sha256||bytes.length<4||bytes[0]!==0xff||bytes[1]!==0xd8||bytes.at(-2)!==0xff||bytes.at(-1)!==0xd9)
        throw Object.assign(new Error(`P12 snapshot review sheet is missing, stale, or not JPEG: ${row.path}`),{code:"STALE_CHECKPOINT"});
      return {path:row.path,sha256:digest,mediaType:"image/jpeg"};
    });
    const auditWindows=p12RenderedReviewWindows(renderedReview);
    const receipt=buildP12RenderedReviewReceipt({chapterId:chapter.id,snapshotSheets:sheets,auditWindows}),receiptPath=`${chapterDir}/reviewer-receipt.json`;
    writeJson(root,receiptPath,receipt);
    return {...base,framePackets:[...base.framePackets,...sheets],renderedReviewReceipt:{path:receiptPath,sha256:fileHash(safeFile(root,receiptPath)),receiptSha256:receipt.receiptSha256}};
  });
  if (scope === "P12_FINAL") {
    if (typeof finalPath !== "string") throw new TypeError("P12 final review requires the assembled final media path");
    const relative = path.relative(root, path.resolve(root, finalPath)).replaceAll("\\", "/");
    if (relative !== `videos/${episode}/${episode}_FINAL.mp4`) throw new Error("P12 final review path is not the canonical assembled MP4");
    return [packet("assembled-final", relative)];
  }
  throw new TypeError(`unsupported P12 review scope: ${scope}`);
}

function finalizeP12RenderedReviewReceipts({root,packets,review}={}){
  return (packets||[]).filter(row=>row.renderedReviewReceipt).map(packet=>{
    const reference=packet.renderedReviewReceipt,file=safeFile(root,reference.path);
    if(!fs.existsSync(file)||fileHash(file)!==reference.sha256)throw Object.assign(new Error(`P12 rendered-review receipt changed before reviewer completion: ${reference.path}`),{code:"STALE_CHECKPOINT"});
    const prior=readJson(root,reference.path),receipt=buildP12RenderedReviewReceipt({chapterId:prior.chapterId,snapshotSheets:prior.snapshotSheets,auditWindows:prior.auditWindows,
      reviewerIdentity:review?.reviewerIdentity,reviewerRequestId:review?.requestId,reviewerResponseId:review?.responseId,
      deliveredMedia:{sourceSha256:String(packet.sha256).replace(/^sha256:/,""),framePacketHashes:packet.framePackets.map(row=>String(row.sha256).replace(/^sha256:/,"")),audioPacketHashes:packet.audioStems.map(row=>String(row.sha256).replace(/^sha256:/,""))}});
    writeJson(root,reference.path,receipt);
    return {itemId:packet.itemId,path:reference.path,sha256:fileHash(file),receiptSha256:receipt.receiptSha256};
  });
}

function currentP12RenderedReviewReceipts({root,packets}={}){
  return (packets||[]).filter(row=>row.renderedReviewReceipt).map(packet=>{
    const reference=packet.renderedReviewReceipt,file=safeFile(root,reference.path);
    if(!fs.existsSync(file)||fileHash(file)!==reference.sha256)throw Object.assign(new Error(`P12 rendered-review receipt changed before review dispatch: ${reference.path}`),{code:"STALE_CHECKPOINT"});
    const receipt=readJson(root,reference.path);
    if(receipt.receiptSha256!==reference.receiptSha256)throw Object.assign(new Error(`P12 rendered-review receipt identity is stale: ${reference.path}`),{code:"STALE_CHECKPOINT"});
    return receipt;
  });
}

function guardedP12Concat({context, args, scope} = {}) {
  if (scope !== "CONCAT" || context?.stageId !== "P12" || args?.qa?.verdict !== "PASS" || !Array.isArray(args.chapters) || !args.chapters.length) throw Object.assign(new Error("P12 guarded concat requires current passing chapter review and CONCAT scope"), {code: "QA_BLOCK"});
  const {root, episode} = context, manifest = readJson(root, `videos/${episode}/chapters/render_manifest.json`);
  const graph = readPArtifact({context, stageId: "P10", role: "graph", schema: "RenderGraphV2"});
  const chapterInputIndex = readPArtifact({context, stageId: "P10", role: "chapter-input", schema: "PChapterInputIndexV1"});
  const chapterInputs = readPChapterInputs({root, index: chapterInputIndex, context});
  const indexCheck = validatePChapterInputIndex(chapterInputIndex, {children: chapterInputs, context});
  if (!indexCheck.ok || manifest.runId !== context.runId || manifest.renderGraphHash !== graph.graphHash || manifest.renderGraphHash !== args.graphHash ||
      JSON.stringify(args.chapters.map(row => row.id)) !== JSON.stringify(manifest.chapters.map(row => row.id)) ||
      JSON.stringify(manifest.chapters.map(row => row.id)) !== JSON.stringify(chapterInputIndex.chapters.map(row => row.chapterId))) {
    throw Object.assign(new Error(`P12 concat inputs do not match the current ordered P10 chapter index${indexCheck.errors?.length ? `: ${indexCheck.errors.join("; ")}` : ""}`), {code: "STALE_CHECKPOINT"});
  }
  const chapterInputById = new Map(chapterInputs.map(row => [row.chapterId, row]));
  const entries = manifest.chapters.map(row => {
    if (projectSha(root, row.path) !== row.sha256) throw Object.assign(new Error(`P12 concat chapter changed: ${row.path}`), {code: "STALE_CHECKPOINT"});
    const child = chapterInputById.get(row.id), indexEntry = chapterInputIndex.chapters.find(item => item.chapterId === row.id);
    const expectedDurationMs = child?.presentationEndMs - child?.presentationStartMs;
    if (!child || !indexEntry || row.inputFingerprint !== indexEntry.sha256 || row.expectedDurationMs !== expectedDurationMs ||
        !Number.isInteger(row.durationMs) || Math.abs(row.durationMs - expectedDurationMs) > Math.max(1000 / Number(row.fps), 40)) {
      throw Object.assign(new Error(`P12 concat chapter ${row.id} is not bound to its measured P10 input`), {code: "STALE_CHECKPOINT"});
    }
    return {id: row.id, file: row.path, sha256: row.sha256, expectedSeconds: expectedDurationMs / 1000};
  });
  if (entries.some(row => !Number.isFinite(row.expectedSeconds) || row.expectedSeconds <= 0)) throw Object.assign(new Error("P12 chapter manifest has an invalid locked duration"), {code: "QA_BLOCK"});
  const profileBinding=loadDeliveryProfile(root),concatKey=reuseValueHash({chapters:entries.map(row=>({id:row.id,sha256:row.sha256,expectedSeconds:row.expectedSeconds})),graphHash:graph.graphHash,chapterInputs:chapterInputIndex.chapters.map(row=>({id:row.chapterId,sha256:row.sha256})),deliveryProfile:profileBinding.sha256,audioTool:fileHash(safeFile(root,"build/tools/mix_final_audio.mjs")),implementationHash:fileHash(new URL(import.meta.url))});
  const reuseFile=safeFile(root,`build/runtime/qa_reuse/concat/${concatKey}.json`);
  const cached=fs.existsSync(reuseFile)?readJson(root,`build/runtime/qa_reuse/concat/${concatKey}.json`):null;
  const concatRelative = `build/concat_manifest_${episode}.json`;
  const concatManifest = {schemaVersion: 1, episode, runId: context.stageRunId, orderedChapterIds: entries.map(row => row.id), entries, totalExpectedSeconds: entries.reduce((sum, row) => sum + row.expectedSeconds, 0)};
  writeJson(root, concatRelative, concatManifest);
  const listRelative = `videos/${episode}/chapters/concat.txt`, listFile = safeFile(root, listRelative);
  fs.mkdirSync(path.dirname(listFile), {recursive: true});
  const listText = entries.map(row => `file '${safeFile(root, row.file).replaceAll("\\", "/").replaceAll("'", "\\'")}'`).join("\n") + "\n";
  fs.writeFileSync(listFile, listText, {flag: "w"});
  const concatTemp = `videos/${episode}/_tmp_concat.mp4`, finalTemp = `videos/${episode}/_tmp_final.mp4`, finalPath = `videos/${episode}/${episode}_FINAL.mp4`;
  if(acceptsP12ConcatCache({cached,concatKey,finalPath,root})){
    const oracleRelative=`build/runtime/pipeline/${episode}/runs/${context.runId}/delivery/render_oracle.json`,attestationPath=`build/audio_mix_${episode}.json`;
    writeJson(root,oracleRelative,cached.oracle);
    const attestation={...cached.attestation,runId:context.stageRunId,stageRunId:context.stageRunId,pipelineRunId:context.runId};writeJson(root,attestationPath,attestation);
    const basePass={...cached.finalMediaPass,runId:context.stageRunId,renderOracle:{path:oracleRelative,sha256:projectSha(root,oracleRelative)},concatManifest:concatRelative,concatManifestSha256:projectSha(root,concatRelative),audio:{...cached.finalMediaPass.audio,mixAttestation:attestationPath,mixAttestationSha256:projectSha(root,attestationPath)}};
    writeJson(root,"build/final_media_pass.json",basePass);fs.rmSync(safeFile(root,listRelative),{force:true});
    return {status:"PASS",adapterId:"p12-guarded-concat",stageRunId:context.stageRunId,assemblyRunId:hash(`${graph.graphHash}:${concatKey}:${cached.finalHash}`),finalPath,finalHash:cached.finalHash,producerIdentity:{model:"p-stage-runtime",provider:"engine",sessionId:`p12-concat-session-${cached.finalHash}`,requestId:`p12-concat-request-${cached.finalHash}`}};
  }
  command(ffmpegPath(), ["-hide_banner", "-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", safeFile(root, concatTemp)], "P12 chapter concat", {cwd: root});
  const duration = Number(command(ffprobePath(), ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", safeFile(root, concatTemp)], "P12 concat duration probe").stdout.trim());
  if (!Number.isFinite(duration) || duration <= 0 || Math.abs(duration - concatManifest.totalExpectedSeconds) > 0.75) throw Object.assign(new Error("P12 concat duration does not match the locked chapter set"), {code: "QA_BLOCK"});
  command(process.execPath, ["build/tools/mix_final_audio.mjs", "--chapter-owned", "--episode", episode, "--input", concatTemp, "--output", finalTemp], "P12 chapter-owned audio continuity", {cwd: root, env: {...process.env, STAGE_RUN_ID: context.stageRunId, PIPELINE_RUN_ID: context.runId}});
  fs.rmSync(safeFile(root, finalPath), {force: true});
  renameWithRetry(safeFile(root, finalTemp), safeFile(root, finalPath), {removeSourceOnFailure: true});
  const finalHash = projectSha(root, finalPath);
  const audioAttestationPath = `build/audio_mix_${episode}.json`, audioAttestation = readJson(root, audioAttestationPath);
  if (audioAttestation.episode !== episode || audioAttestation.pipelineRunId !== context.runId || audioAttestation.runId !== context.stageRunId || audioAttestation.stageRunId !== context.stageRunId ||
      audioAttestation.outputSha256 !== finalHash || audioAttestation.additionalCueMixApplied !== false || audioAttestation.continuity !== "byte-identical-chapter-owned-audio") {
    throw Object.assign(new Error("P12 chapter-owned audio attestation does not bind this exact assembled final and run"), {code: "STALE_CHECKPOINT"});
  }
  const oracleProfile = loadDeliveryProfile(root).profile;
  const orderedChapterInputs = chapterInputIndex.chapters.map(row => chapterInputById.get(row.chapterId));
  const finalOracle = evaluateRenderOracle({measurement: measureRenderOracle({file: safeFile(root, finalPath), profile: oracleProfile, durationSeconds: duration, ffmpegPath: ffmpegPath()}), profile: oracleProfile, scope: "final",
    staticSpanResolver: () => resolveStaticSpanEvidence({root, runConfig: context.runConfig, renderGraph: graph, chapterInputs: orderedChapterInputs, chapterDurationsMs: manifest.chapters.map(row => row.durationMs), frameRate: oracleProfile.video.frameRate})});
  const oracleRelative = `build/runtime/pipeline/${episode}/runs/${context.runId}/delivery/render_oracle.json`;
  writeJson(root, oracleRelative, {...finalOracle, subjectSha256: finalHash});
  if (!finalOracle.ok) throw Object.assign(new Error(`P12 final render oracle failed: ${finalOracle.findings.map(row => `${row.code}: ${row.message}`).join("; ")}`), {code: "QA_BLOCK"});
  const chapterAudio = entries.map(row => ({path: row.file, sha256: row.sha256}));
  const basePass = {episode, runId: context.stageRunId, final: finalPath, finalSha256: finalHash, durationSeconds: duration,
    renderOracle: {path: oracleRelative, sha256: projectSha(root, oracleRelative)},
    concatManifest: concatRelative, concatManifestSha256: projectSha(root, concatRelative),
    audio: {ownership: "P11_CHAPTER_RENDER", mixAttestation: audioAttestationPath, mixAttestationSha256: projectSha(root, audioAttestationPath),
      chapterAudio, p09CueMixing: "applied-once-in-P11", narrationContinuity: "byte-identical-concat"}};
  writeJson(root, "build/final_media_pass.json", basePass);
  fs.rmSync(safeFile(root, concatTemp), {force: true}); fs.rmSync(safeFile(root, listRelative), {force: true});
  const assemblyRunId = hash(`${graph.graphHash}:${concatKey}:${finalHash}`);
  writeJson(root,`build/runtime/qa_reuse/concat/${concatKey}.json`,{schemaVersion:1,inputHash:concatKey,runId:context.runId,finalPath,finalHash,oracle:{...finalOracle,subjectSha256:finalHash},attestation:audioAttestation,finalMediaPass:basePass});
  return {status: "PASS", adapterId: "p12-guarded-concat", stageRunId: context.stageRunId, assemblyRunId, finalPath, finalHash, producerIdentity: {model: "p-stage-runtime", provider: "engine", sessionId: `p12-concat-session-${finalHash}`, requestId: `p12-concat-request-${finalHash}`}};
}

export function createP12ProductionServices({context} = {}) {
  if (!context?.serviceCapability || context.stageId !== "P12") throw new TypeError("P12 production adapters require the current P12 service capability");
  const root = context.root, episode = context.episode;
  const routes = context.services?.pRouteClients || createPRouteClients({context});
  context.services.finalWatchthroughReviewTransport=createPFinalWatchthroughReviewTransport({context,services:context.services});
  let finalMediaAuditEvidence = null;
  context.services.adapterTools.set("p12-guarded-concat", async request => guardedP12Concat(request));
  context.services.adapterTools.set("p12-final-media-audit", async ({context: active} = {}) => ({status: "PASS", adapterId: "p12-final-media-audit", stageRunId: active.stageRunId,
    value: auditFinalMedia({root: active.root, episode: active.episode})}));
  context.services.adapterTools.set("p12-delivery-verification", async ({context: active} = {}) => ({status: "PASS", adapterId: "p12-delivery-verification", stageRunId: active.stageRunId,
    value: verifyDelivery({root: active.root, episode: active.episode})}));
  return Object.freeze({
    collectP12DeliveryPackageInputs: input => collectP12DeliveryPackageInputs(input),
    writeP12DeliveryPackageArtifacts: input => writeP12DeliveryPackageArtifacts(input),
    prepareP12FinalWatchthrough: input => prepareP12FinalWatchthrough(input),
    runFinalWatchthroughReview: async ({context: active, sheet, packets, exactMediaHashes} = {}) => {
      const transport = active.services?.finalWatchthroughReviewTransport;
      if (typeof transport !== "function") throw Object.assign(new Error("P12 qualified final-watch-through observer is unavailable"), {code: "AUTH_UNAVAILABLE", action: "DEFER", errorClass: "AUTH_UNAVAILABLE"});
      if (!Array.isArray(packets) || !packets.length || !Array.isArray(exactMediaHashes) || !exactMediaHashes.length) throw Object.assign(new Error("P12 final-watch-through media census is incomplete"), {code: "MISSING_FIELD"});
      const expected = [];
      for (const packet of packets) for (const item of [...(packet.frames || []), packet.audio]) {
        const file = safeFile(root, item.path);
        if (!item?.path || !item.sha256 || !fs.existsSync(file) || !fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink() || fileHash(file) !== item.sha256) throw Object.assign(new Error(`P12 watch-through media packet is missing or stale: ${item?.path}`), {code: "STALE_CHECKPOINT"});
        expected.push(item.sha256);
      }
      if (JSON.stringify([...expected].sort()) !== JSON.stringify([...exactMediaHashes].sort())) throw Object.assign(new Error("P12 watch-through exact media hashes differ from the persisted samples"), {code: "STALE_CHECKPOINT"});
      // W515: the critic may attach an optional per-FAIL defect object (schema-validated below); absent verdicts keep the loop heuristics.
      const envelope = await transport({episodeId: active.episode, runId: active.runId, scope: "P12_FINAL_WATCHTHROUGH", packets, sheet, producerId: active.stageRunId,
        producerRequestId: active.stageRunId, root, defectContract: CRITIC_DEFECT_CONTRACT});
      const observed = (envelope?.observedMediaHashes || []).map(value => String(value).replace(/^sha256:/, "")).sort();
      const review = envelope?.review;
      if (!envelope?.reviewerId || envelope.reviewerId === active.stageRunId || !envelope.requestId || !envelope.responseId ||
          JSON.stringify(observed) !== JSON.stringify([...expected].sort()) || review?.observerContract !== "p12-split-watchthrough-v1" || review?.finalSha256 !== sheet.finalSha256 || !Array.isArray(review.verdicts)) {
        throw Object.assign(new Error("P12 final-watch-through observer did not authenticate the exact current JPEG/WAV sample bytes"), {code: "QA_BLOCK"});
      }
      const capability=inspectPFinalWatchthroughCapability({root,policy:active.policy});
      if(capability.status!=="PASS"||review.verdicts.length!==packets.length)throw Object.assign(new Error("P12 split observer qualification or sample coverage is missing"),{code:"QA_BLOCK"});
      for (let index=0;index<packets.length;index++) {
        const row=review.verdicts[index],packet=packets[index],parts=row?.modalityVerdicts;
        const frame=parts?.find(part=>part.authoredBy?.modality==="image/jpeg"),audio=parts?.find(part=>part.authoredBy?.modality==="audio/wav");
        const frameReceipt=frame?.receipt,audioReceipt=audio?.receipt;
        const validImage=frameReceipt?.provider==="gemini"&&frameReceipt.model==="gemini-3.5-flash-lite"&&frameReceipt.taskName==="gemini-watchthrough-image-observer"&&frameReceipt.endpoint==="generateContent"&&frameReceipt.finishReason==="STOP"&&frameReceipt.qualificationFingerprint===capability.qualificationRefs[0];
        const imageHashes=(frameReceipt?.media||[]).map(item=>String(item.sha256).replace(/^sha256:/,""));
        const gemMedia=audioReceipt?.media||[];
        if(row?.beat!==packet.sampleId||!Array.isArray(parts)||parts.length!==2||!frame||!audio||frame.authoredBy.provider!=="gemini"||frame.authoredBy.model!=="gemini-3.5-flash-lite"||audio.authoredBy.provider!=="gemini"||audio.authoredBy.model!=="gemini-3.5-flash-lite"||!validImage||frameReceipt.requestId===active.stageRunId||JSON.stringify(imageHashes)!==JSON.stringify(packet.frames.map(item=>item.sha256))||JSON.stringify(frame.mediaHashes)!==JSON.stringify(packet.frames.map(item=>item.sha256))||audioReceipt?.provider!=="gemini"||audioReceipt?.model!=="gemini-3.5-flash-lite"||audioReceipt?.endpoint!=="generateContent"||audioReceipt?.finishReason!=="STOP"||audioReceipt?.qualificationFingerprint!==capability.qualificationRefs[1]||gemMedia.length!==2||gemMedia[0].sha256!==packet.frames[0].sha256||gemMedia[1].sha256!==packet.audio.sha256||gemMedia[1].mimeType!=="audio/wav"||audioReceipt.requestId===active.stageRunId||JSON.stringify(audio.mediaHashes)!==JSON.stringify([packet.audio.sha256])||row.verdict!==(frame.verdict==="PASS"&&frame.narrationVisualMatch===true&&frame.textOverflow===false&&audio.verdict==="PASS"?"PASS":"FAIL"))throw Object.assign(new Error("P12 sample lacks independent exact JPEG and WAV authorship"),{code:"QA_BLOCK"});
      }
      for (const row of review.verdicts) {
        const defectErrors = validateCriticDefect(row.defect, {verdict: row.verdict, sample: (sheet.samples || []).find(item => item.beat === row.beat), beat: row.beat});
        if (defectErrors.length) throw Object.assign(new Error(`P12 critic defect object is malformed: ${defectErrors.join("; ")}`), {code: "QA_BLOCK"});
      }
      if (!envelope.advertiserFriendlyReview || envelope.advertiserFriendlyReview.finalSha256 !== sheet.finalSha256 || envelope.advertiserFriendlyReview.producerRunId !== sheet.producerRunId || envelope.advertiserFriendlyReview.reviewerRunId !== envelope.reviewerId)
        throw Object.assign(new Error("P12 independent watch-through observer did not return final-bound advertiser-friendly evidence"), {code: "QA_BLOCK"});
      return {finalSha256: sheet.finalSha256, reviewSheetSha256: fileHash(safeFile(root, finalWatchthroughSheetPath(episode))), observedMediaHashes: observed,
        advertiserFriendlyReview: envelope.advertiserFriendlyReview,
        review: {...review, reviewerRunId: envelope.reviewerId}};
    },
    collectDeliveryPackageInputs: input => collectP12DeliveryPackageInputs(input),
    writeDeliveryPackageArtifacts: input => writeP12DeliveryPackageArtifacts(input),
    draftYouTubeMetadata: input => draftP12YouTubeMetadata({...input, routeClients: routes}),
    writeQualifiedDeliveryArtifacts: input => writeQualifiedP12DeliveryArtifacts(input),
    collectStandardsInputs: input => collectP12StandardsInputs(input),
    produceThumbnails: input => produceP12Thumbnails(input),
    prepareFinalWatchthrough: input => prepareP12FinalWatchthrough(input),
    auditChapters: auditP12Chapters,
    reviewMedia: p12ReviewItems,
    review: async ({scope, mediaManifest, episodeId, runId, producerIdentity} = {}) => {
      if(context.policy?.actualMediaReview){
        const transport=context.services?.p12ActualMediaReviewTransport;if(typeof transport!=="function")throw Object.assign(new Error("P12 Gemini actual-media observer is unavailable; no native fallback is permitted"),{code:"AUTH_UNAVAILABLE",errorClass:"AUTH_UNAVAILABLE",action:"DEFER",status:"DEFERRED"});
        const supplied=mediaManifest?.items;if(!Array.isArray(supplied)||!supplied.length)throw Object.assign(new Error("P12 Gemini review requires current media packets"),{code:"MISSING_FIELD"});
        const renderedReviewReceipts=currentP12RenderedReviewReceipts({root,packets:supplied}),packets=supplied.map(({renderedReviewReceipt,...row})=>row),
          review=await transport({episodeId,runId,scope,packets,producerIdentity,renderedReviewReceipts,root});
        const completedReceipts=finalizeP12RenderedReviewReceipts({root,packets:supplied,review});
        if(completedReceipts.length)review.inputHashes={...(review.inputHashes||{}),...Object.fromEntries(completedReceipts.map(row=>[`renderedReviewReceipt:${row.itemId}`,`sha256:${row.sha256}`]))};
        return review;
      }
      const transport = context.services?.p12ActualMediaReviewTransport;
      if (typeof transport !== "function") {
        const error = new Error("P12 independent Luna actual-media transport is unavailable; media review is deferred without spend");
        error.code = "AUTH_UNAVAILABLE"; error.errorClass = "AUTH_UNAVAILABLE"; error.action = "DEFER"; error.status = "DEFERRED";
        error.route = routes.lunaClient;
        throw error;
      }
      const suppliedPackets = mediaManifest?.items;
      const packets=suppliedPackets?.map(({renderedReviewReceipt,...row})=>row);
      if (!Array.isArray(packets) || !packets.length || packets.some(row => !row.path || !hashPattern.test(String(row.sha256 || "").replace(/^sha256:/, "")) ||
          !Array.isArray(row.framePackets) || !row.framePackets.length || row.framePackets.some(item => item.mediaType !== "image/jpeg") ||
          !Array.isArray(row.audioStems) || !row.audioStems.length || row.audioStems.some(item => item.mediaType !== "audio/wav" || item.source !== "P11-audited-chapter-audio"))) {
        throw Object.assign(new Error("P12 actual-media review requires current frame packets and chapter-owned audio stems"), {code: "MISSING_FIELD"});
      }
      const verifyPackets = rows => rows.map(row => {
        const expected = String(row.sha256 || "").replace(/^sha256:/, ""), file = safeFile(root, row.path);
        if (!fs.existsSync(file) || !fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink() || fileHash(file) !== expected) throw Object.assign(new Error(`P12 actual-media review packet is missing or stale: ${row.path}`), {code: "STALE_CHECKPOINT"});
        return expected;
      });
      for (const row of packets) {
        const expected = String(row.sha256 || "").replace(/^sha256:/, ""), sourceFile = safeFile(root, row.path);
        if (!fs.existsSync(sourceFile) || !fs.lstatSync(sourceFile).isFile() || fs.lstatSync(sourceFile).isSymbolicLink() || fileHash(sourceFile) !== expected) {
          throw Object.assign(new Error(`P12 actual-media review source is missing or stale: ${row.path}`), {code: "STALE_CHECKPOINT"});
        }
      }
      const expectedFrameHashes = verifyPackets(packets.flatMap(row => row.framePackets)), expectedAudioHashes = verifyPackets(packets.flatMap(row => row.audioStems));
      const renderedReviewReceipts=currentP12RenderedReviewReceipts({root,packets:suppliedPackets});
      const envelope = await transport({episodeId, runId, scope, packets, producerId: producerIdentity?.sessionId,
        producerRequestId: producerIdentity?.requestId, renderedReviewReceipts, root});
      const expectedHashes = packets.map(row => row.sha256.startsWith("sha256:") ? row.sha256 : `sha256:${row.sha256}`).sort();
      const normalizedHashes = values => Array.isArray(values) ? values.map(value => value.startsWith("sha256:") ? value : `sha256:${value}`).sort() : [];
      const receiptCheck=validateLunaReceipt(envelope?.routeEvidence,{context,taskName:"p12-independent-review",policyHash:context.policy?.productionLunaTransport?.policyHash});
      if (!envelope || !receiptCheck.ok || envelope.producerId !== producerIdentity?.sessionId || !envelope.reviewerId || envelope.reviewerId === envelope.producerId ||
          !envelope.requestId || !envelope.responseId || JSON.stringify(normalizedHashes(envelope.mediaHashes?.frames)) !== JSON.stringify(expectedFrameHashes.map(value => `sha256:${value}`).sort()) ||
          JSON.stringify(normalizedHashes(envelope.mediaHashes?.audio)) !== JSON.stringify(expectedAudioHashes.map(value => `sha256:${value}`).sort()) ||
          envelope.route?.provider !== "codex-subscription" || envelope.route?.model !== "gpt-6-luna" || envelope.route?.transport!==envelope.routeEvidence?.transport || envelope.route?.accountId!==envelope.routeEvidence?.accountId || envelope.route?.reasoningEffort !== "high" ||
          typeof envelope.observedAt !== "string" || !Number.isFinite(Date.parse(envelope.observedAt)) || !["PASS", "FAIL"].includes(envelope.verdict) || !Array.isArray(envelope.findings)) {
        throw Object.assign(new Error("P12 Luna actual-media transport response is missing authentic identities or exact observed frame/audio hashes"), {code: "QA_BLOCK"});
      }
      const reviewerIdentity = {model: envelope.route.model, provider: envelope.route.provider, sessionId: envelope.reviewerId, requestId: envelope.requestId,accountId:envelope.routeEvidence.accountId,transport:envelope.routeEvidence.transport};
      const packetHashes = Object.fromEntries([
        ...expectedFrameHashes.map((value, index) => [`frame:${String(index + 1).padStart(4, "0")}`, `sha256:${value}`]),
        ...expectedAudioHashes.map((value, index) => [`audio:${String(index + 1).padStart(4, "0")}`, `sha256:${value}`]),
      ]);
      const completedReceipts=finalizeP12RenderedReviewReceipts({root,packets:suppliedPackets,review:{reviewerIdentity,requestId:envelope.requestId,responseId:envelope.responseId}});
      return {episodeId, runId, reviewId: `p12-${scope.toLowerCase()}-${envelope.responseId}`, scope,
        producerIdentity, reviewerIdentity, route: envelope.route,routeEvidence:envelope.routeEvidence,accountId:envelope.routeEvidence.accountId,transport:envelope.routeEvidence.transport,
        inputHashes: {...packetHashes,...Object.fromEntries(completedReceipts.map(row=>[`renderedReviewReceipt:${row.itemId}`,`sha256:${row.sha256}`]))},
        observedMediaHashes: expectedHashes, findings: Array.isArray(envelope.findings) ? envelope.findings : [], verdict: envelope.verdict,
        requestId: envelope.requestId, responseId: envelope.responseId, usage: envelope.usage || {available: false}, reviewedAt: envelope.observedAt};
    },
    concat: async ({context: active, chapters, qa, scope}) => {
      const result = await active.services.runPAdapterTool({adapterId: "p12-guarded-concat", tool: "guarded-concat", scope,
        args: {chapters, qa, graphHash: readPArtifact({context: active, stageId: "P10", role: "graph", schema: "RenderGraphV2"}).graphHash}});
      return result;
    },
    creativeAcceptance: async ({context: active, assembly, independentReview}) => {
      if (!independentReview || independentReview.verdict !== "PASS") throw Object.assign(new Error("P12 Opus acceptance requires completed independent media review"), {code: "QA_BLOCK"});
      const creativeIdentity={identitySha256:reuseIdentitySha256(reuseComponentDigests({episode:active.episode,finalSha256:assembly.finalHash,graphHash:assembly.graphHash,chapterManifestHash:assembly.chapterManifestHash,observedMediaHashes:[...independentReview.observedMediaHashes].sort(),findings:independentReview.findings,reviewerRoute:{provider:independentReview.reviewerIdentity?.provider,model:independentReview.reviewerIdentity?.model},policy:active.policy?.actualMediaReview||active.policy?.productionLunaTransport||null,acceptanceRoute:{provider:"claude-local",model:"claude-opus-5-5"},implementationHash:fileHash(new URL(import.meta.url))}))};
      const creativeFile=path.join(root,"build/runtime/qa_reuse/creative",`${creativeIdentity.identitySha256}.json`);
      const prior=readQaCache(creativeFile,creativeIdentity);
      if(prior?.verdict==="PASS"&&prior?.reviewerIdentity?.model==="claude-opus-5-5"&&prior?.reviewerIdentity?.sessionId!==independentReview.reviewerIdentity?.sessionId&&prior?.reviewerIdentity?.requestId!==independentReview.reviewerIdentity?.requestId){
        return {...prior,episodeId:active.episode,runId:active.runId,producerIdentity:independentReview.reviewerIdentity,inputHashes:{...prior.inputHashes,assembly:`sha256:${hash(JSON.stringify(assembly))}`},observedMediaHashes:independentReview.observedMediaHashes,...(independentReview.mediaObservation?{mediaObservation:independentReview.mediaObservation}:{})};
      }
      const prompt = `Review the independent P12 media review for ${active.episode}. Assembly: ${JSON.stringify(assembly)}. Review: ${JSON.stringify(independentReview)}. Return JSON with verdict and findings; identify any concern and do not override missing evidence.`;
      const response = await routes.opusClient.call("p12-creative-acceptance", {userText: prompt, jsonMode: true, requestedOutputTokens: 3000});
      if (response.error) throw Object.assign(new Error(response.reason || "P12 Opus acceptance route failed"), {code: "QA_BLOCK"});
      const parsed=parsePModelJson(response,{root:active.root,taskName:"p12-creative-acceptance"}).value;
      const requestId = response.requestId || response.authoredBy?.requestId || "";
      const identity = {model: response.authoredBy?.model || "claude-opus-5-5", provider: response.authoredBy?.provider || "claude-local", sessionId: response.authoredBy?.sessionId || null, requestId};
      if(independentReview.mediaObservation&&(!identity.requestId||!identity.sessionId||identity.model!=="claude-opus-5-5"||identity.provider!=="claude-local"))throw Object.assign(new Error("P12 Gemini-backed creative acceptance requires the actual non-null Opus session and request identity"),{code:"QA_BLOCK"});
      const creative={episodeId: active.episode, runId: active.runId, reviewId: `p12-creative-${requestId || active.stageRunId}`, scope: "P12_CREATIVE",
        producerIdentity: independentReview.reviewerIdentity, reviewerIdentity: identity, route: {provider: "claude-local", model: "claude-opus-5-5", reasoningEffort: "high"},
        inputHashes: {assembly: `sha256:${hash(JSON.stringify(assembly))}`}, observedMediaHashes: independentReview.observedMediaHashes,
        ...(independentReview.mediaObservation?{mediaObservation:independentReview.mediaObservation}:{}),findings: Array.isArray(parsed.findings) ? parsed.findings : [], verdict: parsed.verdict, requestId,
        responseId: response.responseId || null, usage: response.usage || {available: false}, reviewedAt: new Date().toISOString()};
      if(creative.verdict==="PASS")writeQaCache(creativeFile,creativeIdentity,creative);
      return creative;
    },
    auditFinalMedia: async ({context: active}) => {
      const result = await active.services.runPAdapterTool({adapterId: "p12-final-media-audit", tool: "final-media-audit", scope: "FINAL_MEDIA_AUDIT", args: {}});
      finalMediaAuditEvidence = result.value;
      return result.value;
    },
    packageDelivery: async ({context: active, assembly, independentReview, chapterReview, chapterAudit, audioEvidence: measuredAudioEvidence, watchthrough: watchthroughEvidence} = {}) => {
      if (typeof active.services.p12?.collectDeliveryPackageInputs === "function" && typeof active.services.p12?.writeDeliveryPackageArtifacts === "function") {
        await producePDeliveryPackage({context: active, assembly, chapterAudit, chapterReview, independentReview,
          audioEvidence: measuredAudioEvidence || finalMediaAuditEvidence, services: {...active.services.p12, watchthrough: watchthroughEvidence,
            writeDeliveryPackageArtifacts: input => active.services.p12.writeDeliveryPackageArtifacts({...input, watchthrough: watchthroughEvidence})}});
      }
      const packagePath = `build/runtime/pipeline/${episode}/runs/${active.runId}/delivery/package.json`, packageFile = safeFile(root, packagePath);
      if (!fs.existsSync(packageFile) || !fs.lstatSync(packageFile).isFile() || fs.lstatSync(packageFile).isSymbolicLink()) throw Object.assign(new Error("P12 supplier did not persist the current delivery package"), {code: "MISSING_FIELD"});
      const packageDoc = readJson(root, packagePath);
      if (packageDoc.schemaVersion !== "P12DeliveryPackageV1" || packageDoc.episodeId !== episode || packageDoc.runId !== active.runId || packageDoc.finalSha256 !== assembly.finalHash) throw Object.assign(new Error("P12 supplier package is stale or not bound to the current final"), {code: "STALE_CHECKPOINT"});
      const metadataRelative = DELIVERY_FILES.metadata, metadataFile = safeFile(root, metadataRelative);
      if (!fs.existsSync(metadataFile)) throw Object.assign(new Error("current P12 metadata, chapters, thumbnail, standards, QA and rights/credits producers are unavailable"), {code: "MISSING_FIELD"});
      const metadata = readJson(root, metadataRelative), finalSha256 = projectSha(root, `videos/${episode}/${episode}_FINAL.mp4`);
      if (metadata.status !== "PASS" || metadata.episode !== episode || metadata.pipelineRunId !== active.runId || metadata.finalSha256 !== finalSha256) throw Object.assign(new Error("P12 metadata package is stale, S-era, or not bound to the current final and run"), {code: "STALE_CHECKPOINT"});
      const requiredRoles = ["metadata", "chapters", "thumbnails", "standards", "captionsSrt", "captionsVtt", "endScreen", "cards", "youtubeMetadata", "platformComplianceReceipt", "rightsJson", "rightsMarkdown", "creditsMarkdown", "creditsDocx", "pinnedCommentDraft", "finalWatchthrough", "finalWatchthroughReview", "uploadMaster"];
      const artifacts = {...packageDoc.artifacts};
      if (Object.keys(artifacts).length !== requiredRoles.length || requiredRoles.some(role => !artifacts[role])) throw Object.assign(new Error("P12 delivery package lacks one or more of its eighteen deliverable roles"), {code: "MISSING_FIELD"});
      for (const [role, bindingValue] of Object.entries(artifacts)) {
        if (!bindingValue?.path) throw Object.assign(new Error(`P12 delivery package is missing ${role}`), {code: "MISSING_FIELD"});
        const file = safeFile(root, bindingValue.path);
        if (!fs.existsSync(file) || !fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink()) throw Object.assign(new Error(`P12 delivery artifact is missing or unsafe: ${role}`), {code: "MISSING_FIELD"});
        const sha256 = fileHash(file);
        if (bindingValue.sha256 && bindingValue.sha256 !== sha256) throw Object.assign(new Error(`P12 delivery artifact binding is stale: ${role}`), {code: "STALE_CHECKPOINT"});
        artifacts[role] = {path: bindingValue.path, sha256};
      }
      if (!independentReview || independentReview.verdict !== "PASS" || !chapterReview || chapterReview.verdict !== "PASS" || !chapterAudit || chapterAudit.chapters?.some(row => row.pass !== true)) throw Object.assign(new Error("P12 current semantic/visual QA requires passing actual-media reviews and the complete chapter audit"), {code: "QA_BLOCK"});
      const semanticRelative = `build/runtime/pipeline/${episode}/runs/${active.runId}/delivery/semantic_qa.json`, visualRelative = `build/runtime/pipeline/${episode}/runs/${active.runId}/delivery/visual_qa.json`;
      const actualReviewsRelative = `build/runtime/pipeline/${episode}/runs/${active.runId}/delivery/actual_media_reviews.json`;
      const producerIdentity = {model: "p-stage-runtime", provider: "engine", sessionId: active.stageRunId, requestId: active.stageRunId};
      const semantic = {schemaVersion: "P12SemanticQaV1", episode, runId: active.runId, status: "PASS", finalSha256,
        producerIdentity, reviewerIdentity: independentReview.reviewerIdentity, reviewId: independentReview.reviewId,
        inputHashes: {final: `sha256:${finalSha256}`, observedPackets: `sha256:${hash(JSON.stringify(independentReview.inputHashes))}`}, verdict: independentReview.verdict};
      const visual = {schemaVersion: "P12VisualQaV1", episode, runId: active.runId, status: "PASS", renderGraphHash: chapterAudit.renderGraphHash,
        chapterManifestHash: chapterAudit.chapterManifestHash, producerIdentity, reviewerIdentity: chapterReview.reviewerIdentity,
        reviewId: chapterReview.reviewId, chapterCount: chapterAudit.chapters.length, chapterAuditHash: `sha256:${hash(JSON.stringify(chapterAudit))}`};
      writeJson(root, semanticRelative, semantic); writeJson(root, visualRelative, visual);
      writeJson(root, actualReviewsRelative, {schemaVersion: "P12ActualMediaReviewSetV1", episodeId: episode, runId: active.runId, reviews: [chapterReview, independentReview]});
      artifacts.semanticQa = binding(root, semanticRelative); artifacts.visualQa = binding(root, visualRelative); artifacts.actualMediaReviews = binding(root, actualReviewsRelative);
      if (Object.keys(artifacts).length !== 21) throw Object.assign(new Error("P12 package must bind eighteen delivery roles and three current QA roles"), {code: "MISSING_FIELD"});
      const thumbnail = readJson(root, artifacts.thumbnails.path), chapterPackage = readJson(root, artifacts.chapters.path), watchthrough = readJson(root, artifacts.finalWatchthrough.path), media = readJson(root, DELIVERY_FILES.media);
      if (thumbnail.runId !== active.runId || thumbnail.producerRunId !== active.stageRunId || chapterPackage.episodeId !== episode || chapterPackage.runId !== active.runId ||
          watchthrough.episode !== episode || watchthrough.status !== "PASS" || watchthrough.producerRunId === watchthrough.reviewerRunId ||
          media.finalSha256 !== finalSha256 || semantic.episode !== episode || semantic.runId !== active.runId || semantic.reviewerIdentity?.sessionId === semantic.producerIdentity?.sessionId ||
          visual.episode !== episode || visual.runId !== active.runId || visual.status !== "PASS" || visual.reviewerIdentity?.sessionId === visual.producerIdentity?.sessionId) {
        throw Object.assign(new Error("P12 delivery package contains stale, dummy, or non-independent producer evidence"), {code: "QA_BLOCK"});
      }
      packageDoc.stageRunId = active.stageRunId;
      packageDoc.producerIdentity = {model: "p-stage-runtime", provider: "engine", sessionId: active.stageRunId, requestId: active.stageRunId};
      packageDoc.artifacts = artifacts;
      writeJson(root, packagePath, packageDoc);
      return packageDoc;
    },
    verifyDelivery: async ({root: activeRoot = root, episode: activeEpisode = episode}) => {
      const result = await context.services.runPAdapterTool({adapterId: "p12-delivery-verification", tool: "delivery-verification", scope: "DELIVERY_VERIFY", args: {root: activeRoot, episode: activeEpisode}});
      return result.value;
    },
    producerIdentity: {model: "p-stage-runtime", provider: "engine", sessionId: context.stageRunId, requestId: context.stageRunId},
  });
}

export function createP13ProductionServices({context} = {}) {
  if (!context?.serviceCapability || context.stageId !== "P13") throw new TypeError("P13 production adapters require the current P13 service capability");
  return Object.freeze({
    finalizeEpisode: input => finalizeEpisode(input), validateClose: (root, episode, options) => validateClose(root, episode, options),
    purgeTransientEpisodeMedia: input => purgeTransientEpisodeMedia(input), purgeEpisodeMedia: input => purgeEpisodeMedia(input),
    purgeP13RunMedia: input => purgeP13RunMedia(input), readEpisodeMediaPurgeReceipt: input => readEpisodeMediaPurgeReceipt(input),
    validateEpisodeMediaPurgeReceipt: input => validateEpisodeMediaPurgeReceipt(input),
    revokeDelegation: input => autoRevokeOnBuildCompletion(input), assertNoActiveBuildDelegation: (root, stage) => assertNoActiveBuildDelegation(root, stage),
    writeRetentionReceipt: input => writeRetentionReceipt(input),
  });
}
