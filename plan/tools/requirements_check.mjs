#!/usr/bin/env node
// Morning runtime health report (requirements ledger R20): are the services, schedules, tools,
// credentials and freshness signals the engine depends on actually in place right now?
// Read-only: never starts services, never calls paid APIs, never prints secret values (only env
// variable NAMES and .env line numbers). Writes .tmp/health/latest.{md,json} plus a dated copy.
// Usage: node plan/tools/requirements_check.mjs [--quiet]
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const rel = (...p) => path.join(root, ...p);
const checks = [];
const add = (area, name, status, detail) => checks.push({ area, name, status, detail });
const run = (cmd, args, opts = {}) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", timeout: 20000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"], ...opts }).trim();
  } catch { return null; }
};
const ageHours = (file) => (Date.now() - fs.statSync(file).mtimeMs) / 3.6e6;
const newest = (dir) => {
  if (!fs.existsSync(dir)) return null;
  let best = null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isFile()) continue;
    const f = path.join(dir, e.name);
    if (!best || fs.statSync(f).mtimeMs > fs.statSync(best).mtimeMs) best = f;
  }
  return best;
};

// --- Credentials: names only. Lines that are not NAME=value are never loaded by the engine.
const envFile = rel(".env");
if (fs.existsSync(envFile)) {
  const lines = fs.readFileSync(envFile, "utf8").split(/\r?\n/);
  const names = new Set();
  const malformed = [];
  lines.forEach((line, i) => {
    if (/^\s*(#|$)/.test(line)) return;
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (m && m[2].trim()) names.add(m[1]);
    else malformed.push(i + 1);
  });
  add("credentials", ".env parseable", malformed.length ? "WARN" : "OK",
    malformed.length ? `${malformed.length} line(s) are not NAME=value and are ignored: ${malformed.join(",")}` : `${names.size} keys`);
  const need = {
    "stock video/images": ["PEXELS_API_KEY", "PIXABAY_API_KEY"],
    "archives": ["NARA_API_KEY", "DPLA_API_KEY", "DATA_GOV_API_KEY"],
    "voice/music (AI33)": ["AI33_API_KEY"],
    "transcription": ["ASSEMBLYAI_API_KEY"],
    "maps": ["PROTOMAPS_API_KEY"],
    "review pool (Gemini)": ["GEMINI_API_KEY"],
    "OmniRoute": ["OMNIROUTE_KEY"],
  };
  for (const [what, keys] of Object.entries(need)) {
    const missing = keys.filter((k) => !names.has(k) && !process.env[k]);
    add("credentials", what, missing.length ? "FAIL" : "OK", missing.length ? `missing ${missing.join(", ")}` : keys.join(", "));
  }
  add("credentials", "Agent.Space (lanes/images)", process.env.AGENT_SPACE_API_KEY ? "OK" : "WARN",
    process.env.AGENT_SPACE_API_KEY ? "AGENT_SPACE_API_KEY in user env" : "AGENT_SPACE_API_KEY not in env; lanes use the Codex subscription");
} else add("credentials", ".env", "FAIL", "missing");

const codexAuth = path.join(os.homedir(), ".codex", "auth.json");
add("credentials", "Codex subscription login", fs.existsSync(codexAuth) ? "OK" : "FAIL", fs.existsSync(codexAuth) ? "~/.codex/auth.json present" : "run `codex login`");

// --- Scheduled tasks (Windows).
if (process.platform === "win32") {
  const ps = run("powershell", ["-NoProfile", "-Command",
    "Get-ScheduledTask | Where-Object TaskName -like 'WassupDoc*' | ForEach-Object { $i = Get-ScheduledTaskInfo -TaskName $_.TaskName; [pscustomobject]@{ name=$_.TaskName; state=[string]$_.State; last=if($i.LastRunTime){$i.LastRunTime.ToString('s')}else{''}; result=$i.LastTaskResult; next=if($i.NextRunTime){$i.NextRunTime.ToString('s')}else{''} } } | ConvertTo-Json -Compress"]);
  let tasks = [];
  try { tasks = [].concat(JSON.parse(ps || "[]")); } catch { /* reported below */ }
  const expected = ["WassupDoc pending lanes", "WassupDoc OmniRoute idle stop", "WassupDoc morning health"];
  for (const name of expected) {
    const t = tasks.find((x) => x.name === name);
    if (!t) { add("schedules", name, "FAIL", "not registered"); continue; }
    // 267009 = currently running, 267011 = never run yet: both fine.
    const bad = t.state === "Disabled" || ![0, 267009, 267011].includes(Number(t.result));
    add("schedules", name, bad ? "WARN" : "OK", `${t.state}; last ${t.last || "never"} (result ${t.result}); next ${t.next || "-"}`);
  }
  // W744 (user 2026-10-25): maintenance is triggered by running an episode, never by a clock the laptop may sleep through.
  const timed = tasks.filter((t) => /maint/i.test(t.name) && t.state !== "Disabled");
  const digest = rel("build/runtime/maintenance/digest.json");
  const digestAge = fs.existsSync(digest) ? ageHours(digest) : null;
  add("schedules", "maintenance (episode-run trigger)", timed.length ? "WARN" : "OK",
    `${timed.length ? `timed task still enabled: ${timed.map((t) => t.name).join(", ")}; ` : ""}digest ${digestAge == null ? "none yet" : `${digestAge.toFixed(1)} h old`}`);
}

// --- Services.
const omni = await fetch("http://localhost:20128/", { signal: AbortSignal.timeout(2500) }).then((r) => r.status).catch(() => null);
const lease = rel("build/runtime/omniroute_lease.json");
const leaseAge = fs.existsSync(lease) ? ageHours(lease) : null;
add("services", "OmniRoute (on demand)", "OK",
  `${omni ? `running (HTTP ${omni})` : "stopped"}; lease ${leaseAge == null ? "none" : `${(leaseAge * 60).toFixed(0)} min old`}` +
  (omni && (leaseAge == null || leaseAge > 1) ? " — idle-stop task should stop it" : ""));

// --- Tools the renderer / lanes / enhancement need.
const tool = (name, file, version) => {
  if (!fs.existsSync(file)) return add("tools", name, "FAIL", `missing ${path.relative(root, file) || file}`);
  add("tools", name, "OK", version ? version() : path.relative(root, file));
};
const codexPkg = rel("build/runtime/tools/codex-cli/node_modules/@openai/codex/package.json");
tool("Codex CLI (lanes, pinned)", codexPkg, () => JSON.parse(fs.readFileSync(codexPkg, "utf8")).version);
tool("ffmpeg (bundled)", rel("node_modules/ffmpeg-static", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"));
tool("Real-ESRGAN", rel("build/runtime/tools/realesrgan-ncnn-vulkan.exe"));
tool("Depth Anything V2", rel("build/runtime/tools/depth-anything-v2-small.onnx"));
tool("CV venv python", rel("build/runtime/venv-cv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python"));
const hfChrome = path.join(os.homedir(), ".cache", "hyperframes", "chrome", "chrome-headless-shell");
const shells = fs.existsSync(hfChrome) ? fs.readdirSync(hfChrome) : [];
add("tools", "HyperFrames chrome-headless-shell", shells.length ? "OK" : "FAIL", shells.length ? shells.join(", ") : "missing (npx hyperframes browser install)");
const hfPkg = rel("node_modules/hyperframes/package.json");
add("tools", "HyperFrames", fs.existsSync(hfPkg) ? "OK" : "FAIL", fs.existsSync(hfPkg) ? JSON.parse(fs.readFileSync(hfPkg, "utf8")).version : "not installed");

// --- Freshness of self-maintenance.
for (const [name, dir, maxH] of [["maintenance catalogs", "build/runtime/maintenance", 26], ["provider contract watch", "build/runtime/provider_watch", 26]]) {
  const f = newest(rel(dir));
  if (!f) { add("freshness", name, "WARN", "no output yet"); continue; }
  const h = ageHours(f);
  add("freshness", name, h > maxH ? "WARN" : "OK", `newest ${path.basename(f)} ${h.toFixed(1)} h old`);
}

// --- Worker lanes.
const queueFile = rel("plan/tools/pending_lanes.txt");
const queue = fs.existsSync(queueFile) ? fs.readFileSync(queueFile, "utf8").split(/\r?\n/).filter(Boolean) : [];
add("lanes", "queued continuations", queue.length ? "WARN" : "OK", queue.length ? queue.map((l) => l.split("|").slice(0, 1).concat(l.split("|")[3]).join(" on ")).join("; ") : "none");
const pendingLog = rel(".tmp/pending_lanes.log");
if (fs.existsSync(pendingLog)) add("lanes", "last relaunch activity", "OK", fs.readFileSync(pendingLog, "utf8").trim().split(/\r?\n/).at(-1));

// --- Repo + disk + ledger.
const branch = run("git", ["-C", root, "rev-parse", "--abbrev-ref", "HEAD"]);
const head = run("git", ["-C", root, "log", "-1", "--format=%h %s"]);
const dirty = (run("git", ["-C", root, "status", "--porcelain"]) || "").split(/\r?\n/).filter(Boolean).length;
add("repo", "branch", branch === "codex/astra" ? "OK" : "WARN", `${branch} @ ${head}; ${dirty} uncommitted path(s)`);
if (process.platform === "win32") {
  const free = run("powershell", ["-NoProfile", "-Command", "[math]::Round((Get-PSDrive C).Free/1GB,1)"]);
  add("repo", "disk free (C:)", Number(free) < 20 ? "WARN" : "OK", `${free} GB`);
}
const ledger = rel("plan/REQUIREMENTS_LEDGER.md");
if (fs.existsSync(ledger)) {
  const counts = {};
  for (const m of fs.readFileSync(ledger, "utf8").matchAll(/^\| R\d+ \|[^|]*\| ([A-Z]+)/gm)) counts[m[1]] = (counts[m[1]] || 0) + 1;
  add("repo", "requirements ledger", "OK", Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", "));
}

// --- Report.
const worst = checks.some((c) => c.status === "FAIL") ? "FAIL" : checks.some((c) => c.status === "WARN") ? "WARN" : "OK";
const stamp = new Date().toISOString();
const local = new Date().toLocaleString("sv-SE"); // YYYY-MM-DD HH:MM:SS, machine local time
const md = [`# Morning health — ${local.slice(0, 16)} — ${worst}`, "",
  "| Area | Check | Status | Detail |", "|---|---|---|---|",
  ...checks.map((c) => `| ${c.area} | ${c.name} | ${c.status} | ${String(c.detail).replace(/\|/g, "/")} |`), ""].join("\n");
const outDir = rel(".tmp/health");
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "latest.md"), md);
fs.writeFileSync(path.join(outDir, "latest.json"), JSON.stringify({ generatedAt: stamp, status: worst, checks }, null, 2));
fs.writeFileSync(path.join(outDir, `health_${local.slice(0, 10)}.md`), md);
if (!process.argv.includes("--quiet")) process.stdout.write(md);
