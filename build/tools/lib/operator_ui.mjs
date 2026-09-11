import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {executeOperatorCommand, OPERATOR_REAL_CHANNEL, OPERATOR_REAL_EPISODE, projectOperatorState} from "./operator_control.mjs";
import {evaluateBuild1GoalCompletion} from "./build1_goal_completion.mjs";
import {evaluateProfilePackRealCanary} from "./profile_pack.mjs";
import {recordOperatorUiAdoption, validateOperatorUiAdoptionReceipt} from "./operator_ui_adoption.mjs";

const MAX_BODY_BYTES = 64 * 1024;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const SHA256_RE = /^[a-f0-9]{64}$/i;
const shaBytes = value => crypto.createHash("sha256").update(value).digest("hex");
const safeRelativePath = value => {
  const relative = String(value || "").trim().replaceAll("\\", "/");
  if (!relative || path.isAbsolute(relative) || relative.split("/").includes("..")) return null;
  return relative;
};

function boundCurrentFile(root, relative, expectedSha256) {
  const normalized = safeRelativePath(relative), expected = String(expectedSha256 || "").toLowerCase();
  if (!normalized || !SHA256_RE.test(expected)) return {ok: false, path: normalized, reason: "binding is missing or malformed"};
  try {
    const rootReal = fs.realpathSync(path.resolve(root));
    const target = path.resolve(root, ...normalized.split("/"));
    const targetReal = fs.realpathSync(target);
    if (targetReal !== rootReal && !targetReal.startsWith(`${rootReal}${path.sep}`)) return {ok: false, path: normalized, reason: "binding resolves outside the workspace"};
    if (!fs.statSync(targetReal).isFile()) return {ok: false, path: normalized, reason: "bound path is not a file"};
    const bytes = fs.readFileSync(targetReal), actual = shaBytes(bytes);
    return {ok: actual === expected, path: normalized, expectedSha256: expected, actualSha256: actual, bytes, reason: actual === expected ? null : "bound bytes changed"};
  } catch {
    return {ok: false, path: normalized, reason: "bound file is missing or unreadable"};
  }
}

