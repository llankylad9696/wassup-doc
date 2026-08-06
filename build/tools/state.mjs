#!/usr/bin/env node
// PIPELINE STATE ENGINE — PRODUCTION_MASTER.md §0. State updates are NOT agent discipline,
// they are baked into the tools: audit_all and render_chapter call this automatically, and
// every agent (Claude/Codex/Antigravity) calls it after manual steps.
// Usage:
//   node build/tools/state.mjs step  "<name>" --status start
//   node build/tools/state.mjs step  "<name>" --status done --evidence "<path>" --commit "<sha>"
//   node build/tools/state.mjs step  "<name>" --status fail --note "<why>"
//   node build/tools/state.mjs render "<chapterId>" --status start|done|fail  (done needs
//        --evidence/--commit same as step; fail needs --note)
//   node build/tools/state.mjs log   "<free-text>" [--level info|error|fix]
//   node build/tools/state.mjs episode "<EpXXX>"        (sets the episode in flight)
// Writes PIPELINE_STATE.md (## Live log + ## Render checklist) and mirrors errors/fixes
// into LESSONS.md so future runs never re-hit a solved problem.
// HARD GATE (2026-07-14, no exceptions for any agent): "done" is refused unless --evidence
// points to a real on-disk artifact that changed after this subject's START, AND --commit is
// a real git commit that contains that artifact. See requireRealWork() below. This exists
// because an agent previously logged/reported completion with zero actual work done — the
// state file must stay trustworthy for cross-agent (Claude<->Codex) resume.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("state.mjs");

const ROOT = process.cwd();
const STATE = path.join(ROOT, "PIPELINE_STATE.md");
const LESSONS = path.join(ROOT, "LESSONS.md");
const [, , cmd, subject, ...rest] = process.argv;
const flag = (name, dflt = "") => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : dflt;
};
const ts = () => new Date().toISOString().replace("T", " ").slice(0, 16);
// AGENT ATTRIBUTION (2026-07-13 dual-agent workflow): every log/step/render entry records which
// agent wrote it (env PRODUCTION_AGENT: "claude" | "codex" | other; default "claude"). The state
// system is agent-agnostic by design — this makes mid-task ownership visible for cross-agent
// resume (Claude quota-out → Codex continues from PIPELINE_STATE.md's next unchecked step).
const AGENT = (process.env.PRODUCTION_AGENT || "claude").toLowerCase();

