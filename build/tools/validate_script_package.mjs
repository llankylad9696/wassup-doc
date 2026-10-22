#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {readJson} from "./lib/files.mjs";
import {safeResearchPath} from "./lib/channel_research.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {checkRetention} from "./lib/retention_check.mjs";
import {validateSpokenText} from "./lib/spoken_text.mjs";
import {validateScriptStructure} from "./lib/claims_schema.mjs";
import {assessClaimSources, findMojibake} from "./lib/claim_sources.mjs";
import {loadChannelStandards, evaluateScriptStandards, auditScriptSimilarity} from "./lib/channel_standards.mjs";
import {validateCurrentInputBinding} from "./lib/episode_intake.mjs";
import {anchorTokens, narrationAnchors, promiseBindsToTitle} from "./lib/director_structure.mjs";
import {parseSpokenScript, spokenScriptParagraphs} from "./lib/script_spoken_content.mjs";
import {jobStructureFile} from "./lib/job_store.mjs";
import {renameWithRetry} from "./lib/files.mjs";
import {loadNarrationTimingSource} from "./lib/narration_alignment.mjs";

const PLACEHOLDER_RE = /\[(?:PLACEHOLDER|Host to fill|insert)[^\]]*\]|\b(?:TBD|TODO)\b|<(?!\/?(?:a|b|br|code|div|em|hr|i|img|li|ol|p|pre|span|strong|sub|sup|u|ul)\b)(?!https?:\/\/)(?!mailto:)(?![^>\r\n]*@)[^>\r\n]{2,60}>/i;
const REQUIRED = ["script.md", "narration.txt", "beats.json", "sources.json", "pronunciations.json"];
const AUTHORING_MANIFEST = "authoring_manifest.json";
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const nonEmptyString = value => typeof value === "string" && value.trim().length > 0;
// Authoring (A04) precedes narration audio (A05) and its transcript (authored intake), so no post-audio file is an
// authoring input (W703; a fresh channel has no videos/EP###/build when A04 writes its package).
const BASE_AUTHORING_INPUTS = episode => [
  `scripts/${episode}/script.md`,
  "build/intelligence/channel_profile.json",
  `research/${episode}/evidence_queries.json`,
  `research/${episode}/evidence_research.json`,
];
const AUTHORING_OUTPUTS = episode => [
  `scripts/${episode}/narration.txt`,
  `scripts/${episode}/beats.json`,
  `scripts/${episode}/sources.json`,
  `scripts/${episode}/pronunciations.json`,
  `metadata/${episode}/youtube.md`,
];
const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function safeProfileResearchPath(root, value, label) {
  if (typeof value !== "string" || !value.trim()) return null;
  const normalized = value.trim().replaceAll("\\", "/");
  if (path.isAbsolute(normalized) || normalized.includes(":" ) || normalized.split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error(`channel_profile.${label} must be a safe path relative to the channel project`);
  }
  const base = path.resolve(root), file = path.resolve(base, normalized);
  if (file !== base && !file.startsWith(`${base}${path.sep}`)) throw new Error(`channel_profile.${label} escapes the channel project`);
  return normalized;
}

function structureDeclarationPath({root, episode, profile = null} = {}) {
  let source = "";
  const jobStructure=path.join(root,"scripts",episode,"structure.json");
  try {
    const binding=validateCurrentInputBinding(readJson(path.join(root,"build","intake","current_input_binding.json")));
    if(binding.episode===episode&&binding.structure?.path===`scripts/${episode}/structure.json`&&fs.existsSync(jobStructure)&&sha256File(jobStructure)===binding.structure.sha256)return `scripts/${episode}/structure.json`;
  } catch { /* Intake validation reports a missing or malformed canonical binding separately. */ }
  // W704: A04 writes its own declaration (kind A04-authored-structure, this episode); a hand-written legacy file without that
  // kind is never picked up implicitly.
  try {
    const authored = fs.existsSync(jobStructure) ? readJson(jobStructure) : null;
    if (authored?.kind === "A04-authored-structure" && String(authored.episode || "").toUpperCase() === episode) return `scripts/${episode}/structure.json`;
  } catch { /* an unreadable authored declaration is reported by the binding that reads it */ }
  const research = profile?.research || {};
  if (research.structureFile) source = safeProfileResearchPath(root, research.structureFile, "research.structureFile");
  if (!source) {
    const reservationFile = path.join(root, "production", "reservations", episode, "reservation.json");
    if (fs.existsSync(reservationFile)) {
      const reservation = readJson(reservationFile), jobId = String(reservation.jobId || "");
      if (jobId && !/[\\/:]/.test(jobId) && jobId !== "." && jobId !== "..") {
        const absolute = jobStructureFile(root, episode, jobId);
        if (absolute) source = path.relative(root, absolute).replaceAll("\\", "/");
      }
    }
  }
  if (!source) return null;
  const absolute = path.resolve(root, source);
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) throw new Error(`director structure declaration is missing: ${source}`);
  return source;
}

function exactAnchorBeat(beats, anchor, label) {
  const tokens = anchorTokens;
  const wanted = tokens(anchor);
  if (!wanted.length) throw new Error(`director structure ${label} anchor is empty`);
  const matches = [];
  for (const beat of beats) {
    const narration = tokens(beat?.narration);
    for (let index = 0; index + wanted.length <= narration.length; index++)
      if (wanted.every((token, offset) => narration[index + offset] === token)) matches.push({beat, index});
  }
  if (matches.length !== 1) throw new Error(`director structure ${label} anchor must bind to exactly one authored narration span; found ${matches.length}: ${anchor}`);
  return matches[0].beat;
}

