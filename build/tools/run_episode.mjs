#!/usr/bin/env node
// LOCAL HANDOFF ORCHESTRATOR (2026-07-12) — run this directly in PowerShell/terminal and
// watch it live. It sequences the mechanical assembly steps (slice → audit → render →
// visual QA → concat → ytmeta), tees everything to a raw per-episode log, and writes a SHORT
// build/RUN_SUMMARY.md
// at the end. Claude reads ONLY the summary afterward — never the raw log — which is the whole
// point: these steps are deterministic and gate-verified already, so there is nothing creative
// for an agent to babysit turn-by-turn. Creative work (storyboarding, prompts, fixes) still
// happens in conversation with Claude, never here.
//
// Usage (ALWAYS cd to the project root first — a bare `node build/tools/...` fails with
// MODULE_NOT_FOUND if the shell opened somewhere else, e.g. the user's home directory):
//   cd "C:\Users\munya\Desktop\TQP hyper\Wassup Doc"; npm.cmd run run:episode -- EP001
//
// On failure: the step's exit code propagates, RUN_SUMMARY.md records exactly which step and
// why (last 40 lines of that step's output), and the script stops — no step after a failure
// runs. Tell Claude "EP021 run failed" (or paste the summary) and it will read RUN_SUMMARY.md,
// diagnose, fix, and hand you the next paste-ready command.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { beginStage, REVIEW_YIELD_EXIT_CODE } from "./lib/stage_journal.mjs";
import { requireStageContext } from "./lib/stage_context.mjs";
// Chunked hasher: bounded memory on a multi-GB final MP4, same digest as a whole-file read.
import { sha256File, renameWithRetry } from "./lib/files.mjs";
verifyGateIntegrity("run_episode.mjs");
// S25 is callable only through the integrity-pinned npm route's stage_runner.  The
// runner's random, live capability is the narrow outer-supervisor authority; the
// child handoff grants below remain separately scoped to the guarded tools.
requireStageContext("run_episode.mjs");

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const ep = (argv.find(a => /^EP\d{3}$/i.test(a)) || "").toUpperCase();
const unknown = argv.filter(a => !/^EP\d{3}$/i.test(a) && a !== "--force-slice");
if (!ep || unknown.length) { console.error("usage: npm.cmd run run:episode -- EPXXX [--force-slice] (all stages are mandatory; no skip flags exist)"); process.exit(2); }
const RUN_START = Date.now();
// Durable S25 identity is distinct from each child handoff/capability token and
// from the stage-journal run ids used to supervise individual steps.
const assemblyRunId = crypto.randomUUID();
const parentTracker = beginStage("episode-assembly",{episode:ep,next:"read build/RUN_SUMMARY.md and fix the first failed producer, or deliver the fresh final for acceptance",command:process.argv.slice(1),details:{assemblyRunId}});
const HANDOFF_GRANT=path.join(ROOT,"build","handoff_authorization.json");
const orchestratorSha256=crypto.createHash("sha256").update(JSON.stringify([process.execPath,...process.argv.slice(1)])).digest("hex");
const handoffScopes={
  SLICE:["slice_episode.mjs"],
  RENDER:["render_chapter.mjs --all"],
  // verify_final_media.mjs runs twice in CONCAT (once --candidate against the temp file, once
  // final against the real output) — two distinct legitimate one-time uses, so each needs its
  // own consumable grant entry or the first call blocks the second (see verify_final_media.mjs).
  CONCAT:["final_concat.sh","prepare_concat.mjs","verify_final_media.mjs:candidate","verify_final_media.mjs:final"],
};
function writeHandoffGrant(token,stageRunId,allowedTools){
  const grant={
    schemaVersion:2,
    episode:ep,
    purpose:"complete-episode-assembly",
    tokenHash:crypto.createHash("sha256").update(token).digest("hex"),
    parentRunId:parentTracker.runId,
    stageRunId,
    orchestratorSha256,
    allowedTools,
    usedTools:[],
    issuedAt:new Date().toISOString(),
    expiresAtMs:Date.now()+4*60*60*1000,
  };
  // Random suffix (not just pid), matching lib/handoff_guard.mjs's convention: this whole script
  // is one long-lived process, so a crash between writeFileSync and renameSync on an earlier
  // runStep() call would leave a temp file keyed only by process.pid -- the very next runStep()
  // call in this SAME process (same pid) would then hit that leftover file and throw EEXIST on
  // the {flag:"wx"} write below, before any further stage could run.
  const temp=`${HANDOFF_GRANT}.${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.rmSync(HANDOFF_GRANT,{force:true});
  fs.writeFileSync(temp,`${JSON.stringify(grant,null,2)}\n`,{flag:"wx"});
  renameWithRetry(temp,HANDOFF_GRANT,{removeSourceOnFailure:true});
}
process.once("exit",()=>fs.rmSync(HANDOFF_GRANT,{force:true}));

const chaptersDir = path.join("videos", ep, "chapters");
const buildDir = path.join(ROOT, "build");
const logPath = path.join(buildDir, `RUN_LOG_${ep}.txt`);
const summaryPath = path.join(buildDir, "RUN_SUMMARY.md");
const summaryIdentityPath = path.join(buildDir, "run_summary_identity.json");

function writeSummaryIdentity(classification, completedAt = new Date().toISOString()) {
  // S26 must be able to prove that the bytes it classifies came from this exact S25 capability run.
  const bytes = fs.readFileSync(summaryPath);
  const identity = {
    schemaVersion: 2, episode: ep, stage: "S25", stageRunnerName: "outer-supervisor-guarded-assembly",
    assemblyRunId, completedAt, classification,
    runSummary: {path: "build/RUN_SUMMARY.md", sha256: crypto.createHash("sha256").update(bytes).digest("hex")}
  };
  const temporary = `${summaryIdentityPath}.${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(identity, null, 2)}\n`, {flag:"wx"}); renameWithRetry(temporary, summaryIdentityPath, {removeSourceOnFailure:true});
}

// CLEANUP (per-episode): archive/clear any stale run artifacts from a PREVIOUS episode so
// Claude never audits a leftover summary from last time.
for (const f of fs.readdirSync(buildDir)) {
  if (/^RUN_LOG_(?!.*_current).*\.txt$/.test(f) && f !== `RUN_LOG_${ep}.txt`) {
    try { fs.unlinkSync(path.join(buildDir, f)); } catch {}
  }
}
if (fs.existsSync(summaryPath)) { try { fs.unlinkSync(summaryPath); } catch {} }
for(const stale of ["final_media_pass.json",`concat_manifest_${ep}.json`])fs.rmSync(path.join(buildDir,stale),{force:true});

const logStream = fs.createWriteStream(logPath, { flags: "w" });
logStream.write(`RUN LOG — ${ep} — ${new Date().toISOString()}\n\n`);

const results = [];

function countChapters() {
  try { return fs.readdirSync(chaptersDir).filter(d => fs.existsSync(path.join(chaptersDir, d, "index.html"))).length; }
  catch { return null; }
}

function runStep(label, cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const internalToken=crypto.randomBytes(32).toString("hex"),internalTokenHash=crypto.createHash("sha256").update(internalToken).digest("hex");
    // allowDescendants must be true for every stage, not just CONCAT: SLICE (slice_episode.mjs),
    // AUDIT (audit_all.mjs), and YTMETA (youtube_meta.mjs) all self-log completion via a
    // grandchild `state.mjs step ... --auto` spawn (see the producers set in state.mjs's
    // validInternalAuto()), the exact same grandchild-of-run_episode.mjs pattern CONCAT needed
    // this for. Restricting it to CONCAT only was an oversight -- stage_runner.mjs's own normal
    // wrapper path (npm run <script>) already always sets allowDescendants:true unconditionally;
    // PIPELINE_STAGE_OWNER_PID (set below on every childEnv, not just CONCAT's) is what actually
    // scopes delegation to this run_episode.mjs process's own real descendant tree, so widening
    // this to every stage is not a security regression, it's completing an incomplete fix.
    const tracker = beginStage(`assembly-${label.toLowerCase()}`,{episode:ep,next:`continue mandatory assembly after ${label}`,command:[cmd,...args],details:{parentRunId:parentTracker.runId,internalTokenHash,allowDescendants:true}});
    const allowedTools=handoffScopes[label]||[],handoffToken=allowedTools.length?crypto.randomBytes(32).toString("hex"):"";
    if(allowedTools.length)writeHandoffGrant(handoffToken,tracker.runId,allowedTools);
    else fs.rmSync(HANDOFF_GRANT,{force:true});
    const banner = `\n${"=".repeat(70)}\n[${label}]  ${cmd} ${args.join(" ")}\n${"=".repeat(70)}\n`;
    process.stdout.write(banner);
    logStream.write(banner);
    const t0 = Date.now();
    const chapterTotal = label === "RENDER" ? countChapters() : null;
    let chapterSeen = 0;
    // fullBuf keeps EVERY chunk for the step log and failure digest (see the P0 diagnosability
    // comment below) -- it must not be truncated or the "full per-step log" claim is false.
    // tailBuf is a separate, capped rolling window used only for the short on-screen/summary tail.
    let fullBuf = [];
    let tailBuf = [];

    // quote the executable itself too, not just its args — shell:true concatenates cmd+args
    // into one command-line string for cmd.exe, so an unquoted "C:\Program Files\..." path
    // gets split at the first space ("'C:\Program' is not recognized...").
    // HANDOFF-INVOCATION GUARD marker: slice_episode.mjs/render_chapter.mjs/final_concat.sh
    // all refuse to run unless this is set — it's how they know they were reached via the real
    // local-handoff path (this script) and not run directly by an agent via Bash.
    const childEnv = { ...process.env, ...(opts.env || {}), HYPERFRAMES_RUN_EPISODE: "1", HYPERFRAMES_HANDOFF_TOKEN:handoffToken, HYPERFRAMES_ORCHESTRATOR_SHA256:orchestratorSha256, PARENT_STAGE_RUN_ID:parentTracker.runId, STAGE_RUN_ID:tracker.runId, PIPELINE_INTERNAL_TOKEN:internalToken, PIPELINE_STAGE_OWNER_PID:String(process.pid) };
    const executable = cmd === "node" ? process.execPath : cmd;
    const child = spawn(executable, args, { shell: false, cwd: ROOT, windowsHide: true, ...opts, env: childEnv });
    const heartbeat = setInterval(() => tracker.heartbeat(`${label} child still running`), 15000);
    const onChunk = (buf) => {
      const s = buf.toString();
      process.stdout.write(s);
      logStream.write(s);
      // keep the full output for the step log/failure digest, plus a rolling tail for the
      // short on-screen/summary excerpt (avoids re-reading the whole log for that part)
      fullBuf.push(s);
      tailBuf.push(s);
      if (tailBuf.length > 200) tailBuf.shift();
      // live chapter progress marker for --all renders
      if (chapterTotal) {
        const m = s.match(/━━━ render (\S+)/);
        if (m) {
          chapterSeen++;
          const marker = `\n>>> chapter ${chapterSeen}/${chapterTotal}: ${m[1]}\n`;
          process.stdout.write(marker);
          logStream.write(marker);
        }
      }
    };
    child.stdout?.on("data", onChunk);
    child.stderr?.on("data", onChunk);
    let settled=false;
    child.on("close", (code) => {
      if(settled)return;settled=true;
      clearInterval(heartbeat);
      const dur = ((Date.now() - t0) / 1000).toFixed(1);
      const ok = code === 0;
      // FULL PER-STEP LOG (2026-08-05, P0 diagnosability fix): the 40-line tail below only ever
      // shows what happened LAST -- when a gate prints its failures early and a long passing
      // section after (audit_all.mjs's NEAR-DUPE FAILs land around log line 267, then ~90s of
      // passing `hyperframes check` output follows), the tail captures the passing tail and every
      // real failure is invisible in RUN_SUMMARY.md. Persist the whole step's raw output so a
      // failure is never lost to truncation, independent of what the digest below manages to catch.
      const stepLogPath = path.join(buildDir, "logs", `${ep}_${label}.log`);
      try { fs.mkdirSync(path.dirname(stepLogPath), { recursive: true }); fs.writeFileSync(stepLogPath, fullBuf.join("")); } catch {}
      // FAILURE DIGEST: scan the full step output (not just the tail) for known failure markers so
      // the summary leads with what actually broke, not whatever happened to print last.
      const fullOut = fullBuf.join("");
      const failMarkerRe = /(^|\n)([^\n]*(?:✘|FAIL|BLOCKED|Error:)[^\n]*)/g;
      const failLines = [];
      let m;
      while ((m = failMarkerRe.exec(fullOut)) && failLines.length < 40) failLines.push(m[2]);
      const failDigest = failLines.join("\n").slice(0, 8000);
      results.push({ label, ok, dur, code, failDigest, logPath: stepLogPath, tail: tailBuf.join("").split("\n").slice(-40).join("\n") });
      const verdict = `\n[${label}] ${ok ? "PASS" : "FAIL"} — ${dur}s (exit ${code})\n`;
      process.stdout.write(verdict);
      logStream.write(verdict);
      if (ok) tracker.complete({summary:`${label} exited 0`,evidence:label === "CONCAT" ? [path.join("videos",ep,`${ep}_FINAL.mp4`)] : []});
      else tracker.fail(`${label} exited ${code}`,{next:`read RUN_SUMMARY and fix the ${label} producer; never retry unchanged`});
      fs.rmSync(HANDOFF_GRANT,{force:true});
      resolve(ok);
    });
    child.on("error", error => { if(settled)return;settled=true;clearInterval(heartbeat);tracker.fail(error);fs.rmSync(HANDOFF_GRANT,{force:true});results.push({label,ok:false,dur:((Date.now()-t0)/1000).toFixed(1),code:null,tail:error.message});resolve(false); });
  });
}

function writeSummary(stoppedEarly) {
  // FINAL-MEDIA CHECK ORDERING (2026-08-05 fix): this must be resolved BEFORE the STOPPED EARLY
  // banner/failure-classification sections are written below, not after -- previously, a run
  // where every step passed but the final-media evidence turned out missing/stale flipped
  // `stoppedEarly` to true only after those sections had already been emitted with the original
  // (false) value, so the summary silently omitted both the STOPPED EARLY marker and the
  // "## Failure classification" block even though the run had, in fact, failed.
  let outputMd;
  const finalMp4 = path.join(ROOT, "videos", ep, `${ep}_FINAL.mp4`);
  const concatPassed = results.some(r => r.label === "CONCAT" && r.ok);
  const freshFinal = fs.existsSync(finalMp4) && fs.statSync(finalMp4).mtimeMs >= RUN_START && concatPassed;
  if (freshFinal) {
    const st = fs.statSync(finalMp4);
    const passPath=path.join(buildDir,"final_media_pass.json");
    let pass=null;try{pass=JSON.parse(fs.readFileSync(passPath,"utf8"));}catch{}
    // ALWAYS RE-HASH (2026-08-06). The 2026-07-27 shortcut here skipped the hash whenever size and
    // mtime matched the recorded pass, on the reasoning that the content was then "provably
    // unchanged". It is not provable -- both are trivially preserved across an in-place edit of the
    // same byte length, and plenty of ordinary tools restore mtime. Worse, the shortcut made the
    // check a TAUTOLOGY: actualSha256 was ASSIGNED FROM pass.finalSha256, so the comparison below
    // compared that value against itself and could not fail. This is the gate that binds the
    // delivered MP4 to the evidence it was verified against, so it must actually read the bytes.
    // Cost is one sequential read of the final file, once per run, using the chunked hasher in
    // lib/files.mjs -- bounded memory regardless of file size, which is why the original memory
    // concern behind that optimisation no longer applies.
    const actualSha256 = sha256File(finalMp4);
    if(!pass||pass.episode!==ep||pass.finalSha256!==actualSha256){outputMd = `## Output\nFinal media evidence is missing or stale.\n`;stoppedEarly=true;}
    else outputMd = `## Output\n${finalMp4}\n${(st.size / 1e6).toFixed(0)} MB\nsha256=${pass.finalSha256}\nduration=${pass.durationSeconds}s video=${pass.video.width}x${pass.video.height}/${pass.video.codec} audio=${pass.audio.codec}\n`;
  } else {
    outputMd = `## Output\nNo fresh wrapper-produced ${ep}_FINAL.mp4 present. A pre-existing file is never completion evidence.\n`;
    stoppedEarly = true;
  }
  let md = `# Run Summary — ${ep}\n${new Date().toISOString()}\n\n`;
  for (const r of results) {
    md += `## ${r.label} — ${r.ok ? "PASS" : "FAIL"} (${r.dur}s)\n`;
    if (!r.ok) {
      if (r.failDigest) md += `### Detected failures\n\`\`\`\n${r.failDigest}\n\`\`\`\n`;
      md += `full step log: ${r.logPath || "(not captured)"}\n`;
      md += "```\n" + r.tail + "\n```\n";
    }
    md += "\n";
  }
  if (stoppedEarly) md += `**STOPPED EARLY** — a step failed; later steps did not run.\n\n`;
  if (stoppedEarly) {
    const failed = results.find(r => !r.ok);
    md += `## Failure classification\nproducer=${failed?.label || "FINAL_MEDIA"}\nnext=fix the named producer or its output, then rerun the complete wrapper; never retry unchanged and never edit a gate to pass.\n\n`;
  }
  md += outputMd;
  fs.writeFileSync(summaryPath, md);
  writeSummaryIdentity(stoppedEarly ? "failed-producer" : "fresh-final-pass");
  fs.rmSync(HANDOFF_GRANT,{force:true});
  logStream.end();
  console.log(`\nRUN_SUMMARY.md written → ${summaryPath}`);
  console.log(`raw log kept at → ${logPath} (tell Claude if you want it inspected directly)`);
  if (stoppedEarly) {
    parentTracker.fail("episode assembly did not produce a fresh fully-gated final",{next:"read build/RUN_SUMMARY.md and fix the first failed producer"});
    process.exitCode = 1;
  } else parentTracker.complete({evidence:[summaryPath,finalMp4],summary:"all mandatory stages passed and a fresh final was produced",next:"route the current run summary through deterministic delivery verification"});
}

