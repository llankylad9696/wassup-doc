// Prepares a checksum-bound, instrumented runtime in the W785 scratch directory.
// It does not modify the installed package or the fixture source.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const scratch = path.resolve('plan/orders/W785/.scratch');
const version = process.argv[2] || '0.8.200';
if (!['0.8.200', '0.8.207'].includes(version)) throw new Error('Unsupported diagnostic version');
const runtimePath = path.join(scratch, `runtime-${version}.js`);
let runtime = fs.readFileSync(runtimePath, 'utf8');
const prefix = '"use strict";(()=>{';
if (!runtime.startsWith(prefix) || !runtime.includes('window.__W785_gate="Ue"')) throw new Error('Unexpected instrumented runtime');
const logger = 'function __W785mark(g){if(window.__W785_lastGate!==g){window.__W785_lastGate=g;console.log("[W785 gate] "+g)}};';
runtime = runtime.replace(prefix, prefix + logger);
for (const gate of ['Ue','timelinesBuilding','adapterReady','buildReady','ready']) runtime = runtime.replace(`window.__W785_gate="${gate}"`, `window.__W785_gate="${gate}",__W785mark("${gate}")`);
const tick = 'const __W785interval=(window.__HF_VIRTUAL_TIME__?.originalSetInterval||window.setInterval).bind(window);__W785interval(()=>{let p=(window.__W785_adapterStates||[]).filter(x=>x.state==="pending").map(x=>x.name);let maps=(window.__hfMaplibre||[]).map((m,i)=>{let el=m.getContainer?.();return {i,id:el?.id,beat:el?.closest?.("[data-beat]")?.getAttribute("data-beat"),loaded:m.loaded?.(),styleLoaded:m.isStyleLoaded?.(),tilesLoaded:m.areTilesLoaded?.()}});console.log("[W785 state] "+JSON.stringify({gate:window.__W785_gate,building:window.__hfTimelinesBuilding,renderReady:window.__renderReady,duration:window.__hf?.duration,pendingAdapters:p,maps,buildKeys:Object.keys(window.__hf?.buildReady||{})}))},30000);';
runtime = runtime.replace(prefix + logger, prefix + logger + tick);
const output = path.join(scratch, `runtime-full-render-${version}.js`);
fs.writeFileSync(output, runtime);
const sha256 = crypto.createHash('sha256').update(runtime).digest('hex');
const manifest = path.join(scratch, `runtime-full-render-${version}.manifest.json`);
fs.writeFileSync(manifest, JSON.stringify({artifacts:{iife:path.basename(output)},sha256}));
console.log(JSON.stringify({manifest,sha256}));
