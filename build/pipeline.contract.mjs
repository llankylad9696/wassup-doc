// PIPELINE CONTRACT (overhaul 2026-07-12) — the no-skip / no-silent-fallback doctrine as CODE.
// Every mandatory step declares a machine-checkable postcondition. `node build/tools/state.mjs
// verify <step>` proves it; chokepoint tools (gen, render_chapter, final_concat via audit) call
// verify for every UPSTREAM step on entry and refuse to run when one fails. An .md rule that
// isn't in this file is a suggestion; a rule in this file cannot be skipped.
//
// FALLBACK PROTOCOL (master §7c upgraded): no tool auto-falls-back. On failure a tool must
// (1) attempt one automated diagnosis, then (2) write build/BLOCKED.md (reason + proposed
// fallback + what approval is needed) and exit non-zero. The pipeline stays paused until the
// user approves the fallback (recorded in PIPELINE_STATE.md) or the root cause is fixed.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync as _execFileSync } from "node:child_process";
import { episodeFrom } from "./tools/lib/stage_journal.mjs";
import { validateTranscriptEvidence } from "./tools/lib/transcript_integrity.mjs";
const require_child = () => ({ execFileSync: _execFileSync });

const R = (p) => path.join(process.cwd(), p);
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
// Resolve the active episode from the canonical production declaration before falling back to
// generated data. During restart/recovery, build/data.mjs is legitimately absent before S22,
// while build/production_mode.json still authoritatively names the in-flight episode.
const ep = () => process.env.EPISODE_ID || episodeFrom(process.cwd())
  || (fs.existsSync(R("build/data.mjs")) && (fs.readFileSync(R("build/data.mjs"), "utf8").match(/\b(EP\d{3})\b/) || [])[1])
  || null;
const storyboardLockIssue = expectedEpisode => {
  const root=process.cwd(),lockP=R("build/storyboard_lock.json"),finalP=R("build/storyboard/final.json");
  if(!fs.existsSync(lockP)||!fs.existsSync(finalP))return "schema-v2 storyboard lock and final.json are required";
  let lock;try{lock=JSON.parse(fs.readFileSync(lockP,"utf8"));}catch{return "storyboard_lock.json unreadable";}
  const finalRel=String(lock.finalFile||"").replaceAll("\\","/");
  if(lock.schemaVersion!==2||lock.episode?.toUpperCase()!==expectedEpisode.toUpperCase()||finalRel!=="build/storyboard/final.json"||lock.finalSha256!==sha256(finalP))return "storyboard lock is legacy, stale, or belongs to another episode";
  for(const [field,hashField] of [["cycleFile","cycleSha256"],["censusFile","censusSha256"],["policyFile","policySha256"]]){const file=path.resolve(root,String(lock[field]||"")),inside=file===root||file.startsWith(root+path.sep);if(!inside||!fs.existsSync(file)||lock[hashField]!==sha256(file))return `storyboard lock dependency ${field} is missing, outside the project, or stale`;}
  return null;
};

