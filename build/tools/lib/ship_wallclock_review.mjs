import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";
import {validate} from "./schema_check.mjs";
import {auditPreshipExecutions} from "./reuse_audit.mjs";

const safeId = value => /^[a-zA-Z0-9._-]+$/.test(String(value || ""));
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const schema = readJson(new URL("../../schemas/ShipWallclockReviewV1.schema.json", import.meta.url));
const readText = file => { try { return fs.readFileSync(file, "utf8"); } catch (error) { if (error.code === "ENOENT") return ""; throw error; } };
const readShipLog = (file, startedMs) => { try { return fs.statSync(file).mtimeMs >= startedMs ? readText(file) : ""; } catch (error) { if (error.code === "ENOENT") return ""; throw error; } };
const rows = file => readText(file).split(/\r?\n/).filter(Boolean).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
const median = values => { if (!values.length) return null; const sorted = [...values].sort((a, b) => a - b); return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(values.length / 2)]) / 2; };
function commonCacheFile(root) {
  const result = spawnSync("git", ["rev-parse", "--git-common-dir"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  return result.status === 0 ? path.join(path.resolve(root, result.stdout.trim()), "canonical_test_results.json") : path.join(root, "build/runtime/canonical_test_results.json");
}
function contained(root, relativePath) {
  const target = path.resolve(root, relativePath);
  if (!target.startsWith(path.resolve(root) + path.sep)) throw new Error("ship review path escapes root");
  return target;
}
function parseSummary(text) {
  const executionEvents = [...text.matchAll(/^RERUN_REASON /gm)].length;
  const reuseEvents = [...text.matchAll(/^REUSED_TEST /gm)].length;
  if (executionEvents || reuseEvents) return {executed: executionEvents, reused: reuseEvents};
  let executed = 0, reused = 0;
  for (const match of text.matchAll(/^HARDENING_SUMMARY .*?executions=(\d+) reused=(\d+)/gm)) { executed += Number(match[1]); reused += Number(match[2]); }
  for (const match of text.matchAll(/^AFFECTED_TESTS_SUMMARY passed=(\d+) failed=(\d+)/gm)) {
    // Affected summary includes cache hits; count them separately from its PASS rows.
    const block = text.slice(0, match.index), lastPhase = block.slice(Math.max(block.lastIndexOf("PRESHIP_SUITE_INPUTS"), block.lastIndexOf("AFFECTED_TESTS_SUMMARY")) + 1);
    const hits = [...lastPhase.matchAll(/^REUSED /gm)].length;
    reused += hits; executed += Math.max(0, Number(match[1]) + Number(match[2]) - hits);
  }
  return {executed, reused};
}
function testRows(cacheFile, startedMs, endedMs) {
  let records = [];
  try { records = readJson(cacheFile).records || []; } catch {}
  return records.filter(row => {
    const at = Date.parse(row.recordedAt);
    return at >= startedMs && at <= endedMs && Number.isFinite(Number(row.durationMs)) && typeof row.test === "string";
  }).sort((a, b) => Number(b.durationMs) - Number(a.durationMs)).slice(0, 10)
    .map(row => ({test: row.test, seconds: Math.round(Number(row.durationMs) / 10) / 100}));
}
function historyFromSteps(allRows, start, shipReleaseId) {
  const groups = new Map();
  for (const row of allRows) {
    if (row.event !== "release-step" || !row.releaseId || row.releaseId === shipReleaseId || Date.parse(row.endedAt) >= start) continue;
    const group = groups.get(row.releaseId) || []; group.push(row); groups.set(row.releaseId, group);
  }
  const durations = [...groups.values()].map(group => Math.max(...group.map(row => Date.parse(row.endedAt))) - Math.min(...group.map(row => Date.parse(row.startedAt)))).filter(value => Number.isFinite(value) && value >= 0);
  return {ships: durations.length, medianMs: median(durations), bestMs: durations.length ? Math.min(...durations) : null, basis: "release-step-boundary"};
}
function priorReviews(root,start,allSteps=[]){
  const dir=path.join(root,"build/runtime/ship_wallclock_reviews");
  if(!fs.existsSync(dir))return [];
  return fs.readdirSync(dir,{withFileTypes:true}).filter(row=>row.isFile()&&!row.isSymbolicLink()&&row.name.endsWith(".json")).flatMap(row=>{try{const value=readJson(path.join(dir,row.name));if(value.status!=="completed"||Date.parse(value.endedAt)>=start)return [];return [{...value,phases:value.phases||phaseDurations(value.steps||[],allSteps,Date.parse(value.startedAt),Date.parse(value.endedAt))}];}catch{return [];}}).sort((a,b)=>Date.parse(a.endedAt)-Date.parse(b.endedAt));
}
function phaseDurations(steps,allSteps,start,end){
  const result={};
  const selected=steps.filter(row=>row.status!=="not-required");
  for(const step of selected){
    const phase=step.step==="preship"?"preship":["affected","critical","all","stress"].includes(step.step)?"engine:release":step.step;
    result[phase]=(result[phase]||0)+step.durationMs;
  }
  const releaseRows=allSteps.filter(row=>row.event==="release-step"&&Date.parse(row.startedAt)>=start&&Date.parse(row.startedAt)<=end).sort((a,b)=>Date.parse(a.startedAt)-Date.parse(b.startedAt));
  const first=releaseRows[0];
  if(first)result.preflight=Math.max(0,Date.parse(first.startedAt)-start);
  const engineStart=releaseRows.find(row=>["affected","critical","all","stress"].includes(row.step))?.startedAt;
  const syncStart=releaseRows.find(row=>row.step==="sync")?.startedAt;
  if(engineStart&&syncStart)result["engine:release"]=Math.max(0,Date.parse(syncStart)-Date.parse(engineStart));
  const startup=allSteps.filter(row=>row.event==="watcher-startup"&&row.phase==="ready"&&Date.parse(row.startedAt)>=start&&Date.parse(row.startedAt)<=end&&Date.parse(row.endedAt)<=end+10*60*1000).at(-1);
  if(startup)result.restart=startup.durationMs;
  return result;
}
export function shipPhaseTrends(phases,tests,prior){
  const selected=tests.executed+tests.reused;
  return Object.entries(phases).map(([phase,durationMs])=>{
    const comparable=prior.filter(row=>Number(row.tests?.executed)+Number(row.tests?.reused)>=selected&&Number.isFinite(row.phases?.[phase]));
    const best=comparable.sort((a,b)=>a.phases[phase]-b.phases[phase])[0];
    const lastFive=[...comparable.sort((a,b)=>Date.parse(a.endedAt)-Date.parse(b.endedAt)).slice(-4).map(row=>row.phases[phase]),durationMs];
    const monotonic=lastFive.length===5&&lastFive.every((value,index)=>index===0||value>lastFive[index-1]);
    return {phase,durationMs,baselineMs:best?.phases[phase]??null,baselineShipId:best?.shipId??null,comparableShips:comparable.length,monotonic,verdict:(best&&durationMs>best.phases[phase]*1.25)||monotonic?"SLOWER_FOR_SAME_WORK":"OK"};
  });
}
export function reviewWatcherRestart({root,episode,startedMs,endedMs}={}){
  if(!/^EP\d{3}$/.test(String(episode||""))||!Number.isSafeInteger(startedMs)||!Number.isSafeInteger(endedMs)||endedMs<startedMs)throw new Error("invalid watcher restart timing");
  const timingDir=contained(root,"build/runtime/stage_timing");
  const crossEpisode=rows(path.join(timingDir,"release.jsonl"));
  const timing=crossEpisode.some(row=>row.event==="watcher-startup"&&row.phase==="ready")?crossEpisode:rows(path.join(timingDir,`${episode}.jsonl`));
  const prior=timing.filter(row=>row.event==="watcher-startup"&&row.phase==="ready"&&row.status==="observed"&&Date.parse(row.endedAt)<startedMs).map(row=>({shipId:row.eventId,endedAt:row.endedAt,tests:{executed:0,reused:0},phases:{restart:row.durationMs}}));
  const trend=shipPhaseTrends({restart:endedMs-startedMs},{executed:0,reused:0},prior)[0];
  if(trend.verdict==="SLOWER_FOR_SAME_WORK"){
    const dir=contained(root,"build/runtime/repair_queue/ship_wallclock");fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,"restart.json"),`${JSON.stringify({schemaVersion:1,kind:"ship-speed-up",hotspot:"restart",episode,verdict:trend.verdict,trend,latestStartupAt:new Date(endedMs).toISOString()},null,2)}\n`);
  }
  return trend;
}
export function writeShipWallclockReview({root = process.cwd(), channelRoot = null, episode, shipId, releaseId = null, startedMs, endedMs = Date.now(), status, preshipLog = null, releaseLog = null, timingFile = null, cacheFile = null} = {}) {
  root = path.resolve(root);
  if (!safeId(shipId) || !/^EP\d{3}$/.test(String(episode || "")) || !Number.isSafeInteger(Number(startedMs)) || !Number.isSafeInteger(Number(endedMs)) || Number(endedMs) < Number(startedMs) || !["completed", "failed"].includes(status)) throw new Error("invalid ship review identity");
  const start = Number(startedMs), end = Number(endedMs);
  const allSteps = rows(timingFile || path.join(channelRoot || root, `build/runtime/stage_timing/${episode}.jsonl`));
  const budgetConfig = readJson(contained(root, "build/config/duration_budgets.json")).releaseSteps || {};
  const current = allSteps.filter(row => row.event === "release-step" && Date.parse(row.startedAt) >= start && Date.parse(row.endedAt) <= end && (!releaseId || row.releaseId === releaseId));
  const steps = current.map(row => ({step: String(row.step), durationMs: Math.max(0, Number(row.actualMs ?? row.durationMs) || 0), status: String(row.status), budgetMs: Number(budgetConfig[row.step]?.budgetMs) || null}));
  const logs = [readShipLog(preshipLog || path.join(root, ".tmp/preship.log"), start), readShipLog(releaseLog || path.join(root, ".tmp/release.log"), start)];
  const preshipPhases = [...logs[0].matchAll(/^PRESHIP_PHASE ([a-zA-Z0-9_-]+) seconds=(\d+)/gm)].map(match => ({phase: match[1], durationMs: Number(match[2]) * 1000}));
  const tests = logs.map(parseSummary).reduce((sum, row) => ({executed: sum.executed + row.executed, reused: sum.reused + row.reused}), {executed: 0, reused: 0});
  const ledgerPath = path.join(path.dirname(cacheFile || commonCacheFile(root)), "reuse_ledger.jsonl");
  const reuseAudit = auditPreshipExecutions({log: logs.join("\n"), ledgerPath, executedCount: tests.executed});
  console.log(`SHIP_REUSE_AUDIT executed=${reuseAudit.executed} explained=${reuseAudit.explained} defects=${reuseAudit.defects}`);
  for (const row of reuseAudit.audits.filter(row => row.defect)) console.log(`SHIP_REUSE_DEFECT ${row.test} ${row.classification} ${row.component}`);
  const reasonCounts = new Map();
  for (const log of logs) for (const match of log.matchAll(/^RERUN_REASON [^\s]+ ([^\r\n]+)/gm)) reasonCounts.set(match[1], (reasonCounts.get(match[1]) || 0) + 1);
  const rerunReasons = [...reasonCounts].map(([reason, count]) => ({reason, count})).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)).slice(0, 10);
  const criticalTimes = new Map(testRows(cacheFile || commonCacheFile(root), start, end).map(row => [row.test, row.seconds]));
  for (const log of logs) for (const match of log.matchAll(/^(?:PASS|FAIL) ([^\s]+) (\d+(?:\.\d+)?)s(?:\s|$)/gm)) {
    const test = match[1].includes("/") ? match[1] : `build/tools/${match[1]}`;
    criticalTimes.set(test, Math.max(criticalTimes.get(test) || 0, Number(match[2])));
  }
  const criticalPathTests = [...criticalTimes].map(([test, seconds]) => ({test, seconds})).sort((a, b) => b.seconds - a.seconds).slice(0, 10);
  const history = historyFromSteps(allSteps, start, releaseId);
  const phases=phaseDurations(steps,allSteps,start,end);
  const phaseTrends=shipPhaseTrends(phases,tests,priorReviews(root,start,allSteps));
  const overTargetSteps = steps.filter(row => row.budgetMs && row.durationMs > row.budgetMs).map(row => row.step);
  const wallMs = end - start;
  const verdict = reuseAudit.defects > 0 ? "REUSE_DEFECT"
    : rerunReasons.some(row => row.reason === "unchanged-identity-cache-miss") ? "REUSE_MISS"
    : overTargetSteps.length ? "OVER_TARGET"
    : phaseTrends.some(row=>row.verdict==="SLOWER_FOR_SAME_WORK") ? "SLOWER_FOR_SAME_WORK"
    : history.medianMs !== null && wallMs > history.medianMs * 1.2 ? "SLOWER_THAN_HISTORY" : "OK";
  const reviewPath = `build/runtime/ship_wallclock_reviews/${shipId}.json`;
  const topReason = reuseAudit.audits.find(row => row.defect)?.component || rerunReasons[0]?.reason || overTargetSteps[0] || phaseTrends.find(row=>row.verdict==="SLOWER_FOR_SAME_WORK")?.phase || "ship-total";
  const key = crypto.createHash("sha256").update(topReason).digest("hex").slice(0, 16);
  const workItemPath = verdict === "OK" ? null : `plan/orders/auto/ship-wallclock-${key}.json`;
  const record = {schemaVersion: "ShipWallclockReviewV1", episode, shipId, releaseId, status, startedAt: new Date(start).toISOString(), endedAt: new Date(end).toISOString(), wallMs, steps, preshipPhases, phases, phaseTrends, tests, rerunReasons, reuseAudit, criticalPathTests, history, budgets: {overTargetSteps}, verdict, reviewPath, workItemPath};
  const errors = validate(record, schema); if (errors.length) throw new Error(`ship review invalid: ${errors.join("; ")}`);
  const file = contained(root, reviewPath); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  if (workItemPath) {
    const item = contained(root, workItemPath); fs.mkdirSync(path.dirname(item), {recursive: true});
    fs.writeFileSync(item, `${JSON.stringify({schemaVersion: 1, kind: "ship-speed-up", hotspot: topReason, latestReview: reviewPath, verdict, wallMs, tests, steps, phaseTrends, reuseDefects: reuseAudit.audits.filter(row => row.defect)}, null, 2)}\n`);
  }
  return record;
}
export function summarizeShipTrends(root=process.cwd(),limit=5,channelRoot=null){
  if(!Number.isSafeInteger(limit)||limit<1)throw new Error("summary limit must be positive");
  const reviews=priorReviews(path.resolve(root),Infinity).slice(-limit);
  if(!reviews.length)return "No completed ship reviews.";
  const lines=[];
  for(const review of reviews){
    lines.push(`${review.shipId} ${review.wallMs}ms verdict=${review.verdict}`);
    const timing=channelRoot?rows(path.join(channelRoot,`build/runtime/stage_timing/${review.episode}.jsonl`)):[];
    const reconstructed=phaseDurations(review.steps||[],timing,Date.parse(review.startedAt),Date.parse(review.endedAt));
    const phases=review.phaseTrends?{...review.phases,...(reconstructed.restart!=null?{restart:reconstructed.restart}:{})}:reconstructed;
    for(const trend of shipPhaseTrends(phases,review.tests||{executed:0,reused:0},priorReviews(path.resolve(root),Date.parse(review.startedAt),timing)))lines.push(`  ${trend.phase} ${trend.durationMs}ms baseline=${trend.baselineMs??"none"}ms verdict=${trend.verdict} monotonic=${trend.monotonic}`);
  }
  return lines.join("\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2), value = flag => { const index = args.indexOf(flag); return index < 0 ? null : args[index + 1]; };
  if(args.includes("--summary")){console.log(summarizeShipTrends(value("--root")||process.cwd(),Number(value("--last")||5),value("--channel-root")));process.exit(0);}
  const record = writeShipWallclockReview({root: value("--root"), channelRoot: value("--channel-root"), episode: value("--episode"), shipId: value("--ship-id"), releaseId: value("--release-id") || null,
    startedMs: Number(value("--started-ms")), endedMs: Date.now(), status: value("--status"), preshipLog: value("--preship-log"), releaseLog: value("--release-log"), timingFile: value("--timing-file") || null, cacheFile: value("--cache-file") || null});
  const slowest = [...record.steps].sort((a, b) => b.durationMs - a.durationMs)[0];
  console.log(`SHIP_WALLCLOCK_REVIEW ${record.verdict} ${Math.round(record.wallMs / 1000)}s ${slowest?.step || "none"} ${record.criticalPathTests[0]?.test || "none"}`);
  for(const row of record.phaseTrends)console.log(`SHIP_PHASE_TREND ${row.phase} ${row.verdict} ${row.durationMs}ms baseline=${row.baselineMs??"none"}ms`);
}
