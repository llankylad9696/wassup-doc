#!/usr/bin/env node
// ONE-COMMAND premium gate — PRODUCTION_MASTER.md §8. Run before every render.
// Usage: npm run audit -- videos/EpXXX/chapters
//   layout  : collisions / face-zone / coverage floors / SFX tracks / assets (audit_layout.mjs)
//   text    : on-screen spellcheck en/de (audit_text.mjs)
//   hyperframes lint + validate + inspect run unconditionally, per chapter
//             (text overflow, off-canvas, contrast, runtime errors) and the animation-map
//             choreography audit (dead zones, stagger, lifecycle) where available.
//   (2026-07-11: --full flag REMOVED — it was opt-in and got silently skipped on real episodes,
//   which is exactly how Ep007 shipped without inspect ever having run. Mandatory gates must be
//   unconditional in code, not flag-gated. See LESSONS.md / SUITE_LESSONS.md.)
// Exit non-zero if ANY gate fails.
import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { resolveEpisodeMode, sliceBasename } from "./lib/episode_mode.mjs";
import { verifyInvocationLedger } from "./lib/invocation_log.mjs";
import { transcriptCandidates, findTranscript, canonicalTranscriptPath } from "./lib/transcript_path.mjs";
import { validate } from "./lib/schema_check.mjs";
import {renameWithRetry} from "./lib/files.mjs";
verifyGateIntegrity("audit_all.mjs");
try{verifyInvocationLedger();}catch(error){console.error(`TOOL LEDGER FAIL: ${error.message}`);process.exit(1);}

const args = process.argv.slice(2);
const chaptersDir = args.find(a => !a.startsWith("--"));
const strict = args.includes("--strict");
if (!chaptersDir) { console.error("usage: audit_all.mjs <chaptersDir> [--strict]"); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url));

// PRE-VALIDATE SYMLINK SETUP (2026-07-12): `hyperframes validate` resolves asset references
// (assets/fonts/vendor/sfx/stock/...) relative to each chapter dir, but those junctions were
// previously only created by render_chapter.mjs — right before RENDER, which runs AFTER audit
// in the pipeline (§2 step 7 vs 9). Every pre-render `npm run audit` therefore saw a wall of
// false 404s (gsap.min.js, fonts, sfx, stock, nano portraits) that had nothing to do with the
// actual composition. Mirror render_chapter.mjs's idempotent junction setup here so validate
// gets a truthful signal at audit time, not just at render time. All 3 projects.
const ROOT_FOR_LINKS = process.cwd();
if (fs.existsSync(chaptersDir)) {
  for (const chDir of fs.readdirSync(chaptersDir).map(d => path.join(chaptersDir, d)).filter(d => fs.statSync(d).isDirectory())) {
    for (const d of ["assets", "fonts", "vendor"]) {
      const src = path.join(ROOT_FOR_LINKS, d), link = path.join(chDir, d);
      if (fs.existsSync(src) && !fs.existsSync(link)) {
        try { fs.symlinkSync(src, link, "junction"); } catch(error) { console.error(`HARD STOP: cannot create required ${d} junction in ${chDir}: ${error.message}`);process.exit(1); }
      }
    }
  }
}

// CONTRAST HARD GATE (2026-07-12, user-directed, all projects): WCAG contrast under 3:1 is a
// real readability defect for this suite's 55+ audiences, not lint noise. `hyperframes check`
// (2026-07-13: replaces the deprecated separate lint/validate/inspect trio) already counts
// contrast findings as errors in its own exit code, but this wrapper still scans and prints an
// explicit, unmissable message — belt-and-suspenders, no waiver path, unskippable (see
// render_chapter.mjs for the matching gate at render time). Format matches printContrastSection
// in hyperframes' own cli.js: `✗ {selector} {ratio}:1 (need {required}:1, t={time}s)`.
const CONTRAST_RE = /✗\s+(.+?)\s+([\d.]+):1\s+\(need\s+([\d.]+):1,\s*t=([\d.]+)s\)/g;