// H1 EXPLICIT SEMANTIC-REVIEW YIELD (GATE_HARDENING_AUDIT.md H1, approved 2026-07-27). Previously
// this wrapper went straight from RENDER to VISUALQA, and VISUALQA's own internal semantic-frame
// check (audit_visual.mjs -> audit_semantic_frames.mjs --verify) failed generically on a first run
// with no reviewed sheet yet -- the agent had to infer from tail output that it needed to extract
// frames, review them, and rerun the whole wrapper. This makes the yield explicit: after RENDER,
// check whether current semantic evidence already verifies; if not, extract frames through a real
// journaled child stage, then STOP before pixel VISUALQA/CONCAT with a distinct RUN_SUMMARY.md
// classification (producer=SEMANTIC_REVIEW) instead of a generic failed-producer report.
function writeSemanticReviewSummary(ep2, extractOk) {
  let md = `# Run Summary — ${ep2}\n${new Date().toISOString()}\n\n`;
  for (const r of results) {
    md += `## ${r.label} — ${r.ok ? "PASS" : "FAIL"} (${r.dur}s)\n`;
    if (!r.ok) {
      if (r.failDigest) md += `### Detected failures\n\`\`\`\n${r.failDigest}\n\`\`\`\n`;
      md += `full step log: ${r.logPath || "(not captured)"}\n`;
      md += "```\n" + r.tail + "\n```\n";
    }
    md += "\n";
  }
  md += `## Semantic review required\n`;
  md += extractOk
    ? `Frames extracted for every beat. Review each against its bound intent (viewer_takeaway/must_show/avoid), then write build/semantic_qa_pass.json (see build/semantic_qa/${ep2}/review_sheet.json for the exact schema each frame needs).\n\n`
    : `Frame extraction itself failed -- read the SEMANTIC_EXTRACT output above and fix the underlying defect (missing render, unresolvable cue window, etc.) before frames can even be reviewed.\n\n`;
  md += `## Failure classification\nproducer=SEMANTIC_REVIEW\nnext=agent-review-current-semantic-sheet-then-rerun-wrapper\n\n`;
  md += `This is a deliberate review yield, not a generic producer failure. Visual QA and concat were not run.\n`;
  fs.writeFileSync(summaryPath, md);
  writeSummaryIdentity("semantic-review-required");
  fs.rmSync(HANDOFF_GRANT,{force:true});
  logStream.end();
  console.log(`\nRUN_SUMMARY.md written (SEMANTIC_REVIEW yield) → ${summaryPath}`);
  parentTracker.park("yielded for mandatory semantic-frame review before visual QA/concat",
    {next:"independent outer-supervisor review of current semantic sheet, then guarded assembly rerun"});
  process.exitCode = REVIEW_YIELD_EXIT_CODE;
}

