#!/usr/bin/env node
// MANDATORY session preflight — PRODUCTION_MASTER.md §2 step 0. Run BEFORE any episode work.
// Usage: npm run preflight
// Mechanically proves the environment and skill set are the FIRST-CHOICE configuration —
// no silent fallbacks, no stale skills, no missing configs. Exit non-zero on any FAIL.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {testProviderContracts} from "./test_provider_contracts.mjs";
import {checkFreshness} from "./refresh_capabilities.mjs";
import {checkStampFreshness} from "./lib/freshness.mjs";
import {ensureMaintenance} from "./lib/maintenance.mjs";
import {ensureYtDlp} from "./lib/media_toolchain.mjs";
import {assertNoActiveBuildDelegation} from "./lib/build_delegation.mjs";
import {probeHostCapabilities} from "./lib/host_capabilities.mjs";
import {diskBudgetPreflight, formatDiskBudgetReport, parseBytes} from "./lib/disk_budget.mjs";
import {credentialStatuses, loadEnv, resolveEngineRoot, resolveEnvFile, resolveSkillsRoot} from "./lib/env.mjs";
import {mediaSearchRegistry} from "./lib/provider_essentiality.mjs";
import {capabilityFingerprint, capabilityLeasePolicy, readCapabilityLease, writeCapabilityLease} from "./lib/capability_lease.mjs";
import {assertProductionModeMatchesEpisode, resolveEpisodeAuthority} from "./lib/episode_arbitration.mjs";
import {providerPreflightReuseIdentity,recordProviderReuse} from "./lib/provider_preflight_scope.mjs";
import {currentProviderCredentialFingerprints} from "./lib/provider_qualification_release.mjs";

const ROOT = process.cwd();
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); return ok; };
verifyGateIntegrity("preflight.mjs");
check("gate integrity", true, "verifyGateIntegrity passed");
const finalProduction = process.argv.includes("--final");
if (finalProduction) {
  try { assertNoActiveBuildDelegation(ROOT, "final production preflight"); check("build delegation revoked before final production", true, "no temporary build authority remains active"); }
  catch (error) { check("build delegation revoked before final production", false, error.message); }
}
const episodeAuthority = resolveEpisodeAuthority(ROOT, {explicit: process.env.EPISODE_ID || "", source: "preflight"});
const preflightNow = new Date();
const productionModeFile = path.join(ROOT, "build", "production_mode.json");
const productionModeSha256 = fs.existsSync(productionModeFile) ? crypto.createHash("sha256").update(fs.readFileSync(productionModeFile)).digest("hex") : null;
let liveProductionMode = null;
if (productionModeSha256) {
  try { liveProductionMode = JSON.parse(fs.readFileSync(productionModeFile, "utf8")); }
  catch (error) { throw new Error(`production mode is unreadable during preflight: ${error.message}`); }
}
assertProductionModeMatchesEpisode(episodeAuthority.episode, liveProductionMode);
const preflightFingerprintInput = {purpose: "production-preflight-v1", episode: episodeAuthority.episode, productionModeSha256};
const preflightFingerprintIdentity = finalProduction ? null : capabilityFingerprint({root: ROOT, extra: preflightFingerprintInput});
const preflightFingerprint = preflightFingerprintIdentity?.fingerprint || null;
const startupFingerprint = preflightFingerprintIdentity?.baseFingerprint || null;
const preflightLeaseTtl = finalProduction ? null : capabilityLeasePolicy(resolveEngineRoot(ROOT)).capabilityTtlSeconds;
if (!finalProduction) {
  const startupLease = readCapabilityLease(ROOT, "startup-maintenance", startupFingerprint, preflightNow);
  const cached = readCapabilityLease(ROOT, "production-preflight", preflightFingerprint, preflightNow);
  if (startupLease.status === "current" && (startupLease.lease.result.status !== "PASS" || startupLease.lease.result.statusReport?.status !== "PASS"))
    throw new Error("startup-maintenance lease result is malformed; refusing cached result");
  if (startupLease.status === "current" && cached.status === "current") {
    const result = cached.lease.result;
    if (result.status !== "PASS" || result.preflightResult?.schemaVersion !== 2 || result.preflightResult.status !== "PASS" || result.preflightResult.episode !== episodeAuthority.episode || result.preflightResult.productionMode !== (liveProductionMode?.mode || undefined))
      throw new Error("production-preflight lease result is malformed; refusing cached result");
    const reused = {...structuredClone(result.preflightResult), checkedAt: preflightNow.toISOString(), episode: episodeAuthority.episode, lease: {status: "reused", expiresAt: cached.lease.expiresAt}};
    const resultBytes = `${JSON.stringify(reused, null, 2)}\n`;
    fs.writeFileSync(path.join(ROOT, "build", "preflight_result.json"), resultBytes);
    fs.writeFileSync(path.join(ROOT, "build", "preflight_pass.json"), `${JSON.stringify({schemaVersion: 2, episode: episodeAuthority.episode, productionMode: reused.productionMode || null, passedAt: preflightNow.toISOString(), checks: Object.values(reused.checks || {}).reduce((sum, row) => sum + (row.checks?.length || 0), 0), preflightResultSha256: crypto.createHash("sha256").update(resultBytes).digest("hex"), productionModeSha256}, null, 2)}\n`);
    console.log(`✓ PREFLIGHT PASS — reused current dependency lease (expires ${cached.lease.expiresAt}).`);
    process.exit(0);
  }
}
let maintenanceError = null;
try { await ensureMaintenance({ root: ROOT }); }
catch (error) { maintenanceError = error; }
check("startup maintenance self-heal", !maintenanceError, maintenanceError?.message || "skills/catalogs/capabilities current");
// Prove shared cross-process state before provider/model work. A worker that cannot create the
// quota/ledger lock path would otherwise fan out hundreds of identical failures during S15.
const hostCapabilities = probeHostCapabilities();
check("shared production state writable+lockable", hostCapabilities.ok,
  hostCapabilities.ok ? "quota and media-knowledge paths are usable" : hostCapabilities.blocker?.remediation || hostCapabilities.blocker?.error || "shared production state capability failed");