function projectJobQuality(root, job) {
  const finalPath = safeRelativePath(job?.completion?.finalMp4);
  const finalSha256 = String(job?.completion?.finalMp4Sha256 || "").toLowerCase();
  const episode = String(job?.episode || "").trim();
  if (!finalPath || !SHA256_RE.test(finalSha256) || !/^EP\d{3,}$/i.test(episode)) return null;
  const base = {final: {path: finalPath, sha256: finalSha256}, status: "MISSING", packet: null, probe: null, audio: null, contactSheet: null, failures: []};
  const finalPassFile = path.join(root, "build", "final_media_pass.json");
  if (!fs.existsSync(finalPassFile) || !fs.statSync(finalPassFile).isFile()) return {...base, failures: ["final media pass is missing"]};
  let mediaPass;
  try { mediaPass = JSON.parse(fs.readFileSync(finalPassFile, "utf8").replace(/^\uFEFF/, "")); }
  catch { return {...base, status: "INVALID", failures: ["final media pass is malformed"]}; }
  const failures = [];
  const passFinalPath = safeRelativePath(mediaPass?.final), passFinalSha256 = String(mediaPass?.finalSha256 || "").toLowerCase();
  if (mediaPass?.schemaVersion !== 1 || String(mediaPass?.episode || "").toUpperCase() !== episode.toUpperCase()) failures.push("final media pass is foreign or malformed");
  if (passFinalPath !== finalPath || passFinalSha256 !== finalSha256) failures.push("final media pass does not match the completed job final binding");
  const finalBinding = boundCurrentFile(root, passFinalPath, passFinalSha256);
  if (!finalBinding.ok) failures.push(`current final media does not match final media pass: ${finalBinding.reason}`);

  const packetPath = safeRelativePath(mediaPass?.mediaQa?.packet), packetSha256 = String(mediaPass?.mediaQa?.packetSha256 || "").toLowerCase();
  const dashboardPath = safeRelativePath(mediaPass?.mediaQa?.dashboard), dashboardSha256 = String(mediaPass?.mediaQa?.dashboardSha256 || "").toLowerCase();
  const contactPath = safeRelativePath(mediaPass?.mediaQa?.contactSheet), contactSha256 = String(mediaPass?.mediaQa?.contactSheetSha256 || "").toLowerCase();
  const packetBinding = boundCurrentFile(root, packetPath, packetSha256);
  const dashboardBinding = boundCurrentFile(root, dashboardPath, dashboardSha256);
  const contactBinding = boundCurrentFile(root, contactPath, contactSha256);
  if (!packetBinding.ok) failures.push(`media QA packet does not match final media pass: ${packetBinding.reason}`);
  if (!dashboardBinding.ok) failures.push(`media QA dashboard does not match final media pass: ${dashboardBinding.reason}`);
  if (!contactBinding.ok) failures.push(`media QA contact sheet does not match final media pass: ${contactBinding.reason}`);
  const mixPath = safeRelativePath(mediaPass?.audio?.mixAttestation), mixSha256 = String(mediaPass?.audio?.mixAttestationSha256 || "").toLowerCase();
  const musicPath = safeRelativePath(mediaPass?.audio?.musicManifest), musicSha256 = String(mediaPass?.audio?.musicManifestSha256 || "").toLowerCase();
  const sfxPath = safeRelativePath(mediaPass?.audio?.sfxManifest), sfxSha256 = String(mediaPass?.audio?.sfxManifestSha256 || "").toLowerCase();
  const mixBinding = boundCurrentFile(root, mixPath, mixSha256), musicBinding = boundCurrentFile(root, musicPath, musicSha256), sfxBinding = boundCurrentFile(root, sfxPath, sfxSha256);
  if (!mixBinding.ok) failures.push(`audio mix attestation does not match final media pass: ${mixBinding.reason}`);
  if (!musicBinding.ok) failures.push(`music manifest does not match final media pass: ${musicBinding.reason}`);
  if (!sfxBinding.ok) failures.push(`SFX manifest does not match final media pass: ${sfxBinding.reason}`);
  if (mixBinding.ok) {
    try {
      const mix = JSON.parse(mixBinding.bytes.toString("utf8").replace(/^\uFEFF/, ""));
      if (mix.schemaVersion !== 1 || String(mix.episode || "").toUpperCase() !== episode.toUpperCase() || mix.outputSha256 !== passFinalSha256 || safeRelativePath(mix.musicManifest) !== musicPath || String(mix.musicManifestSha256 || "").toLowerCase() !== musicSha256 || safeRelativePath(mix.sfxManifest) !== sfxPath || String(mix.sfxManifestSha256 || "").toLowerCase() !== sfxSha256) failures.push("audio mix attestation does not bind the current final and manifests");
      for (const row of Array.isArray(mix.files) ? mix.files : []) { const source = boundCurrentFile(root, row?.path, row?.sha256); if (!source.ok) failures.push(`audio source proof does not match mix attestation: ${source.reason}`); }
    } catch { failures.push("audio mix attestation is malformed"); }
  }

  let packet = null;
  if (packetBinding.ok) {
    try { packet = JSON.parse(packetBinding.bytes.toString("utf8").replace(/^\uFEFF/, "")); }
    catch { failures.push("media QA packet is malformed"); }
  }
  if (packet) {
    if (packet.schemaVersion !== 1 || packet.status !== "PASS" || String(packet.episode || "").toUpperCase() !== episode.toUpperCase()) failures.push("media QA packet status or episode is invalid");
    if (mediaPass?.runId && packet.runId !== mediaPass.runId) failures.push("media QA packet run identity does not match final media pass");
    const packetFinalPath = safeRelativePath(packet?.final?.path), packetFinalSha256 = String(packet?.final?.sha256 || "").toLowerCase();
    if (packetFinalPath !== passFinalPath || packetFinalSha256 !== passFinalSha256) failures.push("media QA packet final binding does not match final media pass");
    const packetContactPath = safeRelativePath(packet?.visualSamples?.contactSheet), packetContactSha256 = String(packet?.visualSamples?.contactSheetSha256 || "").toLowerCase();
    if (packetContactPath !== contactPath || packetContactSha256 !== contactSha256) failures.push("media QA packet contact-sheet binding does not match final media pass");
    if (packet?.audio?.clippingRisk !== false || !Number.isFinite(packet?.audio?.integratedLufs) || !Number.isFinite(packet?.audio?.truePeakDbfs)) failures.push("media QA audio proof is incomplete or clipped");
  }
  if (failures.length) return {...base, status: "INVALID", failures};
  return {
    ...base,
    status: "PASS",
    packet: {path: packetPath, sha256: packetSha256},
    probe: packet?.probe && typeof packet.probe === "object" ? {durationSeconds: Number.isFinite(Number(packet.probe.durationSeconds)) ? Number(packet.probe.durationSeconds) : null, formatName: packet.probe.formatName || null, videoStreamCount: Number(packet.probe.videoStreamCount ?? 0), audioStreamCount: Number(packet.probe.audioStreamCount ?? 0)} : null,
    audio: {clippingRisk: false, integratedLufs: packet.audio.integratedLufs, truePeakDbfs: packet.audio.truePeakDbfs},
    contactSheet: {path: contactPath, sha256: contactSha256},
    failures: [],
  };
}
function unfinishedJobs(snapshot) {
  return (snapshot?.jobs || []).filter(job => job.location !== "completed" && job.status !== "completed");
}

