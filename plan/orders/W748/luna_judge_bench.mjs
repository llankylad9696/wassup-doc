// Luna (gpt-6-luna, Codex subscription) vs Gemini Flash-Lite as the P05 judge: replay real EP001 pairs Gemini already judged.
// Usage: node bench.mjs --pairs 48 --batch 8 --effort xhigh --concurrency 3
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawn} from "node:child_process";
import {pathToFileURL} from "node:url";

const ENGINE = "C:/Users/munya/Desktop/TQP hyper/Wassup Doc";
const CHANNEL = "C:/Users/munya/Desktop/TQP hyper/channels/titanic-works";
const OUT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"));
const judge = await import(pathToFileURL(path.join(ENGINE, "build/tools/lib/p05_claude_judge.mjs")).href);
const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : dflt; };
const PAIRS = Number(arg("pairs", 48)), BATCH = Number(arg("batch", 8)), EFFORT = arg("effort", "xhigh"), CONC = Number(arg("concurrency", 3));
const MODEL = arg("model", "gpt-6-luna");
const ACCOUNTS = ["default", "C:/Users/munya/.codex-b", "C:/Users/munya/.codex-c"];
const CODEX_JS = path.join(ENGINE, "build/runtime/tools/codex-cli/node_modules/@openai/codex/bin/codex.js");

const runId = JSON.parse(fs.readFileSync(path.join(CHANNEL, "build/runtime/pipeline/EP001/current.json"), "utf8")).runId;
const runDir = path.join(CHANNEL, "build/runtime/pipeline/EP001/runs", runId);
const reqs = new Map(JSON.parse(fs.readFileSync(path.join(runDir, "requirements.json"), "utf8")).requirements.map(r => [r.opportunityId, r]));
const sheets = path.join(CHANNEL, "build/runtime/pipeline/EP001/checks_cache/judge_sheets");
const accept = g => ["IDEAL", "SUBSTITUTE", "GENERIC"].includes(g);

// Sample: every Gemini accept we can find (rare) + rejects, newest units first, unique sheet x requirement.
const unitDir = path.join(runDir, "checks/units");
const names = fs.readdirSync(unitDir).map(n => [n, fs.statSync(path.join(unitDir, n)).mtimeMs]).sort((a, b) => b[1] - a[1]).slice(0, 20000);
const acc = [], rej = [], seen = new Set();
for (const [name] of names) {
  if (acc.length >= PAIRS / 2 && rej.length >= PAIRS / 2) break;
  let j; try { j = JSON.parse(fs.readFileSync(path.join(unitDir, name), "utf8")); } catch { continue; }
  const c = j?.reviewed?.check, va = c?.visualAssessment;
  if (!va || !/gemini/.test(va.model || "") || !va.grade) continue;
  const req = reqs.get(c.requirementId), file = path.join(sheets, `${va.imageSha256}.jpg`);
  if (!req || !fs.existsSync(file)) continue;
  const key = `${va.imageSha256}:${c.requirementId}`; if (seen.has(key)) continue; seen.add(key);
  const row = {candidateId: c.candidateId, candidateHash: c.candidateHash, requirement: req, gemini: {grade: va.grade, score: va.score, reason: va.caption}, file};
  if (accept(va.grade)) { if (acc.length < PAIRS / 2) acc.push(row); } else if (rej.length < PAIRS / 2) rej.push(row);
}
const sample = [...acc, ...rej].sort((a, b) => a.candidateId.localeCompare(b.candidateId));
console.log(`sample accepts=${acc.length} rejects=${rej.length}`);

function sheetOf(file) {
  const b = fs.readFileSync(file); let w = 0, h = 0;
  for (let i = 2; i < b.length - 9;) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1], l = b.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) { h = b.readUInt16BE(i + 5); w = b.readUInt16BE(i + 7); break; } i += 2 + l; }
  return {path: file, sha256: crypto.createHash("sha256").update(b).digest("hex"), width: w, height: h, layout: w > h * 2.4 ? "three-frames" : "still"};
}

const schemaFile = path.join(OUT, "schema.json");
const strict = s => { if (s && typeof s === "object") { if (s.type === "object") { s.additionalProperties = false; s.required = Object.keys(s.properties || {}); } for (const v of Object.values(s)) strict(v); } return s; };
const schema = strict(JSON.parse(JSON.stringify(judge.P05_GEMINI_ANSWER_SCHEMA)));
// OpenAI strict mode: optional fields become nullable-required; drop the protected-context block for the benchmark.
delete schema.properties.verdicts.items.properties.protectedContextAssessment; delete schema.properties.verdicts.items.properties.bestScenes;
schema.properties.verdicts.items.required = Object.keys(schema.properties.verdicts.items.properties);
fs.writeFileSync(schemaFile, JSON.stringify(schema));