// Storage is a first-class S03 dependency.  The disk-budget library evicts only typed cache
// entries (never canonical evidence) before deciding whether the configured hard floor plus the
// projected render/materialization need can be met.  The current episode is excluded from the
// first pass so sibling closed-episode caches are reclaimed before touching its cache.
let diskBudget = null;
try {
  const currentEpisode = episodeAuthority.episode;
  diskBudget = diskBudgetPreflight({
    root: ROOT,
    projectedBytes: parseBytes(process.env.DISK_BUDGET_PROJECTED_BYTES || 0),
    excludeEpisode: currentEpisode,
    preferOtherEpisodes: Boolean(currentEpisode),
    allowSharedCaches: true,
  });
  check("disk budget", diskBudget.ok,
    diskBudget.ok ? `free=${diskBudget.bytesAvailable} afterSafeEviction=${diskBudget.bytesAfterSafeEviction} floor=${diskBudget.result.floorBytes}`
      : `disk_budget_insufficient bytesNeeded=${diskBudget.bytesNeeded} bytesAvailable=${diskBudget.bytesAvailable} bytesEvictable=${diskBudget.bytesEvictable}`);
} catch (error) {
  diskBudget = {ok: false, classification: "disk_budget_insufficient", bytesNeeded: null, bytesAvailable: null, bytesEvictable: null, error: error.message};
  check("disk budget", false, `disk_budget_insufficient ${error.message}`);
}
const run = (cmd, args, cwd = ROOT) => {
  // Windows cannot spawn the npx.cmd shim with shell:false (EINVAL). Invoke
  // npm's JavaScript entrypoint directly so this probe remains shell-free.
  if (cmd === "npx" && process.platform === "win32") {
    // npm does not always live beside node.exe: nvm-windows, Volta, and portable/zip installs put
    // it elsewhere, and this path was assumed to exist unconditionally -- so the probe spawned a
    // non-existent script and the check FAILED even though npx worked fine. Try the known layouts
    // and only then give up with a diagnosable result instead of a mystery non-zero status.
    const candidates = [
      path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js"),
      path.join(path.dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npx-cli.js"),
      path.join(ROOT, "node_modules", "npm", "bin", "npx-cli.js"),
    ];
    const npxCli = candidates.find(file => fs.existsSync(file));
    if (!npxCli) return { status: 1, stdout: "", stderr: `npx-cli.js not found near ${process.execPath}; searched: ${candidates.join(", ")}` };
    return spawnSync(process.execPath, [npxCli, ...args], { cwd, shell: false, encoding: "utf8", timeout: 120000 });
  }
  return spawnSync(cmd, args, { cwd, shell: false, encoding: "utf8", timeout: 120000 });
};
const runDirect = (cmd, args, cwd = ROOT) => spawnSync(cmd, args, { cwd, shell: false, encoding: "utf8", timeout: 80000 });
// Platform-aware bundled-binary paths (2026-08-06). These were hardcoded to ffmpeg.exe and
// bin/win32/x64/ffprobe.exe, so on macOS/Linux existsSync() was always false and the bundled
// fallback could never satisfy the check even though ffmpeg-static/ffprobe-static ship a valid
// binary for those platforms -- preflight failed on a machine that was actually fine.
const EXE = process.platform === "win32" ? ".exe" : "";
const bundledFfmpeg = path.join(ROOT, "node_modules", "ffmpeg-static", `ffmpeg${EXE}`);
const bundledFfprobe = path.join(ROOT, "node_modules", "ffprobe-static", "bin", process.platform, process.arch, `ffprobe${EXE}`);
const ffmpegReady = run("ffmpeg", ["-version"]).status === 0 || (fs.existsSync(bundledFfmpeg) && runDirect(bundledFfmpeg, ["-version"]).status === 0);
const ffprobeReady = run("ffprobe", ["-version"]).status === 0 || (fs.existsSync(bundledFfprobe) && runDirect(bundledFfprobe, ["-version"]).status === 0);
let ytDlp=null,ytDlpError=null;
try{ytDlp=await ensureYtDlp(ROOT);}catch(error){ytDlpError=error;}

// 1. Node >= 22 + ffmpeg present
check("node >= 22", parseInt(process.versions.node) >= 22, `v${process.versions.node}`);
check("ffmpeg available (PATH or bundled)", ffmpegReady, ffmpegReady && run("ffmpeg", ["-version"]).status !== 0 ? bundledFfmpeg : "");
check("yt-dlp pinned+available",Boolean(ytDlp?.ok),ytDlpError?.message||`${ytDlp?.version||""}${ytDlp?.provisioned?" (provisioned)":""}`);

// 2. hyperframes local install matches package.json pin
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const pin = (pkg.devDependencies || {}).hyperframes;
let localVer = "";
try { localVer = JSON.parse(fs.readFileSync(path.join(ROOT, "node_modules", "hyperframes", "package.json"), "utf8")).version; } catch {}
check("hyperframes pinned+installed", !!pin && localVer === pin, `pin=${pin} installed=${localVer || "MISSING"}`);

// 3. doctor — gate on REQUIRED checks only. Optional local-fallback engines (Kokoro TTS,
// MusicGen BGM, Docker) are deliberately NOT installed: this pipeline's first choice is
// user-supplied TH.mp4 audio + retrieved/library BGM + local renders, and fallbacks must
// never be silently used anyway (master §14).
const OPTIONAL = /kokoro|musicgen|docker/i;
// doctor's "Version" check compares against npm latest — the suite pins deliberately
// (bump is a scheduled, verified event per master §12/Wave-4), so an intentional pin lag
// is INFO, not a FAIL. Everything else in doctor stays gating.
const PIN_LAG_OK = /^version$/i;
const doc = run("npx", ["hyperframes", "doctor", "--json"]);
let requiredFails = null;
let doctorParseError = "";
try {
  const j = JSON.parse((doc.stdout || "").replace(/^﻿/, ""));
  requiredFails = j.checks.filter(c => !c.ok && !OPTIONAL.test(c.name) && !PIN_LAG_OK.test(c.name) && !/optional/i.test(c.detail || ""))
    .filter(c => !(/^ffmpeg$/i.test(c.name) && ffmpegReady) && !(/^ffprobe$/i.test(c.name) && ffprobeReady));
  for (const c of j.checks.filter(c => !c.ok && PIN_LAG_OK.test(c.name)))
    console.log(`i  doctor: ${c.name} — pin intentionally lags npm latest (bump is a scheduled event, master §12)`);
  for (const c of j.checks.filter(c => !c.ok && !requiredFails.includes(c)))
    console.log(`i  doctor optional: ${c.name} — ${c.detail || ""} (unused fallback, by design)`);
} catch (error) {
  // Was a bare `catch {}`: the only surviving symptom was the generic "doctor output unparseable"
  // detail, with nothing about WHAT came back. Keep the reason so a malformed/prefixed stdout is
  // diagnosable instead of a dead end.
  doctorParseError = `${error.message}; first 200 chars of stdout: ${JSON.stringify((doc.stdout || "").slice(0, 200))}`;
}
// HyperFrames 0.7.26 on native Windows can abort `doctor --json` before emitting JSON when
// Docker is absent, even though Docker is optional for this pipeline. Prove the same required
// capabilities directly instead of letting an optional Docker probe make preflight unusable.
if (requiredFails === null && process.platform === "win32") {
  const chromeRoot = path.join(os.homedir(), ".cache", "hyperframes", "chrome");
  const hasChrome = fs.existsSync(chromeRoot) && fs.readdirSync(chromeRoot, { recursive: true })
    .some(rel => /(?:chrome-headless-shell|chrome)\.exe$/i.test(String(rel)));
  const direct = [
    { name: "FFprobe", ok: run("ffprobe", ["-version"]).status === 0 || (fs.existsSync(bundledFfprobe) && runDirect(bundledFfprobe, ["-version"]).status === 0) },
    { name: "Chrome", ok: hasChrome },
    { name: "Memory", ok: os.freemem() >= 2 * 1024 ** 3 },
  ];
  try {
    const disk = fs.statfsSync(ROOT);
    direct.push({ name: "Disk", ok: Number(disk.bavail) * Number(disk.bsize) >= 1024 ** 3 });
  } catch { direct.push({ name: "Disk", ok: false }); }
  requiredFails = direct.filter(c => !c.ok);
  console.log("i  doctor JSON unavailable because optional Docker is absent; required checks verified directly");
}
check("hyperframes doctor (required checks)", requiredFails !== null && requiredFails.length === 0,
  requiredFails === null ? `doctor output unparseable${doctorParseError ? ` — ${doctorParseError}` : ""}` : requiredFails.map(c => c.name).join(", "));

// 4. full skill set installed AND current (incl. hyperframes-keyframes)
const REQUIRED_SKILLS = ["hyperframes", "hyperframes-core", "hyperframes-animation",
  "hyperframes-keyframes", "hyperframes-creative", "media-use", "hyperframes-cli",
  "hyperframes-registry"];
const skillRoots = [path.join(os.homedir(), ".agents", "skills"), path.join(os.homedir(), ".codex", "skills"), path.join(os.homedir(), ".claude", "skills")];
const missing = REQUIRED_SKILLS.flatMap(skill => skillRoots.filter(root => !fs.existsSync(path.join(root, skill, "SKILL.md"))).map(root => `${skill}@${path.basename(path.dirname(root))}`));
check("all 8 HyperFrames skills installed for shared, Codex, and Claude runtimes", missing.length === 0, missing.length ? `missing: ${missing.join(",")}` : "");
const projectSkillsRoot = resolveSkillsRoot(ROOT);
const missingProjectSkills = REQUIRED_SKILLS.filter(skill => !fs.existsSync(path.join(projectSkillsRoot, skill, "SKILL.md")));
check("all 8 HyperFrames skills available from the project engine", missingProjectSkills.length === 0,
  missingProjectSkills.length ? `missing: ${missingProjectSkills.join(",")}` : "");
const driftedSkills = REQUIRED_SKILLS.filter(skill => {
  const files = skillRoots.map(root => path.join(root, skill, "SKILL.md"));
  if (files.some(file => !fs.existsSync(file))) return false;
  const hashes = files.map(file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"));
  return new Set(hashes).size !== 1;
});
check("Claude/Codex production skill instructions are byte-identical", driftedSkills.length === 0, driftedSkills.length ? `drifted: ${driftedSkills.join(",")}` : "");
const sk = run("npx", ["hyperframes", "skills", "check", "--json"], resolveEngineRoot(ROOT));
// A live GitHub check can fail on a rate limit or hung clone; skills verified current by maintenance within
// the grace window (24 h) stay usable, so that is a warning in the detail rather than a production stop.
const skillsVerified = (() => { try { const stamp = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "runtime", "maintenance", "skills.json"), "utf8")); const age = Date.now() - Date.parse(stamp.checkedAt || ""); return stamp.status === "current" && Number.isFinite(age) && age < 24 * 3600000 ? stamp.checkedAt : null; } catch { return null; } })();
check("skills current (GitHub)", sk.status === 0 || Boolean(skillsVerified), sk.status === 0 ? "" : skillsVerified ? `live check failed; required skills verified current at ${skillsVerified} (within 24 h grace)` : "stale/missing — run: npx hyperframes skills update");
// D9-adjacent (2026-07-27, user-directed): `npx hyperframes skills check` above is the real,
// live currency check (against GitHub) -- but it only tells you about THIS run. Stamp a weekly
// freshness marker alongside it so staleness is caught even on a run where the check was skipped
// or silently degraded, mirroring the exact same warn/fail cadence as the LLM and provider-docs
// checks below. On a passing check, the stamp refreshes; on a failing/stale check, the STALE stamp
// itself starts aging until fixed.
const SKILLS_STAMP = path.join(ROOT, "build", "runtime", "maintenance", "skills.json");
if (sk.status === 0 && !fs.existsSync(SKILLS_STAMP)) { try { fs.mkdirSync(path.dirname(SKILLS_STAMP), { recursive: true }); fs.writeFileSync(SKILLS_STAMP, `${JSON.stringify({ checkedAt: new Date().toISOString() }, null, 2)}\n`); } catch {} }
const skillsFreshness = checkStampFreshness(SKILLS_STAMP, { dateField: "checkedAt" });
check("skill currency checked within the last 7 days", skillsFreshness.status !== "fail",
  skillsFreshness.status === "missing" ? "never stamped — this preflight run will stamp it on next PASS"
    : skillsFreshness.status === "fail" ? `${Math.round(skillsFreshness.ageDays)}d since last successful skills check` : "");