export function projectOperatorUiState({
  root = process.cwd(),
  operatorProjector = projectOperatorState,
  goalEvaluator = evaluateBuild1GoalCompletion,
  profileCanaryEvaluator = evaluateProfilePackRealCanary,
  adoptionValidator = validateOperatorUiAdoptionReceipt,
} = {}) {
  const snapshot = operatorProjector({root});
  const goal = goalEvaluator({root});
  const profileCanary = profileCanaryEvaluator({root});
  const adoption = adoptionValidator({root, head: goal.currentHead || null});
  const unfinished = unfinishedJobs(snapshot);
  const qualityByJob = Object.fromEntries((snapshot?.jobs || []).filter(job => String(job?.jobId || "").trim()).map(job => [String(job.jobId), projectJobQuality(root, job)]));
  const mutable = snapshot.realProductionAcceptance?.eligible === true && unfinished.length === 1;
  const acceptanceChannel = String(snapshot.realProductionAcceptance?.channel || "configured real channel");
  const acceptanceEpisode = String(snapshot.realProductionAcceptance?.episode || "configured real episode");
  const actionReason = snapshot.realProductionAcceptance?.eligible !== true
    ? `Guarded actions remain disabled until ${acceptanceChannel} ${acceptanceEpisode} is proven on the exact current protected engine.`
    : unfinished.length !== 1
      ? `Guarded actions require exactly one unfinished canonical job; found ${unfinished.length}.`
      : null;
  return {
    schemaVersion: 1,
    kind: "operator-ui-canonical-projection",
    truthBoundary: "UI view only. Canonical durable state remains authoritative; guarded actions delegate to operator_control and this UI owns no production state.",
    snapshot,
    goal: {
      status: goal.status,
      complete: goal.complete === true,
      firstUnmet: goal.firstUnmet || null,
      currentHead: goal.currentHead || null,
      blockers: (goal.rows || []).filter(row => row.ok !== true).map(row => ({id: row.id, detail: row.detail})),
    },
    actions: {
      enabled: mutable,
      reason: actionReason,
      expectedSnapshotSha256: snapshot.snapshotSha256,
      commands: ["run-once", "refresh-cursor"],
      selectedJob: mutable ? {jobId: unfinished[0].jobId, episode: unfinished[0].episode} : null,
    },
    profilePack: {
      workspace: snapshot.channel?.profilePack || null,
      realCanary: profileCanary,
    },
    performanceLearning: snapshot.channel?.performance || {status: "NO_EVIDENCE"},
    qualityByJob,
    adoption: {
      accepted: adoption.ok === true,
      productionProven: false,
      failures: adoption.ok ? [] : adoption.failures,
    },
  };
}