export const STEPS = [
  {
    id: "mode",
    desc: "production mode declared (build/production_mode.json — claude-only|codex-only|claude+codex) before any pipeline work",
    check: () => {
      const p = R("build/production_mode.json");
      if (!fs.existsSync(p)) return "no build/production_mode.json — the production-mode stop is the FIRST user-facing stop of every episode. Ask the user which mode (claude-only | codex-only | claude+codex), then run: npm run mode -- <mode> --episode <EPxxx>";
      let m; try { m = JSON.parse(fs.readFileSync(p, "utf8")); } catch { return "production_mode.json unreadable"; }
      if (!["claude-only", "codex-only", "claude+codex"].includes(m.mode)) return `production_mode.json mode "${m.mode}" invalid`;
      const e = ep();
      if (e && m.episode?.toUpperCase() !== e.toUpperCase()) return `production_mode.json is for episode "${m.episode}" but current episode is "${e}" — declare the mode for THIS episode (npm run mode)`;
      // NO ESCAPE HATCH: declaredAt must predate the first pipeline artifact — a mode file
      // edited mid-production to dodge a gate fails here. Legit mid-episode switches go through
      // `npm run mode -- <mode> --switch --reason "<substantive>"`, which records switchedFrom
      // and logs to the invocation ledger.
      const declared = Date.parse(m.declaredAt);
      if (!Number.isFinite(declared)) return "production_mode.json declaredAt missing/unparseable";
      if (!m.switchedFrom) {
        const firstArtifacts = ["build/storyboard/draft.json", "build/data.mjs", "build/snap_report.json"]
          .map(f => R(f)).filter(f => fs.existsSync(f));
        for (const f of firstArtifacts)
          if (fs.statSync(f).mtimeMs < declared - 60000)
            return `production_mode.json declaredAt (${m.declaredAt}) POSTDATES pipeline artifact ${path.basename(f)} — mode was declared/edited mid-episode without --switch. Re-run: npm run mode -- <mode> --switch --reason "<substantive reason>"`;
      }
      return null;
    },
  },
  {
    id: "transcribe",
    desc: "AssemblyAI word-level transcript with engine attestation",
    check: () => {
      const e = ep(); if (!e) return "no EPISODE_ID resolvable";
      // P2e fix (2026-07-27): transcribe_aai.mjs deliberately always writes audio.json (its own
      // header: "regardless of the source audio file's own name... always emit audio.json") --
      // this check was looking for TH_Converted.json, a file the producer never writes, which
      // matched neither the real output nor EXECUTION_MAP.json S05's own declared evidence path
      // (videos/EP###/build/transcript/audio.json). This check was dead: it either always failed
      // or was never actually reached in a real run.
      const p = R(`videos/${e}/build/transcript/audio.json`);
      if (!fs.existsSync(p)) return `missing ${p}`;
      // Freshness is byte/identity authority, not filesystem timestamp authority. The shared
      // transcript validator binds ordinary transcripts to the current intake/audio hashes and
      // admits only the explicit, reserved Build-1 qualification fixture contract. A copied or
      // touched-but-byte-identical audio file must not invalidate current evidence, while any
      // source/intake byte drift still fails closed through the same validator used by recovery
      // and structural audit.
      const transcriptValidation = validateTranscriptEvidence(process.cwd(), e, p);
      if (!transcriptValidation.ok) return transcriptValidation.reason;
      try {
        const t = JSON.parse(fs.readFileSync(p, "utf8"));
        if (!t.segments?.length || !t.segments[0]?.words?.length) return "transcript has no word-level data";
      } catch { return "transcript unreadable"; }
      return null;
    },
  },
  {
    id: "snap",
    desc: "data.mjs timings cue-snapped to transcript (snap_report.json attested)",
    check: () => {
      const trust = stageTrustworthy("timestamp-snap"); if (!trust.ok) return trust.reason;
      const p = R("build/snap_report.json");
      if (!fs.existsSync(p)) return "missing build/snap_report.json — run snap_timestamps.mjs (gen auto-runs it)";
      try {
        const rep = JSON.parse(fs.readFileSync(p, "utf8"));
        if (rep.episode !== ep()) return `snap_report is for ${rep.episode}`;
        if (!rep.items?.length) return "snap_report has zero items";
      } catch { return "snap_report unreadable"; }
      return null; // deep hash+announce verification lives in guard_snap.mjs + audit_all SNAP gate
    },
  },
  {
    id: "stock",
    desc: "media sourced with agent-vision relevance records (schema-v3 media census, or legacy stock manifest)",
    check: () => {
      // SCHEMA-V3 RECOGNITION (2026-07-20): PRODUCTION_MASTER.md's schema-v3 media-first contract
      // (media:preflight -> media:plan -> media:library -> ... -> media:census -> lock/compile/
      // gen/audit) supersedes the legacy stock-only flow this check originally required. A
      // schema-v3 episode never writes assets/stock/stock_manifest.json (confirmed for EP001: the
      // storyboard's 194 beats were sourced entirely via assets/history/_review/*, never
      // assets/stock/), so this check hard-blocked every schema-v3 render with a stale
      // instruction to run the retired `npm run stock` command. Prefer real schema-v3 completion
      // evidence (build/storyboard/media_census.json, written by media_census.mjs) when present;
      // fall back to the original legacy stock_manifest.json check unchanged for any episode that
      // genuinely never migrated. Not a weaker check — media_census.json's own `status` and
      // per-allocation `status` fields are validated here exactly like the scorecard bar above.
      const e = ep();
      const censusP = R("build/storyboard/media_census.json");
      if (fs.existsSync(censusP)) {
        const trust = stageTrustworthy("media-census"); if (!trust.ok) return trust.reason;
        let census; try { census = JSON.parse(fs.readFileSync(censusP, "utf8")); } catch { return "media_census.json unreadable"; }
        if (census.schemaVersion !== 3) return `media_census.json schemaVersion ${census.schemaVersion} unsupported (expected 3)`;
        if (e && census.episode?.toUpperCase() !== e.toUpperCase()) return `media_census.json is for episode "${census.episode}" but current episode is "${e}"`;
        if (census.status !== "ready") return `media_census.json status "${census.status}" is not ready`;
        const notReady = (census.allocations || []).filter(a => a.status !== "ready");
        if (notReady.length) return `${notReady.length} media_census allocation(s) not ready: ${notReady.slice(0, 5).map(a => a.id || a.beatId || "?").join(", ")}`;
        // STAGE-ORDER ATTESTATION (2026-07-21, Phase 5 hardening): census.*Sha256 already proves
        // byte-identity with the bound plan/preflight/registry/contracts files (audit_all.mjs's
        // MEDIA CENSUS gate), which transitively covers media:plan and the individual per-
        // allocation media:library-review evidence files (each one lands in census.manifestBindings
        // once verify_library_review.mjs explodes it — confirmed by inspection, not assumed). Two
        // real gaps survive that hash-identity check because neither is expressed as "still valid
        // at render time", only as "byte-identical to what census recorded at compile time":
        // (a) media:preflight is a time-boxed reachability probe (build/media_preflight_pass.json
        //     expiresAt) — a census compiled just after a fresh preflight, then rendered hours
        //     later, would carry a now-expired preflight pass forward unnoticed, since sha-equality
        //     says nothing about the TTL the file itself declares.
        // (b) media:library-review's AGGREGATE attestation (library_review.json) is never itself
        //     bound into the census (only its per-item exploded evidence files are) — so if it were
        //     re-read to author a NEW batch without a fresh owned-library inventory underneath it,
        //     nothing downstream of verify_library_review.mjs would catch the stale binding. Mirror
        //     that tool's own check here as an independent second read, same pattern as the "gen"
        //     step's storyboard-lock re-verification above.
        {
          const preflightP = path.resolve(process.cwd(), census.providerPreflight || "");
          if (fs.existsSync(preflightP)) {
            try {
              const preflight = JSON.parse(fs.readFileSync(preflightP, "utf8"));
              if (preflight.status !== "PASS") return "media:preflight is not PASS";
              const expires = Date.parse(preflight.expiresAt);
              if (Number.isFinite(expires) && Date.now() > expires) return `media:preflight expired at ${preflight.expiresAt} — re-run npm run media:preflight before render`;
            } catch { return "media_preflight_pass.json unreadable"; }
          }
        }
        {
          const reviewP = R("assets/history/_review/library_review.json");
          const inventoryP = R("assets/history/_review/library_inventory.json");
          if (fs.existsSync(reviewP) && fs.existsSync(inventoryP)) {
            try {
              const review = JSON.parse(fs.readFileSync(reviewP, "utf8"));
              const inventory = JSON.parse(fs.readFileSync(inventoryP, "utf8"));
              if (review.batchHash !== inventory.batchHash) return "media:library-review's library_review.json batchHash does not match the current owned-library inventory — re-run npm run media:library-review";
            } catch { return "library_review.json / library_inventory.json unreadable"; }
          }
        }
        return null;
      }
      const p = R("assets/stock/stock_manifest.json");
      if (!fs.existsSync(p)) return "no stock_manifest.json and no schema-v3 media_census.json — run npm run stock -- --candidates, or the schema-v3 media pipeline (media:preflight -> media:plan -> ... -> media:census)";
      try {
        const man = JSON.parse(fs.readFileSync(p, "utf8"));
        // 2026-07-13 architecture upgrade: multidimensional scorecard, NO grandfathering —
        // an old single-score {score,reason} record no longer satisfies this postcondition.
        // FULL-MANIFEST RESTORED (2026-07-14 Codex-incident remediation): a mid-run agent
        // scoped this to "stock declared by the current episode" to stop legacy records from
        // blocking its render. The manifest is the provenance ledger of the whole persistent
        // library — an entry without a valid scorecard is a defect (re-review or prune the
        // asset AND its entry), never something to scope around mid-production.
        const bad = man.filter(m => !m.status && m.fetchedAt
          && !(m.relevance?.scorecard && typeof m.relevance.scorecard === "object" && m.relevance.total >= 75));
        if (bad.length) return `${bad.length} stock entr${bad.length > 1 ? "ies" : "y"} without a scorecard total>=75 (single-score records retired 2026-07-13): ${bad.map(b => b.name).join(", ")}`;
      } catch { return "stock_manifest unreadable"; }
      return null;
    },
  },
  {
    id: "gen",
    desc: "chapter HTML generated (guard-verified timings)",
    check: () => {
      const e = ep(); if (!e) return "no EPISODE_ID";
      const trust = stageTrustworthy("composition-generation"); if (!trust.ok) return trust.reason;
      const p = R(`videos/${e}/chapters/manifest.json`);
      if (!fs.existsSync(p)) return `missing ${p} — run npm run gen`;
      // freshness (2026-07-13, EP021 stale-render post-mortem): existence alone proved
      // insufficient — a manifest.json from a PREVIOUS gen run reads as "satisfied" even after
      // data.mjs/gen.mjs changed underneath it. Compare mtimes, same fix class as slice/render.
      const dataP = R("build/data.mjs");
      if (fs.existsSync(dataP) && fs.statSync(dataP).mtimeMs > fs.statSync(p).mtimeMs)
        return "data.mjs is newer than chapters/manifest.json — chapters are stale, re-run npm run gen";
      // STORYBOARD LOCK, second independent check (2026-07-13, defense-in-depth): guard_snap.mjs
      // (gen.mjs's first import) already refuses to run without a locked, PASS-0-validated
      // storyboard — this duplicates that check here so a chapters/manifest.json produced before
      // this rule existed (or via any path that doesn't go through gen.mjs's own import chain)
      // still can't satisfy the pipeline contract's "gen" postcondition.
      if (!fs.existsSync(R("build/storyboard/final.json")))
        return "no build/storyboard/final.json — every episode requires a locked, PASS-0-validated storyboard before gen (PRODUCTION_MASTER §2 step 1), no exemption";
      // STALE-EPISODE CROSS-CHECK (2026-07-13, user-directed): the lock file's existence proves
      // A storyboard was locked, not that it's THIS episode's — reset_episode.mjs does not clear
      // build/storyboard/ between episodes (real gap, closed separately), so a fully intact
      // prior episode's lock would otherwise satisfy every existence check here. Same check as
      // storyboard.mjs's own `verify` and audit_all.mjs's PROVENANCE [STORYBOARD], triplicated
      // on purpose — no single alternate invocation path bypasses all three.
      {
        const lockP = R("build/storyboard_lock.json");
        if (fs.existsSync(lockP)) {
          try {
            const lock = JSON.parse(fs.readFileSync(lockP, "utf8"));
            if (lock.episode?.toUpperCase() !== e.toUpperCase())
              return `storyboard_lock.json is for episode "${lock.episode}" but current episode is "${e}" — stale prior-episode data was never cleared`;
          } catch { return "storyboard_lock.json unreadable"; }
        }
      }
      { const issue=storyboardLockIssue(e); if(issue) return issue; }
      return null;
    },
  },
  {
    id: "slice",
    desc: "per-chapter slice (input-video.mp4, or input-audio.mp3 for a VO-only episode) durations match data.mjs CHAPTERS (content-verified)",
    check: () => {
      const e = ep(); if (!e) return "no EPISODE_ID";
      const chRoot = R(`videos/${e}/chapters`);
      if (!fs.existsSync(chRoot)) return "no chapters dir";
      const sliceManifest=R(`build/chapter_slice_manifest_${e}.json`);
      if(!fs.existsSync(sliceManifest))return `no hash-bound chapter slice manifest for ${e} — rerun the mandatory wrapper slice stage`;
      let sliceEvidence;try{sliceEvidence=JSON.parse(fs.readFileSync(sliceManifest,"utf8"));}catch{return "chapter slice manifest unreadable";}
      const { mode: episodeMode, sourcePath: source } = resolveEpisodeMode(process.cwd());
      const sliceFile = sliceBasename(episodeMode);
      if(sliceEvidence.episode!==e||!source||!fs.existsSync(source)||sliceEvidence.sourceSha256!==sha256(source))return "chapter slice manifest is stale for the current source";
      // content-based: probe each slice's real duration against the chapter window. This is
      // the property that actually matters (mtime proxies false-positive on no-op rewrites).
      const { execFileSync } = require_child();
      // QUOTE-STYLE FIX (2026-07-20): data.mjs's CHAPTERS array is authored single-quoted
      // (id: 'ch0_intro') but this regex hardcoded double-quotes only, so it silently matched
      // zero entries against a perfectly valid CHAPTERS export -- gen.mjs and every other
      // consumer import data.mjs as real JS and parse it fine; only this text-scraping check
      // failed. Accept either quote style; the captured id/start/end values are unchanged.
      const chMatches = [...fs.readFileSync(R("build/data.mjs"), "utf8")
        .matchAll(/id:\s*['"](ch[^'"]+)['"],\s*start:\s*([\d.]+),\s*end:\s*([\d.]+)/g)]
        .map(m => ({ id: m[1], start:+m[2], end:+m[3], want: +m[3] - +m[2] }));
      if (!chMatches.length) return "cannot parse CHAPTERS from data.mjs";
      const bad = [];
      for (const c of chMatches) {
        const iv = path.join(chRoot, c.id, sliceFile);
        if (!fs.existsSync(iv)) { bad.push(`${c.id} (missing)`); continue; }
        const evidence=(sliceEvidence.entries||[]).find(entry=>entry.id===c.id);
        if(!evidence||evidence.start!==c.start||evidence.end!==c.end||evidence.outputSha256!==sha256(iv)){bad.push(`${c.id} (hash/bounds not bound to slice manifest)`);continue;}
        try {
          const d = parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", iv], { encoding: "utf8", shell: false, windowsHide:true }));
          if (!(Math.abs(d - c.want) <= 0.3)) bad.push(`${c.id} (slice ${d.toFixed(1)}s vs chapter ${c.want.toFixed(1)}s)`);
        } catch { bad.push(`${c.id} (unprobeable)`); }
      }
      if (bad.length) return `slice/boundary mismatch: ${bad.join(", ")} — re-run npm run slice ${e}`;
      return null;
    },
  },
  {
    id: "audit",
    desc: "npm run audit PASS recorded for current chapter HTML",
    check: () => {
      const e = ep(); if (!e) return "no EPISODE_ID";
      const trust = stageTrustworthy("structural-audit"); if (!trust.ok) return trust.reason;
      const p = R("build/audit_pass.json");
      if (!fs.existsSync(p)) return "no build/audit_pass.json — run npm run audit (it records a pass stamp)";
      try {
        const a = JSON.parse(fs.readFileSync(p, "utf8"));
        if (a.episode !== e || a.status !== "PASS") return `last audit: ${a.episode} ${a.status}`;
        const manifest = R(`videos/${e}/chapters/manifest.json`);
        if (fs.existsSync(manifest) && fs.statSync(manifest).mtimeMs > new Date(a.at).getTime())
          return "chapters regenerated after last audit PASS — re-run npm run audit";
      } catch { return "audit_pass.json unreadable"; }
      return null;
    },
  },
  {
    id: "visualqa",
    desc: "post-render pixel-level visual QA PASS recorded for current render.mp4 set (§2 step 10)",
    check: () => {
      const e = ep(); if (!e) return "no EPISODE_ID";
      const trust = stageTrustworthy("rendered-visual-qa"); if (!trust.ok) return trust.reason;
      const semanticTrust = stageTrustworthy("semantic-frame-qa"); if (!semanticTrust.ok) return semanticTrust.reason;
      const p = R("build/visual_qa_pass.json");
      let visualStamp;
      if (!fs.existsSync(p)) return "no build/visual_qa_pass.json — run npm run audit:visual -- videos/<ep>/chapters (mandatory before concat, §2 step 10)";
      try {
        const v = JSON.parse(fs.readFileSync(p, "utf8"));visualStamp=v;
        if (v.episode !== e || v.status !== "PASS") return `last visual QA: ${v.episode} ${v.status}`;
        if (v.schemaVersion !== 2 || !v.semanticEvidence || !Array.isArray(v.renderHashes)) return "visual QA stamp uses an unbound legacy schema; rerun visual QA";
        const chRoot = R(`videos/${e}/chapters`);
        // freshness: any render.mp4 newer than the stamp means a chapter was re-rendered after
        // the last visual QA pass — same stale-artifact class as gen/slice/audit above.
        if (fs.existsSync(chRoot)) {
          const stampMs = new Date(v.at).getTime();
          const stale = [];
          for (const ch of fs.readdirSync(chRoot)) {
            const rp = path.join(chRoot, ch, "render.mp4");
            if (fs.existsSync(rp) && fs.statSync(rp).mtimeMs > stampMs) stale.push(ch);
            if (fs.existsSync(rp)) {
              const recorded = v.renderHashes.find(row => row.chapter === ch);
              if (!recorded || recorded.sha256 !== sha256(rp)) stale.push(`${ch}(hash changed)`);
            }
          }
          if (stale.length) return `render.mp4 re-rendered after last visual QA pass: ${stale.join(", ")} — re-run npm run audit:visual`;
        }
      } catch { return "visual_qa_pass.json unreadable"; }
      // SEMANTIC FRAME QA (2026-07-14, Fix 5): visualqa is not satisfied by pixels alone — the
      // per-beat frame-vs-intent review must exist, cover every beat, and contain zero FAILs.
      {
        const sp = R("build/semantic_qa_pass.json");
        if (!fs.existsSync(sp)) return "no build/semantic_qa_pass.json — semantic frame QA (per-beat frame vs final.json intent) is mandatory: node build/tools/audit_semantic_frames.mjs <EP>, review each frame, record verdicts, then --verify";
        try {
          const s = JSON.parse(fs.readFileSync(sp, "utf8"));
          if (s.episode !== e) return `semantic_qa_pass.json is for "${s.episode}", current episode is ${e}`;
          const sheetP = R(`build/semantic_qa/${e}/review_sheet.json`);
          if (visualStamp.semanticEvidence.passSha256 !== sha256(sp)) return "visual QA stamp is not bound to the current semantic pass hash";
          if (!fs.existsSync(sheetP)) return "semantic_qa review_sheet.json missing — re-extract frames";
          if (visualStamp.semanticEvidence.reviewSheetSha256 !== sha256(sheetP)) return "visual QA stamp is not bound to the current semantic review sheet hash";
          const sheet = JSON.parse(fs.readFileSync(sheetP, "utf8"));
          if (s.reviewSheetSha256 !== sha256(sheetP)) return "semantic QA pass is not bound to the exact review sheet";
          const byBeat = new Map((s.verdicts || []).map(v => [v.beat, v]));
          if (byBeat.size !== (sheet.frames || []).length || (s.verdicts || []).length !== byBeat.size) return "semantic QA must contain exactly one unique verdict per frame";
          for (const row of sheet.frames || []) {
            const v = byBeat.get(row.beat);
            const frame = R(row.frame);
            if (!fs.existsSync(frame) || sha256(frame) !== row.frameSha256 || v?.frame !== row.frame || v?.frameSha256 !== row.frameSha256) return `semantic QA frame binding failed for beat ${row.beat}`;
            if (!v) return `semantic QA verdict missing for beat ${row.beat} — coverage must be 100%`;
            if (v.verdict !== "PASS") return `semantic QA verdict for beat ${row.beat} is ${v.verdict} — zero FAILs required before concat`;
          }
        } catch { return "semantic_qa_pass.json / review_sheet.json unreadable"; }
      }
      return null;
    },
  },
];