// animate-text (Pixel Point) — named text-effect catalog, installed per project or globally
const hasAnimateText = fs.existsSync(path.join(projectSkillsRoot, "animate-text")) ||
  skillRoots.some(root => fs.existsSync(path.join(root, "animate-text")));
check("animate-text skill installed", hasAnimateText, hasAnimateText ? "" : "run: npx skills add pixel-point/animate-text");

// 5. mandatory project files
for (const f of ["hyperframes.json", "CLAUDE.md", "AGENTS.md", "PIPELINE_STATE.md",
  "build/spell_config.json", "build/tools/audit_all.mjs", "build/tools/audit_layout.mjs",
  "build/tools/audit_text.mjs", "build/tools/cutout.mjs", "build/tools/youtube_meta.mjs",
  "build/config/provider_registry.json", "build/config/provider_contracts.json", "build/config/provider_docs_audit.json", "build/config/image_treatment_policy.json", "build/config/generated_image_profile.json", "build/config/documentary_sourcing_policy.json", "build/config/media_library_roots.json",
  "build/style_profiles/listicle_senior.json", "build/style_profiles/documentary.json",
  "build/style_profiles/true_crime.json", "build/style_profiles/explainer.json",
  "build/tools/preflight_media_sources.mjs", "build/tools/test_provider_contracts.mjs", "build/tools/lib/sourcing_policy.mjs", "build/tools/validate_media_plan.mjs", "build/tools/media_library_census.mjs", "build/tools/verify_library_review.mjs", "build/tools/fetch_history_media.mjs", "build/tools/verify_media_review.mjs", "build/tools/register_generated_media.mjs", "build/tools/verify_generated_media.mjs", "build/tools/media_census.mjs",
  "build/tools/state.mjs", "build/tools/render_chapter.mjs", "build/tools/briefing.mjs",
  "build/tools/sync_suite.mjs", "build/tools/slice_episode.mjs", "build/tools/reset_episode.mjs", "build/tools/lambda_render.mjs",
  "build/tools/transcribe_aai.mjs", "build/tools/transcribe_fast.py", "SUITE_LESSONS.md"])
  check(f, fs.existsSync(path.join(ROOT, f)));