const timings = [];
const run = (label, cmd, cmdArgs, opts = {}) => {
  console.log(`\n━━━ ${label} ━━━`);
  const t0 = Date.now();
  // capture (not inherit) so validate's contrast lines can be scanned; still printed below so
  // the live terminal view is unchanged for the user watching this run locally.
  const isNpxShim = cmd === "npx" && process.platform === "win32";
  const executable = cmd === "node" ? process.execPath : isNpxShim ? "npx.cmd" : cmd;
  // BUG FIX (2026-07-20): spawnSync(executable, args, {shell:false}) throws EINVAL for .cmd/.bat
  // shims on Windows -- Node cannot exec a batch file directly without going through a shell --
  // and this function never inspected `r.error`, only `r.status`. Every `hyperframes check
  // <chapter>` gate call (the only caller using cmd==="npx") was spawn-failing instantly (0.0s,
  // zero stdout/stderr) and counting as a bare FAIL with nothing printed to explain why; the
  // gate has effectively never actually run since this wrapper was written. shell:true is
  // required for the .cmd shim, but shell:true with an args array is itself unsafe/unquoted
  // (Node's own DEP0190 warning: "arguments are not escaped, only concatenated") -- the original
  // comment here rejected shell:true for exactly that reason (an unquoted path containing a
  // space, e.g. "TQP hyper", would parse as two shell arguments). Build a single, manually-quoted
  // command-line string instead so shell:true is safe for the .cmd case, and leave every other
  // (node.exe) caller on the original shell:false path, unchanged.
  const quote = (s) => (/\s/.test(String(s)) ? `"${s}"` : String(s));
  const r = isNpxShim
    ? spawnSync([executable, ...cmdArgs].map(quote).join(" "), { encoding: "utf8", shell: true, ...opts })
    : spawnSync(executable, cmdArgs, { encoding: "utf8", shell: false, ...opts });
  if (r.error) console.error(`✘ SPAWN FAIL [${label}]: ${r.error.message}`);
  process.stdout.write(r.stdout || "");
  process.stderr.write(r.stderr || "");
  timings.push(`${label}: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  // NOTE: the contrast scan lives in runHyperframesCheckAsync() below, not here — every run()
  // call site in this file uses a literal label (LAYOUT/SPELLCHECK/...), so the old
  // `if (/hyperframes check/.test(label))` branch here was unreachable since the check stage was
  // parallelized onto async spawn(). Keep the scan in exactly one place so it cannot rot.
  return r.status === 0;
};

// PIPELINE PROVENANCE GATE (PRODUCTION_MASTER §2, §3, §14)
// NOTE: provenance failures MUST gate the exit code (pre-2026-07-08 bug: a shadowed local
// `ok` silently discarded them — "PROVENANCE FAIL" printed but the audit still passed).
const ROOT_DIR = process.cwd();
const FFPROBE_PATH = process.env.FFPROBE_PATH || path.join(ROOT_DIR, "node_modules", "ffprobe-static", "bin", "win32", process.arch === "ia32" ? "ia32" : "x64", "ffprobe.exe");
// case-insensitive: TQP uses "EP021", Herzchild "Ep008" — the old /Ep\w+/ silently skipped
// the ENTIRE provenance block for uppercase episode dirs (found 2026-07-12 via the contract).
const epMatch = chaptersDir.match(/videos[\\/](EP\w+)[\\/]?/i);
let provenanceOk = true;
if(!fs.existsSync(chaptersDir)||!epMatch||!/^EP\d{3}$/i.test(epMatch[1])){console.error(`✘ PROVENANCE FAIL: chaptersDir must exist under videos/EPxxx/chapters; got ${chaptersDir}`);process.exit(2);}
if (epMatch) {
  const ep = epMatch[1];
  // `ep` keeps the on-disk casing (used for paths: TQP writes "EP021", Herzchild "Ep008"), but
  // every episode-identity ATTESTATION below must compare case-insensitively — the epMatch regex
  // is /i on purpose, so a snap_report/render_plan/slice-manifest that recorded "EP008" while the
  // directory is "Ep008" would otherwise raise a false PROVENANCE FAIL on an entirely valid run.
  // The STORYBOARD lock check further down already normalized; these did not.
  const epKey = ep.toUpperCase();
  const sameEpisode = (value) => String(value ?? "").toUpperCase() === epKey;
  // STORYBOARD DELIVERY GATE — STRUCTURAL (2026-07-14 Codex-incident remediation). The prior
  // version of this gate was a class-name blocklist (sbseg_/introseg_): a signature check that
  // an agent trivially defeated by renaming its output class and pointing it at freshly
  // fabricated assets/storyboard/*.svg "assets" (the materializer incident — 251 SVGs that
  // rendered the storyboard's own metadata on screen). The rule is now structural, not a
  // signature: (1) assets/storyboard/ is a BANNED directory outright — any src/background/href
  // that resolves under it is an instant FAIL; (2) any full-frame timed element must be
  // traceable to data.mjs's authored structures (ITEMS/SPECIAL/CASES media), never to a file
  // that no authoring structure names.
  {
    const dataSrcForTrace = fs.existsSync(path.join(ROOT_DIR, "build", "data.mjs"))
      ? fs.readFileSync(path.join(ROOT_DIR, "build", "data.mjs"), "utf8") : "";
    for (const entry of fs.readdirSync(chaptersDir, { withFileTypes: true }).filter(x => x.isDirectory())) {
      const html = path.join(chaptersDir, entry.name, "index.html");
      if (!fs.existsSync(html)) { provenanceOk=false;console.error(`✘ STORYBOARD DELIVERY FAIL [${entry.name}]: chapter directory has no index.html`);continue; }
      const src = fs.readFileSync(html, "utf8");
      // (1) banned directory — no element may reference assets/storyboard/ at all
      const banned = [...src.matchAll(/(?:src|href)="([^"]*assets[\\/]storyboard[\\/][^"]*)"|url\(['"]?([^'")]*assets[\\/]storyboard[\\/][^'")]*)['"]?\)/gi)];
      for (const b of banned) {
        provenanceOk = false;
        console.error(`✘ STORYBOARD DELIVERY FAIL [${entry.name}]: reference to BANNED directory assets/storyboard/ ("${b[1] || b[2]}") — same-session fabricated storyboard plates are a prohibited asset class (materializer incident 2026-07-14). No waiver.`);
      }
      // legacy signature kept as a cheap layer-2 tripwire (costs nothing, catches old output)
      if (/\b(?:sbseg|introseg)_\d+/.test(src) || /class=["'][^"']*\bsbseg\b/.test(src)) {
        provenanceOk = false;
        console.error(`✘ STORYBOARD DELIVERY FAIL [${entry.name}]: metadata-only storyboard card detected (sbseg/introseg). A storyboard cue/query is not a visual asset; regenerate from concrete media. No waiver.`);
      }
      // (2) full-frame timed elements must trace to data.mjs authoring structures. Full-frame =
      // an inline style declaring the full 1920x1080 viewport (or 100% w/h) on a timed clip.
      const ffRe = /<(?:div|img|video)[^>]*class="[^"]*\bclip\b[^"]*"[^>]*data-start="[\d.]+"[^>]*>/g;
      let fm;
      while ((fm = ffRe.exec(src))) {
        const tag = fm[0];
        const styleM = tag.match(/style="([^"]*)"/);
        const style = styleM ? styleM[1] : "";
        const fullFrame = /width:\s*(?:1920px|100%)/.test(style) && /height:\s*(?:1080px|100%)/.test(style);
        if (!fullFrame) continue;
        const fileM = tag.match(/(?:src)="((?:\.\.\/)*assets[\\/][^"]+)"/) || (style.match(/url\(['"]?((?:\.\.\/)*assets[\\/][^'")]+)['"]?\)/) || null);
        if (!fileM) continue; // asset-less chrome (wash/rail) is not this gate's business
        const base = path.basename(fileM[1]);
        if (dataSrcForTrace && !dataSrcForTrace.includes(base)) {
          provenanceOk = false;
          console.error(`✘ STORYBOARD DELIVERY FAIL [${entry.name}]: full-frame timed element references "${base}" which appears NOWHERE in build/data.mjs ITEMS/SPECIAL/CASES — untraceable full-frame media is the fabrication signature. Author it in data.mjs (with provenance) or remove it.`);
        }
      }
    }
  }
  const stateFile = path.join(ROOT_DIR, "PIPELINE_STATE.md");
  const state = fs.existsSync(stateFile) ? fs.readFileSync(stateFile, "utf8") : "";
  // PRECEDENCE FIX (2026-08-07). This list used to put TH_Converted.json first, ahead of the
  // audio.json that transcribe_aai.mjs actually writes. A stale TH_Converted.json left by a
  // hand-run would therefore shadow the fresh transcript and every derived timestamp would be
  // quietly wrong -- a silent-wrong-data failure, worse than the missing-file one. The shared
  // resolver always returns canonical first; the two repo-level legacy paths below are kept as
  // a trailing fallback because they predate the per-episode transcript directory entirely.
  const transcriptPaths = [
    ...transcriptCandidates(ROOT_DIR, ep),
    path.join(ROOT_DIR, "build", "th_audio.wav.json"),
    path.join(ROOT_DIR, "build", "th_audio.json"),
  ];
  const foundTranscript = transcriptPaths.find(p => fs.existsSync(p));
  if (!foundTranscript) {
    provenanceOk = false;
    console.error(`\n✘ PROVENANCE FAIL [TRANSCRIPT]: no transcript for ${ep} — run: node build/tools/transcribe_aai.mjs TH_Converted.mp3 --language <lang> (§2.2)`);
  } else {
    // ENGINE ATTESTATION (2026-07-12): file existence alone proves nothing — a retired local
    // tool once emitted the same shape, so a fallback transcript passed before `engine` existed.
    // transcribe_fast.py is now a fail-closed tombstone. Legacy transcripts
    // (pre-2026-07-12, no `engine` key) still fail closed — re-run transcribe_aai.mjs.
    try {
      const t = JSON.parse(fs.readFileSync(foundTranscript, "utf8"));
      if (t.engine !== "assemblyai-v2") {
        if (!t.engine) {
          provenanceOk = false;
          console.error(`\n✘ PROVENANCE FAIL [TRANSCRIPT ENGINE]: ${foundTranscript} has no engine attestation (pre-hardening transcript) — re-run: node build/tools/transcribe_aai.mjs TH_Converted.mp3 --language <lang> (§2.2)`);
        } else {
          provenanceOk = false;
          console.error(`\n✘ PROVENANCE FAIL [TRANSCRIPT ENGINE]: ${foundTranscript} used "${t.engine}"; only assemblyai-v2 is accepted. Stop on key/quota errors and rerun the mandatory AssemblyAI stage after resolution.`);
        }
      }
    } catch (e) {
      provenanceOk = false;
      console.error(`\n✘ PROVENANCE FAIL [TRANSCRIPT]: ${foundTranscript} is not valid JSON (${e.message})`);
    }
  }
  // SNAP ATTESTATION (overhaul 2026-07-12, EP021 post-mortem): the transcript existing is NOT
  // provenance that data.mjs timings came FROM it — EP021 passed a 10/10 audit with every item
  // still on pre-recording estimates. Attest three things: (a) build/snap_report.json exists for
  // this episode, (b) its transcriptHash matches the live transcript, (c) every ITEMS.announce
  // in data.mjs equals a transcript word start ±0.05s. FAIL closed, no waiver path.
  {
    const snapPath = path.join(ROOT_DIR, "build", "snap_report.json");
    // Resolved, not constructed (2026-08-07). findTranscript is the non-throwing probe because
    // the block below already reports a missing transcript as a provenance FAIL and must keep
    // printing the rest of the audit rather than aborting the whole suite here.
    const cueTranscript = findTranscript(ROOT_DIR, ep)?.path ?? canonicalTranscriptPath(ROOT_DIR, ep);
    const dataSrc = fs.readFileSync(path.join(ROOT_DIR, "build", "data.mjs"), "utf8");
    const announces = [...dataSrc.matchAll(/\bn:\s*(\d+)\b[^\n]*?\bannounce:\s*([\d.]+)/g)].map(m => ({ n: +m[1], announce: +m[2] }));
    if (!fs.existsSync(snapPath)) {
      provenanceOk = false;
      console.error(`\n✘ PROVENANCE FAIL [SNAP]: no build/snap_report.json — timings are unattested. Run: node build/tools/snap_timestamps.mjs ${ep} (gen also auto-runs it)`);
    } else if (!fs.existsSync(cueTranscript)) {
      provenanceOk = false;
      console.error(`\n✘ PROVENANCE FAIL [SNAP]: transcript ${cueTranscript} missing`);
    } else {
      try {
        const rep = JSON.parse(fs.readFileSync(snapPath, "utf8"));
        const hash = crypto.createHash("sha256").update(fs.readFileSync(cueTranscript)).digest("hex").slice(0, 16);
        if (!sameEpisode(rep.episode)) { provenanceOk = false; console.error(`\n✘ PROVENANCE FAIL [SNAP]: snap_report is for ${rep.episode}, auditing ${ep}`); }
        else if (rep.transcriptHash !== hash) { provenanceOk = false; console.error(`\n✘ PROVENANCE FAIL [SNAP]: transcript changed since snap (hash ${rep.transcriptHash} vs ${hash}) — re-run snap_timestamps.mjs ${ep}`); }
        else {
          const tr = JSON.parse(fs.readFileSync(cueTranscript, "utf8"));
          const starts = [];
          for (const seg of tr.segments || []) for (const w of seg.words || []) starts.push(w.start);
          for (const a of announces) {
            const nearest = starts.reduce((b, s) => Math.abs(s - a.announce) < Math.abs(b - a.announce) ? s : b, Infinity);
            if (Math.abs(nearest - a.announce) > 0.05) {
              provenanceOk = false;
              console.error(`✘ PROVENANCE FAIL [SNAP]: item ${a.n} announce=${a.announce}s is not a transcript word start (nearest ${nearest?.toFixed?.(2)}s) — estimated timing leaked into data.mjs`);
            }
          }
        }
      } catch (e) { provenanceOk = false; console.error(`\n✘ PROVENANCE FAIL [SNAP]: ${e.message}`); }
    }
    if (provenanceOk && announces.length) console.log(`✓ SNAP ATTESTATION: ${announces.length} item announces verified as transcript word starts`);
  }
  // ITEM-BOUNDARY BLEED GATE (2026-07-13, user-directed, EP021 real-world confirmed defect):
  // a `SPECIAL.primaryBroll` full-frame insert plays whatever `stock` file it names at its
  // fixed [start,end) window regardless of which ITEMS entry's own announce/end window that
  // time falls inside — nothing previously cross-checked the two. Real EP021 leftover data.mjs
  // caught this exact bug: {start:226.07,end:233.89,stock:"stk_pasta.mp4"} sits inside item 17's
  // (bouillon) [132.45,241.39) window, and {start:306.81,end:312.81,stock:"stk_bouillon.mp4"}
  // sits inside item 16's (pasta) [241.39,334.6) window — a beat's visual bleeding into the
  // WRONG item's spoken window, exactly the "spaghetti clip appears before its own cue" defect
  // reported after watching the finished render. Fail closed: every primaryBroll entry's stock
  // file must keyword-match the ITEMS entry whose announce/end window contains its start time.
  {
    const dataPath = path.join(ROOT_DIR, "build", "data.mjs");
    if (fs.existsSync(dataPath)) {
      try {
        const mod = await import(new URL("file:///" + dataPath.replace(/\\/g, "/") + "?bleedcheck=" + Date.now()).href);
        const items = mod.ITEMS || [];
        const primary = mod.SPECIAL?.primaryBroll || [];
        const STOPWORDS = new Set(["mp4", "mov", "png", "jpg", "jpeg", "webp", "stk", "stock", "the", "and"]);
        const norm = (s) => String(s || "").replace(/\.(mp4|mov|png|jpe?g|webp)$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(w => w.length > 2 && !STOPWORDS.has(w));
        const stockWords = (it) => {
          const files = Array.isArray(it.stock) ? it.stock : (it.stock ? [it.stock] : []);
          const words = new Set(norm(it.img));
          for (const w of norm(it.name)) words.add(w);
          for (const f of files) for (const w of norm(f)) words.add(w);
          return words;
        };
        for (const br of primary) {
          const owner = items.find(it => br.start >= it.announce - 0.01 && br.start < it.end - 0.01);
          if (!owner) continue; // outside any item window (intro/outro b-roll) — not this gate's concern
          const brWords = norm(br.stock);
          const ownerWords = stockWords(owner);
          const overlap = brWords.filter(w => ownerWords.has(w));
          if (!overlap.length) {
            provenanceOk = false;
            console.error(`✘ PROVENANCE FAIL [ITEM BLEED]: SPECIAL.primaryBroll {start:${br.start}} plays "${br.stock}" but that time falls inside item ${owner.n}'s ("${owner.name}") spoken window [${owner.announce},${owner.end}) — "${br.stock}" shares no keyword with item ${owner.n}'s own stock/img/name. This is the cross-item bleed defect (a beat's visual appearing during a DIFFERENT beat's narration) — move this primaryBroll entry into item ${owner.n}'s own window/stock pool, or retime it to fall inside the item it actually belongs to.`);
          }
        }
        // LOOP-VISIBILITY GATE (2026-07-13, user-directed, EP021 real-world confirmed defect):
        // itemTakeover's buildBrollChain (gen.mjs) reuses `it.stock` pool entries via `i % pool.length`
        // once the window outruns the pool's total real duration — a single short clip visibly
        // repeating for the rest of the item's narration (the "chicken-boiling clip visibly loops"
        // defect). Presence of a stock array is not correctness — the actual coverage MATH must
        // check out. Flag any item whose spoken window needs more than 1.5x its pool's total real
        // duration. There is no loop waiver or accepted-repeat field.
        const { execFileSync } = await import("node:child_process");
        const probe = (file) => {
          try {
            const roots = [path.resolve(ROOT_DIR, file), path.join(ROOT_DIR, "assets", "history", path.basename(file)), path.join(ROOT_DIR, "assets", "stock", path.basename(file))];
            const f = roots.find(candidate => candidate.startsWith(`${ROOT_DIR}${path.sep}`) && fs.existsSync(candidate));
            if (!f) return null;
            if (/\.(png|jpe?g|webp)$/i.test(file)) return 8; // still plate — matches gen.mjs IMAGE_BEAT_DUR
            // execFileSync with shell:false receives one raw argv token; quoting
            // paths here makes ffprobe interpret the quotes as literal characters.
            const arg = f;
            const v = parseFloat(execFileSync(FFPROBE_PATH, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", arg], { shell: false, encoding: "utf8" }));
            return Number.isFinite(v) ? v : null;
          } catch { return null; }
        };
        for (const it of items) {
          const pool = Array.isArray(it.stock) ? it.stock : (it.stock ? [it.stock] : []);
          if (!pool.length) continue;
          const durs = pool.map(probe);
          if (durs.some(d => d == null)) {
            provenanceOk = false;
            console.error(`✘ PROVENANCE FAIL [LOOP VISIBILITY]: could not probe every source in item ${it.n}'s stock pool [${pool.join(", ")}] — loop safety cannot be assumed when duration evidence is unavailable.`);
            continue;
          }
          const poolTotal = durs.reduce((a, b) => a + b, 0);
          // approximate on-screen b-roll window per itemTakeover's three-phase split (gen.mjs):
          // holdA (~6-8s takeover) + thTail (~0-12s TH tail) are NOT b-roll; the rest is.
          const itemDur = it.end - it.announce;
          const holdA = Math.min(it.hold ?? Math.max(5, Math.min(7, itemDur * 0.22)), 8, itemDur - 0.5);
          const thTail = itemDur - holdA > 30 ? Math.min(12, (itemDur - holdA) * 0.25) : 0;
          // REVERTED (2026-07-14 Codex-incident remediation): a mid-run agent replaced this
          // computation with `Math.min(poolTotal, 8)`, which is <= poolTotal by construction and
          // therefore can NEVER exceed poolTotal*1.5 — it silently disabled the whole gate while
          // leaving the FAIL message in place. The real b-roll window must be derived from the
          // item's actual on-screen time, exactly as the sibling (pre-incident) versions do.
          const brollWindow = Math.max(0, itemDur - holdA - thTail);
          // 2026-07-18: the comment above this block has always described a 1.5x loop-tolerance
          // ("can never exceed poolTotal*1.5"), but the comparison itself enforced a strict 1.0x
          // bar (poolTotal + 0.25, no multiplier) -- code not matching its own documented intent.
          // gen.mjs never displays the full spoken window as distinct pool footage: the locked
          // storyboard's own finite visual sequence plus buildBrollChain's BROLL_HOLD_MAX (7.5s)
          // cap the actual on-screen literal-footage time well below the full window; the rest is
          // the governed takeover/host layer, not a loop. Requiring poolTotal >= brollWindow (1.0x)
          // forced sourcing far more real footage per item than anything gen.mjs ever shows, which
          // is what drove EP021's oversized b-roll-pool sourcing effort. Restored to the documented
          // 1.5x tolerance -- still a hard, unconditional fail for genuine under-coverage (a pool
          // that can't even cover 2/3 of the window), just no longer stricter than the design says.
          if (brollWindow > poolTotal * 1.5 + 0.25) {
            provenanceOk = false;
            console.error(`✘ PROVENANCE FAIL [LOOP VISIBILITY]: item ${it.n} ("${it.name}") needs ~${brollWindow.toFixed(1)}s of b-roll but its stock pool totals only ${poolTotal.toFixed(1)}s. Loops are prohibited with no exception; add distinct usable source intervals or shorten coverage.`);
          }
        }
      } catch (e) { provenanceOk=false; console.error(`✘ PROVENANCE FAIL: item-bleed/loop-visibility gate could not run: ${e.message}`); }
    }
  }
  // STORYBOARD LOCK, third independent check (2026-07-13, defense-in-depth): guard_snap.mjs
  // (gen's first import) and pipeline.contract.mjs's "gen" step both already require this —
  // duplicated here so `npm run audit` itself catches it directly too, not only via a chokepoint
  // an alternate invocation path might skip. No exemption for any episode/niche.
  {
    const sbFinal = path.join(ROOT_DIR, "build", "storyboard", "final.json");
    const sbLock = path.join(ROOT_DIR, "build", "storyboard_lock.json");
    if (!fs.existsSync(sbFinal)) {
      provenanceOk = false;
      console.error(`\n✘ PROVENANCE FAIL [STORYBOARD]: no build/storyboard/final.json — every episode requires a locked, PASS-0-validated storyboard (niche confirmation + specific-footage research) before gen (PRODUCTION_MASTER §2 step 1), no exemption`);
    } else if (!fs.existsSync(sbLock)) {
      provenanceOk = false;
      console.error(`\n✘ PROVENANCE FAIL [STORYBOARD]: final.json exists but was never locked — run: node build/tools/storyboard.mjs lock`);
    } else if (epMatch) {
      // STALE-EPISODE CROSS-CHECK (2026-07-13, user-directed): existence+lock alone proves
      // final.json is self-consistent, not that it belongs to THIS episode — reset_episode.mjs
      // does not clear build/storyboard/ between episodes (a real gap, being closed separately),
      // so a fully intact PRIOR episode's storyboard would otherwise pass silently. Same check
      // as storyboard.mjs's own `verify` command, duplicated here for the same defense-in-depth
      // reason the rest of this block exists.
      try {
        const lock = JSON.parse(fs.readFileSync(sbLock, "utf8"));
        const currentEp = epMatch[1].toUpperCase();
        if (lock.episode?.toUpperCase() !== currentEp) {
          provenanceOk = false;
          console.error(`\n✘ PROVENANCE FAIL [STORYBOARD]: storyboard_lock.json is for episode "${lock.episode}" but this audit run is for "${currentEp}" — stale data from a prior episode was never cleared. Re-run the full storyboard sequence for ${currentEp}.`);
        }
      } catch (e) {
        provenanceOk = false;
        console.error(`\n✘ PROVENANCE FAIL [STORYBOARD]: storyboard_lock.json unreadable: ${e.message}`);
      }
    }
  }
  {
    const verified=spawnSync(process.execPath,[path.join(here,"storyboard.mjs"),"verify"],{cwd:ROOT_DIR,env:{...process.env,EPISODE_ID:ep},stdio:"inherit"});
    if(verified.status!==0){provenanceOk=false;console.error("\nSTORYBOARD PROVENANCE FAIL: schema-v2 lock or one of its exact cycle/census/policy/final hashes is stale");}
  }
  // SLICE-BEFORE-AUDIT (2026-07-12, EP020 post-mortem, LESSONS.md): rendering before
  // slice_episode.mjs ran meant every chapter replayed intro audio (data-start="0" on full
  // TH.mp4) and no gate caught it. slice_episode.mjs now auto-logs itself (see its tail) —
  // require that log entry, or per-chapter input-video.mp4 newer than assets/TH.mp4.
  const chaptersRoot = path.join(ROOT_DIR, "videos", ep, "chapters");
  const { mode: episodeMode, sourcePath: thPath } = resolveEpisodeMode(ROOT_DIR);
  const sliceFile = sliceBasename(episodeMode);
  if (fs.existsSync(chaptersRoot) && thPath && fs.existsSync(thPath)) {
    const thMtime = fs.statSync(thPath).mtimeMs;
    const chapterDirs = fs.readdirSync(chaptersRoot).filter(d => fs.statSync(path.join(chaptersRoot, d)).isDirectory());
    const missingOrStaleSlice = chapterDirs.filter(d => {
      const iv = path.join(chaptersRoot, d, sliceFile);
      return !fs.existsSync(iv) || fs.statSync(iv).mtimeMs < thMtime;
    });
    // 2026-07-13 fix: this used to also require `!sliceLoggedInState` (a PIPELINE_STATE.md
    // "STEP DONE: slice" text match) before failing — meaning a slice logged done ONCE, ever,
    // permanently silenced this check even after the source changed and the slice went
    // genuinely stale. mtime comparison against the live source is already ground truth;
    // a historical log line proves nothing about current freshness and must never override it.
    if (missingOrStaleSlice.length) {
      provenanceOk = false;
      console.error(`\n✘ PROVENANCE FAIL [SLICE]: ${missingOrStaleSlice.join(", ")} missing/stale ${sliceFile} (older than ${path.relative(ROOT_DIR, thPath)}) — run: node build/tools/slice_episode.mjs ${ep} (§2 step 6.5, mandatory before audit)`);
    }
  }
  {
    const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),manifestPath=path.join(ROOT_DIR,"build",`chapter_slice_manifest_${ep}.json`);
    let manifest=null;try{manifest=JSON.parse(fs.readFileSync(manifestPath,"utf8"));}catch{}
    const chapterIds=fs.existsSync(chaptersRoot)?fs.readdirSync(chaptersRoot).filter(id=>fs.existsSync(path.join(chaptersRoot,id,"index.html"))).sort():[];
    if(!manifest||!sameEpisode(manifest.episode)||!thPath||!fs.existsSync(thPath)||manifest.sourceSha256!==sha(thPath)||!Array.isArray(manifest.entries)||manifest.entries.length!==chapterIds.length){provenanceOk=false;console.error(`\nPROVENANCE FAIL [SLICE HASH]: current source and every chapter slice must be bound by ${path.basename(manifestPath)}`);}
    else for(const id of chapterIds){const file=path.join(chaptersRoot,id,sliceFile),entry=manifest.entries.find(item=>item.id===id);if(!entry||!fs.existsSync(file)||entry.outputSha256!==sha(file)){provenanceOk=false;console.error(`PROVENANCE FAIL [SLICE HASH]: ${id} is missing or differs from the exact slice manifest`);}}
  }
  // Unified media evidence replaces the former stock-directory presence check. A folder can
  // exist while the current episode uses stale, irrelevant, or unreviewed files; the census
  // binds the exact plan, provider preflight, review evidence, selected files, and timeline.
  {
    const censusPath = path.join(ROOT_DIR, "build", "storyboard", "media_census.json");
    const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    if (!fs.existsSync(censusPath)) {
      provenanceOk = false;
      console.error("\nPROVENANCE FAIL [MEDIA CENSUS]: build/storyboard/media_census.json is missing");
    } else {
      try {
        const census = JSON.parse(fs.readFileSync(censusPath, "utf8"));
        const censusPayload = {...census}; delete censusPayload.generatedAt; delete censusPayload.censusHash;
        const censusHash = crypto.createHash("sha256").update(JSON.stringify(censusPayload)).digest("hex");
        if (census.censusHash !== censusHash) throw new Error("census content hash is invalid");
        if (census.schemaVersion !== 3 || census.status !== "ready" || !Array.isArray(census.allocations) || !census.allocations.length || census.allocations.some(row => row.status !== "ready")) throw new Error("census is not schema-v3 ready with every allocation ready");
        for (const key of ["plan", "providerPreflight", "registry", "contracts"]) {
          const file = path.resolve(ROOT_DIR, census[key] || "");
          if (!fs.existsSync(file) || sha(file) !== census[`${key}Sha256`]) throw new Error(`${key} binding is missing or stale`);
        }
        for (const binding of census.manifestBindings || []) {
          const file = path.resolve(ROOT_DIR, binding.file || "");
          if (!fs.existsSync(file) || sha(file) !== binding.sha256) throw new Error(`manifest/review binding is missing or stale: ${binding.file}`);
        }
        const selectedFiles = census.allocations.map(row => row.selectedFile).filter(Boolean).map(file => String(file).replace(/\\/g, "/"));
        const dataPath = path.join(ROOT_DIR, "build", "data.mjs");
        if (!fs.existsSync(dataPath)) throw new Error("build/data.mjs missing");
        const data = await import(new URL("file:///" + dataPath.replace(/\\/g, "/") + `?mediaaudit=${Date.now()}`).href);
        if (!Array.isArray(data.LOCKED_MEDIA_PATHS)) throw new Error("data.mjs does not export LOCKED_MEDIA_PATHS[]");
        const authored = data.LOCKED_MEDIA_PATHS.map(file => String(file).replace(/\\/g, "/"));
        if (JSON.stringify(authored) !== JSON.stringify(selectedFiles)) throw new Error("LOCKED_MEDIA_PATHS does not exactly match the ordered census selections");
      } catch (error) {
        provenanceOk = false;
        console.error(`PROVENANCE FAIL [MEDIA CENSUS]: ${error.message}`);
      }
    }
  }
  // MULTI-INTERVAL SOURCE REUSE PROVENANCE (2026-07-13, user-directed): a beat claiming
  // media.clipIn/clipOut must trace to a REAL slice, not just a storyboard-time number. Cross-
  // check against build/slice_manifest.json (written by slice_source.mjs, which itself hard-
  // verifies the output file's existence/duration before logging it). No exemption.
  {
    const sbFinalPath = path.join(ROOT_DIR, "build", "storyboard", "final.json");
    const sliceManifestPath = path.join(ROOT_DIR, "build", "slice_manifest.json");
    if (fs.existsSync(sbFinalPath)) {
      try {
        const sb = JSON.parse(fs.readFileSync(sbFinalPath, "utf8"));
        const reuseBeats = (sb.beats || []).filter(b => b.media && typeof b.media.clipIn === "number" && typeof b.media.clipOut === "number");
        if (reuseBeats.length) {
          const sliceManifest = fs.existsSync(sliceManifestPath) ? JSON.parse(fs.readFileSync(sliceManifestPath, "utf8")) : [];
          for (const b of reuseBeats) {
            const wantDur = b.media.clipOut - b.media.clipIn;
            const match = sliceManifest.find(m =>
              (m.src.endsWith(b.media.file) || b.media.file.endsWith(m.src)) &&
              Math.abs(m.in - b.media.clipIn) <= 0.05 && Math.abs(m.out - b.media.clipOut) <= 0.05 &&
              Math.abs(m.actualDuration - wantDur) <= 0.5);
            if (!match) {
              provenanceOk = false;
              console.error(`✘ PROVENANCE FAIL [CLIP REUSE]: beat "${b.id}" claims media.file="${b.media.file}" clipIn=${b.media.clipIn} clipOut=${b.media.clipOut} but no matching build/slice_manifest.json entry within tolerance — run: node build/tools/slice_source.mjs --src ${b.media.file} --in ${b.media.clipIn} --out ${b.media.clipOut} --dest <outfile>`);
            }
          }
        }
      } catch (e) { /* storyboard parse issues are already caught by the STORYBOARD gate above */ }
    }
  }
  // RENDER-PLAN GATE (2026-07-13 architecture upgrade, doc §3 "regex-based auditing"): audit
  // the structured element manifest directly; HTML regex checks remain layer 2. This is a hard
  // requirement for an episode audit — optional presence meant the new semantic checks silently
  // vanished whenever a generator had not yet been ported.
  // for bleed/overlap/coverage directly; the HTML regex checks stay as tamper/staleness layer 2.
  {
    const rpPath = path.join(ROOT_DIR, "build", "render_plan.json");
    if (!fs.existsSync(rpPath)) {
      provenanceOk = false;
      console.error(`✘ RENDER-PLAN FAIL: build/render_plan.json is missing — gen.mjs must emit the structured render manifest before this episode can render; HTML-only auditing is not an acceptable fallback.`);
    } else {
      try {
        const rp = JSON.parse(fs.readFileSync(rpPath, "utf8"));
        // SHAPE FROM THE SCHEMA, RELATIONS HERE (2026-08-07, Phase 2.4). Presence and type of every
        // field used to be re-stated in JavaScript below while build/schemas/render_plan.schema.json
        // said the same thing and was read by nothing -- two copies of one contract, one unenforced,
        // which build/tools/CLAUDE.md names as this repo's most repeated failure. Shape is now
        // asserted from the schema file itself. What stays here is everything a JSON Schema of this
        // subset genuinely cannot express: cross-field ordering (end > start), canvas bounds, and
        // per-track overlap.
        const schemaErrors = validate(rp, JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "build", "schemas", "render_plan.schema.json"), "utf8")));
        if (schemaErrors.length) {
          provenanceOk = false;
          console.error(`✘ RENDER-PLAN FAIL: build/render_plan.json does not satisfy build/schemas/render_plan.schema.json:`);
          for (const message of schemaErrors) console.error(`    - ${message}`);
        }
        if (!sameEpisode(rp.episode)) {
          provenanceOk = false;
          console.error(`✘ RENDER-PLAN FAIL: render_plan episode "${rp.episode ?? "(missing)"}" does not match audited episode "${ep}" — regenerate chapters and render_plan together.`);
        }
        const els = Array.isArray(rp) ? rp : rp.elements || [];
        const W = 1920, H = 1080;
        for (const e of els) {
          // Schema-invalid elements are already reported above; skipping them here avoids a second
          // cascade of confusing relational errors derived from missing fields.
          if (!e.element_id || typeof e.timeline_start !== "number" || typeof e.timeline_end !== "number") continue;
          if (e.timeline_end <= e.timeline_start) { provenanceOk = false; console.error(`✘ RENDER-PLAN FAIL: ${e.element_id} timeline_end<=timeline_start`); }
          if (e.rect) {
            const dims = ["x", "y", "w", "h"];
            if (dims.every(k => typeof e.rect[k] === "number")
                && (e.rect.x < 0 || e.rect.y < 0 || e.rect.x + e.rect.w > W || e.rect.y + e.rect.h > H)) {
              provenanceOk = false; console.error(`✘ RENDER-PLAN FAIL: ${e.element_id} rect bleeds outside ${W}x${H}: ${JSON.stringify(e.rect)}`);
            }
          }
          if (typeof e.source_in === "number" && typeof e.source_out === "number" && e.source_out <= e.source_in) {
            provenanceOk = false; console.error(`✘ RENDER-PLAN FAIL: ${e.element_id} source_out<=source_in`);
          }
        }
        // same-track overlap check
        // tolerance = ONE FRAME at this episode's REAL render fps, not the 0.10s a mid-run agent
        // widened it to (2026-07-14 incident) and not a hardcoded 29.97fps assumption either
        // (2026-07-20 fix: this project renders at 25fps -- data-fps="25" in every chapter's own
        // HTML -- so a genuine, harmless single-frame quantization artifact at a chapter/segment
        // boundary is 0.04s, which the old hardcoded 0.034s literal was too tight to absorb,
        // false-failing every such artifact across the whole episode as if it were a real overlap
        // three frames deep. Same inherited-from-a-different-fps-project bug class as the sibling
        // channel's other hardcoded assumptions found this session. Derive from the actual
        // rendered fps so this stays correct regardless of what fps any future episode uses.)
        let renderFps = 25;
        try {
          const firstChapterDir = fs.readdirSync(chaptersRoot).find(d => fs.existsSync(path.join(chaptersRoot, d, "index.html")));
          if (firstChapterDir) {
            const m = fs.readFileSync(path.join(chaptersRoot, firstChapterDir, "index.html"), "utf8").match(/data-fps="(\d+(?:\.\d+)?)"/);
            if (m) renderFps = parseFloat(m[1]);
          }
        } catch {}
        const overlapTolerance = 1 / renderFps + 0.001;
        const byTrack = {};
        for (const e of els) if (typeof e.track === "number") (byTrack[e.track] ??= []).push(e);
        for (const [trk, arr] of Object.entries(byTrack)) {
          arr.sort((a, b) => a.timeline_start - b.timeline_start);
          for (let i = 1; i < arr.length; i++)
            if (arr[i].timeline_start < arr[i - 1].timeline_end - overlapTolerance) {
              provenanceOk = false;
              console.error(`✘ RENDER-PLAN FAIL: track ${trk} overlap — ${arr[i - 1].element_id} [${arr[i - 1].timeline_start}-${arr[i - 1].timeline_end}] vs ${arr[i].element_id} [${arr[i].timeline_start}-${arr[i].timeline_end}]`);
            }
        }
      } catch (e) { provenanceOk = false; console.error(`✘ RENDER-PLAN FAIL: build/render_plan.json unreadable: ${e.message}`); }
    }
  }
  // TOOL-INVOCATION LEDGER CROSS-CHECK (2026-07-13, user-directed): a manifest entry (file +
  // reason) proves someone WROTE a record, not that the real fetch tool ran — a hand-crafted
  // entry with a file dropped in place passes every check above undetected. Cross-check every
  // fetched-tier (pexels/pixabay/openmedia/archive/logos — not own/ai-gen, which have their own
  // provenance already) manifest entry actually USED in a rendered chapter against
  // build/tool_invocation_log.json for a matching successful (exitCode 0) entry from the tool
  // that should have produced it, within a generous time window of the manifest entry's own
  // timestamp. Same pattern as the CLIP REUSE / slice_manifest.json cross-check above — don't
  // reinvent it, just point it at a different manifest/ledger pair.
  {
    const ledgerPath = path.join(ROOT_DIR, "build", "tool_invocation_log.json");
    const ledger = fs.existsSync(ledgerPath) ? (() => { try { return JSON.parse(fs.readFileSync(ledgerPath, "utf8")); } catch { return null; } })() : null;
    // {manifest file, timestamp field, tool(s) that may have produced an entry}
    const FETCHED_TIERS = [
      { manifest: path.join(ROOT_DIR, "assets", "history", "history_manifest.json"), tsField: "selectedAt", tools: ["fetch_history_media.mjs"], label: "unified media" },
    ];
    // "actually embedded" proxy: rather than re-parsing every chapter's HTML here (audit_layout's
    // Gate 2C already does the storyboard<->HTML cross-reference), this gate treats every
    // non-UNRESOLVED, non-legacy (has fetchedAt) manifest entry as claiming a real fetch call —
    // the same universe Gate 2C / the B-ROLL RELEVANCE gate above already scope to "used or
    // fetched via the new flow". A manifest entry with no ledger backing is a defect regardless
    // of whether it made it into a chapter yet; catching it here is strictly earlier/cheaper.
    const WINDOW_MS = 24 * 60 * 60 * 1000; // generous — fetch + review + storyboard lock can span a day
    for (const tier of FETCHED_TIERS) {
      if (!fs.existsSync(tier.manifest)) continue;
      let entries;
      try { entries = JSON.parse(fs.readFileSync(tier.manifest, "utf8")); } catch { provenanceOk=false;console.error(`✘ PROVENANCE FAIL: ${tier.manifest} is unreadable`);continue; }
      entries=Array.isArray(entries)?entries:Array.isArray(entries?.assets)?entries.assets:null;
      if (!Array.isArray(entries)) { provenanceOk=false;console.error(`✘ PROVENANCE FAIL: ${tier.manifest} has an unsupported shape`);continue; }
      for (const m of entries) {
        if (m.status === "UNRESOLVED" || !m[tier.tsField]) continue;
        const ts = Date.parse(m[tier.tsField]);
        if (!Number.isFinite(ts)) continue;
        if (!ledger) {
          provenanceOk = false;
          console.error(`✘ PROVENANCE FAIL [TOOL LEDGER]: no build/tool_invocation_log.json — ${tier.label} manifest entry "${m.name || m.file}" claims a fetch but there is no ledger to prove ${tier.tools.join("/")} actually ran. Re-run the real fetch tool (it now logs itself).`);
          continue;
        }
        const match = ledger.some(e => tier.tools.includes(e.tool) && e.exitCode === 0 && Math.abs(Date.parse(e.finishedAt) - ts) <= WINDOW_MS);
        if (!match) {
          provenanceOk = false;
          console.error(`✘ PROVENANCE FAIL [TOOL LEDGER]: ${tier.label} manifest entry "${m.name || m.file}" (fetchedAt=${m[tier.tsField]}) has no matching successful ${tier.tools.join("/")} entry in build/tool_invocation_log.json — looks hand-written or copy-pasted rather than fetched. Re-run the real tool.`);
        }
      }
    }
  }
}