function callLuna(batch, account, idx) {
  const items = batch.map(r => ({candidateId: r.candidateId, candidateHash: r.candidateHash, requirement: r.requirement, sheet: sheetOf(r.file)}));
  const req = judge.buildP05JudgeRequest({items});
  const body = JSON.parse(req.userText); for (const c of body.candidates) { delete c.protectedContext; delete c.protectedContextAssessmentSchema; }
  delete body.answerFormat.verdicts[0].protectedContextAssessment;
  const prompt = `${req.systemText}\n\n${JSON.stringify(body)}`;
  const out = path.join(OUT, `ans-${MODEL}-${EFFORT}-${BATCH}-${idx}.json`);
  const env = {...process.env}; if (account === "default") delete env.CODEX_HOME; else env.CODEX_HOME = account;
  const argv = [CODEX_JS, "exec", "--json", "--ephemeral", "--skip-git-repo-check", "-m", MODEL, "-s", "read-only", "-c", "approval_policy=\"never\"", "-c", `model_reasoning_effort="${EFFORT}"`, "-c", "notify=[]", "-c", "features.shell_tool=false", "-c", "features.unified_exec=false", "-c", "features.browser_use=false", "-c", "features.computer_use=false", "-c", "features.apps=false", "--output-schema", schemaFile, "-o", out, "--image", req.imageAttachments.map(a => a.path).join(","), "-"];
  const t0 = Date.now();
  return new Promise(resolve => {
    const child = spawn(process.execPath, argv, {cwd: OUT, env, windowsHide: true, shell: false});
    let log = ""; child.stdout.on("data", d => log += d); child.stderr.on("data", d => log += d);
    child.stdin.end(prompt);
    child.on("close", code => {
      const ms = Date.now() - t0; let verdicts = null, usage = null;
      try { verdicts = JSON.parse(fs.readFileSync(out, "utf8")).verdicts; } catch { /* failed call */ }
      const m = log.match(/"input_tokens":(\d+)[^}]*"output_tokens":(\d+)/); if (m) usage = {input: +m[1], output: +m[2]};
      resolve({idx, account: path.basename(account), code, ms, n: batch.length, verdicts, usage, tail: code ? log.slice(-600) : undefined});
    });
  });
}

const batches = []; for (let i = 0; i < sample.length; i += BATCH) batches.push(sample.slice(i, i + BATCH));
const t0 = Date.now(), results = []; let next = 0;
await Promise.all(Array.from({length: CONC}, async (_, w) => { while (next < batches.length) { const i = next++; results[i] = await callLuna(batches[i], ACCOUNTS[i % ACCOUNTS.length], i); console.log(`batch ${i} acct=${results[i].account} code=${results[i].code} ${results[i].ms} ms n=${results[i].n} ok=${Boolean(results[i].verdicts)}`); } }));
const wall = Date.now() - t0;
let agree = 0, both = 0, lunaAccGemRej = 0, lunaRejGemAcc = 0; const rows = [];
results.forEach((r, i) => batches[i].forEach((p, k) => {
  const v = r.verdicts?.find(x => x.index === k + 1); if (!v) return; both++;
  const a = accept(v.grade), g = accept(p.gemini.grade); if (a === g) agree++; else if (a) lunaAccGemRej++; else lunaRejGemAcc++;
  rows.push({candidateId: p.candidateId, sheet: p.file, beat: judge.p05JudgeShot(p.requirement), gemini: p.gemini, luna: {grade: v.grade, score: v.score, reason: v.reason, flags: v.flags}});
}));
const ok = results.filter(r => r.verdicts);
const summary = {effort: EFFORT, batch: BATCH, concurrency: CONC, pairs: sample.length, judged: both, wallMs: wall, pairsPerMin: +(both / (wall / 60000)).toFixed(1),
  callMsP50: ok.map(r => r.ms).sort((a, b) => a - b)[ok.length >> 1] || null, failedCalls: results.length - ok.length,
  agreement: both ? +(agree / both).toFixed(3) : null, lunaAcceptGeminiReject: lunaAccGemRej, lunaRejectGeminiAccept: lunaRejGemAcc,
  tokens: ok.reduce((s, r) => ({input: s.input + (r.usage?.input || 0), output: s.output + (r.usage?.output || 0)}), {input: 0, output: 0}),
  failures: results.filter(r => !r.verdicts).map(r => ({account: r.account, code: r.code, tail: r.tail}))};
fs.writeFileSync(path.join(OUT, `result-${MODEL}-${EFFORT}-${BATCH}.json`), JSON.stringify({summary, rows}, null, 2));
console.log(JSON.stringify(summary, null, 1));