import { verifyGateIntegrity } from "./tools/lib/gate_integrity.mjs";
import { resolveEpisodeMode, sliceBasename } from "./tools/lib/episode_mode.mjs";
import { stageTrustworthy } from "./tools/lib/stage_journal.mjs";

export function verify(upTo) {
  verifyGateIntegrity("pipeline.contract verify");
  const idx = upTo ? STEPS.findIndex(s => s.id === upTo) : STEPS.length - 1;
  const failures = [];
  for (const s of STEPS.slice(0, idx + 1)) {
    const why = s.check();
    if (why) failures.push({ step: s.id, why });
  }
  return failures;
}

export function block(tool, reason, proposedFallback) {
  const p = R("build/BLOCKED.md");
  fs.writeFileSync(p, `# PIPELINE BLOCKED\n\n- **tool**: ${tool}\n- **when**: ${new Date().toISOString()}\n- **reason**: ${reason}\n- **proposed fallback**: ${proposedFallback || "none — fix root cause"}\n\nThe pipeline is paused. Per the no-silent-fallback doctrine, the fallback may only run after\nthe user approves it (record the approval in PIPELINE_STATE.md, then delete this file).\n`);
  console.error(`\n■ BLOCKED (${tool}): ${reason}\n  → build/BLOCKED.md written; user approval required before any fallback.`);
}
