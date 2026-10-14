#!/usr/bin/env node
// Read-only live diagnosis of a silent Node stage process (found the W573 P05 deadlock, 2026-10-14).
//   node plan/tools/node_inspect.mjs <pid> resources        active resource counts (timers included; _getActiveHandles omits them)
//   node plan/tools/node_inspect.mjs <pid> timers           every pending timer: delay, remaining ms, source location of its callback
//   node plan/tools/node_inspect.mjs <pid> report <file>    process.report (libuv handles, JS + native stacks)
//   node plan/tools/node_inspect.mjs <pid> fetch <url>      can this process reach the network through its own dispatcher?
//   node plan/tools/node_inspect.mjs <pid> profile [sec]    sample the live CPU for sec seconds (default 15); top functions self + inclusive
// Uses process._debugProcess (Windows-safe) and the inspector on 127.0.0.1:9229. Nothing in the target is modified.
const [pidArg, mode = "timers", arg = ""] = process.argv.slice(2);
const pid = Number(pidArg);
if (!Number.isSafeInteger(pid) || pid <= 0) { console.error("usage: node_inspect.mjs <pid> resources|timers|report <file>|fetch <url>"); process.exit(64); }
try { process._debugProcess(pid); } catch (error) { console.error(`cannot signal ${pid}: ${error.message}`); process.exit(1); }
await new Promise(resolve => setTimeout(resolve, 1000));
const targets = await (await fetch("http://127.0.0.1:9229/json/list")).json();
const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
let nextId = 0; const pending = new Map(), scripts = new Map();
ws.addEventListener("message", event => {
  const message = JSON.parse(event.data);
  if (message.method === "Debugger.scriptParsed") scripts.set(message.params.scriptId, message.params.url);
  if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
});
const send = (method, params = {}) => new Promise(resolve => { const id = ++nextId; pending.set(id, resolve); ws.send(JSON.stringify({id, method, params})); });
const evaluate = async (expression, awaitPromise = false) => (await send("Runtime.evaluate", {expression, returnByValue: true, awaitPromise})).result?.result?.value;

if (mode === "resources") console.log(await evaluate("JSON.stringify(process.getActiveResourcesInfo().reduce((a,k)=>(a[k]=(a[k]||0)+1,a),{}))"));
else if (mode === "report") console.log(await evaluate(`process.report.writeReport(${JSON.stringify(arg || `node_report_${pid}.json`)})`));
else if (mode === "fetch") console.log(await evaluate(`(async()=>{const t=Date.now(),c=new AbortController(),tm=setTimeout(()=>c.abort(),15000);try{const r=await fetch(${JSON.stringify(arg || "https://www.youtube.com/robots.txt")},{signal:c.signal});return "fetch "+r.status+" "+(Date.now()-t)+"ms"}catch(e){return "fetch ERR "+e.name+" "+(e.cause?.code||e.message)}finally{clearTimeout(tm)}})()`, true));
else if (mode === "timers") {
  await send("Debugger.enable");
  const proto = await send("Runtime.evaluate", {expression: "(()=>{const t=setTimeout(()=>{},1);clearTimeout(t);return Object.getPrototypeOf(t);})()"});
  const instances = await send("Runtime.queryObjects", {prototypeObjectId: proto.result.result.objectId});
  const list = await send("Runtime.getProperties", {objectId: instances.result.objects.objectId, ownProperties: true});
  const now = await evaluate("performance.now()");
  for (const entry of list.result.result.filter(row => /^\d+$/.test(row.name))) {
    const props = (await send("Runtime.getProperties", {objectId: entry.value.objectId, ownProperties: true})).result.result;
    const value = name => props.find(row => row.name === name)?.value;
    const ms = value("_idleTimeout")?.value, start = value("_idleStart")?.value;
    if (!(ms > 0) || value("_destroyed")?.value === true) continue;
    let fn = value("_onTimeout"), location = "native";
    for (let depth = 0; fn?.objectId && depth < 3; depth++) {
      const internal = (await send("Runtime.getProperties", {objectId: fn.objectId, ownProperties: false})).result.internalProperties || [];
      const found = internal.find(row => row.name === "[[FunctionLocation]]")?.value?.value;
      if (found) { location = `${scripts.get(found.scriptId) || found.scriptId}:${found.lineNumber + 1}:${found.columnNumber}`; break; }
      fn = internal.find(row => row.name === "[[TargetFunction]]")?.value;
    }
    console.log(`${ms}ms remaining=${Math.round(start + ms - now)}ms ${location}`);
  }
  await send("Debugger.disable");
} else if (mode === "profile") {
  // Sampling profiler only (W576): the target keeps running; nothing is paused or modified.
  const seconds = Math.min(120, Math.max(1, Number(arg) || 15));
  await send("Profiler.enable"); await send("Profiler.setSamplingInterval", {interval: 1000}); await send("Profiler.start");
  await new Promise(resolve => setTimeout(resolve, seconds * 1000));
  const profile = (await send("Profiler.stop")).result.profile;
  await send("Profiler.disable");
  const nodes = new Map(profile.nodes.map(node => [node.id, node])), parent = new Map();
  for (const node of profile.nodes) for (const child of node.children || []) parent.set(child, node.id);
  const label = id => { const f = nodes.get(id).callFrame; return `${f.functionName || "(anonymous)"} @${String(f.url || "").split("/").pop()}:${f.lineNumber + 1}`; };
  const self = new Map(), inclusive = new Map(), total = profile.samples.length || 1;
  for (const id of profile.samples) {
    self.set(label(id), (self.get(label(id)) || 0) + 1);
    const seen = new Set();
    for (let current = id; current != null; current = parent.get(current)) { const key = label(current); if (!seen.has(key)) { seen.add(key); inclusive.set(key, (inclusive.get(key) || 0) + 1); } }
  }
  const top = map => [...map].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([key, count]) => `  ${(count / total * 100).toFixed(1)}% ${key}`).join("\n");
  console.log(`samples=${profile.samples.length} seconds=${seconds}\nSELF\n${top(self)}\nINCLUSIVE\n${top(inclusive)}`);
} else { console.error(`unknown mode ${mode}`); process.exitCode = 64; }
ws.close();
process.exit(process.exitCode || 0);