(async () => {
  const here = path.dirname(fileURLToPath(import.meta.url));

  {
    // no --force by default: slice_episode.mjs already resumes on content match (skips a
    // chapter whose existing slice duration is within ±0.3s of its boundary) — forcing here
    // re-cuts all 10 chapters (~8-10min) on every re-run even when nothing changed. Pass
    // --force-slice through to this script if chapter boundaries actually changed (re-snap).
    const sliceArgs = [path.join(here, "slice_episode.mjs"), ep];
    if (argv.includes("--force-slice")) sliceArgs.push("--force");
    if (!await runStep("SLICE", "node", sliceArgs)) return writeSummary(true);
  }
  // --strict RESTORED (2026-07-14 Codex-incident remediation): a mid-run agent removed this
  // flag claiming clip_media_fit false positives — audit_all's exit code is driven by real gate
  // failures either way, so removing --strict bought nothing except a weaker contract. Gates
  // only get stricter mid-production, never looser (PRODUCTION_MASTER gate-integrity doctrine).
  if (!await runStep("AUDIT", "node", [path.join(here, "audit_all.mjs"), chaptersDir, "--strict"])) return writeSummary(true);
  if (!await runStep("RENDER", "node", [path.join(here, "render_chapter.mjs"), chaptersDir, "--all"])) return writeSummary(true);
  {
    // H1: check whether semantic evidence ALREADY verifies (a prior yield's frames were reviewed
    // and build/semantic_qa_pass.json was written) before deciding whether to yield again.
    const semanticOk = await runStep("SEMANTIC_VERIFY", "node", [path.join(here, "audit_semantic_frames.mjs"), ep, "--verify"]);
    if (!semanticOk) {
      // This "FAIL" is expected and not a real defect on a first pass -- don't let it render as a
      // generic failed producer in the summary; the dedicated SEMANTIC_REVIEW section covers it.
      results.pop();
      const extractOk = await runStep("SEMANTIC_EXTRACT", "node", [path.join(here, "audit_semantic_frames.mjs"), ep]);
      return writeSemanticReviewSummary(ep, extractOk);
    }
    results.pop(); // already verified cleanly; no need to clutter the summary with a redundant PASS line
  }
  // VISUAL QA (2026-07-13, real gap found in production — PRODUCTION_MASTER §2 step 10 is
  // MANDATORY between render and concat, and final_concat.sh's own contract check hard-refuses
  // to run without build/visual_qa_pass.json — but this script's sequence went straight from
  // RENDER to CONCAT and just let the user hit that wall manually, breaking out of the
  // hands-off local-handoff flow this script exists to provide. Samples an actual rendered
  // frame per text-bearing card and measures real pixel luminance — catches composited-over-
  // bright-b-roll and busted-render defects the pre-render gates can't see. Adding it here
  // closes the gap at the tool, not by relying on the user (or a future agent) to remember the
  // extra manual command.
  if (!await runStep("VISUALQA", "node", [path.join(here, "audit_visual.mjs"), chaptersDir])) return writeSummary(true);
  {
    // Windows PATH often resolves bare "bash" to the WSL launcher (System32\bash.exe), which
    // runs in a separate filesystem namespace and cannot see "C:\Users\..." paths at all
    // ("No such file or directory" even though the file is right there) — confirmed on this
    // machine 2026-07-12. final_concat.sh needs real MSYS/Git-Bash utilities (shopt, awk, shuf),
    // so pin to a real Git Bash install rather than trusting PATH resolution order.
    // H1 fix (2026-07-27): a single hardcoded install path breaks on any machine where Git for
    // Windows was installed somewhere else (a per-user install, a custom Program Files drive,
    // etc.) -- probe the common real locations plus GIT_BASH_PATH for an explicit override,
    // instead of hardcoding one machine's path into a HARDCODED-tier gate file.
    const gitBashCandidates = [
      process.env.GIT_BASH_PATH,
      "C:\\Program Files\\Git\\bin\\bash.exe",
      "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
      path.join(process.env.LOCALAPPDATA || "", "Programs", "Git", "bin", "bash.exe"),
    ].filter(Boolean);
    const gitBash = gitBashCandidates.find(candidate => fs.existsSync(candidate));
    if (!gitBash) { console.error(`HARD STOP: required Git Bash not found (checked: ${gitBashCandidates.join(", ")}; set GIT_BASH_PATH to override); install or restore it before assembly`); return writeSummary(true); }
    const bashExe = gitBash;
    if (!await runStep("CONCAT", bashExe, [path.join(ROOT, "build", "final_concat.sh")], { env: { ...process.env, EPISODE_ID: ep } })) return writeSummary(true);
  }
  {
    // BUG FIX (2026-08-05): spawn("npm.cmd", args, {shell:false}) throws EINVAL on Windows since
    // Node's CVE-2024-27980 fix -- .cmd/.bat shims cannot be exec'd directly without a shell, the
    // same root cause already fixed for the npx shim in render_chapter.mjs. Rather than adding a
    // new shell:true call site (this repo's shell:true allow-list is audited and intentionally
    // exact-three-filenames, per build/tools/CLAUDE.md), invoke npm's own JS entrypoint
    // (npm-cli.js) directly through node so this stays shell:false and still goes through the
    // real `npm run ytmeta` script (stage_runner still enforces the gate on the far end).
    const npmCliCandidates = [
      path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
      path.join(process.env.APPDATA || "", "npm", "node_modules", "npm", "bin", "npm-cli.js"),
      path.join(process.env.ProgramFiles || "", "nodejs", "node_modules", "npm", "bin", "npm-cli.js"),
    ].filter(Boolean);
    const npmCli = npmCliCandidates.find(candidate => fs.existsSync(candidate));
    if (!npmCli) { console.error(`HARD STOP: could not locate npm-cli.js (checked: ${npmCliCandidates.join(", ")}); cannot run npm without shell:true`); return writeSummary(true); }
    if (!await runStep("YTMETA", "node", [npmCli, "run", "ytmeta", "--", ep])) return writeSummary(true);
  }
  writeSummary(false);
})();
