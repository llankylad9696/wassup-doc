#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {normalizeAssemblyAiLanguage} from "./lib/assemblyai_language.mjs";
import {validateAi33NarrationProfile} from "./lib/narration_profile.mjs";
import {credentialStatuses, loadEnv, resolveEngineRoot, resolveEnvFile, resolveSkillsRoot} from "./lib/env.mjs";
import {loadChannelStandards} from "./lib/channel_standards.mjs";
import {resolveDomainStrategy} from "./lib/domain_strategy.mjs";
import {probeDurationMs} from "./lib/media_duration.mjs";
import {validateSotManifest} from "./lib/sot_phase_b.mjs";
import {validateSpokenText, validatePronunciationLexicon} from "./lib/spoken_text.mjs";
import {bridgeRegistration} from "./lib/claude_session_bridge.mjs";
import {validateCreativeAuthorPolicy} from "./lib/autopilot_supervisor.mjs";
import {capabilityFingerprint, capabilityLeasePolicy, readCapabilityLease, writeCapabilityLease} from "./lib/capability_lease.mjs";
import {resolveEpisodeAuthority} from "./lib/episode_arbitration.mjs";
import {extractAsrText} from "./lib/job_revision.mjs";
import {renameWithRetry} from "./lib/files.mjs";

const DOCTOR_CONFIG = "build/config/channel_doctor_checks.json";
const EXECUTION_MAP = "production/EXECUTION_MAP.json";
const SHA = value => crypto.createHash("sha256").update(value).digest("hex");
const fail = (code, message, fix) => ({id: code, status: "FAIL", message, fix});
const pass = (code, message) => ({id: code, status: "PASS", message});
const notApplicable = (code, message) => ({id: code, status: "NOT_APPLICABLE", message});
const jsonRead = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const rel = (root, file) => path.relative(root, file).replaceAll("\\", "/") || ".";
const shaFile = file => {
  try { return fs.statSync(file).isFile() ? SHA(fs.readFileSync(file)) : null; } catch { return null; }
};
const safeRelative = value => typeof value === "string" && value.trim() !== "" && !value.includes("\0") &&
  !path.isAbsolute(value) && !path.win32.isAbsolute(value) && !/^[a-z]:/i.test(value) &&
  value.split(/[\\/]+/).every(part => part && part !== "." && part !== "..");