export function bindDirectorStructure({root = process.cwd(), episode, beatsDoc, profile = null} = {}) {
  const beats = Array.isArray(beatsDoc?.beats) ? beatsDoc.beats : [];
  if (!beats.length) throw new Error("S06 beats.json requires beats[] before script section binding");
  const scriptText = String(fs.readFileSync(path.join(root, "scripts", episode, "script.md"), "utf8"));
  const parsedScript = parseSpokenScript(scriptText);
  if (beats.length !== parsedScript.paragraphs.length) throw new Error(`script section binding cannot map ${parsedScript.headings.length} headings across ${parsedScript.paragraphs.length} spoken paragraphs to ${beats.length} beats`);
  const unboundHeadings = parsedScript.headings.filter(row => row.paragraphIndex === null || !row.title);
  if (unboundHeadings.length) throw new Error(`script section headings must have a non-empty title and a following spoken paragraph (${unboundHeadings.length} unbound)`);
  const sectionTitles = new Map();
  for (const heading of parsedScript.headings) {
    if (sectionTitles.has(heading.paragraphIndex)) throw new Error(`script section headings map more than once to beat index ${heading.paragraphIndex}`);
    sectionTitles.set(heading.paragraphIndex, heading.title);
  }
  const authoredStarts = beats.flatMap((beat, index) => beat?.sectionStart === true || beat?.chapterStart === true || beat?.isSectionStart === true ? [index] : []);
  const derivedStarts = [...sectionTitles.keys()];
  if (authoredStarts.length && (authoredStarts.length !== derivedStarts.length || authoredStarts.some((index, position) => index !== derivedStarts[position]))) {
    throw new Error(`director structure section binding contradicts authored beats: ${parsedScript.headings.length} headings but ${authoredStarts.length} section starts, at different beat positions`);
  }
  for (const [index, beat] of beats.entries()) {
    const expectedTitle = sectionTitles.get(index) || "";
    const authoredTitle = typeof beat?.sectionTitle === "string" ? beat.sectionTitle.trim() : "";
    // A heading's decorative "One | " / "Part 2:" label is not part of the title (Video 1: author wrote "The wall and
    // the water" for "One | The wall and the water", 2026-09-27); the title itself must still match exactly.
    const bareTitle = value => String(value || "").replace(/^\s*(?:part\s+)?[\w-]+\s*[|:]\s*/i, "").trim().toLowerCase();
    if (authoredTitle && authoredTitle !== expectedTitle && bareTitle(authoredTitle) !== bareTitle(expectedTitle)) throw new Error(`director structure section binding contradicts authored beats: sectionTitle on beat ${beat?.id || index} does not match script heading ${JSON.stringify(expectedTitle)}`);
  }
  const boundBeats = beats.map((beat, index) => ({
    ...beat,
    sectionStart: sectionTitles.has(index),
    ...(sectionTitles.has(index) ? {sectionTitle: sectionTitles.get(index)} : {}),
  }));
  const boundBeatsDoc = {...beatsDoc, beats: boundBeats};
  const sectionBindingChanged = JSON.stringify(boundBeats) !== JSON.stringify(beats);
  const declarationPath = structureDeclarationPath({root, episode, profile});
  if (!declarationPath) return {beatsDoc: boundBeatsDoc, declarationPath: null, sha256: null, sectionBindingChanged};
  const file = path.join(root, declarationPath), declaration = readJson(file);
  const bound = bindStructureDeclaration({beatsDoc: boundBeatsDoc, beats, declaration, declarationPath, declarationSha256: sha256File(file)});
  return {...bound, declarationPath, sha256: sha256File(file), sectionBindingChanged};
}