export function operatorUiHtml({adoptionEnabled = false} = {}) {
  return String.raw`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Wassup Doc Operator</title>
  <style>
    :root { font-family: Inter, ui-sans-serif, system-ui, sans-serif; color-scheme: dark; background:#0b0d10; color:#eef1f5; }
    * { box-sizing:border-box; }
    body { margin:0; background:#0b0d10; }
    main { max-width:1400px; margin:0 auto; padding:24px; }
    h1,h2,p { margin-top:0; }
    .bar { display:flex; gap:12px; align-items:center; justify-content:space-between; margin-bottom:18px; }
    .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(280px,1fr)); gap:14px; }
    .card { background:#15191f; border:1px solid #2b313a; border-radius:12px; padding:16px; min-width:0; }
    .wide { grid-column:1 / -1; }
    .pill { display:inline-block; border:1px solid #3a424d; border-radius:999px; padding:3px 9px; font-size:12px; }
    .ok { border-color:#397b56; }
    .bad { border-color:#8b4b4b; }
    .muted { color:#9ca7b6; }
    table { width:100%; border-collapse:collapse; font-size:13px; }
    th,td { padding:8px; text-align:left; border-bottom:1px solid #2a3038; vertical-align:top; }
    code,pre { font-family:ui-monospace,SFMono-Regular,Consolas,monospace; }
    pre { white-space:pre-wrap; overflow-wrap:anywhere; background:#0f1216; border:1px solid #282f38; padding:10px; border-radius:8px; max-height:280px; overflow:auto; }
    button { background:#242b34; color:#f4f6f8; border:1px solid #3a4451; padding:8px 12px; border-radius:8px; cursor:pointer; }
    button:disabled { opacity:.45; cursor:not-allowed; }
    .actions { display:flex; gap:8px; flex-wrap:wrap; }
    ul { margin:8px 0 0; padding-left:20px; }
    .quality-preview { display:block; max-width:360px; max-height:180px; margin-top:8px; border:1px solid #2a3038; border-radius:6px; object-fit:contain; }
    .quality-line { display:block; margin-bottom:4px; }
  </style>
</head>
<body>
<main>
  <div class="bar"><div><h1>Wassup Doc Operator</h1><p class="muted">Canonical durable-state projection. No UI-owned state.</p></div><button id="refresh">Refresh</button></div>
  <div class="grid">
    <section class="card"><h2>Goal</h2><div id="goal"></div></section>
    <section class="card"><h2>ProfilePack / channel context</h2><div id="profile"></div></section>
    <section class="card"><h2>Performance learning</h2><div id="performance"></div></section>
    <section class="card"><h2>Guarded actions</h2><div id="actionStatus" class="muted"></div><div class="actions"><button id="runOnce">Run once</button><button id="refreshCursor">Refresh cursor</button><button id="adopt"${adoptionEnabled ? "" : " disabled"}>Record verified UI adoption</button></div><p id="adoptionStatus" class="muted"></p></section>
    <section class="card wide"><h2>Canonical jobs</h2><div id="jobs"></div></section>
    <section class="card wide"><h2>Blockers</h2><div id="blockers"></div></section>
    <section class="card wide"><h2>Last command</h2><pre id="output">No command sent.</pre></section>
  </div>
</main>
<script>
let state = null;
const byId = id => document.getElementById(id);
const text = (node, value) => { node.textContent = value == null ? "â€”" : String(value); };
function renderJobs(rows) {
  const host = byId("jobs"); host.replaceChildren();
  const table = document.createElement("table"), head = document.createElement("thead"), body = document.createElement("tbody");
  const trh = document.createElement("tr"); ["Location","Job","Episode","Channel","Status","Stage","Failure","Retries","Lease","Output / quality"].forEach(label => { const th=document.createElement("th"); text(th,label); trh.append(th); }); head.append(trh);
  (rows || []).forEach(row => {
    const tr=document.createElement("tr");
    const failure=row.failure?(row.failure.classification+(row.failure.stage?" @ "+row.failure.stage:"")):null;
    const retries=Object.entries(row.retries||{}).filter(([,value])=>Number(value?.retries||0)>0||Number(value?.noProgress||0)>0).map(([stage,value])=>stage+": "+Number(value?.retries||0)+"r/"+Number(value?.noProgress||0)+"np").join(", ")||null;
    const values=[row.location,row.jobId,row.episode,row.channel,row.status,row.lastProgressStage,failure,retries,row.lease&&row.lease.state];
    values.forEach(value=>{const td=document.createElement("td");text(td,value);tr.append(td);});
    const qualityCell=document.createElement("td"), quality=(state.qualityByJob||{})[row.jobId];
    if(row.completion?.finalMp4){const final=document.createElement("span");final.className="quality-line";text(final,"Final: "+row.completion.finalMp4);qualityCell.append(final);}
    if(quality){
      const qa=document.createElement("span");qa.className="quality-line";const parts=["QA: "+quality.status];if(quality.probe?.durationSeconds!=null)parts.push(quality.probe.durationSeconds+"s");if(quality.audio?.integratedLufs!=null)parts.push(quality.audio.integratedLufs+" LUFS");if(quality.audio?.truePeakDbfs!=null)parts.push(quality.audio.truePeakDbfs+" dBTP");if(quality.audio)parts.push("clipping "+(quality.audio.clippingRisk?"risk":"clear"));text(qa,parts.join(" Â· "));qualityCell.append(qa);
      if(quality.failures?.length){const detail=document.createElement("span");detail.className="quality-line muted";text(detail,quality.failures.join("; "));qualityCell.append(detail);}
      if(quality.contactSheet){const image=document.createElement("img");image.className="quality-preview";image.alt="Media QA contact sheet for "+String(row.episode||row.jobId||"job");image.loading="lazy";image.src="/api/quality-preview?jobId="+encodeURIComponent(row.jobId);qualityCell.append(image);}
    }
    if(!qualityCell.childNodes.length)text(qualityCell,null);tr.append(qualityCell);body.append(tr);
  });
  table.append(head,body); host.append(table);
}
function render() {
  if (!state) return;
  const goal = byId("goal"); goal.replaceChildren();
  const badge=document.createElement("span"); badge.className="pill "+(state.goal.complete?"ok":"bad"); text(badge,state.goal.status); goal.append(badge);
  const p=document.createElement("p"); p.className="muted"; text(p,"First unmet: "+(state.goal.firstUnmet||"none")); goal.append(p);
  const profile=state.profilePack||{}; text(byId("profile"), "Workspace: "+(profile.workspace&&profile.workspace.valid?"valid":"not initialized/invalid")+" Â· real canary: "+((profile.realCanary&&profile.realCanary.status)||"NOT_YET_PROVEN"));
  const perf=state.performanceLearning||{}; text(byId("performance"), "Status: "+(perf.status||"NO_EVIDENCE")+(perf.sample?" Â· mature videos: "+(perf.sample.matureVideos||0):""));
  text(byId("actionStatus"), state.actions.enabled?"Actions enabled for the sole unfinished canonical job.":state.actions.reason);
  byId("runOnce").disabled=!state.actions.enabled; byId("refreshCursor").disabled=!state.actions.enabled; byId("adopt").disabled=${adoptionEnabled ? "false" : "true"};
  text(byId("adoptionStatus"), ${adoptionEnabled ? '"Deterministic acceptance has armed this control."' : `"Interactive adoption is disabled. Run npm run operator:ui:accept after exact ${OPERATOR_REAL_CHANNEL} ${OPERATOR_REAL_EPISODE} proof is complete."`});
  document.body.dataset.snapshotSha256=state.snapshot.snapshotSha256;
  renderJobs(state.snapshot.jobs);
  const blockers=byId("blockers"); blockers.replaceChildren(); const ul=document.createElement("ul"); (state.goal.blockers||[]).forEach(row=>{const li=document.createElement("li");text(li,row.id+": "+row.detail);ul.append(li);}); blockers.append(ul);
}
async function load() { const response=await fetch("/api/state",{cache:"no-store"}); if(!response.ok) throw new Error(await response.text()); state=await response.json(); render(); }
async function command(name) {
  if(!state) return;
  const selected=state.actions.selectedJob||{};
  const request={schemaVersion:1,command:name,expectedSnapshotSha256:state.snapshot.snapshotSha256,jobId:selected.jobId||undefined,episode:selected.episode||undefined};
  const response=await fetch("/api/command",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(request)}); const payload=await response.json(); text(byId("output"),JSON.stringify(payload,null,2)); await load();
}
async function adopt() {
  if(!state) return;
  const response=await fetch("/api/adopt",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({expectedSnapshotSha256:state.snapshot.snapshotSha256,activated:true})}); const payload=await response.json(); text(byId("output"),JSON.stringify(payload,null,2)); await load();
}
byId("refresh").addEventListener("click",()=>load().catch(error=>text(byId("output"),error.message)));
byId("runOnce").addEventListener("click",()=>command("run-once").catch(error=>text(byId("output"),error.message)));
byId("refreshCursor").addEventListener("click",()=>command("refresh-cursor").catch(error=>text(byId("output"),error.message)));
byId("adopt").addEventListener("click",()=>adopt().catch(error=>text(byId("output"),error.message)));
load().catch(error=>text(byId("output"),error.message));
</script>
</body>
</html>`;
}