// ===== CAPTION OVERLAP GATE (2026-07-14 Codex-incident remediation, Fix 6) =================
// Root cause of the EP021 ~1440s double-print: gen.mjs's readability floor extended a cue's
// display window past the NEXT cue's start when the raw cue duration itself overlapped it, so
// two cc-bars were visible at once. This gate parses the actual emitted timeline (tl.set
// visibility 'visible'/'hidden' pairs per #cc_* id) and hard-fails any overlapping pair.
if (fs.existsSync(chaptersDir)) {
  for (const chName of fs.readdirSync(chaptersDir).filter(d => fs.existsSync(path.join(chaptersDir, d, "index.html")))) {
    const html = fs.readFileSync(path.join(chaptersDir, chName, "index.html"), "utf8");
    const cues = new Map(); // id -> {on, off}
    for (const m of html.matchAll(/tl\.set\('#(cc_[\w]+)',\{visibility:'(visible|hidden)'\},([\d.]+)\)/g)) {
      const rec = cues.get(m[1]) || {};
      rec[m[2] === "visible" ? "on" : "off"] = parseFloat(m[3]);
      cues.set(m[1], rec);
    }
    const list = [...cues.entries()].filter(([, r]) => Number.isFinite(r.on) && Number.isFinite(r.off))
      .map(([id, r]) => ({ id, ...r })).sort((a, b) => a.on - b.on);
    // tolerance 0.13s: gen.mjs intentionally crossfades cc-bars with a 0.12s opacity fade —
    // an overlap within the fade window is the designed transition; anything beyond it means
    // two cues fully readable at once (the EP021 double-print, measured at 0.16-0.20s).
    for (let i = 1; i < list.length; i++) {
      if (list[i].on < list[i - 1].off - 0.13) {
        provenanceOk = false;
        console.error(`✘ CAPTION OVERLAP FAIL [${chName}]: ${list[i - 1].id} [${list[i - 1].on}-${list[i - 1].off}] overlaps ${list[i].id} [${list[i].on}-${list[i].off}] — two caption cues visible at once (double-print defect class, EP021 ~1440s)`);
      }
    }
  }
}
// ===== PERCEPTUAL NEAR-DUPE GATE (2026-07-14, Fix 6 — kills cosmetic variants) ============
// The materializer shipped 10 "variants" per item that differed by one circle position. Any two
// distinct scheduled full-frame image assets within a chapter whose 16x9 grayscale thumbnails
// have mean-abs-diff below threshold are cosmetic duplicates → FAIL. Dependency-light: sharp
// (already a devDependency, rasterizes SVG too) for images; ffmpeg frame-extract for video.
if (fs.existsSync(chaptersDir)) {
  let sharpMod = null;
  try { sharpMod = (await import("sharp")).default; } catch {}
  if (!sharpMod) { provenanceOk = false; console.error("✘ NEAR-DUPE FAIL: sharp unavailable — the perceptual near-dupe gate cannot run (fail-closed; npm install)"); }
  else {
    // INTENTIONAL-REUSE EXEMPTION (2026-08-04): this gate was built to catch a materializer bug
    // (10 generated "variants" differing by one circle position). It does NOT distinguish that
    // from the media-sourcing pipeline's own MAX_ASSET_REUSE policy (fetch_history_media.mjs /
    // author_stock_shortlist.mjs), which deliberately reuses a scarce, already-reviewed real
    // candidate across up to 3 beats when no genuinely distinct on-topic alternative exists --
    // every such reuse is real content, independently reviewed once, not a defect. Cross-check
    // history_manifest.json: two files that trace to the SAME reviewed candidateId (or are
    // byte-identical, fileSha256) are an intentional, policy-compliant reuse, not the cosmetic-
    // variant bug this gate exists to catch -- skip those pairs, keep flagging everything else
    // (two DIFFERENT candidates that happen to look alike is still a genuine sourcing defect).
    const manifestFile = path.join(ROOT_DIR, "assets", "history", "history_manifest.json");
    const provenanceByFile = new Map();
    if (fs.existsSync(manifestFile)) {
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
        for (const asset of manifest.assets || []) {
          const key = String(asset.file || "").replaceAll("\\", "/");
          if (key) provenanceByFile.set(key, { candidateId: asset.candidateId || null, fileSha256: asset.fileSha256 || null });
        }
      } catch {}
    }
    const sameReviewedSource = (relA, relB) => {
      const a = provenanceByFile.get(relA), b = provenanceByFile.get(relB);
      if (!a || !b) return false;
      if (a.candidateId && b.candidateId && a.candidateId === b.candidateId) return true;
      if (a.fileSha256 && b.fileSha256 && a.fileSha256 === b.fileSha256) return true;
      return false;
    };
    const { execFileSync: execFF } = await import("node:child_process");
    const thumb = async (absFile) => {
      let input = absFile;
      try {
        if (/\.(mp4|mov|webm)$/i.test(absFile)) {
          const tmp = absFile + ".neardupe.png";
          input = tmp; // set before the extraction call so a mid-extraction failure still cleans up any partial tmp file below
          execFF("ffmpeg", ["-y", "-ss", "1", "-i", absFile, "-frames:v", "1", tmp], { stdio: "pipe", shell: false });
        }
        const buf = await sharpMod(input, { density: 72 }).resize(16, 9, { fit: "fill" }).greyscale().raw().toBuffer();
        return buf;
      } catch (error) { provenanceOk=false;console.error(`✘ NEAR-DUPE FAIL: could not inspect ${path.relative(ROOT_DIR,absFile)}: ${error.message.split("\n")[0]}`);return null; }
      finally { if (input !== absFile) { try { fs.unlinkSync(input); } catch {} } }
    };
    for (const chName of fs.readdirSync(chaptersDir).filter(d => fs.existsSync(path.join(chaptersDir, d, "index.html")))) {
      const html = fs.readFileSync(path.join(chaptersDir, chName, "index.html"), "utf8");
      const refs = new Set();
      for (const m of html.matchAll(/(?:src)="((?:\.\.\/)*assets[\\/][^"]+\.(?:png|jpe?g|webp|svg|mp4|mov|webm))"|url\(['"]?((?:\.\.\/)*assets[\\/][^'")]+\.(?:png|jpe?g|webp|svg))['"]?\)/gi))
        refs.add((m[1] || m[2]).replace(/^(\.\.\/)+/, ""));
      const files = [...refs].map(r => ({ rel: r, abs: path.join(ROOT_DIR, r) })).filter(f => fs.existsSync(f.abs));
      const thumbs = [];
      for (const f of files) { const t = await thumb(f.abs); if (t) thumbs.push({ rel: f.rel, t }); }
      const THRESH = 6; // mean abs diff on 0-255 grayscale — below this, visually the same frame
      for (let a = 0; a < thumbs.length; a++) for (let b = a + 1; b < thumbs.length; b++) {
        let sum = 0;
        const n = Math.min(thumbs[a].t.length, thumbs[b].t.length);
        for (let i = 0; i < n; i++) sum += Math.abs(thumbs[a].t[i] - thumbs[b].t[i]);
        const mad = sum / n;
        if (mad < THRESH) {
          if (sameReviewedSource(thumbs[a].rel, thumbs[b].rel)) continue;
          provenanceOk = false;
          console.error(`✘ NEAR-DUPE FAIL [${chName}]: "${thumbs[a].rel}" and "${thumbs[b].rel}" are perceptually near-identical (MAD ${mad.toFixed(1)} < ${THRESH}) yet scheduled as distinct visuals — cosmetic variants are not visual variety`);
        }
      }
    }
  }
}