// Binds a director structure declaration (hook phrases, payoff anchor, re-hooks, open loops) to authored beats: every anchor
// must match exactly one narration span. Pure, so the A04 writers' room scores a draft against the same binding the package
// gate uses (W704).
export function bindStructureDeclaration({beatsDoc, beats, declaration, declarationPath = null, declarationSha256 = null} = {}) {
  const boundBeatsDoc = beatsDoc;
  if (!declaration?.hook || !declaration?.firstMechanismPayoff?.anchor || !Array.isArray(declaration.rehooks) || !Array.isArray(declaration.openLoops)) throw new Error(`director structure declaration has an invalid shape: ${declarationPath || "in-memory declaration"}`);
  const anchors = Object.fromEntries(narrationAnchors(declaration).map(([label, anchor]) => [label, exactAnchorBeat(beats, anchor, label)]));
  const contradictionBeat = anchors["hook physical contradiction"];
  const stakeBeat = anchors["hook stake"];
  if (contradictionBeat.id !== stakeBeat.id) throw new Error("director structure hook contradiction and stake bind to different authored beats");
  const hookBeat = contradictionBeat;
  const promiseToTitle = promiseBindsToTitle(declaration);
  if (promiseToTitle && !anchorTokens(declaration.hook.promisePhrase).length) throw new Error("director structure title-bound hook promise phrase is empty");
  const promiseBeat = promiseToTitle ? {id: null} : anchors["hook promise"];
  const payoff = anchors["first mechanism payoff"];
  const rehooks = declaration.rehooks.map((row, index) => ({anchor: row.anchor, beatId: anchors[`re-hook ${index + 1}`].id}));
  const openLoops = declaration.openLoops.map((row, index) => ({
    open: row.open,
    payoff: row.payoff,
    openBeatId: anchors[`open loop ${index + 1} opening`].id,
    payoffBeatId: anchors[`open loop ${index + 1} payoff`].id,
  }));
  const priorStandards = beatsDoc.channelStandards || beatsDoc.standards || {}, priorHook = priorStandards.hook || beatsDoc.hook || {};
  const sameAnchor = (a, b) => JSON.stringify(anchorTokens(a)) === JSON.stringify(anchorTokens(b));
  if (priorHook.physicalContradictionPhrase && !sameAnchor(priorHook.physicalContradictionPhrase, declaration.hook.physicalContradictionPhrase)) throw new Error("authored hook contradiction contradicts director structure declaration");
  if (priorHook.stakePhrase && !sameAnchor(priorHook.stakePhrase, declaration.hook.stakePhrase)) throw new Error("authored hook stake contradicts director structure declaration");
  if (priorHook.promisePhrase && !sameAnchor(priorHook.promisePhrase, declaration.hook.promisePhrase)) throw new Error("authored hook promise contradicts director structure declaration");
  if (priorHook.beatId && priorHook.beatId !== hookBeat.id) throw new Error("authored hook beat contradicts director structure declaration");
  if (priorStandards.promisePhrase && !sameAnchor(priorStandards.promisePhrase, declaration.hook.promisePhrase)) throw new Error("authored promisePhrase contradicts director structure declaration");
  if (priorStandards.promiseBeatId && !promiseToTitle && priorStandards.promiseBeatId !== promiseBeat.id) throw new Error("authored promise beat contradicts director structure declaration");
  if (priorStandards.firstMechanismPayoffAnchor && !sameAnchor(priorStandards.firstMechanismPayoffAnchor, declaration.firstMechanismPayoff.anchor)) throw new Error("authored first mechanism payoff anchor contradicts director structure declaration");
  if (priorStandards.firstMechanismPayoffBeatId && priorStandards.firstMechanismPayoffBeatId !== payoff.id) throw new Error("authored first mechanism payoff contradicts director structure declaration");
  const priorRehooks = priorStandards.rehooks;
  if (Array.isArray(priorRehooks) && priorRehooks.length && (priorRehooks.length !== rehooks.length || priorRehooks.some((row, index) => row.beatId !== rehooks[index].beatId || (row.anchor && !sameAnchor(row.anchor, rehooks[index].anchor))))) throw new Error("authored re-hook anchors contradict director structure declaration");
  const priorLoops = priorStandards.openLoops;
  if (Array.isArray(priorLoops) && priorLoops.length && (priorLoops.length !== openLoops.length || priorLoops.some((row, index) =>
    (row.openBeatId || row.openedAtBeatId) !== openLoops[index].openBeatId
    || (row.payoffBeatId || row.closedAtBeatId) !== openLoops[index].payoffBeatId
    || (row.open && !sameAnchor(row.open, openLoops[index].open))
    || (row.payoff && !sameAnchor(row.payoff, openLoops[index].payoff))))) throw new Error("authored open-loop anchors contradict director structure declaration");
  const anchorBeatIds = [hookBeat.id, ...(promiseToTitle ? [] : [promiseBeat.id]), payoff.id, ...rehooks.map(row => row.beatId), ...openLoops.flatMap(row => [row.openBeatId, row.payoffBeatId])];
  if (anchorBeatIds.some(id => !id)) throw new Error("director structure could not bind all anchors to authored beat IDs");
  const channelStandards = {
    ...(beatsDoc.channelStandards || beatsDoc.standards || {}),
    hook: {
      ...(beatsDoc.channelStandards?.hook || beatsDoc.standards?.hook || {}),
      physicalContradictionPhrase: declaration.hook.physicalContradictionPhrase,
      stakePhrase: declaration.hook.stakePhrase,
      promisePhrase: declaration.hook.promisePhrase,
      beatId: hookBeat.id,
    },
    promisePhrase: declaration.hook.promisePhrase,
    promiseBeatId: promiseBeat.id,
    ...(promiseToTitle ? {promiseBindsTo: "title"} : {}),
    firstMechanismPayoffAnchor: declaration.firstMechanismPayoff.anchor,
    firstMechanismPayoffBeatId: payoff.id,
    rehooks,
    openLoops,
  };
  const result = {...boundBeatsDoc, channelStandards, directorStructure: {path: declarationPath, sha256: declarationSha256, anchorBindings: {hook: hookBeat.id, promise: promiseBeat.id, firstMechanismPayoff: payoff.id, rehooks: rehooks.length, openLoops: openLoops.length}}};
  const declared = new Set(anchorBeatIds);
  for (const beat of beats) if ((beat.rehook === true) && !declared.has(beat.id)) throw new Error(`authored beat ${beat.id} declares an undeclared re-hook`);
  return {beatsDoc: result, anchorBindings: {hook: hookBeat.id, promise: promiseBeat.id, firstMechanismPayoff: payoff.id, rehooks: rehooks.length, openLoops: openLoops.length}};
}

export function scriptAuthoringPaths({root = process.cwd(), episode} = {}) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(normalizedEpisode)) throw new Error("episode must match EP###");
  const profilePath = path.join(root, "build", "intelligence", "channel_profile.json");
  let profile = {};
  if (fs.existsSync(profilePath)) profile = readJson(profilePath);
  const research = profile?.research || {};
  if (Boolean(research.claimsFile) !== Boolean(research.sourcesFile)) throw new Error("channel_profile.research must declare claimsFile and sourcesFile together");
  const inputs = [...BASE_AUTHORING_INPUTS(normalizedEpisode)];
  for (const key of ["claimsFile", "sourcesFile"]) {
    const relative = safeResearchPath(root, research[key], normalizedEpisode, `research.${key}`);
    if (relative) inputs.push(relative);
  }
  const standardsFile = safeProfileResearchPath(root, profile?.channel_standards_file || profile?.channelStandardsFile, "channel_standards_file");
  if (standardsFile) inputs.push(standardsFile);
  const structureFile = structureDeclarationPath({root, episode: normalizedEpisode, profile});
  if (structureFile) inputs.push(structureFile);
  const legacyInputs = ["script.md","narration.txt","beats.json","sources.json","pronunciations.json","authoring_manifest.json","standards_preflight.json"].map(name=>`scripts/${normalizedEpisode}/${name}`);
  return {episode: normalizedEpisode, inputs: [...new Set(inputs)].sort(), legacyInputs, outputs: AUTHORING_OUTPUTS(normalizedEpisode)};
}