const under = (root, file) => {
  const relative = path.relative(path.resolve(root), path.resolve(file));
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

function readOptionalJson(file) {
  try { return {value: jsonRead(file), error: null}; }
  catch (error) { return {value: null, error: String(error?.message || error)}; }
}

function ttsLocale(value) {
  const raw = String(value ?? "").trim().replaceAll("_", "-");
  if (!raw) throw new Error("TTS locale is empty");
  const mapped = /^en-uk$/i.test(raw) ? "en-GB" : raw;
  let canonical;
  try { canonical = Intl.getCanonicalLocales(mapped)[0]; }
  catch { throw new Error(`invalid TTS locale ${JSON.stringify(value)}; use a BCP-47 locale such as en-US or en-GB`); }
  // spoken_text.mjs currently normalizes only English. Refuse other locales here instead of
  // letting its English fallback silently rewrite the language used for spoken-number checks.
  if (!/^en-(?:US|GB)$/i.test(canonical))
    throw new Error(`TTS spoken-text validation currently supports en-US and en-GB, not ${canonical}`);
  return /^en-gb$/i.test(canonical) ? "en-GB" : "en-US";
}

function loadDoctorInputs(channelRoot, probes = {}) {
  const engineRoot = resolveEngineRoot(channelRoot);
  const profileFile = path.join(channelRoot, "build/intelligence/channel_profile.json");
  const narrationFile = path.join(channelRoot, "build/config/narration_profile.json");
  const profileRead = readOptionalJson(profileFile), narrationRead = readOptionalJson(narrationFile);
  const profile = isObject(profileRead.value) ? profileRead.value : null;
  const narration = isObject(narrationRead.value) ? narrationRead.value : null;
  const registryRead = readOptionalJson(path.join(engineRoot, DOCTOR_CONFIG));
  const mapRead = readOptionalJson(path.join(engineRoot, EXECUTION_MAP));
  const providerRead = readOptionalJson(path.join(engineRoot, "build/config/provider_registry.json"));
  const capabilityRead = readOptionalJson(path.join(engineRoot, "build/config/provider_capabilities.json"));
  const routingRead = readOptionalJson(path.join(engineRoot, "build/config/llm_routing.json"));
  const diskRead = readOptionalJson(path.join(engineRoot, "build/config/disk_budget.json"));
  const skillRoot = resolveSkillsRoot(channelRoot);
  const providerRows = Array.isArray(providerRead.value?.providers) ? providerRead.value.providers : [];
  const requirements = registryRead.value?.stages && isObject(registryRead.value.stages) ? registryRead.value.stages : {};
  const allCredentialNames = new Set(Object.values(requirements).flatMap(row => [
    ...(Array.isArray(row?.credentials) ? row.credentials : []),
    ...(Array.isArray(row?.anyCredentials) ? row.anyCredentials.flat() : []),
  ]).filter(value => typeof value === "string"));
  for (const row of providerRows) if (row?.enabled === true && row?.required === true)
    for (const name of Array.isArray(row.keys) ? row.keys : []) if (typeof name === "string") allCredentialNames.add(name);
  for (const name of Object.values(registryRead.value?.providerCredentialNames || {}).flat())
    if (typeof name === "string") allCredentialNames.add(name);
  for (const name of capabilityRead.value?.geminiKeyPool?.keyEnvNames || [])
    if (typeof name === "string") allCredentialNames.add(name);
  let envFile = null, env = {}, envError = null;
  try { envFile = resolveEnvFile(channelRoot); } catch (error) { envError = String(error?.message || error); }
  try { env = {...loadEnv(channelRoot), ...process.env}; }
  catch (error) { envError ||= String(error?.message || error); }
  const credentials = credentialStatuses(env, [...allCredentialNames].sort());
  let claudeLauncher;
  try { claudeLauncher = probes.claudeLauncher ? probes.claudeLauncher() : {found: Boolean(bridgeRegistration(channelRoot)), runnable: Boolean(bridgeRegistration(channelRoot)), launcher: "claude-desktop-session"}; }
  catch (error) { claudeLauncher = {found: false, runnable: false, error: String(error?.message || error)}; }
  return {
    channelRoot, engineRoot, profileFile, narrationFile, profileRead, narrationRead, profile, narration,
    registryRead, mapRead, providerRead, capabilityRead, routingRead, diskRead, skillRoot, providerRows,
    requirements, credentials, env, envFile, envError, claudeLauncher,
  };
}

function fileIdentity(root, files) {
  return Object.fromEntries([...new Set(files)].sort().map(file => [rel(root, file), shaFile(file)]));
}

function standardsPath(channelRoot, profile) {
  const configured = profile?.channel_standards_file || profile?.channelStandardsFile;
  const slug = String(profile?.channel_id || profile?.channel_slug || profile?.slug || "").trim().toLowerCase();
  if (configured) return path.resolve(channelRoot, configured);
  return slug ? path.resolve(channelRoot, "research", "channels", slug, "channel_standards.json") : null;
}

function jobInputIdentity(jobDir, job) {
  if (!jobDir) return null;
  const inputs = {};
  const files = [];
  for (const key of ["audio", "script", "transcript", "sot", "clips"]) {
    const relative = job?.inputs?.[key];
    if (relative !== undefined) inputs[key] = relative;
    if (safeRelative(relative)) files.push(path.resolve(jobDir, relative));
  }
  return {jobId: job?.jobId || null, episode: job?.episode || null, inputs, files: fileIdentity(jobDir, files)};
}

/** Safe, value-opaque identity used by startup retry suppression and doctor reports. */
export function channelDoctorIdentity({root = process.cwd(), jobDir = null, job = null, probes = {}} = {}) {
  const channelRoot = path.resolve(root), data = loadDoctorInputs(channelRoot, probes), {engineRoot} = data;
  const map = data.mapRead.value;
  const skillAvailability = (map?.stages || []).flatMap(stage => {
    const note = String(stage.requiredSkillsNote || "");
    if (note && /\b(?:advisory|optional)\b/i.test(note)) return [];
    return (Array.isArray(stage.requiredSkills) ? stage.requiredSkills : []).map(skill => {
      const base = String(skill).split(":", 1)[0];
      return {stage: stage.id, skill, available: fs.existsSync(path.join(data.skillRoot, base, "SKILL.md"))};
    });
  });
  const standards = standardsPath(channelRoot, data.profile);
  const channelFiles = [
    data.profileFile,
    data.narrationFile,
    path.join(channelRoot, "build/channel_project.json"),
    path.join(channelRoot, "production/CHANNEL_PROFILE.md"),
    path.join(channelRoot, "production/AUDIENCE_STYLE.md"),
    path.join(channelRoot, "production/BRAND_SYSTEM.md"),
    path.join(channelRoot, "production/FORMAT_DNA.json"),
    path.join(channelRoot, "production/SUPERVISOR_POLICY.json"),
    standards,
  ].filter(Boolean);
  const engineFiles = [
    path.join(engineRoot, "build/tools/channel_doctor.mjs"),
    path.join(engineRoot, "build/tools/lib/env.mjs"),
    path.join(engineRoot, "build/tools/lib/channel_standards.mjs"),
    path.join(engineRoot, "build/tools/lib/domain_strategy.mjs"),
    path.join(engineRoot, "build/tools/lib/media_duration.mjs"),
    path.join(engineRoot, "build/tools/lib/sot_phase_b.mjs"),
    path.join(engineRoot, "build/tools/lib/spoken_text.mjs"),
    path.join(engineRoot, "build/tools/lib/claude_local_client.mjs"),
    path.join(engineRoot, "build/tools/lib/autopilot_supervisor.mjs"),
    path.join(engineRoot, EXECUTION_MAP),
    path.join(engineRoot, DOCTOR_CONFIG),
    path.join(engineRoot, "build/config/domain_strategies.json"),
    path.join(engineRoot, "build/config/provider_registry.json"),
    path.join(engineRoot, "build/config/provider_capabilities.json"),
    path.join(engineRoot, "build/config/llm_routing.json"),
    path.join(engineRoot, "build/config/disk_budget.json"),
  ];
  let audioDurationMs = null;
  if (jobDir && safeRelative(job?.inputs?.audio)) {
    try { audioDurationMs = (probes.probeDurationMs || probeDurationMs)(resolveJobFile(jobDir, job.inputs.audio)); } catch { /* the report retains the unavailable duration as an input identity */ }
  }
  const diskBudgetSufficient = (() => {
    const config = data.diskRead.value;
    const free = availableBytes(channelRoot, probes.probeDisk || fs.statfsSync);
    const floor = Number(config?.hardFloorBytes), renderRate = Number(config?.estimators?.renderBytesPerSecond);
    const overhead = Number(config?.estimators?.assemblyOverheadFactor);
    if (free === null || !Number.isFinite(floor) || floor < 0 || !Number.isFinite(renderRate) || renderRate <= 0 || !Number.isFinite(overhead) || overhead < 1) return null;
    if (jobDir && audioDurationMs === null) return null;
    const projected = Math.ceil(((audioDurationMs || 0) / 1000) * renderRate * (1 + overhead));
    return free >= floor + projected;
  })();
  const identity = {
    channelRoot,
    engineRoot,
    channelFiles: fileIdentity(channelRoot, channelFiles),
    engineFiles: fileIdentity(engineRoot, engineFiles),
    credentials: data.credentials,
    credentialSourceResolved: Boolean(data.envFile && fs.existsSync(data.envFile)),
    claudeLauncherRunnable: data.claudeLauncher?.runnable === true,
    skills: skillAvailability,
    diskBudgetSufficient,
    audioDurationMs,
    jobInputs: jobInputIdentity(jobDir, job),
  };
  return {fingerprint: SHA(JSON.stringify(identity)), identity};
}

function availableBytes(root, probe = fs.statfsSync) {
  try {
    const stats = probe(root);
    const blocks = Number(stats.bavail ?? stats.bfree);
    const blockSize = Number(stats.bsize || stats.frsize);
    return Number.isFinite(blocks * blockSize) && blocks >= 0 && blockSize > 0 ? Math.floor(blocks * blockSize) : null;
  } catch { return null; }
}

function result(id, action) {
  try { return action(); }
  catch (error) { return fail(id, String(error?.message || error), `Repair the named input/configuration and rerun npm run channel:doctor. Do not bypass the validator.`); }
}

function checkChannelProfile(data) {
  const {profile, profileRead} = data;
  if (!profile) return fail("channel-profile", `build/intelligence/channel_profile.json is missing or invalid: ${profileRead.error || "expected a JSON object"}`, "Restore the channel profile from the channel project and fill its channel identity, audience, and domain strategy fields.");
  const missing = [];
  if (typeof profile.channel_id !== "string" || !profile.channel_id.trim()) missing.push("channel_id");
  if (!isObject(profile.audience)) missing.push("audience");
  if (typeof profile.audience?.language !== "string" || !profile.audience.language.trim()) missing.push("audience.language");
  if (missing.length) return fail("channel-profile", `Channel profile lacks ${missing.join(", ")}.`, "Complete those fields in build/intelligence/channel_profile.json with the channel's actual identity and BCP-47 audience language.");
  return pass("channel-profile", `Channel profile is present for ${profile.channel_id}.`);
}

function checkCredentialSource(data) {
  const pointerFile = path.join(data.channelRoot, "build/channel_project.json");
  let pointer = null;
  if (fs.existsSync(pointerFile)) {
    const loaded = readOptionalJson(pointerFile);
    if (!isObject(loaded.value)) return fail("credential-source", `build/channel_project.json is invalid: ${loaded.error || "expected a JSON object"}`, "Repair build/channel_project.json with schemaVersion=1 and a resolvable envFile path, or remove the stale pointer and provide a local .env.");
    pointer = loaded.value;
  }
  const pointerTargetsEnv = typeof pointer?.envFile === "string" && pointer.envFile.trim() !== "";
  if (data.envError) return fail("credential-source", `Configured credential source could not be read: ${data.envError}`, "Repair the channel envFile pointer or local .env access, then rerun the doctor. Credential values are never reported.");
  if (pointerTargetsEnv) {
    const declared = path.resolve(pointer.envFile);
    try {
      if (!fs.statSync(declared).isFile()) throw new Error("not a file");
    } catch {
      return fail("credential-source", "build/channel_project.json declares an envFile that does not resolve to an existing file.", "Correct channel_project.json envFile to the real local credential file using the path rules in build/tools/lib/env.mjs. The doctor reads credential names only and never prints values.");
    }
  }
  const missing = data.credentials.filter(row => !row.ok).map(row => row.name);
  if (missing.length && !data.envFile)
    return fail("credential-source", `No .env file or envFile pointer is resolvable; required names remain missing: ${missing.slice(0, 8).join(", ")}${missing.length > 8 ? ` (+${missing.length - 8} more)` : ""}.`, "Create build/channel_project.json with the correct envFile pointer, or add the required variables to a local .env. Values are never reported.");
  return pass("credential-source", data.envFile && fs.existsSync(data.envFile) ? "Credential source resolves through env.mjs; only names and present/missing states are inspected." : "Required credentials resolve from the process environment; no file pointer is needed.");
}

function checkLocales(data) {
  const {profile, narration, narrationRead} = data;
  if (!profile?.audience?.language) return fail("locales", "audience.language is missing; provider language normalizers cannot be checked.", "Set audience.language in build/intelligence/channel_profile.json to a locale such as en-US or en-GB.");
  const errors = [];
  let assembly = null;
  try { assembly = normalizeAssemblyAiLanguage(profile.audience.language); }
  catch (error) { errors.push(`AssemblyAI: ${error.message}`); }
  const ttsValue = narration?.locale || narration?.language;
  let tts = null;
  try { tts = ttsLocale(ttsValue); }
  catch (error) { errors.push(`TTS: ${error.message}${narrationRead.error ? ` (${narrationRead.error})` : ""}`); }
  if (assembly && tts && String(profile.audience.language).split(/[-_]/)[0].toLowerCase() !== tts.split("-")[0].toLowerCase())
    errors.push(`TTS locale ${tts} does not match channel language ${profile.audience.language}`);
  if (errors.length) return fail("locales", errors.join("; "), "Use a supported BCP-47 locale in channel_profile.json audience.language and narration_profile.json language/locale; keep both languages aligned.");
  return pass("locales", `AssemblyAI normalizes to ${assembly}; TTS normalizes to ${tts}.`);
}

function checkNarration(data) {
  const {narration, narrationRead} = data;
  if (!narration) return fail("narration-profile", `build/config/narration_profile.json is missing or invalid: ${narrationRead.error || "expected a JSON object"}`, "Create a channel narration profile, select its voice, and save the profile with status=locked and a stable voiceId.");
  const voiceValidation = validateAi33NarrationProfile(narration);
  if (!voiceValidation.ok)
    return fail("narration-profile", `Narration profile is invalid: ${voiceValidation.errors.join("; ")}.`, "Have the user select the AI33 voice, record its stable voiceId and selectionSource=user, use en-GB, and set the profile status to locked.");
  const lexiconErrors=validatePronunciationLexicon(narration.pronunciationLexicon ?? []);
  if (lexiconErrors.length) return fail("narration-profile", `Narration pronunciation lexicon is invalid: ${lexiconErrors.join("; ")}`, "Use unique term entries with a spoken pronunciation guide and optional ASR variants in the channel narration profile.");
  return pass("narration-profile", "Narration profile is locked with a voice id.");
}

function checkStandards(data) {
  if (!data.profile) return fail("channel-standards", "Channel standards cannot be bound because the channel profile is unavailable.", "Restore the channel profile and bind its channel_standards_file.");
  try {
    const standards = loadChannelStandards(data.channelRoot, data.profile, {required: true});
    return pass("channel-standards", `Valid active channel standards are bound at ${standards.__file}.`);
  } catch (error) {
    return fail("channel-standards", String(error?.message || error), "Generate/review channel-owned standards, bind channel_standards_file in build/intelligence/channel_profile.json, and correct any schema or channel identity errors.");
  }
}

function checkDomainStrategy(data) {
  if (!data.profile) return fail("domain-strategy", "Domain strategy cannot be resolved because the channel profile is unavailable.", "Restore the channel profile and select a registered domain_strategy.");
  try {
    const strategy = resolveDomainStrategy(data.engineRoot, {channelProfile: data.profile});
    return pass("domain-strategy", `Registered domain strategy ${strategy.id} resolves from ${strategy.source}.`);
  } catch (error) {
    return fail("domain-strategy", String(error?.message || error), "Set channel_profile.json domain_strategy to an id registered in build/config/domain_strategies.json, or register the intended strategy through the approved domain boundary.");
  }
}

function checkBrandFormat(data) {
  const paths = ["production/CHANNEL_PROFILE.md", "production/AUDIENCE_STYLE.md", "production/BRAND_SYSTEM.md", "production/FORMAT_DNA.json"];
  const missing = [], invalid = [];
  for (const relative of paths) {
    const file = path.join(data.channelRoot, relative);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { missing.push(relative); continue; }
    const contents = fs.readFileSync(file, "utf8").trim();
    if (!contents || /\b(?:TODO|TBD|AGENT: complete|replace this template)\b/i.test(contents)) invalid.push(relative);
    if (relative.endsWith(".json")) {
      try { if (!isObject(JSON.parse(contents))) invalid.push(`${relative} (expected JSON object)`); }
      catch { invalid.push(`${relative} (invalid JSON)`); }
    }
  }
  if (missing.length || invalid.length)
    return fail("brand-format-docs", `Missing: ${missing.join(", ") || "none"}; incomplete/invalid: ${invalid.join(", ") || "none"}.`, "Restore and complete production/CHANNEL_PROFILE.md, AUDIENCE_STYLE.md, BRAND_SYSTEM.md, and FORMAT_DNA.json in the channel project before claiming jobs.");
  return pass("brand-format-docs", "Channel profile, audience, brand, and format documents are present and readable.");
}

function checkDiskBudget(data, job, options) {
  const config = data.diskRead.value;
  const hardFloor = Number(config?.hardFloorBytes), renderRate = Number(config?.estimators?.renderBytesPerSecond), assemblyOverhead = Number(config?.estimators?.assemblyOverheadFactor), previewBytes = Number(config?.estimators?.reviewPreviewBytesPerCandidate);
  if (!isObject(config) || ![1, 2].includes(config.schemaVersion) || !Number.isFinite(hardFloor) || hardFloor < 0 || !Number.isFinite(renderRate) || renderRate <= 0 || !Number.isFinite(assemblyOverhead) || assemblyOverhead < 1 || !Number.isFinite(previewBytes) || previewBytes <= 0)
    return fail("disk-budget", `build/config/disk_budget.json is missing or invalid: ${data.diskRead.error || "schemaVersion, hardFloorBytes, renderBytesPerSecond, assemblyOverheadFactor, and reviewPreviewBytesPerCandidate are required"}`, "Restore a valid disk budget policy with its reserve, candidate-preview, render, and assembly estimators.");
  const free = availableBytes(data.channelRoot, options.probeDisk || fs.statfsSync);
  if (free === null) return fail("disk-budget", "Free disk space could not be measured without changing any files.", "Repair local filesystem access for statfs and rerun the doctor; no stage may start while disk capacity is unknown.");
  const floor = Number(config.hardFloorBytes);
  let durationSeconds = 0;
  if (options.jobDir && job?.inputs?.audio) {
    try { durationSeconds = (options.probeDurationMs || probeDurationMs)(resolveJobFile(options.jobDir, job.inputs.audio)) / 1000; } catch { /* the audio check reports its own failure */ }
  }
  const projected = Math.ceil(durationSeconds * renderRate * (1 + assemblyOverhead));
  const required = floor + projected;
  if (free < required) return fail("disk-budget", `Available bytes ${free} are below reserve plus projected S23/S25 need (${required}; reserve=${floor}, projected=${projected}).`, `Free at least ${required - free} bytes or update the authorized storage plan. The doctor never evicts files.`);
  return pass("disk-budget", `Available bytes ${free} exceed reserve plus projected S23/S25 need (${required}).`);
}

function resolveJobFile(jobDir, relative) {
  if (!safeRelative(relative)) throw new Error(`job input path must be a safe relative path: ${String(relative)}`);
  const file = path.resolve(jobDir, relative);
  if (!under(jobDir, file)) throw new Error(`job input escapes its directory: ${relative}`);
  const actual = fs.realpathSync(file);
  if (!under(jobDir, actual) || !fs.statSync(actual).isFile()) throw new Error(`job input is missing or resolves outside its directory: ${relative}`);
  return actual;
}

function getJob(options) {
  if (!options.jobDir) return {jobDir: null, job: null, error: null};
  const jobDir = path.resolve(options.root, options.jobDir);
  try {
    const job = jsonRead(path.join(jobDir, "job.json"));
    return {jobDir, job, error: null};
  } catch (error) { return {jobDir, job: null, error: String(error?.message || error)}; }
}

function spokenLines(script) {
  const output = [];
  const lines = String(script || "").split(/\r?\n/);
  const nonSpoken = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?(?:VISUAL(?:S)?|ON[\s-]?SCREEN(?:\s+TEXT)?|SUPER(?:S)?|LOWER[\s-]?THIRD|TITLE[\s-]?CARD)(?:\*\*|__)?\s*(?:[:\-–—].*)?$/i;
  const spokenLabel = /^\s*(?:#{1,6}\s*)?(?:\*\*|__)?(?:NARRATION|VOICE[\s-]?OVER|VO|SPOKEN|DIALOGUE|HOST)(?:\*\*|__)?\s*[:\-–—]\s*(.*)$/i;
  for (const [index, original] of lines.entries()) {
    if (!original.trim() || /^\s*#{1,6}\s+/.test(original) || /^\s*\|/.test(original) || nonSpoken.test(original)) continue;
    const labelled = spokenLabel.exec(original);
    let text = labelled ? labelled[1] : original;
    if (/\b(?:VISUAL|ON[\s-]?SCREEN(?:\s+TEXT)?)\s*:/i.test(text)) {
      text = text.split(/\b(?:VISUAL|ON[\s-]?SCREEN(?:\s+TEXT)?)\s*:/i)[0];
    }
    text = text.replace(/^\s*(?:[-*]\s*)?/, "").trim();
    if (text) output.push({line: index + 1, text});
  }
  return output;
}

// One ASR-text reader for the whole engine (intake alignment, revisions, doctor): a private copy here
// rejected a words[]-only transcript that intake had already accepted.
function transcriptText(file) {
  const raw = fs.readFileSync(file, "utf8");
  if (!/.json$/i.test(file)) return raw;
  return extractAsrText(JSON.parse(raw.replace(/^﻿/, "")));
}

function checkJobManifest(context) {
  if (!context.jobDir) return notApplicable("job-manifest", "No --job was supplied; this is a channel-only check.");
  if (!context.job) return fail("job-manifest", `job.json is missing or invalid: ${context.error || "unable to parse"}`, "Publish a complete job directory with a valid job.json, audio file, and script file, then rerun the doctor.");
  if (!/^[a-z0-9][a-z0-9_-]{2,80}$/i.test(context.job.jobId || "")) return fail("job-manifest", "jobId must be a stable filesystem-safe identifier.", "Set jobId in job.json to 3–81 letters, digits, underscores, or hyphens, starting with a letter or digit.");
  if (context.job.episode && !/^EP\d{3,}$/i.test(context.job.episode)) return fail("job-manifest", "episode must be an EP identifier when present.", "Set job.episode to a reserved EP### id or omit it so the supervisor can reserve one.");
  if (!isObject(context.job.inputs)) return fail("job-manifest", "inputs is required and must be an object.", "Set inputs.audio and inputs.script to safe relative paths inside the job directory.");
  for (const key of ["audio", "script"]) {
    try { resolveJobFile(context.jobDir, context.job.inputs[key]); }
    catch (error) { return fail("job-manifest", `inputs.${key}: ${error.message}`, `Fix job.json inputs.${key} to a safe relative file that exists inside ${context.jobDir}.`); }
  }
  for (const key of ["transcript", "sot", "clips"]) if (context.job.inputs[key] !== undefined) {
    try { resolveJobFile(context.jobDir, context.job.inputs[key]); }
    catch (error) { return fail("job-manifest", `inputs.${key}: ${error.message}`, `Fix or remove optional job.json inputs.${key}; declared inputs must be safe relative files inside the job directory.`); }
  }
  return pass("job-manifest", `Job ${context.job.jobId} and its required input paths are valid.`);
}

function checkSpokenScript(context, locale) {
  if (!context.jobDir) return notApplicable("spoken-script", "No --job was supplied; script checks await a job.");
  if (!context.job) return fail("spoken-script", "Script cannot be inspected because job.json is invalid.", "Repair job.json and rerun the doctor.");
  try {
    const script = fs.readFileSync(resolveJobFile(context.jobDir, context.job.inputs.script), "utf8");
    const lines = spokenLines(script);
    if (!lines.length) return fail("spoken-script", "Script contains no spoken narration after VISUAL/ON-SCREEN labels and headings are excluded.", "Add the complete spoken script, using NARRATION/VO labels for dialogue and VISUAL/ON-SCREEN labels only for non-spoken content.");
    const findings = lines.flatMap(row => validateSpokenText(row.text, {locale}).map(item => ({...item, line: row.line})));
    if (findings.length) {
      const detail = findings.slice(0, 12).map(row => `line ${row.line} ${row.type} ${JSON.stringify(row.token)}`).join(", ");
      return fail("spoken-script", `Spoken text contains disallowed notation: ${detail}${findings.length > 12 ? ` (+${findings.length - 12} more)` : ""}. Visual/on-screen lines were excluded.`, "Spell spoken numbers and abbreviations as they should be read aloud; keep visual directions and on-screen copy under VISUAL:/ON-SCREEN: labels.");
    }
    return pass("spoken-script", `Validated ${lines.length} spoken lines; VISUAL/ON-SCREEN labels are excluded.`);
  } catch (error) { return fail("spoken-script", String(error?.message || error), "Repair the script input path/content and rerun the doctor."); }
}

function estimateWords(value) { return String(value || "").match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu)?.length || 0; }

function checkAudioTranscriptDuration(context, data, probeAudio = probeDurationMs) {
  if (!context.jobDir) return notApplicable("audio-transcript-duration", "No --job was supplied; duration checks await a job.");
  if (!context.job) return fail("audio-transcript-duration", "Audio duration cannot be checked because job.json is invalid.", "Repair job.json and rerun the doctor.");
  try {
    const audio = resolveJobFile(context.jobDir, context.job.inputs.audio);
    const durationSeconds = probeAudio(audio) / 1000;
  const text = context.job.inputs.transcript
      ? transcriptText(resolveJobFile(context.jobDir, context.job.inputs.transcript))
      : spokenLines(fs.readFileSync(resolveJobFile(context.jobDir, context.job.inputs.script), "utf8")).map(row => row.text).join(" ");
    const words = estimateWords(text);
    if (!words) return fail("audio-transcript-duration", "The transcript/script has no measurable spoken words.", "Supply the complete transcript or spoken script that matches the narration audio.");
    const wpm = words / (durationSeconds / 60);
    const standard = data.standards?.metrics?.["script.spokenWpm"];
    const target = standard?.target;
    const targetRange = Array.isArray(target?.range) && target.range.length === 2 ? target.range.map(Number) : Array.isArray(target) && target.length === 2 ? target.map(Number) : [135, 150];
    const low = Math.max(60, Math.min(...targetRange) * 0.55), high = Math.min(260, Math.max(...targetRange) * 1.8);
    if (!Number.isFinite(wpm) || wpm < low || wpm > high)
      return fail("audio-transcript-duration", `Audio is ${durationSeconds.toFixed(1)}s for ${words} transcript words (${wpm.toFixed(0)} WPM; expected approximately ${low.toFixed(0)}–${high.toFixed(0)} WPM).`, "Confirm the transcript belongs to this audio; replace the mismatched file or revise/re-record narration so its duration matches the spoken text.");
    return pass("audio-transcript-duration", `Audio ${durationSeconds.toFixed(1)}s and ${words} transcript words resolve to ${wpm.toFixed(0)} WPM.`);
  } catch (error) { return fail("audio-transcript-duration", String(error?.message || error), "Provide a readable narration audio plus matching transcript/script and a locally available ffprobe/ffmpeg duration probe; the doctor makes no upload."); }
}

function checkClipDocument(context, key, id) {
  if (!context.jobDir) return notApplicable(id, "No --job was supplied; manifest checks await a job.");
  if (!context.job) return fail(id, "Manifest cannot be checked because job.json is invalid.", "Repair job.json and rerun the doctor.");
  const relative = context.job.inputs?.[key];
  if (relative === undefined) return notApplicable(id, `inputs.${key} is not declared.`);
  try {
    const file = resolveJobFile(context.jobDir, relative), document = jsonRead(file);
    validateSotManifest(document, {root: context.jobDir, episode: context.job.episode || null, sourceRoot: context.jobDir, requireFiles: true});
    return pass(id, `inputs.${key} has a valid clips[] manifest and every clip file is present.`);
  } catch (error) {
    return fail(id, String(error?.message || error), `Repair ${key === "sot" ? "the SOT" : "the clips"} manifest to schemaVersion 1 or 2 with valid clip timing, rights, attribution, and job-relative media files; rerun the doctor.`);
  }
}

function checkProviderGroup(data, group, id) {
  if (group !== "required-media") return fail(id, `Unknown provider group ${group}.`, "Register the provider group in channel_doctor_checks.json and implement its local validation before using it.");
  const rows = data.providerRows.filter(row => row?.required === true);
  if (!rows.length) return fail(id, "provider_registry.json declares no required media providers for the sourcing route.", "Declare the intended enabled providers and credentials in build/config/provider_registry.json.");
  const missing = [];
  for (const row of rows) {
    const names = Array.isArray(row.keys) ? row.keys : [];
    if (row.enabled !== true) missing.push(`${row.id}: provider is disabled`);
    const status = credentialStatuses(data.env, names);
    const absent = status.filter(item => !item.ok).map(item => item.name);
    if (absent.length) missing.push(`${row.id}: missing credential names ${absent.join(", ")}`);
    if (!row.route || typeof row.route !== "string") missing.push(`${row.id}: route declaration is missing`);
  }
  if (missing.length) return fail(id, missing.join("; "), "Enable each required provider and make its declared credential names resolvable through the configured environment file; no provider probes are run by the doctor.");
  return pass(id, `${rows.length} required media provider route(s) are configured and credential names resolve.`);
}

function credentialNamesFor(data, provider) {
  if (provider === "gemini") return Array.isArray(data.capabilityRead.value?.geminiKeyPool?.keyEnvNames) && data.capabilityRead.value.geminiKeyPool.keyEnvNames.length
    ? data.capabilityRead.value.geminiKeyPool.keyEnvNames : ["GEMINI_API_KEY"];
  const fromRegistry = data.registryRead.value?.providerCredentialNames?.[provider];
  if (Array.isArray(fromRegistry) && fromRegistry.length) return fromRegistry;
  return data.providerRows.find(row => row?.id === provider)?.keys || [];
}

function providerReady(data, provider, id, model = null) {
  const registration = data.providerRows.find(row => row?.id === provider);
  if (!registration) return fail(id, `Provider ${provider} has no provider_registry.json registration.`, `Register ${provider} with its local route, capability, and enabled state in build/config/provider_registry.json.`);
  if (registration.enabled !== true) return fail(id, `Provider ${provider} is disabled in provider_registry.json.`, `Enable the configured ${provider} route after its local prerequisites are ready, then rerun the doctor.`);
  if (provider === "claude-local") {
    const launcher = data.claudeLauncher;
    if (registration.model && registration.model !== (model || "claude-opus-5-5")) return fail(id, `claude-local registry model is ${registration.model}, not ${model || "claude-opus-5-5"}.`, "Restore the Build-1 creative-author model pin in provider_registry.json.");
    return launcher?.found === true && launcher?.runnable === true
      ? pass(id, "claude-local has an active desktop bridge registration; no model call was made.")
      : fail(id, launcher?.error || "claude-local has no active desktop bridge registration.", "Register the logged-in desktop session with claude_bridge.mjs register. The doctor never starts a model call.");
  }
  const registeredModels = Array.isArray(registration.models) ? registration.models : [];
  if (registration.model && registration.model !== model) return fail(id, `Provider ${provider} registry model ${registration.model} does not match the requested task model ${model || "missing"}.`, `Align ${provider} in provider_registry.json with the task model declared by llm_routing.json.`);
  if (registeredModels.length && model && !registeredModels.includes(model))
    return fail(id, `Provider ${provider} does not register task model ${model}.`, `Add the intended ${provider} model to provider_registry.json or correct the llm_routing.json task route.`);
  const names = credentialNamesFor(data, provider);
  if (!names.length) return fail(id, `No credential-name route is registered for provider ${provider}.`, `Register ${provider}'s credential environment-variable names in channel_doctor_checks.json or provider_registry.json.`);
  const statuses = credentialStatuses(data.env, names);
  const available = statuses.some(row => row.ok);
  if (!available) return fail(id, `Provider ${provider} has no resolvable credential among: ${names.join(", ")}.`, `Add one of the listed credential names to the configured environment source, then rerun the doctor. Credential values are never written to the report.`);
  return pass(id, `Provider ${provider} is locally configured; credential names checked: ${statuses.filter(row => row.ok).map(row => row.name).join(", ")}.`);
}

function checkLlmTask(data, taskName, id) {
  const task = data.routingRead.value?.tasks?.[taskName];
  if (!isObject(task) || typeof task.provider !== "string" || typeof task.model !== "string")
    return fail(id, `build/config/llm_routing.json has no valid route for task ${taskName}.`, `Declare ${taskName} with an explicit provider and model in build/config/llm_routing.json.`);
  return providerReady(data, task.provider, id, task.model);
}

function checkCredentials(data, names, id) {
  if (!names.length) return pass(id, "No stage-specific credential names are required.");
  const statuses = credentialStatuses(data.env, names), missing = statuses.filter(row => !row.ok).map(row => row.name);
  if (missing.length) return fail(id, `Missing required credential name(s): ${missing.join(", ")}.`, `Resolve the listed names through the channel's configured environment source (build/channel_project.json envFile or local .env); the doctor never logs values.`);
  return pass(id, `Required credential names resolve: ${statuses.map(row => row.name).join(", ")}.`);
}

function checkCreativeAuthor(data, stage, id) {
  const author = stage.creativeAuthor;
  if (!author) return notApplicable(id, "This execution-map stage declares no creative-author route.");
  const policyFile = [path.join(data.channelRoot, "production/SUPERVISOR_POLICY.json"), path.join(data.engineRoot, "production/SUPERVISOR_POLICY.json")].find(file => fs.existsSync(file));
  let policy;
  try { policy = jsonRead(policyFile); } catch (error) { return fail(id, `Creative-author supervisor policy is missing or invalid: ${error.message}`, "Restore production/SUPERVISOR_POLICY.json and configure creative routes by task in build/config/llm_routing.json."); }
  try { validateCreativeAuthorPolicy(policy, data.engineRoot); }
  catch (error) { return fail(id, String(error?.message || error), "Repair the creative-author policy schema and ensure each creative task uses a configured allowlisted route in engine llm_routing.json."); }
  const workflow = stage.persistentSupervisor?.workflow || stage.outerSupervisor?.workflow || [];
  const taskNames = [...new Set(workflow.filter(step => step.owner === "creative-author" || step.creativeAuthorTask).map(step => step.creativeAuthorTask).filter(Boolean))];
  if (!taskNames.length) return fail(id, "Execution-map creative-author stage has no explicit creativeAuthorTask.", "Add the per-task creativeAuthorTask name to its creative-author workflow step.");
  const routes = [];
  for (const taskName of taskNames) {
    if (!Number.isInteger(policy.creativeAuthor.maxCallsPerEpisode?.[taskName])) return fail(id, `Creative-author task ${taskName} has no configured per-episode call ceiling.`, "Add the task to creativeAuthor.maxCallsPerEpisode after configuring its allowlisted route.");
    const task = data.routingRead.value?.tasks?.[taskName];
    if (!task?.provider || !task?.model) return fail(id, `build/config/llm_routing.json has no valid route for creative task ${taskName}.`, "Declare its provider and model in build/config/llm_routing.json.");
    const ready = providerReady(data, task.provider, id, task.model);
    if (ready.status !== "PASS") return ready;
    routes.push(`${taskName}=${task.provider}/${task.model}`);
  }
  return pass(id, `Creative-author task routes are configured and reachable: ${routes.join(", ")}.`);
}

function checkSkills(data, stage, id) {
  const note = String(stage.requiredSkillsNote || "");
  const skills = note && /\b(?:advisory|optional)\b/i.test(note) ? [] : Array.isArray(stage.requiredSkills) ? stage.requiredSkills : [];
  if (!skills.length) return pass(id, "No mandatory stage skills are declared; advisory/optional skill notes are not treated as blockers.");
  const missing = skills.filter(skill => {
    const base = String(skill).split(":", 1)[0];
    return !fs.existsSync(path.join(data.skillRoot, base, "SKILL.md"));
  });
  if (missing.length) return fail(id, `Required skill(s) unavailable: ${missing.join(", ")}.`, `Install or restore the listed required skill directories under ${data.skillRoot}. Advisory/optional skills do not block jobs.`);
  return pass(id, `Required skills are available: ${skills.join(", ")}.`);
}

function validateStageRegistry(data, map, {commonChecks, commonJobChecks}) {
  const stages = Array.isArray(map?.stages) ? map.stages : [];
  const phases = Array.isArray(map?.phases) ? map.phases : [];
  const ids = stages.map(stage => stage?.id), expected = Array.from({length: 30}, (_value, index) => `S${String(index + 1).padStart(2, "0")}`);
  const expectedGroups = [
    ["S01", "S02", "S03", "S04"], ["S05"], ["S06"], ["S07", "S08", "S09"],
    ["S10", "S11", "S12", "S13", "S14"], ["S15", "S16", "S17", "S18"],
    ["S19", "S20"], ["S21", "S22"], ["S23", "S24", "S25", "S26"], ["S27", "S28", "S29", "S30"],
  ];
  const mapErrors = [];
  if (stages.length !== 30 || new Set(ids).size !== ids.length || expected.some(id => !ids.includes(id))) mapErrors.push("execution map must declare each unique S01-S30 stage");
  const phaseSteps = phases.flatMap(phase => Array.isArray(phase?.steps) ? phase.steps : []);
  const expectedPhases = Array.from({length: 10}, (_value, index) => `P${index + 1}`);
  if (phases.length !== 10 || phases.some((phase, index) => phase?.id !== expectedPhases[index] || !phase.name || !Array.isArray(phase.steps) || !phase.steps.length)) mapErrors.push("execution map must declare ordered non-empty phases P1-P10");
  if (JSON.stringify(phases.map(phase => phase.steps || [])) !== JSON.stringify(expectedGroups)) mapErrors.push("execution phases must preserve the authorized ordered P1-P10 stage groups");
  if (phaseSteps.length !== stages.length || new Set(phaseSteps).size !== phaseSteps.length || expected.some(id => !phaseSteps.includes(id))) mapErrors.push("execution phases must cover each S01-S30 step exactly once");
  const configuredIds = Object.keys(data.requirements).sort(), expectedIds = expected.slice().sort();
  const missing = expectedIds.filter(id => !configuredIds.includes(id)), extra = configuredIds.filter(id => !expectedIds.includes(id));
  if (missing.length) mapErrors.push(`doctor registry is missing ${missing.join(", ")}`);
  if (extra.length) mapErrors.push(`doctor registry has unknown stage ids ${extra.join(", ")}`);
  for (const [field, recognized] of [["commonChecks", commonChecks], ["commonJobChecks", commonJobChecks]]) {
    const values = data.registryRead.value?.[field];
    if (!Array.isArray(values)) mapErrors.push(`${field} must be an array`);
    else {
      const absent = recognized.filter(id => !values.includes(id));
      const unknown = values.filter(id => !recognized.includes(id));
      if (absent.length) mapErrors.push(`${field} is missing ${absent.join(", ")}`);
      if (unknown.length) mapErrors.push(`${field} has unknown check ids ${unknown.join(", ")}`);
      if (new Set(values).size !== values.length) mapErrors.push(`${field} contains duplicate check ids`);
    }
  }
  for (const [id, row] of Object.entries(data.requirements)) {
    if (!Array.isArray(row?.llmTasks) || !Array.isArray(row?.providerGroups) || !Array.isArray(row?.providers) || !Array.isArray(row?.credentials)) mapErrors.push(`${id} requires llmTasks/providerGroups/providers/credentials arrays`);
  }
  if (mapErrors.length) return fail("stage-check-registry", mapErrors.join("; "), "Correct the P1-P10 phase map or add/correct the S01-S30 per-step entry in build/config/channel_doctor_checks.json. Unknown phases or stages fail closed.");
  return pass("stage-check-registry", "Doctor metadata covers the ten ordered supervision phases and every unique S01-S30 step.");
}

function summarize(report) {
  const lines = [
    `CHANNEL DOCTOR ${report.status}`,
    `Job: ${report.job?.jobId || "(channel-only; no --job)"}`,
    `Report: ${report.reportPath}`,
    `Summary: ${report.summaryPath}`,
  ];
  for (const stage of report.stages) {
    lines.push(`${stage.id} ${stage.status} — ${stage.name}`);
    for (const check of stage.checks.filter(item => item.status === "FAIL")) {
      lines.push(`  FAIL [${check.id}] ${check.message}`);
      lines.push(`    Fix: ${check.fix}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export function buildChannelDoctorReport({root = process.cwd(), jobDir = null, probes = {}} = {}) {
  const channelRoot = path.resolve(root), context = getJob({root: channelRoot, jobDir}), data = loadDoctorInputs(channelRoot, probes);
  const durationCache = new Map(), probeAudio = file => {
    const key = path.resolve(file), previous = durationCache.get(key);
    if (previous?.error) throw previous.error;
    if (previous) return previous.durationMs;
    try {
      const durationMs = (probes.probeDurationMs || probeDurationMs)(file);
      durationCache.set(key, {durationMs});
      return durationMs;
    } catch (error) { durationCache.set(key, {error}); throw error; }
  };
  const registry = data.registryRead.value, map = data.mapRead.value;
  const commonDefinitions = {
    "channel-profile": () => checkChannelProfile(data),
    "credential-source": () => checkCredentialSource(data),
    locales: () => checkLocales(data),
    "narration-profile": () => checkNarration(data),
    "channel-standards": () => checkStandards(data),
    "domain-strategy": () => checkDomainStrategy(data),
    "brand-format-docs": () => checkBrandFormat(data),
    "disk-budget": () => checkDiskBudget(data, context.job, {jobDir: context.jobDir, probeDisk: probes.probeDisk, probeDurationMs: probeAudio}),
  };
  const jobDefinitions = {
    "job-manifest": () => checkJobManifest(context),
    "spoken-script": () => checkSpokenScript(context, data.narration?.locale || data.narration?.language || "en-US"),
    "audio-transcript-duration": () => checkAudioTranscriptDuration(context, {...data, standards: (() => { try { return loadChannelStandards(channelRoot, data.profile, {required: true}); } catch { return null; } })()}, probeAudio),
    "sot-manifest": () => checkClipDocument(context, "sot", "sot-manifest"),
    "clips-manifest": () => checkClipDocument(context, "clips", "clips-manifest"),
  };
  const common = (Array.isArray(registry?.commonChecks) ? registry.commonChecks : []).map(id => commonDefinitions[id]
    ? result(id, commonDefinitions[id])
    : fail(id, `Unknown common check ${id}.`, "Remove the unimplemented check id or add its deterministic implementation to channel_doctor.mjs."));
  const registration = result("stage-check-registry", () => validateStageRegistry(data, map, {commonChecks: Object.keys(commonDefinitions), commonJobChecks: Object.keys(jobDefinitions)}));
  const mapStages = Array.isArray(map?.stages) ? map.stages : [];
  const reportStageRows = mapStages.length ? mapStages : Array.from({length: 30}, (_value, index) => ({id: `S${String(index + 1).padStart(2, "0")}`, name: "unavailable execution-map stage"}));
  const inputResults = (Array.isArray(registry?.commonJobChecks) ? registry.commonJobChecks : []).map(id => jobDefinitions[id]
    ? result(id, jobDefinitions[id])
    : fail(id, `Unknown common job check ${id}.`, "Remove the unimplemented check id or add its deterministic implementation to channel_doctor.mjs."));
  const stages = reportStageRows.map(stage => {
    const id = stage.id, requirements = data.requirements[id];
    const checks = [...common.map(item => ({...item})), {...registration}];
    if (requirements) {
      if (context.jobDir) checks.push(...inputResults.map(item => ({...item})));
      else checks.push(...inputResults.map(item => ({...item})));
      checks.push(result(`${id}-skills`, () => checkSkills(data, stage, `${id}-skills`)));
      if (stage.creativeAuthor) checks.push(result(`${id}-creative-author`, () => checkCreativeAuthor(data, stage, `${id}-creative-author`)));
      const directCredentials = [...new Set(requirements.credentials || [])];
      checks.push(result(`${id}-credentials`, () => checkCredentials(data, directCredentials, `${id}-credentials`)));
      for (const provider of requirements.providers || []) checks.push(result(`${id}-provider-${provider}`, () => providerReady(data, provider, `${id}-provider-${provider}`)));
      for (const group of requirements.providerGroups || []) checks.push(result(`${id}-provider-group-${group}`, () => checkProviderGroup(data, group, `${id}-provider-group-${group}`)));
      for (const task of requirements.llmTasks || []) checks.push(result(`${id}-llm-${task}`, () => checkLlmTask(data, task, `${id}-llm-${task}`)));
    } else checks.push(fail(`${id}-checks`, `No channel doctor requirements are registered for execution-map stage ${id}.`, "Add this stage to build/config/channel_doctor_checks.json before allowing the supervisor to claim jobs."));
    const status = checks.some(item => item.status === "FAIL") ? "FAIL" : "PASS";
    return {id, name: stage.name || "unnamed stage", status, checks};
  });
  if (data.registryRead.error || data.mapRead.error) {
    const errors = [data.registryRead.error && `doctor registry: ${data.registryRead.error}`, data.mapRead.error && `execution map: ${data.mapRead.error}`].filter(Boolean).join("; ");
    for (const stage of stages) {
      stage.checks.push(fail("configuration-load", errors, "Restore valid JSON in production/EXECUTION_MAP.json and build/config/channel_doctor_checks.json."));
      stage.status = "FAIL";
    }
  }
  const identity = channelDoctorIdentity({root: channelRoot, jobDir: context.jobDir, job: context.job, probes: {...probes, probeDurationMs: probeAudio}});
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    status: stages.some(stage => stage.status === "FAIL") ? "FAIL" : "PASS",
    channelRoot,
    engineRoot: data.engineRoot,
    job: context.job ? {jobId: context.job.jobId || null, episode: context.job.episode || null, path: rel(channelRoot, context.jobDir)} : null,
    scope: context.job ? "channel-and-job-inputs" : "channel-config-only",
    identityFingerprint: identity.fingerprint,
    credentialNames: data.credentials,
    envSourceResolved: Boolean(data.envFile && fs.existsSync(data.envFile)),
    stageCount: stages.length,
    phaseCount: Array.isArray(data.mapRead.value?.phases) ? data.mapRead.value.phases.length : 0,
    stages,
    reportPath: "build/doctor/report.json",
    summaryPath: "build/doctor/summary.txt",
  };
  report.summary = summarize(report);
  return report;
}

function atomicWrite(file, bytes) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  fs.writeFileSync(temp, bytes, {flag: "wx"});
  renameWithRetry(temp, file, {removeSourceOnFailure: true});
}

export function writeChannelDoctorReport(report, root = process.cwd()) {
  const reportFile = path.join(root, "build/doctor/report.json"), summaryFile = path.join(root, "build/doctor/summary.txt");
  const serializable = {...report};
  delete serializable.summary;
  atomicWrite(reportFile, `${JSON.stringify(serializable, null, 2)}\n`);
  atomicWrite(summaryFile, report.summary || summarize(report));
  return {reportPath: rel(root, reportFile), summaryPath: rel(root, summaryFile)};
}

function parseArgs(argv) {
  let jobDir = null;
  for (let index = 0; index < argv.length; index++) {
    if (/^EP\d{3,}$/i.test(argv[index])) continue; // stage_runner's episode binding is metadata here.
    if (argv[index] === "--job") {
      if (!argv[index + 1] || argv[index + 1].startsWith("--")) throw new Error("--job requires an inbox/job directory");
      jobDir = argv[++index];
    } else throw new Error(`Unknown channel:doctor argument ${argv[index]}; expected --job <inbox dir>`);
  }
  return {jobDir};
}

export function runChannelDoctor({argv = process.argv.slice(2), root = process.cwd(), now = new Date(), buildReport = buildChannelDoctorReport, fingerprint = capabilityFingerprint, readLease = readCapabilityLease, writeLease = writeCapabilityLease, ttlSeconds} = {}) {
  const channelRoot = path.resolve(root), options = parseArgs(argv), context = getJob({root: channelRoot, jobDir: options.jobDir});
  if (context.job) resolveEpisodeAuthority(channelRoot, {explicit: context.job.episode, jobId: context.job.jobId, source: "claim"});
  const identity = channelDoctorIdentity({root: channelRoot, jobDir: context.jobDir, job: context.job, probes: {probeDurationMs: () => { throw new Error("doctor lease identity uses bound input hashes"); }}});
  const fingerprintInput = {purpose: "channel-doctor-v1", doctorIdentity: identity.fingerprint};
  const leaseFingerprint = fingerprint({root: channelRoot, extra: fingerprintInput}).fingerprint;
  const leaseTtl = ttlSeconds ?? capabilityLeasePolicy(resolveEngineRoot(channelRoot)).capabilityTtlSeconds;
  const cached = readLease(channelRoot, "channel-doctor", leaseFingerprint, now);
  let report;
  if (cached.status === "current") {
    const result = cached.lease.result;
    if (result.status !== "PASS" || result.identityFingerprint !== identity.fingerprint || result.report?.status !== "PASS")
      throw new Error("channel-doctor lease result is malformed; refusing cached result");
    report = {...structuredClone(result.report), generatedAt: now.toISOString(), lease: {status: "reused", expiresAt: cached.lease.expiresAt}};
    report.summary = summarize(report);
  } else {
    report = buildReport({root: channelRoot, ...options});
    if (report.status === "PASS") {
      const identityAfter = channelDoctorIdentity({root: channelRoot, jobDir: context.jobDir, job: context.job, probes: {probeDurationMs: () => { throw new Error("doctor lease identity uses bound input hashes"); }}});
      if (identityAfter.fingerprint !== identity.fingerprint || fingerprint({root: channelRoot, extra: fingerprintInput}).fingerprint !== leaseFingerprint)
        throw new Error("channel-doctor dependencies changed during checks; refusing to lease stale results");
      writeLease(channelRoot, "channel-doctor", leaseFingerprint, {status: "PASS", identityFingerprint: identity.fingerprint, report}, leaseTtl, now);
      report.lease = {status: "probed"};
    }
  }
  writeChannelDoctorReport(report, channelRoot);
  return report;
}

export function main(argv = process.argv.slice(2), root = process.cwd()) {
  const report = runChannelDoctor({argv, root});
  console.log(report.summary);
  return report.status === "PASS" ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(); }
  catch (error) { console.error(`CHANNEL DOCTOR FAIL: ${error.message}`); process.exitCode = 1; }
}
