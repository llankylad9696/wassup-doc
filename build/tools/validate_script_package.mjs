#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readJson} from "./lib/files.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {checkRetention} from "./lib/retention_check.mjs";

const PLACEHOLDER_RE = /\[(?:PLACEHOLDER|Host to fill|insert)[^\]]*\]|\b(?:TBD|TODO)\b|<(?!\/?(?:a|b|br|code|div|em|hr|i|img|li|ol|p|pre|span|strong|sub|sup|u|ul)\b)(?!https?:\/\/)(?!mailto:)(?![^>\r\n]*@)[^>\r\n]{2,60}>/i;
const REQUIRED = ["script.md", "narration.txt", "beats.json", "sources.json", "pronunciations.json"];

/** Pure contract check shared by script-loop fixtures and the stage entrypoint. */
export function validateScriptPackage({root = process.cwd(), episode} = {}) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(normalizedEpisode)) return {ok: false, errors: ["episode must match EP###"]};
  const dir = path.join(root, "scripts", normalizedEpisode);
  const errors = [];
  for (const name of REQUIRED) if (!fs.existsSync(path.join(dir, name))) errors.push(`missing scripts/${normalizedEpisode}/${name}`);
  if (errors.length) return {ok: false, errors};
  for (const name of REQUIRED) if (PLACEHOLDER_RE.test(fs.readFileSync(path.join(dir, name), "utf8"))) errors.push(`${name} contains unresolved placeholder text`);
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
  let retention;
  try { retention = checkRetention({ text: fs.readFileSync(path.join(dir, "script.md"), "utf8"), chapters: beatsList.filter(beat => beat.chapterStart || beat.sectionStart), root }); }
  catch (error) { retention = { schemaVersion: 1, status: "advisory-unavailable", advisoryOnly: true, error: error.message }; }
  const retentionFile = path.join(dir, "retention_advisory.json");
  try { fs.writeFileSync(retentionFile, `${JSON.stringify({ ...retention, episode: normalizedEpisode, generatedAt: new Date().toISOString() }, null, 2)}\n`); }
  catch (error) { retention = { ...retention, status: "advisory-unavailable", advisoryOnly: true, error: `could not persist advisory report: ${error.message}` }; }
  return {ok: errors.length === 0, errors, episode: normalizedEpisode, beats: beatsList.length, sources: sourcesList.length, retention};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyGateIntegrity("validate_script_package.mjs");
  const episode = String(process.argv[2] || "").toUpperCase();
  if (!/^EP\d{3}$/.test(episode)) throw new Error("Usage: npm.cmd run script:validate -- <EPxxx>");
  const result = validateScriptPackage({root: process.cwd(), episode});
  if (!result.ok) throw new Error(`SCRIPT PACKAGE FAIL:\n- ${result.errors.join("\n- ")}`);
  console.log(`SCRIPT PACKAGE PASS: ${result.beats} beats, ${result.sources} sources, placeholder-free. RETENTION ADVISORY: ${result.retention?.score ?? "unavailable"}/${result.retention?.maxScore ?? "?"}.`);
}