export function scriptAuthoringIdentityStatus({root = process.cwd(), episode, legacyOnly = false} = {}) {
  const paths = scriptAuthoringPaths({root, episode}), manifestRelative = `scripts/${paths.episode}/${AUTHORING_MANIFEST}`,
    manifestFile = path.join(root, manifestRelative), errors = [];
  let manifest = null;
  try { manifest = readJson(manifestFile); } catch {}
  if (!manifest) return {current: false, errors: [`missing or unreadable scripts/${paths.episode}/${AUTHORING_MANIFEST}`], paths};
  if (manifest.schemaVersion !== 1 || manifest.episode !== paths.episode) errors.push("authoring manifest schemaVersion or episode mismatch");
  if (legacyOnly) {
    const preflightRelative=`scripts/${paths.episode}/standards_preflight.json`,preflightFile=path.join(root,preflightRelative);
    let preflight=null;try{preflight=readJson(preflightFile);}catch{}
    if(preflight?.status!=="PASS")errors.push("retained S06 standards preflight is missing or not PASS");
    for (const relative of paths.legacyInputs.filter(value=>!value.endsWith("/authoring_manifest.json"))) {
      const file=path.join(root,relative),digest=fs.existsSync(file)&&fs.statSync(file).isFile()?sha256File(file):null;
      if(!digest){errors.push(`retained S06 input missing: ${relative}`);continue;}
      const manifestHash=manifest.inputs?.[relative],preflightHash=preflight?.inputHashes?.[relative];
      // Older retained S06 manifests hash the script prose but not every projection.
      // P00 binds the complete retained byte set; honor any legacy hash that exists and
      // the standards preflight hashes for the inputs it actually declared.
      for(const [source,expected] of [["authoring manifest",manifestHash],["standards preflight",preflightHash]])
        if(expected&&expected!==digest)errors.push(`retained S06 input hash mismatch (${source}): ${relative}`);
      if(relative.endsWith("/script.md")&&!manifestHash)errors.push("retained S06 authoring manifest does not bind the script prose");
    }
    return {current:errors.length===0,errors,paths,manifest,legacyInputs:paths.legacyInputs};
  }
  const hashes = relatives => Object.fromEntries(relatives.map(relative => {
    const file = path.join(root, relative);
    return [relative, fs.existsSync(file) && fs.statSync(file).isFile() ? sha256File(file) : null];
  }));
  const actualInputs = hashes(paths.inputs), actualOutputs = hashes(paths.outputs);
  for (const [relative, digest] of Object.entries(actualInputs)) {
    if (!digest) errors.push(`authoring input missing: ${relative}`);
    else if (manifest.inputs?.[relative] !== digest) errors.push(`authoring input changed: ${relative}`);
  }
  for (const [relative, digest] of Object.entries(actualOutputs)) {
    if (!digest) errors.push(`authored output missing: ${relative}`);
    else if (manifest.outputs?.[relative] !== digest) errors.push(`authored output changed: ${relative}`);
  }
  if (Object.keys(manifest.inputs || {}).some(relative => !Object.hasOwn(actualInputs, relative))) errors.push("authoring manifest input set is stale");
  if (Object.keys(manifest.outputs || {}).some(relative => !Object.hasOwn(actualOutputs, relative))) errors.push("authoring manifest output set is stale");
  return {current: errors.length === 0, errors, paths, manifest};
}

export function writeScriptAuthoringManifest({root = process.cwd(), episode} = {}) {
  const paths = scriptAuthoringPaths({root, episode});
  const profileFile = path.join(root, "build", "intelligence", "channel_profile.json"), profile = fs.existsSync(profileFile) ? readJson(profileFile) : {};
  const beatsFile = path.join(root, "scripts", paths.episode, "beats.json"), beats = readJson(beatsFile), binding = bindDirectorStructure({root, episode: paths.episode, beatsDoc: beats, profile});
  if (binding.sectionBindingChanged || binding.declarationPath) fs.writeFileSync(beatsFile, `${JSON.stringify(binding.beatsDoc, null, 2)}\n`);
  const hashFiles = relatives => Object.fromEntries(relatives.map(relative => {
    const file = path.join(root, relative);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`cannot bind missing S06 authoring file ${relative}`);
    return [relative, sha256File(file)];
  }));
  const manifest = {
    schemaVersion: 1,
    kind: "s06-script-authoring-identity",
    episode: paths.episode,
    inputs: hashFiles(paths.inputs),
    outputs: hashFiles(paths.outputs),
    boundAt: new Date().toISOString(),
  };
  const output = path.join(root, "scripts", paths.episode, AUTHORING_MANIFEST), temporary = `${output}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(output), {recursive: true});
  fs.writeFileSync(temporary, `${JSON.stringify(manifest, null, 2)}\n`, {flag: "wx"});
  renameWithRetry(temporary, output, {removeSourceOnFailure: true});
  return manifest;
}

function inferredSpokenTextConfig(root) {
  const config = {};
  for (const file of [path.join(root, "build", "intelligence", "channel_profile.json"), path.join(root, "build", "config", "narration_profile.json")]) {
    try {
      const profile = readJson(file);
      config.locale ||= profile.locale || profile.audience?.locale || profile.audience?.language || profile.language;
      config.abbreviations ||= profile.spokenTextAbbreviations || profile.spokenText?.abbreviations;
    } catch {}
  }
  return config;
}

function appendSpokenFindings(errors, text, {file, locale, abbreviations, section = "spoken text", fileLine = 1, lineOffset = 0} = {}) {
  for (const finding of validateSpokenText(text, {locale, abbreviations})) {
    const sourceLine = fileLine + finding.line - 1;
    const localLine = lineOffset ? ` (text line ${finding.line})` : "";
    errors.push(`${file}:${sourceLine}${localLine} [${finding.type}] ${section}: ${finding.message}; suggestion: ${finding.suggestion}`);
  }
}

function appendMojibakeFindings(errors, text, file) {
  for (const {index, sample} of findMojibake(text)) errors.push(`text encoding damaged in ${file} at ${index}: ${sample}`);
}

function isNonSpokenScriptLine(line) {
  return /^\s*(?:(?:[-*]\s*)?)(?:visual(?:\s+intent)?|on[ -]?screen)\s*:/i.test(line);
}

const normalizeSpoken = value => String(value || "").replace(/\s+/g, " ").trim();

function beatNarrationLine(beatsText, beatId) {
  if (!nonEmptyString(beatId)) return 1;
  const encodedId = JSON.stringify(beatId);
  const idPattern = new RegExp(`"id"\\s*:\\s*${encodedId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  const idMatch = idPattern.exec(beatsText);
  const start = idMatch ? idMatch.index : 0;
  const narrationIndex = beatsText.indexOf('"narration"', start);
  return narrationIndex < 0 ? beatsText.slice(0, start).split(/\r?\n/).length : beatsText.slice(0, narrationIndex).split(/\r?\n/).length;
}

/** Pure contract check shared by script-loop fixtures and the stage entrypoint. */
export function preflightNarrationTiming({root, episodeId}) {
  try { return {transcript: loadNarrationTimingSource({root, episodeId}), timingFallback: null}; }
  catch (error) {
    if (error?.code !== "NARRATION_ALIGNMENT_MISSING" && error?.code !== "NARRATION_ALIGNMENT_STALE") throw error;
    return {transcript: null, timingFallback: error.code};
  }
}

