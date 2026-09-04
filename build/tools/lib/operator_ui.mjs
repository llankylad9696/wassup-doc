import crypto from "node:crypto";
import http from "node:http";
import {executeOperatorCommand, OPERATOR_REAL_CHANNEL, OPERATOR_REAL_EPISODE, projectOperatorState} from "./operator_control.mjs";
import {evaluateBuild1GoalCompletion} from "./build1_goal_completion.mjs";
import {evaluateProfilePackRealCanary} from "./profile_pack.mjs";
import {recordOperatorUiAdoption, validateOperatorUiAdoptionReceipt} from "./operator_ui_adoption.mjs";

const MAX_BODY_BYTES = 64 * 1024;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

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
const text = (node, value) => { node.textContent = value == null ? "—" : String(value); };
function renderJobs(rows) {
  const host = byId("jobs"); host.replaceChildren();
  const table = document.createElement("table"), head = document.createElement("thead"), body = document.createElement("tbody");
  const trh = document.createElement("tr"); ["Location","Job","Episode","Channel","Status","Stage","Failure","Lease"].forEach(label => { const th=document.createElement("th"); text(th,label); trh.append(th); }); head.append(trh);
  (rows || []).forEach(row => { const tr=document.createElement("tr"); const values=[row.location,row.jobId,row.episode,row.channel,row.status,row.lastProgressStage,row.failure&&row.failure.classification,row.lease&&row.lease.state]; values.forEach(value=>{const td=document.createElement("td");text(td,value);tr.append(td);});body.append(tr); });
  table.append(head,body); host.append(table);
}
function render() {
  if (!state) return;
  const goal = byId("goal"); goal.replaceChildren();
  const badge=document.createElement("span"); badge.className="pill "+(state.goal.complete?"ok":"bad"); text(badge,state.goal.status); goal.append(badge);
  const p=document.createElement("p"); p.className="muted"; text(p,"First unmet: "+(state.goal.firstUnmet||"none")); goal.append(p);
  const profile=state.profilePack||{}; text(byId("profile"), "Workspace: "+(profile.workspace&&profile.workspace.valid?"valid":"not initialized/invalid")+" · real canary: "+((profile.realCanary&&profile.realCanary.status)||"NOT_YET_PROVEN"));
  const perf=state.performanceLearning||{}; text(byId("performance"), "Status: "+(perf.status||"NO_EVIDENCE")+(perf.sample?" · mature videos: "+(perf.sample.matureVideos||0):""));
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