let ok = provenanceOk;
ok = run("LAYOUT / COVERAGE / SFX", "node", [path.join(here, "audit_layout.mjs"), chaptersDir]) && ok;
// PROSE / META-VOCABULARY GATE (2026-07-14 Codex-incident remediation, Fix 4) — unconditional.
ok = run("PROSE / META-VOCABULARY", "node", [path.join(here, "audit_prose.mjs"), chaptersDir]) && ok;
ok = run("SPELLCHECK", "node", [path.join(here, "audit_text.mjs"), chaptersDir]) && ok;
// 2026-07-13: ported from Webber (Ep007 post-mortem, 2026-07-10) — flagged as "needs porting to
// TQP/Herzchild" in SUITE_LESSONS.md and never done. Both catch defects rect-based collision
// checks structurally cannot see: READABILITY (dwell time vs text length + no two text-dense
// cards visible at once) and CONTENT DUPLICATION (two non-overlapping cards saying the same
// thing at the same time — clutter a spatial gate will never flag). Unconditional, same as
// lint/validate/inspect — a gate ported but left opt-in just repeats the Ep007 mistake.
ok = run("READABILITY", "node", [path.join(here, "audit_readability.mjs"), chaptersDir]) && ok;
ok = run("CONTENT DUPLICATION", "node", [path.join(here, "audit_content_dupe.mjs"), chaptersDir]) && ok;
// CROSS-REFERENCE (2026-07-13, user-directed): on-screen stat numbers must trace to the
// script or transcript — catches typo'd/fabricated figures nothing else in the pipeline reads
// for factual correctness. Reuses the same epMatch already resolved above for PROVENANCE.
if (epMatch) ok = run("CROSS-REFERENCE", "node", [path.join(here, "audit_crossref.mjs"), epMatch[1]]) && ok;
// CSS ANTI-PATTERN RISK (2026-07-13, user-directed): converts the Webber Ep007 post-mortem's
// manual "check for this CSS pattern" instructions into a real gate. Newest, least-battle-
// tested check in the suite — inline-style heuristic only, no full cascade resolution. Watch
// the first few real runs for false positives and tighten the patterns if any surface.
ok = run("CSS ANTI-PATTERN RISK", "node", [path.join(here, "audit_css_risk.mjs"), chaptersDir]) && ok;
// RENDER SIGNATURE (2026-07-21, Phase 4 TwelveLabs competitor-parity gate): cut pacing,
// cold-open pacing, and transition-accent firing volume against the measured 5-channel ceilings.
ok = run("RENDER SIGNATURE", "node", [path.join(here, "audit_render_signature.mjs"), chaptersDir]) && ok;