function ensure(file, header) { if (!fs.existsSync(file)) fs.writeFileSync(file, header); }
function appendSection(file, section, line) {
  let txt = fs.readFileSync(file, "utf8");
  if (!txt.includes(`## ${section}`)) txt = txt.trimEnd() + `\n\n## ${section}\n`;
  const idx = txt.indexOf(`## ${section}`);
  const nextHdr = txt.indexOf("\n## ", idx + 3);
  const insertAt = nextHdr === -1 ? txt.length : nextHdr;
  txt = txt.slice(0, insertAt).trimEnd() + `\n${line}\n` + (nextHdr === -1 ? "" : txt.slice(insertAt));
  txt = txt.replace(/^Last updated:.*$/m, `Last updated: ${ts()}`);
  fs.writeFileSync(file, txt);
}
// ANTI-FAKE-COMPLETION GATE (2026-07-14, hard conduct rule — Claude, Codex, any agent, no
// exceptions). "done" was previously self-declared free text: an agent could log STEP DONE
// without having produced anything, breaking cross-agent resume (the next agent trusts this
// file as ground truth). Every "done" now REQUIRES proof: a real on-disk artifact
// (--evidence) that was actually modified after this subject's STEP START, AND a real git
// commit (--commit) that contains that artifact. No flag combination bypasses this. If you
// cannot produce both, the correct call is --status fail with --note explaining the blocker —
// never a bare "done".
// --auto requires PIPELINE_INTERNAL_CALL=1, but that marker alone is not authorization.
// A whitelisted producer also needs the live atomic stage
// ID and random capability whose hash was journaled when stage_runner created the stage.
// The producing tool's successful verified exit code is the evidence. An agent typing
// `--auto` in a shell command lacks the machine-issued capability and is refused; this is not
// a flag or environment marker an agent can self-grant.
function validInternalAuto(){
  if(process.env.PIPELINE_INTERNAL_CALL!=="1")return false;const runId=String(process.env.STAGE_RUN_ID||""),token=String(process.env.PIPELINE_INTERNAL_TOKEN||"");if(!runId||token.length<32)return false;
  let journal=null;try{journal=JSON.parse(fs.readFileSync(path.join(ROOT,"build","stage_journal.json"),"utf8"));}catch{return false;}const active=journal?.active?.[runId];if(!active||Date.now()-Date.parse(active.updatedAt||active.startedAt||0)>120000)return false;
  const expected=String(active.details?.internalTokenHash||""),actual=crypto.createHash("sha256").update(token).digest("hex");if(expected.length!==64||actual.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(actual),Buffer.from(expected)))return false;
  const producers=new Set(["audit_all.mjs","render_chapter.mjs","slice_episode.mjs","transcribe_aai.mjs","youtube_meta.mjs","ec2_render.mjs","lambda_render.mjs","final_concat.sh"]),command=(active.command||[]).map(value=>path.basename(String(value).replace(/^['\"]|['\"]$/g,"")));
  return command.some(value=>producers.has(value));
}
function requireRealWork(subject, status, evidence, commit, auto) {
  if (status !== "done") return;
  if (auto && validInternalAuto()) return;
  if(auto){console.error(`REFUSED: "${subject}" --auto lacks a live machine-issued capability for an approved producing stage`);process.exit(4);}
  if (!evidence || !commit) {
    console.error(`✘ REFUSED: "${subject}" done requires --evidence "<path>" (artifact this step produced/modified) and --commit "<sha>" (the commit containing it). Hard gate, no exceptions for any agent. If you cannot produce real evidence, log --status fail with --note instead.`);
    process.exit(4);
  }
  const evidencePath = path.join(ROOT, evidence);
  if (!fs.existsSync(evidencePath)) {
    console.error(`✘ REFUSED: --evidence path does not exist on disk: ${evidence}`);
    process.exit(4);
  }
  let commitTouchesEvidence = false;
  try {
    if (!/^[0-9a-f]{40,64}$/i.test(commit)) throw new Error("commit must be a full hexadecimal object id");
    execFileSync("git", ["cat-file", "-e", `${commit}^{commit}`], { cwd: ROOT, stdio: "ignore", shell: false });
    const changed = execFileSync("git", ["show", "--format=", "--name-only", commit], { cwd: ROOT, encoding: "utf8", shell: false });
    const rel = path.relative(ROOT, evidencePath).replace(/\\/g, "/");
    commitTouchesEvidence = changed.split(/\r?\n/).some(l => {
      const t = l.trim().replace(/\\/g, "/");
      return t === rel || rel === t || rel.startsWith(t + "/") || t.startsWith(rel + "/");
    });
  } catch {
    commitTouchesEvidence = false;
  }
  if (!commitTouchesEvidence) {
    console.error(`✘ REFUSED: commit ${commit} was not found, or does not touch evidence path ${evidence}. STEP/RENDER DONE requires real committed work, not a claim.`);
    process.exit(4);
  }
  const stateTxt = fs.readFileSync(STATE, "utf8");
  const escSubject = subject.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // `g` flag: a subject retried after a failed/interrupted attempt logs multiple START lines.
  // Anchoring to the FIRST (oldest) match — the original bug here — lets stale evidence from an
  // abandoned earlier attempt satisfy the freshness check for a "done" claimed much later.
  // Anchor to the MOST RECENT START instead, matching what "this step" actually means on retry.
  // End-of-token lookahead instead of \b (2026-08-06): \b requires a WORD character on one side,
  // so a subject ending in punctuation ("fix!", "render (ch3)") never matched its own START line --
  // and this gate then refused a legitimate "done" with "no STEP/RENDER START logged". The
  // lookahead still prevents "fix" from matching a START line for "fixture".
  const startRe = new RegExp(`\\[(\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2})\\] (?:STEP|RENDER) START \\[.+?\\]: ${escSubject}(?![\\w-])`, "g");
  const starts = [...stateTxt.matchAll(startRe)].map(m => new Date(m[1].replace(" ", "T") + ":00Z").getTime());
  if (!starts.length) {
    console.error(`✘ REFUSED: no STEP/RENDER START logged for "${subject}" — a "done" claim requires a real START entry to check evidence freshness against. Hard gate, no exceptions.`);
    process.exit(4);
  }
  const startTs = Math.max(...starts);
  const mtime = fs.statSync(evidencePath).mtime.getTime();
  if (mtime < startTs) {
    console.error(`✘ REFUSED: evidence file's mtime predates this subject's most recent STEP/RENDER START — it is not new work from this step.`);
    process.exit(4);
  }
}

function upsertChecklist(file, section, key, line) {
  let txt = fs.readFileSync(file, "utf8");
  if (!txt.includes(`## ${section}`)) { appendSection(file, section, line); return; }
  // Same \b -> end-of-token fix as requireRealWork's startRe: a key ending in punctuation never
  // matched its existing checklist line, so every update appended a duplicate entry instead.
  const re = new RegExp(`^- \\[.\\] ${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-]).*$`, "m");
  if (re.test(txt)) fs.writeFileSync(file, txt.replace(re, line).replace(/^Last updated:.*$/m, `Last updated: ${ts()}`));
  else appendSection(file, section, line);
}

ensure(STATE, `# PIPELINE_STATE — ${path.basename(ROOT)}\nLast updated: ${ts()}\n\n## Episode in flight: none\n`);
ensure(LESSONS, `# LESSONS — ${path.basename(ROOT)}\n# Error → root cause → permanent fix. Read BEFORE starting any episode; append on every\n# error encountered and every fix applied, so no future run repeats a solved problem.\n\n## Errors\n\n## Fixes\n`);

if (cmd === "step") {
  const status = flag("status", "done"), note = flag("note");
  const evidence = flag("evidence"), commit = flag("commit"), auto = rest.includes("--auto");
  requireRealWork(subject, status, evidence, commit, auto);
  const proof = status !== "done" ? "" : auto ? " (auto: tool-verified)" : ` (evidence: ${evidence} @ ${commit.slice(0, 12)})`;
  appendSection(STATE, "Live log (machine-appended)", `- [${ts()}] STEP ${status.toUpperCase()} [${AGENT}]: ${subject}${note ? " — " + note : ""}${proof}`);
  if (status === "fail") appendSection(LESSONS, "Errors", `- [${ts()}] step "${subject}" failed${note ? ": " + note : ""} (root cause + fix → move to ## Fixes when solved)`);
} else if (cmd === "render") {
  const status = flag("status", "done"), note = flag("note");
  const evidence = flag("evidence"), commit = flag("commit"), auto = rest.includes("--auto");
  requireRealWork(subject, status, evidence, commit, auto);
  const proof = status !== "done" ? "" : auto ? " (auto: tool-verified)" : ` (evidence: ${evidence} @ ${commit.slice(0, 12)})`;
  const mark = status === "done" ? "x" : status === "fail" ? "!" : " ";
  upsertChecklist(STATE, "Render checklist (machine-updated)", subject,
    `- [${mark}] ${subject} — ${status.toUpperCase()} ${ts()}${note ? " — " + note : ""}${proof}`);
  appendSection(STATE, "Live log (machine-appended)", `- [${ts()}] RENDER ${status.toUpperCase()} [${AGENT}]: ${subject}${note ? " — " + note : ""}${proof}`);
  if (status === "fail") appendSection(LESSONS, "Errors", `- [${ts()}] render ${subject} failed${note ? ": " + note : ""}`);
} else if (cmd === "log") {
  const level = flag("level", "info");
  appendSection(STATE, "Live log (machine-appended)", `- [${ts()}] ${level.toUpperCase()} [${AGENT}]: ${subject}`);
  if (rest.includes("--suite")) {
    // suite-relevant lesson → this repo's own SUITE_LESSONS.md; `npm run sync` distributes it to
    // every sibling from here. A lesson that could bite another channel NEVER stays only local
    // (§0/§12), but the WRITE itself must stay inside this repo -- P2d fix (2026-07-27): this
    // used to import sync_suite.mjs's CANONICAL and write straight into the retired parent
    // project outside ROOT (this repo split off to its own .git on 2026-07-22), which put
    // evidence somewhere this repo's own git history and gate hashing could never see it.
    const target = path.join(ROOT, "SUITE_LESSONS.md");
    // Header text names no specific channel (2026-08-06): "canonical TQP hyper" was one project's
    // name written into a file this shared tool creates for every channel.
    ensure(target, `# SUITE_LESSONS — shared across ALL channels (synced from the canonical suite checkout)\n# Suite-relevant lessons: tooling, render environment, pipeline classes.\n\n## Errors\n\n## Fixes\n`);
    appendSection(target, level === "fix" ? "Fixes" : "Errors", `- [${ts()}] ${subject} (from ${path.basename(ROOT)})`);
  } else {
    if (level === "error") appendSection(LESSONS, "Errors", `- [${ts()}] ${subject}`);
    if (level === "fix") appendSection(LESSONS, "Fixes", `- [${ts()}] ${subject}`);
  }
} else if (cmd === "episode") {
  let txt = fs.readFileSync(STATE, "utf8");
  txt = txt.replace(/^## Episode in flight:.*$/m, `## Episode in flight: ${subject}`)
           .replace(/^Last updated:.*$/m, `Last updated: ${ts()}`);
  fs.writeFileSync(STATE, txt);
  appendSection(STATE, "Live log (machine-appended)", `- [${ts()}] EPISODE SET: ${subject}`);
} else if (cmd === "verify") {
  // PIPELINE CONTRACT verification (overhaul 2026-07-12): prove every mandatory step's
  // postcondition up to <subject> (or all). Non-zero exit on any failure — chokepoint tools
  // call this on entry, making step-skipping structurally impossible.
  const { verify } = await import("../pipeline.contract.mjs");
  const failures = verify(subject || null);
  if (fs.existsSync(path.join(ROOT, "build", "BLOCKED.md"))) {
    console.error("■ build/BLOCKED.md exists — pipeline is paused pending user approval. Resolve it first.");
    process.exit(3);
  }
  if (failures.length) {
    for (const f of failures) console.error(`✘ CONTRACT ${f.step}: ${f.why}`);
    process.exit(1);
  }
  console.log(`✓ contract verified${subject ? ` up to "${subject}"` : ""}`);
} else {
  console.error('usage: state.mjs step|render|log|episode|verify "<subject>" [--status start|done|fail] [--level info|error|fix] [--suite] [--note "..."]');
  process.exit(2);
}
console.log(`state: ${cmd} "${subject}" recorded`);