export function validateScriptPackage({root = process.cwd(), episode, locale, abbreviations} = {}) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(normalizedEpisode)) return {ok: false, errors: ["episode must match EP###"]};
  const dir = path.join(root, "scripts", normalizedEpisode);
  const errors = [];
  for (const name of REQUIRED) if (!fs.existsSync(path.join(dir, name))) errors.push(`missing scripts/${normalizedEpisode}/${name}`);
  if (!fs.existsSync(path.join(root, "metadata", normalizedEpisode, "youtube.md"))) errors.push(`missing metadata/${normalizedEpisode}/youtube.md`);
  if (errors.length) return {ok: false, errors};
  for (const name of REQUIRED) if (PLACEHOLDER_RE.test(fs.readFileSync(path.join(dir, name), "utf8"))) errors.push(`${name} contains unresolved placeholder text`);
  const spokenConfig = inferredSpokenTextConfig(root);
  const resolvedLocale = locale || spokenConfig.locale || "en-US";
  const resolvedAbbreviations = abbreviations || spokenConfig.abbreviations;
  const scriptText = fs.readFileSync(path.join(dir, "script.md"), "utf8");
  const narrationText = fs.readFileSync(path.join(dir, "narration.txt"), "utf8");
  const beatsText = fs.readFileSync(path.join(dir, "beats.json"), "utf8");
  appendMojibakeFindings(errors, narrationText, "narration.txt");
  appendMojibakeFindings(errors, scriptText, "script.md");
  appendSpokenFindings(errors, narrationText, {file: "narration.txt", locale: resolvedLocale, abbreviations: resolvedAbbreviations, section: "spoken narration"});
  for (const [index, line] of scriptText.split(/\r?\n/).entries()) {
    if (!line.trim() || isNonSpokenScriptLine(line)) continue;
    appendSpokenFindings(errors, line, {file: "script.md", fileLine: index + 1, locale: resolvedLocale, abbreviations: resolvedAbbreviations, section: "spoken script"});
  }
  let beats, sources, pronunciations;
  try {
    beats = readJson(path.join(dir, "beats.json"));
    sources = readJson(path.join(dir, "sources.json"));
    pronunciations = readJson(path.join(dir, "pronunciations.json"));
  } catch (error) {
    errors.push(`script package JSON is unreadable: ${error.message}`);
    return {ok: false, errors};
  }
  for (const beat of Array.isArray(beats?.beats) ? beats.beats : []) appendMojibakeFindings(errors, beat?.narration, `beats.json beat ${beat?.id || "?"}.narration`);
  for (const claim of Array.isArray(sources?.claims) ? sources.claims : []) appendMojibakeFindings(errors, claim?.claim, `sources.json claim ${claim?.id || claim?.claimId || "?"}.claim`);
  for (const source of Array.isArray(sources?.sources) ? sources.sources : []) appendMojibakeFindings(errors, source?.title, `sources.json source ${source?.id || "?"}.title`);
  const shapeErrors = [];
  if (!isRecord(beats)) shapeErrors.push("beats.json must be an object");
  else if (!Array.isArray(beats.beats) || !beats.beats.length) shapeErrors.push("beats.json requires beats[]");
  if (!isRecord(sources)) shapeErrors.push("sources.json must be an object");
  else {
    if (!Array.isArray(sources.sources) || !sources.sources.length) shapeErrors.push("sources.json requires sources[]");
    if (!Array.isArray(sources.claimBindings)) shapeErrors.push("sources.json requires claimBindings[]");
    if (!Array.isArray(sources.unmatchedFactualSentences)) shapeErrors.push("sources.json requires unmatchedFactualSentences[] (may be empty)");
  }
  if (!isRecord(pronunciations)) shapeErrors.push("pronunciations.json must be an object");
  else if (!Array.isArray(pronunciations.entries)) shapeErrors.push("pronunciations.json requires entries[] (may be empty)");
  if (isRecord(beats) && Array.isArray(beats.beats)) {
    beats.beats.forEach((beat, index) => {
      const at = `beats.json beats[${index}]`;
      if (!isRecord(beat)) { shapeErrors.push(`${at} must be an object`); return; }
      if (!nonEmptyString(beat.id)) {
        shapeErrors.push(`${at} requires a non-empty string "id"${Object.hasOwn(beat, "beatId") ? `; found "beatId" (use "id")` : ""}`);
        return;
      }
      for (const key of ["narration", "visualIntent"]) if (!nonEmptyString(beat[key])) shapeErrors.push(`${at} requires non-empty string ${key}`);
      if (!Number.isFinite(beat.approxDurationSec) || beat.approxDurationSec <= 0) shapeErrors.push(`${at} requires positive numeric approxDurationSec`);
      if (!Array.isArray(beat.visualAnchors) || beat.visualAnchors.length < 2) shapeErrors.push(`${at} requires visualAnchors[] with at least two entries`);
      if (!Array.isArray(beat.queryFamilies) || beat.queryFamilies.length < 2) shapeErrors.push(`${at} requires queryFamilies[] with at least two entries`);
      if (!isRecord(beat.anchors)) shapeErrors.push(`${at} requires a typed anchors object`);
      if (!Array.isArray(beat.sourceIds)) shapeErrors.push(`${at} requires sourceIds[]`);
      if (!Array.isArray(beat.claimIds)) shapeErrors.push(`${at} requires claimIds[] (may be empty)`);
      if (typeof beat.sectionStart !== "boolean") shapeErrors.push(`${at} requires boolean sectionStart`);
      if (beat.sectionTitle !== undefined && !nonEmptyString(beat.sectionTitle)) shapeErrors.push(`${at} sectionTitle must be a non-empty string when present`);
      if (beat.sectionStart === true && !nonEmptyString(beat.sectionTitle)) shapeErrors.push(`${at} requires sectionTitle when sectionStart is true`);
    });
  }
  if (shapeErrors.length) return {
    ok: false,
    errors: [...errors, ...shapeErrors],
    classification: "invalid-script-package",
    episode: normalizedEpisode,
    beats: Array.isArray(beats?.beats) ? beats.beats.length : 0,
    sources: Array.isArray(sources?.sources) ? sources.sources.length : 0,
  };
  const beatsList = Array.isArray(beats.beats) ? beats.beats : [];
  const sourcesList = Array.isArray(sources.sources) ? sources.sources : [];
  const expectedParagraphs = spokenScriptParagraphs(scriptText), actualParagraphs = narrationText.split(/\r?\n\s*\r?\n/).map(normalizeSpoken).filter(Boolean);
  if (JSON.stringify(actualParagraphs) !== JSON.stringify(expectedParagraphs.map(normalizeSpoken))) errors.push("narration.txt must contain the spoken script paragraphs in order, without headings or VISUAL/VISUAL INTENT/ON-SCREEN lines");
  if (beatsList.length !== expectedParagraphs.length || beatsList.some((beat, index) => normalizeSpoken(beat?.narration) !== normalizeSpoken(expectedParagraphs[index]))) errors.push("beats.json narration must preserve each spoken script paragraph exactly once and in order; visual intent and headings are non-spoken");
  errors.push(...validateScriptStructure(beatsList, sourcesList));
  const sourceIds = new Set(sourcesList.map(source => source.id));
  const authoringIdentity = scriptAuthoringIdentityStatus({root, episode: normalizedEpisode});
  errors.push(...authoringIdentity.errors.map(message => `script-authoring-identity: ${message}`));
  if (!Array.isArray(sources.unmatchedFactualSentences)) errors.push("sources.json requires unmatchedFactualSentences[] to account for uncited factual narration (may be empty)");
  const queryIds = new Set();
  const queryById = new Map();
  try {
    const queryPlan = readJson(path.join(root, "research", normalizedEpisode, "evidence_queries.json"));
    for (const query of queryPlan.items || []) if (query?.id) { queryIds.add(String(query.id)); queryById.set(String(query.id), query); }
  } catch { /* the missing/invalid research input is also caught by the bound identity */ }
  let unresolvedResearchQueries = [];
  try {
    const research = readJson(path.join(root, "research", normalizedEpisode, "evidence_research.json"));
    unresolvedResearchQueries = (research.results || []).filter(row => row?.status !== "verified").map(row => ({
      queryId: String(row?.queryId || row?.item?.id || ""),
      status: String(row?.status || "unresolved"),
      reason: String(row?.reason || ""),
    })).filter(row => row.queryId);
  } catch { /* authoring identity reports missing/stale research inputs separately */ }
  // W703 (DECISIONS 2026-10-21 "Unanswered research questions"): a research question no beat relies on is a recorded gap,
  // not uncited narration. Authored packages list it in unresolvedEvidenceQueries (visible, never an error); every factual
  // beat must still cite verified claims (validateScriptStructure / claim bindings), and unmatchedFactualSentences rows
  // (uncited factual narration) still fail.
  if (sources.unresolvedEvidenceQueries !== undefined && !Array.isArray(sources.unresolvedEvidenceQueries)) errors.push("sources.json unresolvedEvidenceQueries must be an array");
  const recordedGapIds = new Set((Array.isArray(sources.unresolvedEvidenceQueries) ? sources.unresolvedEvidenceQueries : []).map(row => String(row?.queryId || "")).filter(Boolean));
  for (const row of Array.isArray(sources.unresolvedEvidenceQueries) ? sources.unresolvedEvidenceQueries : []) {
    if (!row?.queryId || !queryIds.has(String(row.queryId))) errors.push(`recorded research gap ${row?.queryId || "?"} is absent from the current evidence query plan`);
    else if (!unresolvedResearchQueries.some(unresolved => unresolved.queryId === String(row.queryId))) errors.push(`recorded research gap ${row.queryId} is not unresolved in evidence_research.json`);
  }
  const unmatchedQueryIds = new Set((Array.isArray(sources.unmatchedFactualSentences) ? sources.unmatchedFactualSentences : []).map(row => String(row?.queryId || "")).filter(Boolean));
  for (const row of unresolvedResearchQueries) {
    if (!queryIds.has(row.queryId)) errors.push(`unresolved evidence query ${row.queryId} is absent from the current evidence query plan`);
    if (!unmatchedQueryIds.has(row.queryId) && !recordedGapIds.has(row.queryId)) errors.push(`unresolved evidence query ${row.queryId} (${row.status}) must remain in sources.json unmatchedFactualSentences${row.reason ? `: ${row.reason}` : ""}`);
  }
  if (Array.isArray(sources.unmatchedFactualSentences)) {
    for (const row of sources.unmatchedFactualSentences) {
      const query = row?.queryId ? ` (evidence query ${row.queryId})` : "";
      errors.push(`unmatched factual sentence in ${row?.beatId || "unknown beat"}${query}: ${String(row?.text || "").trim() || "text missing"}`);
      if (!row?.queryId || !queryIds.has(String(row.queryId))) errors.push(`unmatched factual sentence in ${row?.beatId || "unknown beat"} has no resolving evidence query`);
      else if (typeof queryById.get(String(row.queryId))?.query !== "string" || !queryById.get(String(row.queryId)).query.trim()) errors.push(`unmatched factual sentence references an empty evidence query ${row.queryId}`);
    }
  }
  if (sources.claimBindings === undefined) errors.push("sources.json requires claimBindings[] (may contain empty claimIds for a non-factual beat)");
  if (sources.claimBindings !== undefined) {
    if (!Array.isArray(sources.claimBindings)) errors.push("sources.json claimBindings must be an array");
    else {
      const claimRows = new Map((Array.isArray(sources.claims) ? sources.claims : []).map(row => [String(row?.id || ""), row]));
      const beatRows = new Map(beatsList.map(beat => [String(beat?.id || ""), beat]));
      const seenBindings = new Set();
      for (const row of sources.claimBindings) {
        const beatId = String(row?.beatId || ""), beat = beatRows.get(beatId), bindingKey = `${beatId}\u0000${JSON.stringify(row?.claimIds || [])}`;
        if (!beat) errors.push(`sources.json claimBindings references unknown beat ${beatId || "?"}`);
        if (seenBindings.has(bindingKey)) errors.push(`sources.json duplicates claim binding for ${beatId || "?"}`);
        seenBindings.add(bindingKey);
        if (!Array.isArray(row?.claimIds) || !Array.isArray(row?.sourceIds)) errors.push(`sources.json claim binding for ${beatId || "?"} requires claimIds[] and sourceIds[]`);
        for (const claimId of row?.claimIds || []) {
          const claim = claimRows.get(String(claimId));
          if (!claim) errors.push(`sources.json claim binding for ${beatId || "?"} cites unknown claim ${claimId}`);
          else {
            if (claim.status !== "verified") errors.push(`claim ${claimId} is not status=verified`);
            for (const sourceId of claim.sourceIds || []) if (!sourceIds.has(sourceId)) errors.push(`claim ${claimId} cites unknown source ${sourceId}`);
            for (const sourceId of claim.sourceIds || []) if (!(row.sourceIds || []).includes(sourceId)) errors.push(`claim binding for ${beatId || "?"} omits source ${sourceId} required by claim ${claimId}`);
          }
        }
        for (const sourceId of row?.sourceIds || []) if (!sourceIds.has(sourceId)) errors.push(`claim binding for ${beatId || "?"} cites unknown source ${sourceId}`);
        if (beat && Array.isArray(beat.claimIds) && JSON.stringify([...beat.claimIds].sort()) !== JSON.stringify([...(row.claimIds || [])].map(String).sort())) errors.push(`beat ${beatId} claimIds do not match sources.json claimBindings`);
      }
      for (const beat of beatsList) if (!seenBindings.has(`${beat.id}\u0000${JSON.stringify(beat.claimIds || [])}`)) errors.push(`sources.json has no claim binding for beat ${beat.id}`);
    }
  }
  for (const {claimId, rule, detail} of assessClaimSources({claims: sources.claims, sources, beats: beatsList}).violations) {
    errors.push(`claim ${claimId} ${rule}: ${detail}`);
  }
  const beatIds = new Set(), seenSourceIds = new Set();
  for (const beat of beatsList) {
    if (!beat.id || beatIds.has(beat.id)) errors.push(`invalid/duplicate beat id ${beat.id}`);
    beatIds.add(beat.id);
    if (String(beat.narration || "").length < 10) errors.push(`${beat.id}: narration too thin`);
    appendSpokenFindings(errors, String(beat.narration || ""), {file: "beats.json", fileLine: beatNarrationLine(beatsText, beat.id), lineOffset: 1, locale: resolvedLocale, abbreviations: resolvedAbbreviations, section: `${beat.id}.narration`});
    if (!Number.isFinite(beat.approxDurationSec) || beat.approxDurationSec <= 0) errors.push(`${beat.id}: invalid approxDurationSec`);
    if (!Array.isArray(beat.visualAnchors) || beat.visualAnchors.length < 2) errors.push(`${beat.id}: at least two concrete visualAnchors required`);
    if (!Array.isArray(beat.queryFamilies) || beat.queryFamilies.length < 2) errors.push(`${beat.id}: at least two queryFamilies required`);
    if (!beat.visualIntent || typeof beat.visualIntent !== "string") errors.push(`${beat.id}: visualIntent missing`);
    if (!beat.anchors || typeof beat.anchors !== "object" || Array.isArray(beat.anchors) || !Object.values(beat.anchors).every(Array.isArray)) errors.push(`${beat.id}: typed anchors object missing or malformed`);
    if (!Array.isArray(beat.sourceIds) || !beat.sourceIds.length) errors.push(`${beat.id}: sourceIds missing`);
    for (const id of beat.sourceIds || []) if (!sourceIds.has(id)) errors.push(`${beat.id}: unknown source ${id}`);
  }
  // A reflective beat with no concrete who/where/when keeps honestly empty anchors (EP001 b07-p3 "ninety-six is a floor, not a
  // ceiling"): P01 inherits each kind from the nearest anchored beat, same chapter first. A whole chapter without one cannot.
  const anchoredChapters = new Set(beatsList.filter(beat => beat.anchors && typeof beat.anchors === "object" && Object.values(beat.anchors).some(value => Array.isArray(value) && value.length)).map(beat => beat.chapterBeatId || beat.id));
  for (const chapter of new Set(beatsList.map(beat => beat.chapterBeatId || beat.id))) if (!anchoredChapters.has(chapter)) errors.push(`${chapter}: no beat in the chapter has a typed anchor to inherit`);
  for (const source of sourcesList) {
    if (!source.id || !source.url || !source.title || !source.accessedAt) errors.push(`source ${source.id || "?"}: requires id,url,title,accessedAt`);
    if (!/^https?:\/\//i.test(source.url || "")) errors.push(`source ${source.id}: invalid URL`);
    if (source.id) {
      if (seenSourceIds.has(source.id)) errors.push(`source ${source.id}: duplicate source id`);
      seenSourceIds.add(source.id);
    }
  }
  if (!Array.isArray(pronunciations.entries)) errors.push("pronunciations.json requires entries[] (may be empty)");
  let standardsAudit = null;
  try {
    const profileFile = path.join(root, "build", "intelligence", "channel_profile.json");
    const profile = fs.existsSync(profileFile) ? readJson(profileFile) : {};
    const declaration = bindDirectorStructure({root, episode: normalizedEpisode, beatsDoc: beats, profile});
    if (declaration.sectionBindingChanged) errors.push("beats.json script section binding is stale; rerun S06 authoring bind");
    beats = declaration.beatsDoc;
    if (declaration.declarationPath) {
      if (declaration.declarationPath !== beats.directorStructure?.path || declaration.sha256 !== beats.directorStructure?.sha256 || JSON.stringify(declaration.anchorBindings) !== JSON.stringify(beats.directorStructure?.anchorBindings)) errors.push("beats.json director structure binding is stale or contradicts the current declaration; rerun S06 authoring");
    } else if (beats.directorStructure) errors.push("beats.json declares director structure but no current declaration is configured");
    const standards = loadChannelStandards(root, profile, {required: Boolean(profile.channel_id)});
    if (standards) {
      const title = (scriptText.match(/^\s*(?:video\s+)?title\s*:\s*(.+)$/im) || scriptText.match(/^#\s+(.+)$/m) || [])[1]?.trim() || "";
      // The S05 transcript times re-hook anchors where they are actually spoken (beat starts overstated gaps).
      // Authoring (A04) precedes narration audio, so before A05 there is no alignment yet: the evaluator then times anchors
      // from beat estimates, exactly as the A04 draft loop does (W703). A re-authored episode keeps the previous run's
      // alignment, which every engine release marks stale (EP001 re-author 2026-10-22); A05/P00 rebuild it, so stale also falls
      // back, recorded below. A schema-invalid or audio-mismatched alignment still fails.
      const {transcript, timingFallback} = preflightNarrationTiming({root, episodeId: normalizedEpisode});
      const checked = evaluateScriptStandards({standards, scriptText, narrationText, beatsDoc: beats, sourcesDoc: sources, title, deferMeasuredWpm: true, deferPackaging:true, transcript});
      const inputFiles=["script.md","narration.txt","beats.json","sources.json"].map(name=>[`scripts/${normalizedEpisode}/${name}`,path.join(dir,name)]);
      const inputHashes=Object.fromEntries(inputFiles.map(([relative,file])=>[relative,crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")]));
      inputHashes[standards.__file]=standards.__sha256;
      standardsAudit = {schemaVersion: 1, kind:"channel-standards-script-preflight", episode: normalizedEpisode, channel: standards.channel.slug, standards:{file:standards.__file,version:standards.version,sha256:standards.__sha256},status: checked.ok ? "PASS" : "FAIL", inputHashes, observed: checked.observed, metrics: checked.metrics, warnings: checked.warnings, findings: checked.errors.map(message => ({type: "hard-fail", code: "CHANNEL_STANDARDS_HARD", message}))};
      errors.push(...checked.errors.map(message => "channel-standards-hard-fail: " + message));
      const similarity = auditScriptSimilarity({root, episode: normalizedEpisode, scriptText, structureFingerprint: checked.structureFingerprint, standards});
      standardsAudit.similarity = similarity.comparisons;
      standardsAudit.findings.push(...similarity.errors.map(message => ({type: "hard-fail", code: "CHANNEL_SCRIPT_SIMILARITY", message})));
      errors.push(...similarity.errors.map(message => "channel-script-similarity-fail: " + message));
      standardsAudit.warnings.push(...checked.warnings);
      if (timingFallback) standardsAudit.warnings.push(`re-hook timing from beat estimates: ${timingFallback}`);
    }
  } catch (error) {
    standardsAudit = {schemaVersion: 1, episode: normalizedEpisode, status: "FAIL", findings: [{type: "hard-fail", code: "CHANNEL_STANDARDS_UNAVAILABLE", message: error.message}]};
    errors.push("channel-standards-unavailable: " + error.message);
  }
  if(standardsAudit){
    const output=path.join(dir,"standards_preflight.json"),temporary=`${output}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try{fs.writeFileSync(temporary,`${JSON.stringify(standardsAudit,null,2)}\n`,{flag:"wx"});renameWithRetry(temporary,output,{removeSourceOnFailure:true});}
    catch(error){errors.push(`could not persist channel standards preflight: ${error.message}`);}
  }
  let retention;
  try { retention = checkRetention({ text: fs.readFileSync(path.join(dir, "script.md"), "utf8"), chapters: beatsList.filter(beat => beat.chapterStart || beat.sectionStart), root }); }
  catch (error) { retention = { schemaVersion: 1, status: "advisory-unavailable", advisoryOnly: true, error: error.message }; }
  const retentionFile = path.join(dir, "retention_advisory.json");
  try { fs.writeFileSync(retentionFile, `${JSON.stringify({ ...retention, episode: normalizedEpisode, generatedAt: new Date().toISOString() }, null, 2)}\n`); }
  catch (error) { retention = { ...retention, status: "advisory-unavailable", advisoryOnly: true, error: `could not persist advisory report: ${error.message}` }; }
  const unresolvedEvidence = unresolvedResearchQueries.length > 0 || (Array.isArray(sources.unmatchedFactualSentences) && sources.unmatchedFactualSentences.length > 0);
  let classification = null;
  if (unresolvedEvidence) classification = "unresolved-evidence";
  return {ok: errors.length === 0, errors, classification, episode: normalizedEpisode, beats: beatsList.length, sources: sourcesList.length, retention, standardsAudit, authoringIdentity: {current: authoringIdentity.current, errors: authoringIdentity.errors}};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyGateIntegrity("validate_script_package.mjs");
  if (process.argv[2] === "--bind") {
    const {requireStageContext} = await import("./lib/stage_context.mjs");
    requireStageContext("bind_script_authoring_manifest");
    // The workflow appends the real episode; a literal EP### placeholder from the npm script was taken as the episode
    // and S06 binding failed with "episode must match EP###" (Video 1, 2026-09-26). Take the first real EPnnn.
    const episode = String(process.argv.slice(3).find(value => /^EP\d{3}$/i.test(String(value))) || process.argv[3] || "").toUpperCase();
    const manifest = writeScriptAuthoringManifest({root: process.cwd(), episode});
    console.log(`SCRIPT AUTHORING IDENTITY BOUND: scripts/${episode}/${AUTHORING_MANIFEST} (${Object.keys(manifest.inputs).length} inputs, ${Object.keys(manifest.outputs).length} outputs).`);
  } else {
  const episode = String(process.argv[2] || "").toUpperCase();
  if (!/^EP\d{3}$/.test(episode)) throw new Error("Usage: npm.cmd run script:validate -- <EPxxx>");
  const result = validateScriptPackage({root: process.cwd(), episode});
  if (!result.ok) {
    if (result.classification) console.error(`FAILURE_CLASSIFICATION=${result.classification}`);
    throw new Error(`SCRIPT PACKAGE FAIL${result.classification ? ` (${result.classification})` : ""}:\n- ${result.errors.join("\n- ")}`);
  }
  console.log(`SCRIPT PACKAGE PASS: ${result.beats} beats, ${result.sources} sources, placeholder-free. RETENTION ADVISORY: ${result.retention?.score ?? "unavailable"}/${result.retention?.maxScore ?? "?"}.`);
  }
}