check("build/audit_geometry.json (true card rects)", fs.existsSync(path.join(ROOT, "build", "audit_geometry.json")),
  fs.existsSync(path.join(ROOT, "build", "audit_geometry.json")) ? "" : "derive from frame.md before auditing");
// GATE DATA (2026-07-26): audit_contrast.json had no preflight check and did not exist, which silently
// turned GATE 2D (audit_layout.mjs) and the whole pixel-contrast pass (audit_visual.mjs) into no-ops --
// both reported PASS having evaluated nothing. Gate CODE without gate DATA is a decorative gate, so the
// data file gets the same existence check its sibling already had. Also assert it is non-empty: a file
// containing {} would satisfy existsSync while leaving both gates exactly as dead as before.
const contrastPath = path.join(ROOT, "build", "audit_contrast.json");
let contrastTypes = 0;
try { contrastTypes = Object.keys(JSON.parse(fs.readFileSync(contrastPath, "utf8")).types || {}).length; } catch {}
check("build/audit_contrast.json (per-card fg/bg for the contrast gates)", contrastTypes > 0,
  contrastTypes > 0 ? `${contrastTypes} card types mapped` : "missing or empty types{} — GATE 2D and visual contrast cannot evaluate anything without it");

// 6. ALL sourcing keys resolvable (env or .env) — the full hierarchy is mandatory (§7)
const envFile = resolveEnvFile(ROOT);
let resolvedEnv = {...process.env}, envReadFailed = false;
try { resolvedEnv = {...loadEnv(ROOT), ...process.env}; } catch { envReadFailed = true; }
check("environment credential source available", Boolean(envFile && fs.existsSync(envFile) && !envReadFailed),
  envReadFailed ? "resolved environment source could not be read" : envFile ? "" : "no .env or channel environment pointer configured");
