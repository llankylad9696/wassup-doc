import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { readPArtifact } from "../lib/p_stage_runtime.mjs";
import { resolvePRecovery } from "../lib/p_recovery_resolver.mjs";
import { listPipelineStageResults, currentPipelineResult } from "../lib/p_pipeline_supervisor.mjs";
import { readStageJournal } from "../lib/stage_journal.mjs";
import { jobDirectoryForEpisode, completedJobDirectoryForEpisode } from "../lib/job_store.mjs";
import { isChannelProject } from "../lib/engine_tree.mjs";
import { loadExecutionMap } from "../execution_map.mjs";
import { allocationUnitId, beatRowCounts } from "../lib/shot_units.mjs";

export const BOARD_STAGE_IDS = Object.freeze(Array.from({ length: 14 }, (_, i) => `P${String(i).padStart(2, "0")}`));
export const BOARD_STATUSES = Object.freeze(["valid", "running", "waiting", "failed", "stale", "not-started", "unknown"]);
export const EPISODE_PATTERN = /^EP\d{3}$/;
export const MEDIA_TYPES = Object.freeze({ ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".m4a": "audio/mp4", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" });
const obj = x => x && typeof x === "object" && !Array.isArray(x) ? x : {};
const arr = x => Array.isArray(x) ? x : [];
const str = x => typeof x === "string" ? x : null;
const readJsonFile = file => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
const toMs = iso => { const n = typeof iso === "string" ? Date.parse(iso) : NaN; return Number.isFinite(n) ? n : null; };
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && Object.getPrototypeOf(value) === Object.prototype) return `{${Object.keys(value).sort((a,b)=>a<b?-1:a>b?1:0).filter(k=>value[k]!==undefined).map(k=>`${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  const encoded = JSON.stringify(value); return encoded === undefined ? "null" : encoded;
}
export function withStateHash(value) { return { ...value, stateHash: `sha256:${crypto.createHash("sha256").update(canonicalJson(value)).digest("hex")}` }; }
export function safeRelativePath(rel) {
  return typeof rel === "string" && rel.length > 0 && !rel.includes("\0") && !path.isAbsolute(rel) && !path.win32.isAbsolute(rel) && !/^[a-z]:/i.test(rel) && rel.replaceAll("\\", "/").split("/").every(x => x && x !== "." && x !== "..");
}
export function deriveStageStatus({ resolverFailed, recoveryState, active, latestAttempt }) {
  if (resolverFailed) return "unknown";
  if (active) return "running";
  if (recoveryState === "COMPLETED_VALID") return "valid";
  if (recoveryState === "COMPLETED_STALE") return "stale";
  if (latestAttempt?.status === "BLOCKED") return "failed";
  if (["DEFERRED", "BACKOFF"].includes(latestAttempt?.status)) return "waiting";
  return "not-started";
}
function pointerFor(root, episode) {
  const p = readJsonFile(path.join(root, "build/runtime/pipeline", episode, "current.json"));
  return p?.schemaVersion === "PipelinePointerV1" && p.episodeId === episode && typeof p.jobId === "string" && p.jobId && typeof p.runId === "string" && p.runId ? p : null;
}
function projectName(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, "build/channel_project.json"), "utf8")); } catch { return null; }
}
function readJob(root, episode, jobId) {
  for (const fn of [jobDirectoryForEpisode, completedJobDirectoryForEpisode]) try {
    const j = readJsonFile(path.join(fn(root, episode, jobId), "job.json"));
    if (j) return { jobId: j.jobId ?? null, state: j.state ?? null, pipelineId: j.pipelineId ?? null };
  } catch {}
  return null;
}
function readJournal(root) {
  const file = path.join(root, "build/stage_journal.json");
  if (!fs.existsSync(file)) return { active: {}, history: [] };
  try { const j = readStageJournal(root); return { active: obj(j.active), history: arr(j.history) }; }
  catch (e) { return { active: {}, history: [], error: String(e.message) }; }
}
function readSpend(root, episode, issues) {
  const rows = [], file = path.join(root, "build/analytics/llm_spend.jsonl");
  try { if (fs.existsSync(file)) fs.readFileSync(file, "utf8").split(/\r?\n/).forEach((line, i) => { if (!line.trim()) return; try { const r = JSON.parse(line); if (r.episode === episode) rows.push(r); } catch { issues.push({ stageId: null, role: "spend", message: `llm_spend.jsonl line ${i + 1} is not valid JSON` }); } }); } catch {}
  const legacy = readJsonFile(path.join(root, "build/analytics/llm_spend.json"));
  for (const r of arr(legacy?.entries)) if (r.episode === episode) rows.push(r);
  return rows;
}
function mediaEntry(root, rel, purged, episode) {
  const file = typeof rel === "string" && safeRelativePath(rel) ? path.resolve(root, rel) : "";
  let available = false;
  try { available = Boolean(file && file.startsWith(path.resolve(root) + path.sep) && fs.statSync(file).isFile()); } catch {}
  return { path: rel ?? null, url: typeof rel === "string" ? `/api/file?episode=${episode}&path=${encodeURIComponent(rel)}` : null, available, reason: available ? null : purged ? "purged" : "missing" };
}
function artifactReader(root, pointer, issues, receipts) {
  const memo = new Map();
  return (stageId, role, schema) => {
    if (!receipts[stageId]) return null;
    const key = `${stageId}\0${role}`; if (memo.has(key)) return memo.get(key);
    let result = null;
    try { result = readPArtifact({ context: { root: path.resolve(root), episode: pointer.episodeId, jobId: pointer.jobId, runId: pointer.runId, paths: { receipts: path.join(root, "build/runtime/pipeline", pointer.episodeId, "receipts") } }, stageId, role, schema }); }
    catch (e) { issues.push({ stageId, role, message: String(e.message) }); }
    memo.set(key, result); return result;
  };
}
const payload = x => x?.payload ?? x?.artifact ?? x;
const items = x => arr(payload(x)?.items);
const assets = x => arr(payload(x)?.assets);
function readReceiptSet(root, ep) { const out = {}; for (const id of BOARD_STAGE_IDS) out[id] = readJsonFile(path.join(root, "build/runtime/pipeline", ep, "receipts", `${id}.json`)); return out; }
function attemptRows(root, ep, runId) {
  const grouped = new Map();
  try { for (const entry of listPipelineStageResults({ root, episode: ep }) || []) {
    const f = typeof entry === "string" ? entry : entry.path;
    if (!f) continue;
    const norm = f.replaceAll("\\", "/"), marker = `/runs/${runId}/stages/`, at = norm.indexOf(marker); if (at < 0) continue;
    const seg = norm.slice(at + marker.length).split("/"); if (seg.length < 4 || !BOARD_STAGE_IDS.includes(seg[0])) continue;
    const stageId = seg[0], stageRunId = seg[2];
    const result = currentPipelineResult({ root, episode: ep, runId, stageId, stageRunId }); if (!result) continue;
    let mtimeMs = 0; try { mtimeMs = fs.statSync(f).mtimeMs; } catch {}
    if (!grouped.has(stageId)) grouped.set(stageId, []); grouped.get(stageId).push({ stageRunId, status: result.status, errorCode: result.error?.code ?? null, errorMessage: result.error?.message ?? null, nextEligibleAt: result.nextEligibleAt ?? null, mtimeMs });
  } } catch {}
  for (const rows of grouped.values()) rows.sort((a,b)=>a.mtimeMs-b.mtimeMs || (a.stageRunId < b.stageRunId ? -1 : a.stageRunId > b.stageRunId ? 1 : 0));
  return grouped;
}
function stageJournalRecords(journal) {
  const records = [...Object.values(journal.active || {}), ...Object.values(journal.history || [])], map = new Map();
  for (const r of records) if (r?.runId) map.set(r.runId, r); return { records, byRunId: map };
}
function modelCallsFor(receipt, stageId) { return arr(receipt?.modelCalls).map(c => ({ stageId, taskName: c.taskName ?? null, provider: c.provider ?? null, model: c.model ?? null, transport: c.transport ?? null, requestId: c.requestId ?? null })); }
function sumSpend(rows) {
  const groups = new Map(); let unpricedCalls = 0, totalUsd = 0;
  for (const r of rows) {
    const key = [r.task ?? "", r.provider ?? "", r.model ?? ""].join("\0");
    if (!groups.has(key)) groups.set(key, { task:r.task??null, provider:r.provider??null, model:r.model??null, calls:0, errors:0, promptTokens:0, completionTokens:0, cachedTokens:0, costUsd:0, durationMs:0 });
    const g = groups.get(key); g.calls++; if (r.outcome === "error") g.errors++;
    for (const k of ["promptTokens","completionTokens","cachedTokens","costUsd","durationMs"]) g[k] += Number(r[k] || 0);
    if (r.priced !== true && [r.promptTokens,r.completionTokens,r.cachedTokens].some(x=>Number(x||0)>0)) unpricedCalls++;
    totalUsd += Number(r.costUsd || 0);
  }
  const byTask = [...groups.values()].map(g=>({...g,costUsd:Number(g.costUsd.toFixed(6))})).sort((a,b)=>b.costUsd-a.costUsd || String(a.task).localeCompare(String(b.task)));
  return { rows: rows.length, totalUsd: Number(totalUsd.toFixed(6)), unpricedCalls, byTask };
}
function resolveRecoveryFor(root, episode, resolveRecovery) { return resolveRecovery({ root, episode }); }
export function readProject(root) {
  const kind = isChannelProject(root) ? "channel" : "engine", channelFile = kind === "channel" ? projectName(root) : null;
  return { schemaVersion:"BoardProjectV1", root:path.resolve(root), kind, channel:kind === "channel" ? { slug:channelFile?.slug ?? null, name:channelFile?.name ?? null } : null };
}
export function buildEpisodeState(root, episode, { resolveRecovery = resolvePRecovery } = {}) {
  const initial = { schemaVersion:"BoardEpisodeV1", episodeId:episode, found:false, issues:[] };
  if (!EPISODE_PATTERN.test(String(episode))) return withStateHash({ ...initial, issues:[{stageId:null,role:"episode",message:"episode id is not canonical"}] });
  const pointer = pointerFor(root, episode);
  if (!pointer) return withStateHash({ ...initial, issues:[{stageId:null,role:"episode",message:"no pipeline pointer (current.json) for this episode"}] });
  const issues=[], receipts=readReceiptSet(root,episode), read=artifactReader(root,pointer,issues,receipts); let mapNames=new Map();
  try { mapNames = new Map(loadExecutionMap(root).stages.map(s=>[s.id,s.name])); } catch(e) { issues.push({stageId:null,role:"execution-map",message:String(e.message)}); }
  let recoveryStates=new Map(), resolverFailed=false;
  try { const rec=resolveRecoveryFor(root,episode,resolveRecovery); recoveryStates=new Map(arr(rec.states).map(s=>[s.id,s])); }
  catch(e) { resolverFailed=true; issues.push({stageId:null,role:"recovery",message:String(e.message)}); }
  const journal=readJournal(root); if(journal.error) issues.push({stageId:null,role:"stage-journal",message:journal.error});
  const active=Object.values(journal.active||{}).filter(r=>BOARD_STAGE_IDS.includes(r.stage)&&r.details?.jobId===pointer.jobId), {byRunId}=stageJournalRecords(journal), attempts=attemptRows(root,episode,pointer.runId);
  const rail=BOARD_STAGE_IDS.map(stageId=>{
    const rec=receipts[stageId], recov=recoveryStates.get(stageId), running=active.find(r=>r.stage===stageId), rows=attempts.get(stageId)||[], latest=rows.at(-1)||null;
    const status=deriveStageStatus({resolverFailed,recoveryState:recov?.state,active:running,latestAttempt:latest});
    const jr=rec?.stageRunId ? byRunId.get(rec.stageRunId) : null, startedAt=jr?.startedAt ?? null;
    const endedAt=jr ? (jr.completedAt ?? jr.failedAt ?? (jr.event ? jr.updatedAt : null)) : rec?.completedAt ?? null;
    const start=toMs(startedAt), end=toMs(endedAt);
    return {stageId,name:mapNames.get(stageId)??null,status,recoveryState:recov?.state??null,errors:arr(recov?.errors),stageRunId:rec?.stageRunId??running?.runId??null,startedAt:status==="running"?(running?.startedAt??startedAt):startedAt,endedAt,durationMs:start!==null&&end!==null?end-start:null,heartbeatAt:status==="running"?(running?.updatedAt??null):null,completedAt:rec?.completedAt??null,workUnits:arr(rec?.workUnits).length,modelCalls:modelCallsFor(rec,stageId).map(({stageId,...c})=>c),attempts:rows.map(({mtimeMs,...a})=>a)};
  });
  const times=rail.flatMap(r=>[r.startedAt,r.endedAt].filter(Boolean)).map(x=>({x,n:toMs(x)})).filter(x=>x.n!==null).sort((a,b)=>a.n-b.n), durations=rail.map(r=>r.durationMs).filter(Number.isFinite);
  const wallClock={firstStartAt:rail.map(r=>r.startedAt).filter(Boolean).sort((a,b)=>toMs(a)-toMs(b))[0]??null,lastEndAt:rail.map(r=>r.endedAt).filter(Boolean).sort((a,b)=>toMs(b)-toMs(a))[0]??null,totalMs:times.length>1?times.at(-1).n-times[0].n:null,sumStageMs:durations.reduce((a,b)=>a+b,0)};
  const scriptPkg=payload(read("P01","script-package","ScriptPackageV2")), reqs=arr(payload(read("P03","requirements","VisualRequirementSetV1"))?.requirements), beats=arr(scriptPkg?.beats), chapters=arr(scriptPkg?.chapters);
  const script={available:Boolean(scriptPkg),chapters:chapters.map(ch=>({chapterId:ch.chapterId??null,title:ch.title??null,beats:arr(ch.beatIds).map(beatId=>{const b=beats.find(x=>x.beatId===beatId), rs=reqs.filter(r=>r.kind==="base"&&r.beatId===beatId), starts=rs.map(r=>r.timing?.startMs).filter(Number.isFinite), ends=rs.map(r=>r.timing?.endMs).filter(Number.isFinite);return {beatId,narration:b?.narration??null,startMs:starts.length?Math.min(...starts):null,endMs:ends.length?Math.max(...ends):null,shotCount:rs.length,claimCount:arr(b?.claimIds).length};})}))};
  const allocation=read("P08","allocation","StoryboardAllocationV1")??read("P07","allocation","StoryboardAllocationV1"), candidates=items(read("P05","candidates","PipelineArtifactSetV1")).length?items(read("P05","candidates","PipelineArtifactSetV1")):items(read("P04","candidates","PipelineArtifactSetV1")), checks=items(read("P05","checks","PipelineArtifactSetV1")), chosen=arr(payload(allocation)?.beats), material=assets(read("P05","source-materializations","AssetMaterializationManifestV1")), p08assets=assets(read("P08","assets","AssetMaterializationManifestV1"));
  let shotSource=allocation? (receipts.P08 && payload(read("P08","allocation","StoryboardAllocationV1"))?"P08":"P07"):null;
  const units=allocation?chosen.slice().sort((a,b)=>(a.wordStartMs??0)-(b.wordStartMs??0)||String(a.beatId).localeCompare(String(b.beatId))).map(row=>{
    const cand=candidates.find(c=>c.candidateId===row.candidateId), assetRow=p08assets.find(a=>a.candidateId===row.candidateId)||material.find(a=>a.candidateId===row.candidateId), asset=assetRow?{...mediaEntry(root,assetRow.path,rail[13].status==="valid",episode),kind:assetRow.kind??null}:null;
    const alternatives=[...new Map(checks.filter(c=>arr(row.opportunityIds).includes(c.requirementId)&&c.candidateId!==row.candidateId).map(c=>[c.candidateId,c])).values()].map(c=>({candidateId:c.candidateId??null,providerId:candidates.find(x=>x.candidateId===c.candidateId)?.providerId??null,decision:c.decision??null,label:c.decision==="REJECT"?"rejected":"not chosen",score:c.luna?.score??null,reasons:arr(c.checks).filter(x=>["REJECT","UNKNOWN","INVALID"].includes(x.status)).map(x=>({type:x.type??null,status:x.status??null,reason:x.reason??null}))})).sort((a,b)=>(a.label==="rejected"?-1:1)-(b.label==="rejected"?-1:1)||String(a.candidateId).localeCompare(String(b.candidateId)));
    return {unitId:allocationUnitId(row,beatRowCounts(chosen)),beatId:row.beatId??null,wordStartMs:row.wordStartMs??null,wordEndMs:row.wordEndMs??null,candidateId:row.candidateId??null,treatmentId:row.treatmentId??null,rationale:row.rationale??null,opportunityIds:arr(row.opportunityIds),planned:false,candidate:cand?{providerId:cand.providerId??null,mediaType:cand.mediaType??null,license:cand.rights?.license??null,sourceUrl:cand.sourceUrl??null,thumbnailUrl:cand.thumbnailUrl??null}:null,asset,alternatives};
  }):reqs.filter(r=>r.kind==="base").sort((a,b)=>(a.timing?.startMs??0)-(b.timing?.startMs??0)).map(r=>({unitId:r.ruleId??r.opportunityId,beatId:r.beatId??null,wordStartMs:r.timing?.startMs??null,wordEndMs:r.timing?.endMs??null,candidateId:null,treatmentId:null,rationale:null,opportunityIds:[r.opportunityId].filter(Boolean),planned:true,candidate:null,asset:null,alternatives:[]}));
  if(!allocation&&units.length) shotSource="P03";
  const modelCalls=rail.flatMap(r=>modelCallsFor(receipts[r.stageId],r.stageId));
  const byProvider=new Map(); for(const c of candidates){const p=c.providerId??"unknown";if(!byProvider.has(p))byProvider.set(p,{providerId:p,total:0,eligible:new Set(),rejected:new Set(),selected:new Set()});byProvider.get(p).total++;}
  for(const c of checks){const provider=candidates.find(x=>x.candidateId===c.candidateId)?.providerId??"unknown",g=byProvider.get(provider);if(g){if(c.decision==="ELIGIBLE_FOR_EDITORIAL_REVIEW")g.eligible.add(c.candidateId);if(c.decision==="REJECT")g.rejected.add(c.candidateId);}}
  for(const row of chosen){const p=candidates.find(x=>x.candidateId===row.candidateId)?.providerId??"unknown";if(byProvider.has(p))byProvider.get(p).selected.add(row.candidateId);}
  const providerCandidates=[...byProvider.values()].map(g=>({providerId:g.providerId,total:g.total,eligible:g.eligible.size,rejected:g.rejected.size,selected:g.selected.size})).sort((a,b)=>String(a.providerId).localeCompare(String(b.providerId)));
  const spend=sumSpend(readSpend(root,episode,issues));
  const purged=rail[13].status==="valid", chapterManifest=payload(read("P11","chapter-render-manifest","ChapterRenderManifestV1")), audit=payload(read("P11","chapter-audit","PChapterAuditV1")), chapterRows=arr(chapterManifest?.chapters), renders={chapters:chapterRows.map(c=>{const m=mediaEntry(root,c.path,purged,episode);return {chapterId:c.id??c.chapterId??null,...m,durationMs:c.durationMs??null,expectedDurationMs:c.expectedDurationMs??null,fps:c.fps??null,codec:c.codec??null,canvas:c.canvas??null,auditPass:arr(audit?.chapters).find(x=>x.chapterId===(c.id??c.chapterId))?.pass??null};}),final:null};
  const verify=payload(read("P12","verification","DeliveryVerificationV3")); if(verify?.final) renders.final={...mediaEntry(root,verify.final.path,purged,episode),sha256:verify.final.sha256??null};
  const audit12=payload(read("P12","chapter-audit","PChapterAuditV1"))??audit;
  const chapterAudit=arr(audit12?.chapters).map(c=>({chapterId:c.chapterId??null,pass:c.pass??null,failed:arr(c.checks).filter(x=>x.status==="FAIL").map(x=>x.id)}));
  const reviews=[]; for(const [stage,role] of [["P07","review"],["P08","review"]]) {const r=payload(read(stage,role,"PIndependentReviewV1"));if(r)reviews.push({stageId:stage,reviewId:r.reviewId??null,scope:r.scope??null,verdict:r.verdict??null,findings:arr(r.findings).map(f=>({itemId:f.itemId??null,code:f.code??null,severity:f.severity??null}))});}
  for(const r of arr(payload(read("P12","reviews","PIndependentReviewSetV1"))?.reviews))reviews.push({stageId:"P12",reviewId:r.reviewId??null,scope:r.scope??null,verdict:r.verdict??null,findings:arr(r.findings).map(f=>({itemId:f.itemId??null,code:f.code??null,severity:f.severity??null}))});
  const ref=x=>x?{path:x.path??null,sha256:x.sha256??null}:null;
  return withStateHash({schemaVersion:"BoardEpisodeV1",episodeId:episode,found:true,jobId:pointer.jobId,runId:pointer.runId,jobState:readJob(root,episode,pointer.jobId)?.state??null,project:{kind:readProject(root).kind},rail,wallClock,script,shots:{source:shotSource,units},providers:{modelCalls,candidates:providerCandidates},spend,renders,qa:{chapterAudit,reviews,delivery:verify?{status:verify.status??null,verifiedAt:verify.verifiedAt??null,semanticQa:ref(verify.semanticQa),visualQa:ref(verify.visualQa),standardsAudit:ref(verify.standardsAudit)}:null},issues});
}
export function listEpisodes(root, { resolveRecovery = resolvePRecovery } = {}) {
  const dir=path.join(root,"build/runtime/pipeline"); let names=[];try{names=fs.readdirSync(dir,{withFileTypes:true}).filter(d=>d.isDirectory()&&EPISODE_PATTERN.test(d.name)).map(d=>d.name).sort();}catch{}
  const episodes=[];
  for(const episodeId of names){const p=pointerFor(root,episodeId);if(!p)continue;const state=buildEpisodeState(root,episodeId,{resolveRecovery}),valid=state.rail.filter(r=>r.status==="valid").length, first=state.rail.find(r=>r.status!=="valid");let status=state.rail.some(r=>r.status==="running")?"running":state.rail[13]?.status==="valid"?"complete":state.rail.some(r=>["failed","stale"].includes(r.status))?"blocked":valid?"in-progress":"not-started";
    episodes.push({episodeId,jobId:state.jobId,runId:state.runId,jobState:state.jobState,status,stagesValid:valid,stagesTotal:14,currentStage:first?.stageId??null,finalAvailable:state.renders.final?.available===true,lastEndAt:state.wallClock.lastEndAt});}
  return withStateHash({schemaVersion:"BoardLibraryV1",project:readProject(root),episodes});
}
export function buildTimeline(root, episode) {
  const empty={schemaVersion:"BoardTimelineV1",episodeId:episode,runId:null,startAt:null,endAt:null,spans:[],events:[]}; const p=EPISODE_PATTERN.test(String(episode))?pointerFor(root,episode):null;if(!p)return withStateHash(empty);
  const receipts=readReceiptSet(root,episode), journal=readJournal(root), {records}=stageJournalRecords(journal), runs=new Set(Object.values(receipts).filter(Boolean).map(r=>r.stageRunId));
  for(const list of attemptRows(root,episode,p.runId).values())for(const a of list)runs.add(a.stageRunId);
  for(const r of Object.values(journal.active||{}))if(r.details?.jobId===p.jobId)runs.add(r.runId);
  const spans=[];for(const r of records)if(runs.has(r.runId)&&BOARD_STAGE_IDS.includes(r.stage))spans.push({stageId:r.stage,stageRunId:r.runId,startAt:r.startedAt??null,endAt:r.completedAt??r.failedAt??(r.event?r.updatedAt:null),outcome:r.event??"running"});
  for(const stageId of BOARD_STAGE_IDS){const receipt=receipts[stageId];if(receipt&&!spans.some(s=>s.stageId===stageId&&s.stageRunId===receipt.stageRunId))spans.push({stageId,stageRunId:receipt.stageRunId,startAt:null,endAt:receipt.completedAt??null,outcome:"completed"});}
  const events=[];for(const s of spans){if(s.startAt)events.push({at:s.startAt,stageId:s.stageId,stageRunId:s.stageRunId,kind:"start"});if(s.endAt)events.push({at:s.endAt,stageId:s.stageId,stageRunId:s.stageRunId,kind:s.outcome==="completed"?"complete":s.outcome});}
  events.sort((a,b)=>(toMs(a.at)??0)-(toMs(b.at)??0)||a.stageId.localeCompare(b.stageId));spans.sort((a,b)=>a.stageId.localeCompare(b.stageId)||(toMs(a.startAt)??0)-(toMs(b.startAt)??0));
  return withStateHash({schemaVersion:"BoardTimelineV1",episodeId:episode,runId:p.runId,startAt:events[0]?.at??null,endAt:events.at(-1)?.at??null,spans,events});
}
export function referencedMediaPaths(state) {
  const rels=[...arr(state?.shots?.units).map(u=>u.asset?.path),...arr(state?.renders?.chapters).map(c=>c.path),state?.renders?.final?.path];return new Set(rels.filter(rel=>typeof rel==="string"&&MEDIA_TYPES[path.extname(rel).toLowerCase()]));
}
export function resolveMediaFile(root,state,rel) {
  if(typeof rel!=="string"||!safeRelativePath(rel))return {ok:false,status:403,reason:"unsafe path"};const base=path.resolve(root),resolved=path.resolve(root,rel);
  if(!resolved.startsWith(base+path.sep))return {ok:false,status:403,reason:"path escapes the project root"};
  if(!referencedMediaPaths(state).has(rel))return {ok:false,status:404,reason:"file is not referenced by this episode"};const type=MEDIA_TYPES[path.extname(rel).toLowerCase()];if(!type)return {ok:false,status:404,reason:"not a media file"};
  try{const realRoot=fs.realpathSync(root),real=fs.realpathSync(resolved);if(!real.startsWith(realRoot+path.sep))return {ok:false,status:403,reason:"path escapes the project root"};const stat=fs.lstatSync(resolved);if(!stat.isFile())return {ok:false,status:404,reason:"file is missing"};return {ok:true,file:resolved,size:stat.size,type};}catch{return {ok:false,status:404,reason:"file is missing"};}
}
