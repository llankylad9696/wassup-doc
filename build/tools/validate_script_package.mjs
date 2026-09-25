#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {readJson} from "./lib/files.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {checkRetention} from "./lib/retention_check.mjs";
import {validateSpokenText} from "./lib/spoken_text.mjs";
import {loadChannelStandards, evaluateScriptStandards, auditScriptSimilarity} from "./lib/channel_standards.mjs";

const PLACEHOLDER_RE = /\[(?:PLACEHOLDER|Host to fill|insert)[^\]]*\]|\b(?:TBD|TODO)\b|<(?!\/?(?:a|b|br|code|div|em|hr|i|img|li|ol|p|pre|span|strong|sub|sup|u|ul)\b)(?!https?:\/\/)(?!mailto:)(?![^>\r\n]*@)[^>\r\n]{2,60}>/i;
const REQUIRED = ["script.md", "narration.txt", "beats.json", "sources.json", "pronunciations.json"];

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

function isNonSpokenScriptLine(line) {
  return /^\s*(?:(?:[-*]\s*)?)(?:visual(?:\s+intent)?|on[ -]?screen)\s*:/i.test(line);
}

function beatNarrationLine(beatsText, beatId) {
  const encodedId = JSON.stringify(beatId);
  const idPattern = new RegExp(`"id"\\s*:\\s*${encodedId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
  const idMatch = idPattern.exec(beatsText);
  const start = idMatch ? idMatch.index : 0;
  const narrationIndex = beatsText.indexOf('"narration"', start);
  return narrationIndex < 0 ? beatsText.slice(0, start).split(/\r?\n/).length : beatsText.slice(0, narrationIndex).split(/\r?\n/).length;
}

/** Pure contract check shared by script-loop fixtures and the stage entrypoint. */
export function validateScriptPackage({root = process.cwd(), episode, locale, abbreviations} = {}) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(normalizedEpisode)) return {ok: false, errors: ["episode must match EP###"]};
  const dir = path.join(root, "scripts", normalizedEpisode);
  const errors = [];
  for (const name of REQUIRED) if (!fs.existsSync(path.join(dir, name))) errors.push(`missing scripts/${normalizedEpisode}/${name}`);
  if (errors.length) return {ok: false, errors};
  for (const name of REQUIRED) if (PLACEHOLDER_RE.test(fs.readFileSync(path.join(dir, name), "utf8"))) errors.push(`${name} contains unresolved placeholder text`);
  const spokenConfig = inferredSpokenTextConfig(root);
  const resolvedLocale = locale || spokenConfig.locale || "en-US";
  const resolvedAbbreviations = abbreviations || spokenConfig.abbreviations;
  const scriptText = fs.readFileSync(path.join(dir, "script.md"), "utf8");
  const narrationText = fs.readFileSync(path.join(dir, "narration.txt"), "utf8");
  const beatsText = fs.readFileSync(path.join(dir, "beats.json"), "utf8");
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
  if (!Array.isArray(beats.beats) || !beats.beats.length) errors.push("beats.json requires beats[]");
  if (!Array.isArray(sources.sources) || !sources.sources.length) errors.push("sources.json requires sources[]");
  const beatsList = Array.isArray(beats.beats) ? beats.beats : [];
  const sourcesList = Array.isArray(sources.sources) ? sources.sources : [];
  const sourceIds = new Set(sourcesList.map(source => source.id));
  const beatIds = new Set(), seenSourceIds = new Set();
  for (const beat of beatsList) {
    if (!beat.id || beatIds.has(beat.id)) errors.push(`invalid/duplicate beat id ${beat.id}`);
    beatIds.add(beat.id);
    if (String(beat.narration || "").length < 10) errors.push(`${beat.id}: narration too thin`);
    appendSpokenFindings(errors, String(beat.narration || ""), {file: "beats.json", fileLine: beatNarrationLine(beatsText, beat.id), lineOffset: 1, locale: resolvedLocale, abbreviations: resolvedAbbreviations, section: `${beat.id}.narration`});
    if (!Number.isFinite(beat.approxDurationSec) || beat.approxDurationSec <= 0) errors.push(`${beat.id}: invalid approxDurationSec`);
    if (!Array.isArray(beat.visualAnchors) || beat.visualAnchors.length < 2) errors.push(`${beat.id}: at least two concrete visualAnchors required`);
    if (!Array.isArray(beat.queryFamilies) || beat.queryFamilies.length < 2) errors.push(`${beat.id}: at least two queryFamilies required`);
    if (!Array.isArray(beat.sourceIds) || !beat.sourceIds.length) errors.push(`${beat.id}: sourceIds missing`);
    for (const id of beat.sourceIds || []) if (!sourceIds.has(id)) errors.push(`${beat.id}: unknown source ${id}`);
  }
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
    const standards = loadChannelStandards(root, profile, {required: Boolean(profile.channel_id)});
    if (standards) {
      const title = (scriptText.match(/^\s*(?:video\s+)?title\s*:\s*(.+)$/im) || scriptText.match(/^#\s+(.+)$/m) || [])[1]?.trim() || "";
      const checked = evaluateScriptStandards({standards, scriptText, narrationText, beatsDoc: beats, sourcesDoc: sources, title, deferMeasuredWpm: true, deferPackaging:true});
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
    }
  } catch (error) {
    standardsAudit = {schemaVersion: 1, episode: normalizedEpisode, status: "FAIL", findings: [{type: "hard-fail", code: "CHANNEL_STANDARDS_UNAVAILABLE", message: error.message}]};
    errors.push("channel-standards-unavailable: " + error.message);
  }
  if(standardsAudit){
    const output=path.join(dir,"standards_preflight.json"),temporary=`${output}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try{fs.writeFileSync(temporary,`${JSON.stringify(standardsAudit,null,2)}\n`,{flag:"wx"});fs.renameSync(temporary,output);}
    catch(error){errors.push(`could not persist channel standards preflight: ${error.message}`);}
  }
  let retention;
  try { retention = checkRetention({ text: fs.readFileSync(path.join(dir, "script.md"), "utf8"), chapters: beatsList.filter(beat => beat.chapterStart || beat.sectionStart), root }); }
  catch (error) { retention = { schemaVersion: 1, status: "advisory-unavailable", advisoryOnly: true, error: error.message }; }
  const retentionFile = path.join(dir, "retention_advisory.json");
  try { fs.writeFileSync(retentionFile, `${JSON.stringify({ ...retention, episode: normalizedEpisode, generatedAt: new Date().toISOString() }, null, 2)}\n`); }
  catch (error) { retention = { ...retention, status: "advisory-unavailable", advisoryOnly: true, error: `could not persist advisory report: ${error.message}` }; }
  return {ok: errors.length === 0, errors, episode: normalizedEpisode, beats: beatsList.length, sources: sourcesList.length, retention, standardsAudit};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyGateIntegrity("validate_script_package.mjs");
  const episode = String(process.argv[2] || "").toUpperCase();
  if (!/^EP\d{3}$/.test(episode)) throw new Error("Usage: npm.cmd run script:validate -- <EPxxx>");
  const result = validateScriptPackage({root: process.cwd(), episode});
  if (!result.ok) throw new Error(`SCRIPT PACKAGE FAIL:\n- ${result.errors.join("\n- ")}`);
  console.log(`SCRIPT PACKAGE PASS: ${result.beats} beats, ${result.sources} sources, placeholder-free. RETENTION ADVISORY: ${result.retention?.score ?? "unavailable"}/${result.retention?.maxScore ?? "?"}.`);
}