const providerRegistry = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/provider_registry.json"), "utf8"));
const mediaRegistry = mediaSearchRegistry(providerRegistry);
try { const providerContracts=testProviderContracts(ROOT);check("provider registry/contracts/adapters coherent",true,`${providerContracts.contracts} contracts / ${providerContracts.adapters} adapters`); }
catch(error){ check("provider registry/contracts/adapters coherent",false,error.message); }
const providerKeys = [...new Set(providerRegistry.providers.filter(p => p.required).flatMap(p => p.keys))];
// Resolve credential presence through lib/env.mjs; live probes below validate provider usability.
for (const k of [...providerKeys, "ASSEMBLYAI_API_KEY"]) {
  const resolvable = credentialStatuses(resolvedEnv, [k])[0].ok;
  // Europeana issued keys may be exactly 10 characters (the live probe confirms this value is
  // accepted); require non-empty credentials rather than an arbitrary length that rejects a valid
  // provider key. The code said >= 10 while this comment said non-empty -- the comment was the
  // intent, and >= 10 would reject a legitimately shorter token (2026-08-06). Whether a key
  // actually WORKS is proven by the live probe in preflight_media_sources.mjs, not by its length.
  check(`${k} resolvable`, resolvable);
}
const mediaPreflightResultFile=path.join(ROOT,"build","media_preflight_result.json");
try{fs.rmSync(mediaPreflightResultFile,{force:true});}catch{}
const mediaPreflightStartedAt=Date.now();
const mediaPreflight = runDirect(process.execPath, [path.join(ROOT, "build/tools/preflight_media_sources.mjs")]);
let mediaFailureDetail="";
let mediaPreflightDefer=null;
try{
  const report=JSON.parse(fs.readFileSync(mediaPreflightResultFile,"utf8"));
  if(report.status==="DEFERRED"&&report.classification==="provider-retryable"&&report.invocationId===process.env.PREFLIGHT_INVOCATION_ID&&Date.parse(report.at)>=mediaPreflightStartedAt&&Number.isFinite(Date.parse(report.nextEligibleAt))){
    mediaPreflightDefer={provider:report.provider||null,deferClass:report.deferClass||null,deferClasses:report.deferClasses||[],nextEligibleAt:report.nextEligibleAt,reason:report.reason||"essential media provider deferred"};
    mediaFailureDetail=`provider deferred${mediaPreflightDefer.provider?` (${mediaPreflightDefer.provider})`:""}: ${mediaPreflightDefer.deferClass||"provider cooldown"} until ${mediaPreflightDefer.nextEligibleAt}`;
  }else if(report.status==="FAIL"&&Date.parse(report.at)>=mediaPreflightStartedAt){
    const failed=(report.providers||[]).filter(provider=>provider.status==="fail"&&provider.essential!==false).map(provider=>`${provider.id}: ${provider.error||"failed"}`);
    mediaFailureDetail=`${failed.join("; ")||"provider coverage failure"}${report.uncovered?`; uncovered=${report.uncovered}`:""}`;
  }
}catch{}
check("full media provider suite reachable", mediaPreflight.status === 0,
  mediaPreflight.status === 0 ? `${mediaRegistry.providers.filter(p => p.enabled === true && p.required === true).length} configured media search routes`
    : (mediaFailureDetail || (mediaPreflight.stderr || mediaPreflight.stdout || "provider probe failed").trim().split(/\r?\n/).filter(line=>!/\bPENDING\b/i.test(line)).slice(-1)[0] || "provider probe failed"));

