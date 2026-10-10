(() => {
  "use strict";
  const $ = (selector, root = document) => root.querySelector(selector);
  const nodes = {
    channel: $("[data-channel]"), episode: $("[data-episode]"), run: $("[data-run]"), observed: $("[data-observed]"),
    interval: $("[data-interval]"), refreshStatus: $("[data-refresh-status]"), refreshDot: $("[data-refresh-dot]"),
    stale: $("[data-stale]"), note: $("[data-selection-note]"), stages: $("[data-stages]"), jobs: $("[data-jobs]"),
    routes: $("[data-routes]"), release: $("[data-release]"), cost: $("[data-cost]"), diagnostics: $("[data-diagnostic-list]"),
    diagnosticCount: $("[data-diagnostic-count]"), sources: $("[data-sources]"), logs: $("[data-logs]"), stdout: $("[data-stdout]"), stderr: $("[data-stderr]")
  };
  let current = null;
  let inFlight = false;
  let timer = null;
  let lastSuccess = null;
  let requestedEpisode = "";
  const expanded = new Set();

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = String(text);
    if (className) node.className = className;
    return node;
  }
  function value(value, fallback = "Unknown") { return value === null || value === undefined || value === "" ? fallback : String(value); }
  function localDate(input) {
    if (!input || !Number.isFinite(Date.parse(input))) return "Unknown";
    const date = new Date(input);
    return `${date.toLocaleString()} (UTC ${date.toISOString()})`;
  }
  function duration(record) {
    if (!record || !Number.isFinite(record.ms)) return "Unknown";
    const seconds = Math.floor(record.ms / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const short = hours ? `${hours} h ${minutes % 60} min` : minutes ? `${minutes} min ${seconds % 60} sec` : `${seconds} sec`;
    const label = record.kind === "elapsed" ? "elapsed" : record.kind === "completed" ? "completed" : "observed";
    return `${short} (${label}; ${record.basis || "unknown basis"})`;
  }
  function cell(row, child) { const td = el("td"); if (child instanceof Node) td.append(child); else td.textContent = value(child); row.append(td); return td; }
  function line(container, label, content) {
    const p = el("p"); const strong = el("strong", `${label}: `); p.append(strong, document.createTextNode(value(content))); container.append(p);
  }
  function card(title, detail, extra) {
    const item = el("div", undefined, "data-card");
    item.append(el("strong", title));
    if (detail) item.append(el("span", detail, "muted"));
    if (extra) item.append(el("span", extra, "muted"));
    return item;
  }
  function placeholder(target, columns, text) {
    target.replaceChildren(); const row = el("tr"); const td = el("td", text, "empty"); td.colSpan = columns; row.append(td); target.append(row);
  }
  function statusLabel(status) {
    return ({"recorded-complete":"Complete (recorded)","running-observed":"Running (observed)",deferred:"Deferred",backoff:"Backoff",blocked:"Blocked", "interrupted-observed":"Interrupted (observed)","not-observed":"Not observed",unknown:"Unknown",conflict:"Conflict"})[status] || value(status);
  }
  function renderEpisodeList(snapshot) {
    const prior = nodes.episode.value || requestedEpisode;
    nodes.episode.replaceChildren();
    const placeholderOption = el("option", "Select an episode"); placeholderOption.value = ""; nodes.episode.append(placeholderOption);
    for (const episode of snapshot.episodes || []) {
      const option = el("option", `${episode.episodeId} · ${episode.manifestStatus || episode.location || "recorded"}`);
      option.value = episode.episodeId;
      nodes.episode.append(option);
    }
    const target = (snapshot.episodes || []).some(item => item.episodeId === prior) ? prior : snapshot.selection?.episodeId || "";
    nodes.episode.value = target;
    requestedEpisode = target;
  }
  function stageDetail(stage) {
    const grid = el("div", undefined, "detail-grid");
    const evidence = el("section", undefined, "detail-block"); evidence.append(el("h4", "Recorded evidence"));
    line(evidence, "Run", stage.runId); line(evidence, "Invocation", stage.stageRunId); line(evidence, "Receipt completed", localDate(stage.receiptCompletedAt));
    line(evidence, "Recorded gate result", stage.recordedGateStatus); line(evidence, "Interpretation", stage.verificationScope);
    const attempts = el("section", undefined, "detail-block"); attempts.append(el("h4", "Attempt history"));
    if (!stage.attempts?.length) attempts.append(el("p", "No attempt records observed."));
    else {
      const list = el("ul");
      for (const attempt of stage.attempts) {
        const scope = attempt.runScope === "pre-run" ? "pre-run" : "current run";
        const count = attempt.attempt === null ? "attempt number unknown" : `attempt ${attempt.attempt}`;
        list.append(el("li", `${scope} · ${attempt.id} · ${count} · ${attempt.outcome} · ${attempt.observedFileCount} record(s) · ${localDate(attempt.startedAt)} → ${localDate(attempt.endedAt)}`));
      }
      attempts.append(list);
    }
    const sources = el("section", undefined, "detail-block"); sources.append(el("h4", "Sources and timing"));
    line(sources, "Source references", (stage.sourceRefs || []).join(", ") || "None");
    line(sources, "Duration", duration(stage.duration)); line(sources, "Duration provenance", stage.duration?.basis);
    line(sources, "Reuse scope", stage.reuse?.scope); line(sources, "Reuse counts", stage.reuse?.counts ? Object.entries(stage.reuse.counts).map(([key, count]) => `${key} ${count}`).join(" · ") : null);
    line(sources, "Latest reuse", stage.reuse?.latestOutcome); line(sources, "Miss reason", stage.reuse?.missReason);
    grid.append(evidence, attempts, sources); return grid;
  }
  function renderStages(snapshot) {
    nodes.stages.replaceChildren();
    if (!snapshot.stages?.length) return placeholder(nodes.stages, 7, "Stage timeline unavailable. Check source diagnostics.");
    for (const stage of snapshot.stages) {
      const row = el("tr");
      const name = el("div", undefined, "stage-name"); name.append(document.createTextNode(`${stage.stageId} · ${stage.name}`));
      name.append(el("span", stage.recordedGateStatus ? `Recorded gate: ${stage.recordedGateStatus}` : stage.rawStatus || "No gate record", "stage-sub")); cell(row, name);
      const badge = el("span", statusLabel(stage.status), "status"); badge.dataset.status = stage.status; cell(row, badge);
      const latest = stage.attempts?.at(-1); cell(row, latest ? `${latest.attempt ?? "?"} · ${latest.id}` : "Unknown");
      cell(row, duration(stage.duration));
      const reuse = stage.reuse?.latestOutcome ? `${stage.reuse.latestOutcome} · ${Object.entries(stage.reuse.counts || {}).map(([key,count])=>`${key} ${count}`).join(", ")}` : "No observation"; cell(row, reuse);
      const error = el("span", stage.errorSummary || "—", stage.errorSummary ? "error-text" : "muted"); cell(row, error);
      const action = el("button", expanded.has(stage.stageId) ? "Hide" : "Details", "small-button"); action.type = "button"; action.dataset.expand = stage.stageId; action.dataset.focusKey = `expand-${stage.stageId}`; action.setAttribute("aria-expanded", String(expanded.has(stage.stageId))); cell(row, action);
      nodes.stages.append(row);
      if (expanded.has(stage.stageId)) { const detailRow = el("tr", undefined, "detail-row"); const td = el("td"); td.colSpan = 7; td.append(stageDetail(stage)); detailRow.append(td); nodes.stages.append(detailRow); }
    }
  }
  function renderJobs(snapshot) {
    nodes.jobs.replaceChildren();
    if (!snapshot.jobs?.length) return placeholder(nodes.jobs, 5, "No job records observed.");
    for (const job of snapshot.jobs) {
      const row=el("tr"); cell(row, `${value(job.episodeId)} / ${value(job.jobId)}\n${job.sourceRefs?.join(", ") || ""}`);
      cell(row, `${value(job.status)} / ${value(job.recordedStage, "No boundary recorded")}`);
      cell(row, localDate(job.nextEligibleAt));
      cell(row, job.lease ? `${job.lease.pid ?? "PID unknown"} / ${value(job.lease.instanceId, "instance unknown")}` : "Owner unknown");
      cell(row, job.lease ? `${job.lease.state} · ${job.lease.ageMs === null ? "age unknown" : `${Math.floor(job.lease.ageMs/1000)} sec old`} · ${localDate(job.lease.heartbeatAt)}` : "Lease unknown");
      nodes.jobs.append(row);
    }
  }
  function renderRoutes(snapshot) {
    nodes.routes.replaceChildren();
    if (!snapshot.routes?.length) return placeholder(nodes.routes, 5, "No configured route observations.");
    for (const route of snapshot.routes) {
      const row=el("tr"), task=el("div", `${route.task} → ${route.provider}`); task.append(el("span", `${value(route.model, "model unknown")} · ${value(route.transport, "transport unknown")}`, "stage-sub")); cell(row,task);
      cell(row, route.configured ? "Configured" : "Not configured");
      cell(row, `${value(route.qualification?.status)} · observed ${localDate(route.qualification?.observedAt)} · expires ${localDate(route.qualification?.expiresAt)} · ${value(route.qualification?.validationScope)}`);
      cell(row, `${value(route.health?.status)} · ${value(route.health?.code, "no failure code")} · ${localDate(route.health?.observedAt)} · next eligible ${localDate(route.health?.nextEligibleAt)}`);
      const quota=route.quotaDimensions?.length ? route.quotaDimensions.map(d=>`${d.kind}: ${d.remaining === null ? "unknown" : d.remaining}${d.limit === null ? "" : ` / ${d.limit}`} (${d.status}${d.window ? `, ${d.window}` : ""}${d.resetAt ? `, resets ${localDate(d.resetAt)}` : ""})`).join("; ") : "Unknown; no quota observation"; cell(row,quota); nodes.routes.append(row);
    }
  }
  function renderRelease(snapshot) {
    nodes.release.replaceChildren(); const release=snapshot.release || {};
    nodes.release.append(card("Adopted",release.adopted ? `${value(release.adopted.engineTreeHash)} · ${localDate(release.adopted.adoptedAt)}` : "No adoption recorded", release.adopted?.releaseFile || ""));
    nodes.release.append(card("Release validation",release.releaseEvidence ? `${release.releaseEvidence.status} · ${value(release.releaseEvidence.sourceCommit)} · ${value(release.releaseEvidence.engineTreeHash)}` : "Unavailable without matching release source",release.releaseEvidence?.releaseFile || ""));
    nodes.release.append(card("Ship marker",release.shipMarker ? `${release.shipMarker.state} · age ${release.shipMarker.ageMs === null ? "unknown" : `${Math.floor(release.shipMarker.ageMs/1000)} sec`}` : "No marker observed","Marker presence does not prove watcher activity"));
    nodes.release.append(card("Channel sync",release.syncObservations?.length ? release.syncObservations.map(x=>`${x.step || "step unknown"}: ${x.status || "status unknown"} at ${localDate(x.at)}`).join(" · ") : "No channel sync observations"));
    nodes.release.append(card("Recorded release steps",release.steps?.length ? release.steps.map(x=>`${x.step || "step"}: ${x.status || "unknown"} · ${x.durationMs === null ? "duration unknown" : `${x.durationMs} ms`}`).join(" · ") : "No release steps observed"));
  }
  function renderCost(snapshot) {
    const spend=snapshot.spend || {}, tokens=spend.tokens || {}; nodes.cost.replaceChildren();
    const grid=el("div",undefined,"cost-grid");
    const metrics=[["Recorded LLM USD",spend.totalUsd === null ? "Unknown" : `$${Number(spend.totalUsd).toFixed(4)}`],["Unpriced calls",spend.unpricedCalls],["Configured LLM ceiling",spend.ceilingUsd === null ? "Unknown" : `$${Number(spend.ceilingUsd).toFixed(2)}`],["Prompt / completion tokens",`${value(tokens.prompt,"Unknown")} / ${value(tokens.completion,"Unknown")}`],["Cached / cache-write tokens",`${value(tokens.cached,"Unknown")} / ${value(tokens.cacheWrite,"Unknown")}`],["Coverage",spend.completeness]];
    for (const [label,metric] of metrics) { const box=el("div",undefined,"cost-metric");box.append(el("span",label),el("strong",value(metric)));grid.append(box); }
    nodes.cost.append(grid,el("p","Recorded LLM usage only. Other provider costs are unavailable; this is not an all-provider invoice.","coverage"));
  }
  function renderDiagnostics(snapshot) {
    const diagnostics=snapshot.diagnostics || []; nodes.diagnosticCount.textContent=`${diagnostics.length} warning${diagnostics.length===1?"":"s"}`; nodes.diagnostics.replaceChildren();
    if (!diagnostics.length) nodes.diagnostics.append(el("p","No source warnings observed.","empty"));
    for (const item of diagnostics) nodes.diagnostics.append(card(`${item.code}${item.stageId ? ` · ${item.stageId}` : ""}`,item.summary,`Episode ${value(item.episodeId,"unspecified")} · source ${value(item.sourceRef,"none")}`));
    nodes.sources.replaceChildren();
    if (!(snapshot.sources || []).length) placeholder(nodes.sources,5,"No source inventory.");
    else for (const source of snapshot.sources) { const row=el("tr");cell(row,`${source.root}:${source.path}`);cell(row,source.quality);cell(row,localDate(source.observedAt));cell(row,source.bytesRead);const hash=el("span",source.sha256 || "Unavailable","hash");cell(row,hash);nodes.sources.append(row); }
    const logs=snapshot.logs;
    nodes.stdout.textContent=logs?.stdout ? `${logs.stdout.truncated ? "Tail limited; earlier lines omitted.\n" : ""}${logs.stdout.lines.join("\n")}` : "Log tails not requested or unavailable.";
    nodes.stderr.textContent=logs?.stderr ? `${logs.stderr.truncated ? "Tail limited; earlier lines omitted.\n" : ""}${logs.stderr.lines.join("\n")}` : "Log tails not requested or unavailable.";
  }
  function render(snapshot) {
    const active=document.activeElement, focusKey=active?.dataset?.focusKey;
    const openDiagnostics=$("[data-diagnostics]").open, openSources=$(".source-details").open;
    current=snapshot;
    nodes.channel.textContent=`${value(snapshot.channel?.name)} · ${value(snapshot.channel?.slug)}`;
    renderEpisodeList(snapshot);
    nodes.run.textContent=snapshot.selection?.runId ? snapshot.selection.runId.slice(0,18) : "No current run observed";
    nodes.run.title=value(snapshot.selection?.runId,"No current run");
    nodes.observed.textContent=localDate(snapshot.observedAt);
    nodes.interval.textContent=document.hidden?"30 seconds (hidden)":"5 seconds";
    nodes.note.hidden=!snapshot.selection?.reason || snapshot.selection.reason==="selected";
    nodes.note.textContent=snapshot.selection?.reason ? `Selection: ${snapshot.selection.reason}. Ambiguous or unavailable identity is not inferred.` : "";
    nodes.stale.hidden=true;
    renderStages(snapshot);renderJobs(snapshot);renderRoutes(snapshot);renderRelease(snapshot);renderCost(snapshot);renderDiagnostics(snapshot);
    $("[data-diagnostics]").open=openDiagnostics;$(".source-details").open=openSources;
    if (focusKey) { const target=document.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`); target?.focus({preventScroll:true}); }
    lastSuccess=snapshot.observedAt; setRefresh("Updated", "ready"); schedule();
  }
  function setRefresh(label,state) { nodes.refreshStatus.textContent=label;nodes.refreshDot.dataset.state=state; }
  function schedule() { clearTimeout(timer);timer=setTimeout(refresh,document.hidden?30000:5000); }
  async function refresh() {
    if (inFlight) return;
    inFlight=true;setRefresh("Refreshing", "busy");
    const query=new URLSearchParams();if(requestedEpisode)query.set("episode",requestedEpisode);query.set("logs",nodes.logs.checked?"1":"0");
    try {
      const response=await fetch(`/api/snapshot?${query.toString()}`,{method:"GET",credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json"}});
      if (!response.ok) throw new Error(`Snapshot request returned ${response.status}`);
      const snapshot=await response.json();
      if (!snapshot || snapshot.schemaVersion!=="OperatorSnapshotV1") throw new Error("Snapshot response has an unsupported shape");
      render(snapshot);
    } catch {
      if (current) { nodes.stale.hidden=false;nodes.stale.textContent=`Refresh failed. Showing the last successful observation from ${localDate(lastSuccess)}; the information may be stale.`;setRefresh("Refresh failed · showing stale data","error"); }
      else { nodes.stale.hidden=false;nodes.stale.textContent="Snapshot unavailable. Check the server and selected channel.";setRefresh("Unavailable","error"); }
      schedule();
    } finally { inFlight=false; }
  }
  nodes.episode.addEventListener("change",()=>{requestedEpisode=nodes.episode.value;refresh();});
  nodes.logs.addEventListener("change",refresh);
  $("[data-refresh]").addEventListener("click",refresh);
  nodes.stages.addEventListener("click",event=>{
    const button=event.target.closest("button[data-expand]");if(!button)return;
    const id=button.dataset.expand;if(expanded.has(id))expanded.delete(id);else expanded.add(id);renderStages(current || {stages:[]});
    document.querySelector(`[data-focus-key="${CSS.escape(`expand-${id}`)}"]`)?.focus({preventScroll:true});
  });
  document.addEventListener("visibilitychange",()=>{nodes.interval.textContent=document.hidden?"30 seconds (hidden)":"5 seconds";schedule();});
  refresh();
})();
