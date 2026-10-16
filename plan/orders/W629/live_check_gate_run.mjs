// W629 Acceptance 2: live check gate on a good and a known-bad composition (director, 2026-10-16).
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import {pathToFileURL} from "node:url";
const wt = process.argv[2];
const {runTreatmentQaGate} = await import(pathToFileURL(path.join(wt, "build/tools/lib/treatment_check_gate.mjs")).href);
const gsap = fs.readFileSync(path.join(wt, "assets/vendor/gsap.min.js"));
const base = fs.mkdtempSync(path.join(os.tmpdir(), "w629-live-"));
const page = (id, body, script) => `<!doctype html><html><head><meta charset="utf-8"><script src="./gsap.min.js"></script><style>html,body{margin:0;background:#101d2b}#stage{position:relative;width:1920px;height:1080px;overflow:hidden}.clip{position:absolute;inset:0}.t{position:absolute;color:#fff;font:600 64px Arial,sans-serif}.box{position:absolute;width:300px;height:300px;background:#e8a33d}.disc{position:absolute;color:#fff;font:600 36px Arial,sans-serif;background:#000a;padding:8px 16px}</style></head><body><main id="stage" data-composition-id="${id}" data-start="0" data-duration="6" data-fps="30" data-width="1920" data-height="1080"><section id="root" class="clip" data-start="0" data-duration="6" data-track-index="1">${body}</section></main><script>window.__timelines=window.__timelines||{};const tl=gsap.timeline({paused:true});${script}window.__timelines["${id}"]=tl;</script></body></html>`;
const mk = (name, html) => { const d = path.join(base, name); fs.mkdirSync(d); fs.writeFileSync(path.join(d, "index.html"), html); fs.writeFileSync(path.join(d, "gsap.min.js"), gsap); return d; };
const good = mk("good", page("good", `<div id="box" class="box" style="left:200px;top:390px"></div><div class="t" style="left:200px;top:120px">GOOD MOVE</div><div class="disc" style="left:60px;top:980px">RECONSTRUCTION</div>`, `tl.to("#box",{x:1200,duration:6,ease:"none"},0);`));
const bad = mk("bad", page("bad", `<div id="box" class="box" style="left:200px;top:390px"></div><div class="t" style="left:200px;top:120px">FROZEN</div><div class="disc" style="left:60px;top:980px">RECONSTRUCTION</div><div class="disc" style="left:1500px;top:40px">RECONSTRUCTION</div>`, `tl.set("#box",{x:0},6);`));
const d = (id, dir) => ({id, family: "still-camera", rootSelector: "#root", startSec: 0, durationSec: 6, projectDir: dir, params: {reconstruction: true, reconstructionLabel: "RECONSTRUCTION"}});
const started = Date.now();
const out = await runTreatmentQaGate({root: wt, hyperframesRoot: process.argv[3], treatments: [d("live-good", good), d("live-bad", bad)]});
console.log(JSON.stringify({wallClockMs: Date.now() - started, hyperframesVersion: out.hyperframesVersion, passed: out.passed,
  projects: out.projects.map(p => ({dir: path.basename(p.projectDir), ok: p.ok, checkSummary: p.checkSummary, reason: p.reason})),
  results: out.results.map(r => ({id: r.treatmentId, passed: r.passed, findings: r.findings.map(f => ({code: f.code, selector: f.selector, timeSec: f.timeSec, msg: String(f.message).slice(0, 160), snapshot: f.snapshot ? path.basename(f.snapshot) : null}))}))}, null, 1));