// 6c'. Provider-docs audit freshness (2026-07-27, user-directed): the live probe above proves
// every provider still WORKS today; it does not prove provider_docs_audit.json's recorded rules[]
// (rate limits, auth shape, pagination) were re-checked against the provider's actual documentation
// recently. Same warn/fail cadence as every other freshness check here -- run npm run
// docs:refresh:providers weekly to re-verify and re-stamp.
{
  const docsFreshness = checkStampFreshness(path.join(ROOT, "build", "runtime", "maintenance", "provider_docs.json"), { dateField: "verifiedAt", warnDays: 0.5, failDays: 1 });
  check("provider docs/contracts verified recently (startup maintenance auto-refreshes)", docsFreshness.status !== "fail",
    docsFreshness.status === "missing" ? "no runtime provider-doc verification stamp"
      : docsFreshness.status === "fail" ? `${Math.round(docsFreshness.ageDays * 24)}h old, past the 24-hour fail threshold` : "");
  if (docsFreshness.status === "warn") console.log(`i  provider docs audit is ${Math.round(docsFreshness.ageDays * 24)}h old — past the 12-hour warn threshold, run provider contract watch soon`);
}

// 6c. LLM capability freshness (D5) — a routed model can go from usable to retired without
// warning (gemini-2.5-flash 404'd despite still being listed), so a stale or missing
// provider_capabilities.json is a real risk, not decoration. FAIL past 30 days or if it was
// never generated; WARN (INFO only) past 7 days -- matches refresh_capabilities.mjs's own
// maxAgeWarnDays/maxAgeFailDays so the two never drift apart.
{
  const freshness = checkFreshness(ROOT);
  const failStates = new Set(["missing", "fail"]);
  check("LLM provider capabilities probed recently (run: npm run llm:refresh)", !failStates.has(freshness.status),
    freshness.status === "missing" ? "never probed — run npm run llm:refresh before any LLM-routed stage"
      : freshness.status === "fail" ? `${Math.round(freshness.ageDays)}d old, past the 30-day fail threshold`
      : "");
  if (freshness.status === "warn") console.log(`i  LLM capability probe is ${Math.round(freshness.ageDays)}d old — past the 7-day warn threshold, run npm run llm:refresh soon`);
}
// 6b. lambda cloud rendering — OPTIONAL availability-gated first choice for >130s/4K (§2.9).
// INFO only, never a FAIL: local render remains the accepted path when unconfigured.
{
  const awsProfile = process.env.AWS_PROFILE || resolvedEnv.AWS_PROFILE || "";
  const hfDir = path.join(ROOT, ".hyperframes");
  const stack = fs.existsSync(hfDir) && fs.readdirSync(hfDir).some(f => /^lambda-stack-.+\.json$/.test(f));
  console.log(awsProfile.trim() && stack
    ? `i  lambda: READY (profile=${awsProfile.trim()}, stack deployed) — first choice for >130s/4K renders (§2.9)`
    : "i  lambda: not configured (optional — local render remains first choice; see AWS_GUIDE.md)");
}