function securityHeaders(contentType) {
  return {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  };
}

function sendBytes(res, status, bytes, contentType) {
  res.writeHead(status, {...securityHeaders(contentType), "Content-Length": bytes.length});
  res.end(bytes);
}

function send(res, status, value) {
  const json = `${JSON.stringify(value, null, 2)}\n`;
  res.writeHead(status, securityHeaders("application/json; charset=utf-8"));
  res.end(json);
}

function allowedHost(req) {
  const raw = String(req.headers.host || "").trim().toLowerCase();
  const host = raw.startsWith("[") ? raw.slice(0, raw.indexOf("]") + 1) : raw.split(":")[0];
  return LOOPBACK_HOSTS.has(host);
}

async function readJsonBody(req) {
  if (!String(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) throw Object.assign(new Error("POST endpoints require application/json"), {statusCode: 415});
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("request body exceeds 64 KiB"), {statusCode: 413});
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); }
  catch { throw Object.assign(new Error("request body is not valid JSON"), {statusCode: 400}); }
}

export function createOperatorUiServer({
  root = process.cwd(),
  host = "127.0.0.1",
  port = 0,
  stateProvider = projectOperatorUiState,
  commandExecutor = executeOperatorCommand,
  adoptionRecorder = recordOperatorUiAdoption,
  adoptionEnabled = false,
} = {}) {
  if (!LOOPBACK_HOSTS.has(host)) throw new Error("operator UI may bind only to loopback");
  const serverInstanceId = `operator-ui-${crypto.randomUUID()}`;
  const server = http.createServer(async (req, res) => {
    try {
      if (!allowedHost(req)) return send(res, 403, {ok: false, error: "operator UI rejects non-loopback Host headers"});
      const url = new URL(req.url || "/", `http://${req.headers.host}`);
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, securityHeaders("text/html; charset=utf-8"));
        return res.end(operatorUiHtml({adoptionEnabled}));
      }
      if (req.method === "GET" && url.pathname === "/api/state") return send(res, 200, stateProvider({root}));
      if (req.method === "GET" && url.pathname === "/api/quality-preview") {
        const jobId = String(url.searchParams.get("jobId") || "");
        const binding = stateProvider({root})?.qualityByJob?.[jobId]?.contactSheet;
        const relative = safeRelativePath(binding?.path), expectedSha256 = String(binding?.sha256 || "").toLowerCase();
        if (!relative || !SHA256_RE.test(expectedSha256)) return send(res, 404, {ok: false, error: "quality preview is unavailable for this job"});
        const target = path.resolve(root, ...relative.split("/")), rootPath = path.resolve(root);
        if ((target !== rootPath && !target.startsWith(`${rootPath}${path.sep}`)) || !fs.existsSync(target) || !fs.statSync(target).isFile()) return send(res, 409, {ok: false, error: "quality preview binding is missing or unsafe"});
        const bytes = fs.readFileSync(target);
        if (shaBytes(bytes) !== expectedSha256) return send(res, 409, {ok: false, error: "quality preview bytes changed after media QA"});
        const ext = path.extname(relative).toLowerCase(), type = ext === ".png" ? "image/png" : "image/jpeg";
        return sendBytes(res, 200, bytes, type);
      }
      if (req.method === "POST" && url.pathname === "/api/command") {
        const request = await readJsonBody(req);
        return send(res, 200, commandExecutor({root, request}));
      }
      if (req.method === "POST" && url.pathname === "/api/adopt") {
        if (!adoptionEnabled) return send(res, 409, {ok: false, error: `interactive adoption is disabled; run npm run operator:ui:accept after exact ${OPERATOR_REAL_CHANNEL} ${OPERATOR_REAL_EPISODE} proof is complete`});
        const request = await readJsonBody(req);
        const receipt = adoptionRecorder({root, expectedSnapshotSha256: request.expectedSnapshotSha256, pageControlActivated: request.activated === true, serverInstanceId});
        return send(res, 200, {ok: true, receipt});
      }
      return send(res, 404, {ok: false, error: "not found"});
    } catch (error) {
      return send(res, Number(error?.statusCode || 409), {ok: false, error: String(error?.message || error)});
    }
  });
  return {
    server,
    serverInstanceId,
    async listen() {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => { server.off("error", reject); resolve(); });
      });
      const address = server.address();
      const boundPort = typeof address === "object" && address ? address.port : port;
      return {host, port: boundPort, url: `http://${host}:${boundPort}/`, serverInstanceId};
    },
    async close() { if (!server.listening) return; await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())); },
  };
}