{
  // 2026-07-13: `hyperframes lint`/`validate`/`inspect` are all deprecated in favor of the
  // merged `hyperframes check` (one browser session covering lint+runtime+layout+motion+
  // contrast) — the three separate commands print a deprecation notice and will be removed in
  // a future hyperframes release. Switched to the single command; its own report.ok already
  // encodes exactly the severity split this wrapper wants (errorCount===0, warnings don't fail
  // without --strict) — contrast findings are counted as errors upstream, so no --strict flag
  // is needed to keep the hard-fail-on-contrast / warn-only-on-cosmetic-lint behavior this
  // suite relies on (verified: hyperframes' own buildReport() computes
  // `ok = errorCount===0 && (!strict || warningCount===0)`, and contrast findings print with
  // the error icon, i.e. count as errors).
  // BUG FIX (2026-07-20): this call was passing the literal "--strict" flag despite the comment
  // immediately above stating (correctly, per `hyperframes check --help`: "--strict: Exit
  // non-zero on warnings too, Default: false") that no --strict is needed -- errorCount already
  // includes contrast findings and every real defect (e.g. overlapping_clips_same_track), so
  // omitting --strict here does not let any genuine gate slip through. The stray flag was
  // instead hard-failing every chapter on Studio-editability-only warnings (missing element
  // ids, file-too-large / track-too-dense split suggestions, pointer-events-none notices) that
  // are correctly categorized as warnings by hyperframes itself and carry no render-correctness
  // implication.
  //
  // PARALLELIZED (P5, 2026-08-05): confirmed live this was the single largest cost in the AUDIT
  // stage -- 91.8s of a 112.5s total from 8 sequential `hyperframes check` browser spawns.
  // Chapters are fully independent renders with no shared state, so there is no correctness
  // reason to serialize them. Uses async spawn() (not the file's usual spawnSync-based run()
  // helper) with a bounded worker pool -- unbounded concurrency would just trade wall-clock time
  // for memory pressure, since each spawn is a real headless-browser process.
  const HYPERFRAMES_CHECK_CONCURRENCY = 3;
  const quote = (s) => (/\s/.test(String(s)) ? `"${s}"` : String(s));
  function runHyperframesCheckAsync(label, dir) {
    return new Promise((resolve) => {
      console.log(`\n━━━ ${label} ━━━`);
      const t0 = Date.now();
      const isWin32Npx = process.platform === "win32";
      // Same shell:true-with-a-single-manually-quoted-string approach as the file's own run()
      // helper above, for the identical reason (Windows .cmd shims cannot exec via shell:false,
      // and shell:true with an args array is unsafe/unquoted per Node's own DEP0190 warning).
      const child = isWin32Npx
        ? spawn(["npx.cmd", "hyperframes", "check", dir].map(quote).join(" "), { shell: true, windowsHide: true })
        : spawn("npx", ["hyperframes", "check", dir], { shell: false });
      let stdout = "", stderr = "";
      child.stdout?.on("data", (d) => { stdout += d; });
      child.stderr?.on("data", (d) => { stderr += d; });
      let settled = false;
      child.on("close", (code) => {
        if (settled) return; settled = true;
        process.stdout.write(stdout);
        process.stderr.write(stderr);
        timings.push(`${label}: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
        let chapterOk = code === 0;
        const contrastHits = [...stdout.matchAll(CONTRAST_RE)];
        if (contrastHits.length) {
          chapterOk = false;
          for (const [, text, got, need, t] of contrastHits)
            console.error(`✘ CONTRAST FAIL [${label} t=${t}s]: "${text}" ${got}:1 (need ${need}:1) — strengthen the card wash/scrim and re-run. No waiver (2026-07-12 hard rule, all projects).`);
        }
        resolve(chapterOk);
      });
      child.on("error", (error) => { if (settled) return; settled = true; console.error(`✘ SPAWN FAIL [${label}]: ${error.message}`); resolve(false); });
    });
  }
  const chapters = fs.readdirSync(chaptersDir).filter(d => fs.existsSync(path.join(chaptersDir, d, "index.html")));
  let cursor = 0;
  let hyperframesOk = true;
  async function checkWorker() {
    while (cursor < chapters.length) {
      const ch = chapters[cursor++];
      const dir = path.join(chaptersDir, ch);
      const chapterOk = await runHyperframesCheckAsync(`hyperframes check ${ch}`, dir);
      hyperframesOk = hyperframesOk && chapterOk;
    }
  }
  await Promise.all(Array.from({ length: Math.min(HYPERFRAMES_CHECK_CONCURRENCY, chapters.length) }, checkWorker));
  ok = hyperframesOk && ok;
}

if (timings.length) console.log(`\ngate timings: ${timings.join("  ·  ")}`);
console.log(ok ? "\n✔ ALL GATES PASS — clear to render." : "\n✘ GATE FAILURES — fix before rendering (PRODUCTION_MASTER §8: no rudimentary fallbacks).");
if (!ok && strict) { console.error("--strict: exiting 1 on any FAIL"); }
// PIPELINE CONTRACT stamp (overhaul 2026-07-12): render_chapter refuses to run without a
// current PASS stamp for this episode — audits cannot be skipped or go stale unnoticed.
const auditPassFile=path.join(ROOT_DIR,"build","audit_pass.json");
const writeAuditStamp=()=>{const temp=`${auditPassFile}.${process.pid}.tmp`;fs.writeFileSync(temp,`${JSON.stringify({episode:epMatch?epMatch[1]:null,status:ok?"PASS":"FAIL",at:new Date().toISOString(),chaptersDir},null,2)}\n`,{flag:"wx"});renameWithRetry(temp,auditPassFile,{removeSourceOnFailure:true});};
writeAuditStamp();
// Record state only after the exact audit stamp exists. A state failure makes the stage fail too.
const stateResult=spawnSync(process.execPath,[path.join(here,"state.mjs"),"step",`audit ${chaptersDir}`,"--status",ok?"done":"fail",...(ok?["--auto"]:["--note","one or more audit gates failed"])],{shell:false,stdio:"pipe",env:{...process.env,PIPELINE_INTERNAL_CALL:"1"}});
if(stateResult.status!==0){ok=false;writeAuditStamp();console.error(`PIPELINE STATE FAIL: ${(stateResult.stderr||stateResult.stdout||"").toString().trim()}`);}
process.exit(ok ? 0 : 1);