// 7. persistent libraries exist
for (const d of ["assets/sfx", "assets/bgm", "assets/cutouts"])
  check(`${d}/ library`, fs.existsSync(path.join(ROOT, d)));

// 7b. FONT AVAILABILITY HARD GATE (master §14 no-fallback): every font file the generator's
// @font-face declarations reference must EXIST locally, BEFORE any episode work — so a
// system-font fallback is impossible by construction, not just caught later at audit time.
const genPath = path.join(ROOT, "build", "gen.mjs");
if (fs.existsSync(genPath)) {
  const gen = fs.readFileSync(genPath, "utf8");
  // The old pattern only matched SINGLE-quoted urls whose path began with "fonts/" or
  // "assets/fonts/". Any other shape gen.mjs might emit (double quotes, unquoted, "../fonts/", a
  // different directory) matched nothing, and matching nothing looked exactly like "all fonts
  // present" -- a no-fallback hard gate that silently passes is the failure mode this whole file
  // exists to prevent. Match any local (non-http/data) font url in a src:url(...), and fail closed
  // when the generator declares @font-face rules but this scan resolves zero of them.
  const refs = [...gen.matchAll(/src:\s*url\((['"]?)([^'")]+)\1\)/g)]
    .map(m => m[2].trim())
    .filter(ref => ref && !/^(?:https?:|data:)/i.test(ref));
  const missing = refs.filter(rel => !fs.existsSync(path.resolve(ROOT, rel.replace(/^\.\//, ""))));
  const declaresFonts = /@font-face/.test(gen);
  check("generator fonts all present", missing.length === 0 && !(declaresFonts && refs.length === 0),
    missing.length ? `MISSING: ${[...new Set(missing)].join(", ")} — install the real files (fontsource/Google TTFs), never rely on fallback`
      : declaresFonts && refs.length === 0 ? "gen.mjs declares @font-face but no local src:url() font path could be parsed — this check cannot evaluate anything; fix the scan before trusting it"
      : `${refs.length} font file(s) verified`);
}

// 8. suite parity — shared tools + pin must match the canonical project (upgrade propagation,
// master §12). A drifted sibling fails until `npm run sync` has pushed the upgrade here.
// The check name and comment used to name one specific channel ("TQP"), which is wrong text on
// every other channel using this shared tool. Label it with whatever the configured canonical
// checkout actually is (2026-08-06). Declared outside the try so the catch below can use it too.
let canonicalLabel = "the canonical suite";
try {
  const { CANONICAL, SHARED, SIBLINGS } = await import("./sync_suite.mjs");
  canonicalLabel = path.basename(path.resolve(CANONICAL)) || canonicalLabel;
  // A standalone channel with no sibling targets is already its own canonical suite. Do not
  // compare its intentionally channel-specific implementation to the parent canonical checkout.
  if (SIBLINGS.length > 1 && path.resolve(ROOT).toLowerCase() !== path.resolve(CANONICAL).toLowerCase()) {
    const drifted = SHARED.filter(rel => {
      const a = path.join(CANONICAL, rel), b = path.join(ROOT, rel);
      if (!fs.existsSync(a)) return false;
      return !fs.existsSync(b) || !fs.readFileSync(a).equals(fs.readFileSync(b));
    });
    const canonPin = JSON.parse(fs.readFileSync(path.join(CANONICAL, "package.json"), "utf8")).devDependencies.hyperframes;
    if (pin !== canonPin) drifted.push(`hyperframes pin (${pin} ≠ canonical ${canonPin})`);
    check(`suite parity with canonical (${canonicalLabel})`, drifted.length === 0,
      drifted.length ? `drifted: ${drifted.join(", ")} — run npm run sync` : "");
  }
} catch (e) { check(`suite parity with canonical (${canonicalLabel})`, false, e.message); }

let fail = 0;
for (const r of results) { if (!r.ok) fail++; console.log(`${r.ok ? "✔" : "✘"}  ${r.name}${r.detail ? "  — " + r.detail : ""}`); }
// The supervisor consumes this machine-readable result rather than guessing from a generic npm
// exit code. Keep categories deliberately small and operationally distinct.
const failedChecks=results.filter(r=>!r.ok);
const failureClassification=failedChecks.some(r=>/disk budget|disk_budget_insufficient/i.test(`${r.name} ${r.detail}`))?"disk_budget_insufficient":failedChecks.some(r=>/resolvable|provider suite reachable|authentication|credential|api key/i.test(`${r.name} ${r.detail}`))?"credential-blocked":failedChecks.some(r=>/skill|pinned\+installed|doctor|required provider contract|suite parity|node >=|ffmpeg|font|missing|freshness|capabilities/i.test(`${r.name} ${r.detail}`))?"maintenance-required":"episode-repairable";
const checkGroups = {
  capabilities: /capabilit|node >=|ffmpeg|doctor|skill|animate-text|font|chrome|memory|disk/i,
  dependencies: /maintenance|yt-dlp|hyperframes|^build\/|^assets\/|library|suite parity|provider registry\/contracts/i,
  credentials: /resolvable|credential|api key|\.env/i,
  gates: /gate|contrast|geometry|delegation/i,
  storage: /writable|lockable|storage|library/i,
  providers: /provider|media provider|llm/i,
};
const preflightChecks = Object.fromEntries(Object.entries(checkGroups).map(([category, matcher]) => {
  const sourceChecks = results.filter(({ name }) => matcher.test(name));
  const checks = sourceChecks.map(({ name, ok, detail }) => ({ name, status: ok ? "pass" : "fail", detail }));
  const status = sourceChecks.length > 0 && sourceChecks.every(({ ok }) => ok) ? "pass" : "fail";
  const detail = sourceChecks.length > 0
    ? sourceChecks.map(({ name, ok, detail: value }) => name + ": " + (ok ? "pass" : "fail") + (value ? " (" + value + ")" : "")).join("; ")
    : "no producer preflight result mapped to this required category";
  return [category, { status, detail, checks }];
}));
let modeEvidence=null;
try { modeEvidence=liveProductionMode; } catch {}
const startupProviderDeferred=Boolean(mediaPreflightDefer&&failedChecks.length===1&&failedChecks[0].name==="full media provider suite reachable");
const preflightResult={schemaVersion:2,status:startupProviderDeferred?"DEFERRED":fail?"FAIL":"PASS",classification:startupProviderDeferred?"provider-retryable":fail?failureClassification:null,...(startupProviderDeferred?{...mediaPreflightDefer,invocationId:process.env.PREFLIGHT_INVOCATION_ID||null}:{}),failedChecks:failedChecks.map(({name,detail})=>({name,detail})),checks:preflightChecks,diskBudget:diskBudget?.result ? formatDiskBudgetReport(diskBudget.result) : diskBudget,checkedAt:preflightNow.toISOString(),episode:episodeAuthority.episode,...(modeEvidence?.mode?{productionMode:modeEvidence.mode}:{} )};
try { fs.writeFileSync(path.join(ROOT, "build", "preflight_result.json"), `${JSON.stringify(preflightResult, null, 2)}\n`); } catch {}
console.log(fail ? `\n✘ PREFLIGHT FAILED (${fail}) — fix before ANY episode work; first-choice config is mandatory (master §14).`
                 : "\n✔ PREFLIGHT PASS — first-choice configuration confirmed; proceed.");
// P2f fix (2026-07-27): S02's EXECUTION_MAP evidence used to be build/stage_journal.json, a
// generic file every stage mutates -- not a real S02-specific pass stamp. Write one so the stage
// graph has genuine, checkable evidence this stage actually ran and actually passed.
if (!fail) {
  try {
    const resultBytes=JSON.stringify(preflightResult,null,2)+"\n";
    fs.writeFileSync(path.join(ROOT, "build", "preflight_pass.json"),
      `${JSON.stringify({schemaVersion:2,episode:modeEvidence?.episode||null,productionMode:modeEvidence?.mode||null,passedAt:new Date().toISOString(),checks:results.length,preflightResultSha256:crypto.createHash("sha256").update(resultBytes).digest("hex"),productionModeSha256:fs.existsSync(path.join(ROOT,"build","production_mode.json"))?crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT,"build","production_mode.json"))).digest("hex"):null}, null, 2)}\n`);
  } catch {}
}
if (!fail && !finalProduction) {
  if (capabilityFingerprint({root: ROOT, extra: preflightFingerprintInput}).fingerprint !== preflightFingerprint)
    throw new Error("production-preflight dependencies changed during checks; refusing to lease stale results");
  writeCapabilityLease(ROOT, "production-preflight", preflightFingerprint, {status: "PASS", preflightResult}, preflightLeaseTtl, preflightNow);
}
let credentialIdentity=null;try{credentialIdentity=crypto.createHash("sha256").update(JSON.stringify([...currentProviderCredentialFingerprints({root:ROOT}).entries()].sort())).digest("hex");}catch{}
const providerReuse=providerPreflightReuseIdentity({root:ROOT,step:"production-preflight",providerId:episodeAuthority.episode||"engine",credentialFingerprint:credentialIdentity,route:finalProduction?"final-production":"startup",adapter:"preflight-v2",validatorFiles:["build/tools/preflight.mjs","build/tools/lib/capability_lease.mjs","build/tools/lib/provider_essentiality.mjs"],inputs:{status:preflightResult.status,checks:preflightResult.checks,productionModeSha256,episode:episodeAuthority.episode}});
recordProviderReuse({root:ROOT,identity:providerReuse,outcome:preflightResult.status==="PASS"?"ran":"miss",missReason:preflightResult.status==="DEFERRED"?"deferred":"preflight-failed"});
process.exit(startupProviderDeferred?75:fail ? 1 : 0);
