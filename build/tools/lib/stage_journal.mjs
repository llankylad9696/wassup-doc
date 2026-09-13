import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { stageLeaseTimeoutMs } from "./supervisor_policy.mjs";
import { assertInside, sha256File } from "./files.mjs";
import { redactSecrets, redactSecretText } from "./secret_redaction.mjs";
import { resolveEpisodeMode, sliceBasename } from "./episode_mode.mjs";

const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
const now = () => new Date().toISOString();
// The supervisor policy is the canonical lease authority. Keeping a second literal here caused
// recovery to reclaim a healthy stage after two minutes even though the control plane promises a
// fifteen-minute lease. Resolve and validate it once for every journal decision in this process.
const STALE_MS = stageLeaseTimeoutMs();

// S23/S24 recovery is protected through this module. Keep ffprobe resolution here rather than
// delegating acceptance-critical duration checks to an unprotected helper module.
const protectedRequire = createRequire(import.meta.url);
const protectedExecutable = file => typeof file === "string" && file.length > 0 && fs.existsSync(file) && fs.statSync(file).isFile();
function resolveProtectedMediaTool(kind, env = process.env) {
  if (kind !== "ffprobe") throw new Error(`unknown protected media tool: ${kind}`);
  const override = env.FFPROBE_PATH;
  if (override) {
    const absolute = path.resolve(override);
    if (!protectedExecutable(absolute)) throw new Error("FFPROBE_PATH does not name an existing file");
    return {path:absolute, source:"FFPROBE_PATH"};
  }
  let packaged = null;
  try { const value = protectedRequire("ffprobe-static"); packaged = value?.path || value?.default?.path; } catch {}
  if (protectedExecutable(packaged)) return {path:packaged, source:"ffprobe-static"};
  return {path:"ffprobe", source:"PATH"};
}

const HASH_RE = /^[a-f0-9]{64}$/;
const norm = value => String(value ?? "").replaceAll("\\", "/");
const text = value => String(value ?? "").trim();
const canonical = value => Array.isArray(value)
  ? value.map(canonical)
  : value && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]))
    : value;
const digest = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const plainObject = value => value && typeof value === "object" && !Array.isArray(value);

export const compositionManifestPath = episode => `videos/${String(episode).toUpperCase()}/chapters/manifest.json`;
export const sliceManifestPath = episode => `build/chapter_slice_manifest_${String(episode).toUpperCase()}.json`;

function relativeInside(root, absolute) {
  const base = path.resolve(root), target = path.resolve(absolute), relative = path.relative(base, target);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return relative.replaceAll("\\", "/");
}

function exactCaseAndNoLinks(root, relative, {kind = "file"} = {}) {
  const raw = String(relative ?? "");
  if (!raw || path.isAbsolute(raw) || raw.includes("\0")) return {ok:false, reason:`invalid relative path: ${raw || "(empty)"}`};
  const normalized = norm(raw);
  if (normalized.startsWith("/") || normalized.split("/").some(segment => segment === "" || segment === "." || segment === "..")) {
    return {ok:false, reason:`noncanonical relative path: ${raw}`};
  }
  let lexical;
  try { lexical = assertInside(root, path.resolve(root, ...normalized.split("/"))); }
  catch (error) { return {ok:false, reason:error.message}; }
  const relativeCanonical = relativeInside(root, lexical);
  if (!relativeCanonical) return {ok:false, reason:`path escapes repository: ${raw}`};
  const segments = relativeCanonical.split("/");
  let current = path.resolve(root);
  for (let index = 0; index < segments.length; index += 1) {
    let entries;
    try { entries = fs.readdirSync(current, {withFileTypes:true}); }
    catch (error) { return {ok:false, reason:`cannot inspect parent ${norm(path.relative(root, current))}: ${error.message}`}; }
    const matches = entries.filter(entry => entry.name.toLowerCase() === segments[index].toLowerCase());
    if (!matches.length) return {ok:false, reason:`missing path: ${relativeCanonical}`};
    if (matches.length !== 1) return {ok:false, reason:`case-insensitive alias collision: ${segments.slice(0,index+1).join("/")}`};
    if (matches[0].name !== segments[index]) return {ok:false, reason:`case alias is not canonical: requested ${segments[index]}, actual ${matches[0].name}`};
    current = path.join(current, matches[0].name);
    let stat;
    try { stat = fs.lstatSync(current); }
    catch (error) { return {ok:false, reason:`cannot lstat ${norm(path.relative(root,current))}: ${error.message}`}; }
    if (stat.isSymbolicLink()) return {ok:false, reason:`symlink/junction ancestry is forbidden: ${norm(path.relative(root,current))}`};
  }
  let stat;
  try { stat = fs.lstatSync(lexical); }
  catch (error) { return {ok:false, reason:`missing path: ${relativeCanonical} (${error.message})`}; }
  if (kind === "file" && !stat.isFile()) return {ok:false, reason:`expected regular file: ${relativeCanonical}`};
  if (kind === "directory" && !stat.isDirectory()) return {ok:false, reason:`expected directory: ${relativeCanonical}`};
  try {
    const realRoot = fs.realpathSync.native(path.resolve(root)), realTarget = fs.realpathSync.native(lexical);
    const realRelative = path.relative(realRoot, realTarget);
    if (realTarget !== realRoot && (realRelative === ".." || realRelative.startsWith(`..${path.sep}`) || path.isAbsolute(realRelative))) {
      return {ok:false, reason:`realpath escapes repository: ${relativeCanonical}`};
    }
  } catch (error) { return {ok:false, reason:`realpath failed for ${relativeCanonical}: ${error.message}`}; }
  return {ok:true, absolute:lexical, relative:relativeCanonical};
}

function readJsonFile(root, relative) {
  const checked = exactCaseAndNoLinks(root, relative, {kind:"file"});
  if (!checked.ok) return {...checked, doc:null};
  try { return {...checked, doc:JSON.parse(fs.readFileSync(checked.absolute, "utf8").replace(/^\uFEFF/, ""))}; }
  catch (error) { return {ok:false, reason:`unreadable JSON ${relative}: ${error.message}`, doc:null}; }
}

function parseGeneratedJsonArrayExport(source, name) {
  const matches = [...source.matchAll(new RegExp(`\\bexport\\s+const\\s+${name}\\s*=\\s*`, "g"))];
  if (matches.length !== 1) return {ok:false, reason:`generated build/data.mjs must contain exactly one ${name} export`};
  const start = Number(matches[0].index) + matches[0][0].length;
  if (source[start] !== "[") return {ok:false, reason:`generated build/data.mjs ${name} export is not a JSON array`};
  let depth = 0, inString = false, escaped = false, end = -1;
  for (let index = start; index < source.length; index += 1) {
    const char = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; continue; }
    if (char === "[") depth += 1;
    else if (char === "]") {
      depth -= 1;
      if (depth === 0) { end = index; break; }
      if (depth < 0) break;
    }
  }
  if (end < 0 || !/^\s*;/.test(source.slice(end + 1))) return {ok:false, reason:`generated build/data.mjs ${name} export is unterminated`};
  try {
    const value = JSON.parse(source.slice(start, end + 1));
    return Array.isArray(value) ? {ok:true, value} : {ok:false, reason:`generated build/data.mjs ${name} export is not an array`};
  } catch (error) {
    return {ok:false, reason:`generated build/data.mjs ${name} export is invalid JSON: ${error.message}`};
  }
}

export function currentChapters(root, episode) {
  const ep = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(ep)) return {ok:false, reason:"chapter ownership requires EP### identity"};
  const data = exactCaseAndNoLinks(root, "build/data.mjs", {kind:"file"});
  if (!data.ok) return {ok:false, reason:`current CHAPTERS source invalid: ${data.reason}`};
  const source = fs.readFileSync(data.absolute, "utf8");
  const episodeMentions = [...new Set([...source.matchAll(/\bEP\d{3}\b/g)].map(match => match[0].toUpperCase()))];
  if (episodeMentions.length > 1 || (episodeMentions.length === 1 && episodeMentions[0] !== ep)) {
    return {ok:false, reason:`build/data.mjs is not uniquely bound to ${ep}`};
  }
  let rows;
  if (source.startsWith("// GENERATED from render_input; do not edit.")) {
    const parsed = parseGeneratedJsonArrayExport(source, "CHAPTERS");
    if (!parsed.ok) return parsed;
    rows = parsed.value.map(row => ({id:row?.id, start:Number(row?.start), end:Number(row?.end)}));
  } else {
    rows = [...source.matchAll(/id:\s*['"](ch[^'"]+)['"],\s*start:\s*([\d.]+),\s*end:\s*([\d.]+)/g)]
      .map(match => ({id:match[1], start:Number(match[2]), end:Number(match[3])}));
  }
  if (!rows.length) return {ok:false, reason:"cannot parse current CHAPTERS from build/data.mjs"};
  const seen = new Set();
  for (const [index, row] of rows.entries()) {
    if (!/^[A-Za-z0-9._-]+$/.test(row.id) || !Number.isFinite(row.start) || !Number.isFinite(row.end) || row.end <= row.start) {
      return {ok:false, reason:`current CHAPTERS row ${index} is malformed`};
    }
    const key = row.id.toLowerCase();
    if (seen.has(key)) return {ok:false, reason:`current CHAPTERS duplicate/case-alias id: ${row.id}`};
    seen.add(key);
  }
  return {ok:true, rows, source:{path:"build/data.mjs", sha256:sha256File(data.absolute)}};
}

function scanCompositionIndexes(root, episode) {
  const ep = String(episode).toUpperCase(), chaptersRel = `videos/${ep}/chapters`;
  const chapters = exactCaseAndNoLinks(root, chaptersRel, {kind:"directory"});
  if (!chapters.ok) return chapters;
  const rows = [];
  for (const entry of fs.readdirSync(chapters.absolute, {withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
    if (entry.isSymbolicLink()) return {ok:false, reason:`top-level chapter symlink/junction is forbidden: ${chaptersRel}/${entry.name}`};
    if (!entry.isDirectory()) continue;
    const relative = `${chaptersRel}/${entry.name}/index.html`, absolute = path.join(chapters.absolute, entry.name, "index.html");
    if (!fs.existsSync(absolute)) continue;
    const checked = exactCaseAndNoLinks(root, relative, {kind:"file"});
    if (!checked.ok) return checked;
    rows.push(checked.relative);
  }
  return {ok:true, rows};
}

function scanSliceFiles(root, episode) {
  const ep = String(episode).toUpperCase(), chaptersRel = `videos/${ep}/chapters`;
  const chapters = exactCaseAndNoLinks(root, chaptersRel, {kind:"directory"});
  if (!chapters.ok) return chapters;
  const rows = [];
  for (const chapter of fs.readdirSync(chapters.absolute, {withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
    if (chapter.isSymbolicLink()) return {ok:false, reason:`top-level chapter symlink/junction is forbidden: ${chaptersRel}/${chapter.name}`};
    if (!chapter.isDirectory()) continue;
    const chapterAbsolute = path.join(chapters.absolute, chapter.name);
    for (const entry of fs.readdirSync(chapterAbsolute, {withFileTypes:true})) {
      if (entry.name !== "input-audio.mp3" && entry.name !== "input-video.mp4") continue;
      const relative = `${chaptersRel}/${chapter.name}/${entry.name}`;
      const checked = exactCaseAndNoLinks(root, relative, {kind:"file"});
      if (!checked.ok) return checked;
      rows.push(checked.relative);
    }
  }
  return {ok:true, rows:rows.sort()};
}

export function validateCompositionEvidence(root, episode, {requireRenderPlan=true} = {}) {
  const ep = String(episode || "").toUpperCase();
  const chapterState = currentChapters(root, ep);
  if (!chapterState.ok) return chapterState;
  const manifestRel = compositionManifestPath(ep), manifestRead = readJsonFile(root, manifestRel);
  if (!manifestRead.ok) return {ok:false, reason:`composition manifest invalid: ${manifestRead.reason}`};
  const rows = manifestRead.doc;
  if (!Array.isArray(rows) || !rows.length) return {ok:false, reason:"composition manifest must stay a nonempty array"};
  if (rows.length !== chapterState.rows.length) return {ok:false, reason:`composition manifest chapter count ${rows.length} does not match current CHAPTERS ${chapterState.rows.length}`};
  const seenIds = new Set(), seenFiles = new Set(), files = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index], chapter = chapterState.rows[index];
    if (!plainObject(row)) return {ok:false, reason:`composition row ${index} is malformed`};
    const id = text(row.id), file = String(row.file ?? ""), declaredHash = String(row.outputSha256 ?? "");
    if (id !== chapter.id) return {ok:false, reason:`composition row ${index} id ${id || "(missing)"} does not exactly match current CHAPTERS id ${chapter.id}`};
    const idKey = id.toLowerCase();
    if (seenIds.has(idKey)) return {ok:false, reason:`composition manifest duplicate/case-alias id: ${id}`};
    seenIds.add(idKey);
    const expectedFile = `${id}/index.html`;
    if (file !== expectedFile || file.includes("\\") || path.isAbsolute(file)) return {ok:false, reason:`composition row ${id} must own exactly ${expectedFile}`};
    const fileKey = file.toLowerCase();
    if (seenFiles.has(fileKey)) return {ok:false, reason:`composition manifest duplicate/case-alias file: ${file}`};
    seenFiles.add(fileKey);
    if (!HASH_RE.test(declaredHash)) return {ok:false, reason:`composition row ${id} has invalid outputSha256`};
    const expectedDuration = Math.round((chapter.end - chapter.start) * 25) / 25;
    if (Number(row.dur) !== expectedDuration || !Array.isArray(row.elements)) return {ok:false, reason:`composition row ${id} dur/elements drift from current Q25 CHAPTERS span`};
    const relative = `videos/${ep}/chapters/${file}`, checked = exactCaseAndNoLinks(root, relative, {kind:"file"});
    if (!checked.ok) return {ok:false, reason:`composition row ${id} path invalid: ${checked.reason}`};
    const actualHash = sha256File(checked.absolute);
    if (actualHash !== declaredHash) return {ok:false, reason:`composition row ${id} outputSha256 drift`};
    files.push({id, path:checked.relative, sha256:actualHash});
  }
  const actual = scanCompositionIndexes(root, ep);
  if (!actual.ok) return {ok:false, reason:`composition exact-set validation failed: ${actual.reason}`};
  const expectedSet = chapterState.rows.map(row => `videos/${ep}/chapters/${row.id}/index.html`).sort();
  if (JSON.stringify(actual.rows.sort()) !== JSON.stringify(expectedSet)) {
    return {ok:false, reason:`composition index exact set mismatch: expected=${expectedSet.join(",")} actual=${actual.rows.join(",")}`};
  }
  let renderPlan = null;
  if (requireRenderPlan) {
    const planRead = readJsonFile(root, "build/render_plan.json");
    if (!planRead.ok) return {ok:false, reason:`render plan invalid: ${planRead.reason}`};
    if (!plainObject(planRead.doc) || planRead.doc.episode !== ep || !Array.isArray(planRead.doc.elements)) return {ok:false, reason:"render plan identity/schema is invalid"};
    const flattened = rows.flatMap(row => row.elements || []);
    if (JSON.stringify(planRead.doc.elements) !== JSON.stringify(flattened)) return {ok:false, reason:"render plan elements do not match composition manifest elements"};
    renderPlan = {path:"build/render_plan.json", sha256:sha256File(planRead.absolute)};
  }
  return {
    ok:true,
    reason:"composition manifest, current CHAPTERS exact index set, and manifest-referenced index bytes validate",
    manifest:{path:manifestRel, sha256:sha256File(manifestRead.absolute)}, files, renderPlan, chapters:chapterState.rows,
  };
}

function semanticJsonSha256(value, omitted = [], replacements = {}) {
  const copy = JSON.parse(JSON.stringify(value));
  for (const key of omitted) delete copy[key];
  for (const [key, replacement] of Object.entries(replacements)) copy[key] = replacement;
  return digest(JSON.stringify(canonical(copy)));
}

function probeMediaDuration(file) {
  try {
    const ffprobe = resolveProtectedMediaTool("ffprobe").path;
    const value = Number.parseFloat(execFileSync(ffprobe, ["-v","error","-show_entries","format=duration","-of","csv=p=0",file], {encoding:"utf8", shell:false}).trim());
    return Number.isFinite(value) ? value : null;
  } catch { return null; }
}

export function validateSliceEvidence(root, episode) {
  const ep = String(episode || "").toUpperCase();
  const chapterState = currentChapters(root, ep);
  if (!chapterState.ok) return chapterState;
  const manifestRel = sliceManifestPath(ep), manifestRead = readJsonFile(root, manifestRel);
  if (!manifestRead.ok) return {ok:false, reason:`slice manifest invalid: ${manifestRead.reason}`};
  const doc = manifestRead.doc;
  if (!plainObject(doc) || Number(doc.schemaVersion) !== 1 || doc.episode !== ep || !Array.isArray(doc.entries) || !doc.entries.length) {
    return {ok:false, reason:"slice manifest identity/schema/entries invalid"};
  }
  if (!text(doc.createdAt) || !text(doc.runId)) return {ok:false, reason:"slice manifest createdAt/runId metadata is missing"};
  const mode = resolveEpisodeMode(root);
  if (mode.mode === "missing" || !mode.sourcePath || !mode.sourceRel) return {ok:false, reason:"current episode source is missing"};
  const sourceChecked = exactCaseAndNoLinks(root, mode.sourceRel, {kind:"file"});
  if (!sourceChecked.ok) return {ok:false, reason:`current episode source path is invalid: ${sourceChecked.reason}`};
  const canonicalSliceName = sliceBasename(mode.mode);
  if (doc.mode !== mode.mode || doc.source !== mode.sourceRel || String(doc.source).includes("\\")) return {ok:false, reason:"slice manifest mode/source path is not canonical for resolveEpisodeMode"};
  const sourceHash = sha256File(sourceChecked.absolute);
  if (doc.sourceSha256 !== sourceHash || !HASH_RE.test(String(doc.sourceSha256 || ""))) return {ok:false, reason:"slice manifest sourceSha256 is stale or malformed"};
  if (doc.entries.length !== chapterState.rows.length) return {ok:false, reason:`slice manifest entry count ${doc.entries.length} does not match current CHAPTERS ${chapterState.rows.length}`};
  const seenIds = new Set(), seenFiles = new Set(), files = [];
  for (let index = 0; index < doc.entries.length; index += 1) {
    const row = doc.entries[index], chapter = chapterState.rows[index];
    if (!plainObject(row)) return {ok:false, reason:`slice row ${index} is malformed`};
    const id = text(row.id), file = String(row.file ?? ""), declaredHash = String(row.outputSha256 ?? "");
    if (id !== chapter.id) return {ok:false, reason:`slice row ${index} id ${id || "(missing)"} does not exactly match current CHAPTERS id ${chapter.id}`};
    const idKey = id.toLowerCase();
    if (seenIds.has(idKey)) return {ok:false, reason:`slice manifest duplicate/case-alias id: ${id}`};
    seenIds.add(idKey);
    if (Number(row.start) !== chapter.start || Number(row.end) !== chapter.end) return {ok:false, reason:`slice row ${id} start/end drift from current CHAPTERS`};
    const expectedDuration = chapter.end - chapter.start, actualDuration = Number(row.durationSeconds);
    if (!Number.isFinite(actualDuration) || Math.abs(actualDuration - expectedDuration) > 0.3) return {ok:false, reason:`slice row ${id} duration is outside the 0.3s chapter tolerance`};
    const expectedFile = `videos/${ep}/chapters/${id}/${canonicalSliceName}`;
    if (file !== expectedFile || file.includes("\\") || path.isAbsolute(file)) return {ok:false, reason:`slice row ${id} must own exactly ${expectedFile}`};
    const fileKey = file.toLowerCase();
    if (seenFiles.has(fileKey)) return {ok:false, reason:`slice manifest duplicate/case-alias file: ${file}`};
    seenFiles.add(fileKey);
    if (!HASH_RE.test(declaredHash)) return {ok:false, reason:`slice row ${id} has invalid outputSha256`};
    const checked = exactCaseAndNoLinks(root, file, {kind:"file"});
    if (!checked.ok) return {ok:false, reason:`slice row ${id} path invalid: ${checked.reason}`};
    const actualHash = sha256File(checked.absolute);
    if (actualHash !== declaredHash) return {ok:false, reason:`slice row ${id} outputSha256 drift`};
    const probedDuration = probeMediaDuration(checked.absolute);
    if (probedDuration == null || Math.abs(probedDuration - expectedDuration) > 0.3) return {ok:false, reason:`slice row ${id} current media duration is unprobeable or outside the 0.3s chapter tolerance`};
    files.push({id, path:checked.relative, sha256:actualHash});
  }
  const actualSet = scanSliceFiles(root, ep);
  if (!actualSet.ok) return {ok:false, reason:`slice exact-set validation failed: ${actualSet.reason}`};
  const expectedSet = chapterState.rows.map(row => `videos/${ep}/chapters/${row.id}/${canonicalSliceName}`).sort();
  if (JSON.stringify(actualSet.rows) !== JSON.stringify(expectedSet)) return {ok:false, reason:`slice exact set mismatch: expected=${expectedSet.join(",")} actual=${actualSet.rows.join(",")}`};
  return {
    ok:true,
    reason:"slice manifest, live source/mode, current CHAPTERS, exact slice set, and manifest-referenced bytes validate",
    manifest:{path:manifestRel, sha256:semanticJsonSha256(doc, ["createdAt", "runId"]), bindingKind:"s24-slice-manifest-semantic-v2"},
    files, doc, chapters:chapterState.rows, source:{path:mode.sourceRel, sha256:sourceHash}, mode:mode.mode, sliceBasename:canonicalSliceName,
  };
}

function canonicalAuditChaptersDir(root, episode, raw) {
  const ep = String(episode).toUpperCase(), value = String(raw ?? "");
  if (!value) return {ok:false, reason:"audit chaptersDir is missing"};
  if (!path.isAbsolute(value) && norm(value).split("/").some(segment => segment === "..")) return {ok:false, reason:"audit chaptersDir contains path traversal"};
  let lexical;
  try { lexical = assertInside(root, path.isAbsolute(value) ? path.resolve(value) : path.resolve(root, value)); }
  catch (error) { return {ok:false, reason:error.message}; }
  const relative = relativeInside(root, lexical), expected = `videos/${ep}/chapters`;
  if (relative !== expected) return {ok:false, reason:`audit chaptersDir resolves to ${relative || "outside root"}, expected ${expected}`};
  const checked = exactCaseAndNoLinks(root, expected, {kind:"directory"});
  if (!checked.ok) return checked;
  return {ok:true, relative:expected};
}

export function validateAuditPassEvidence(root, episode) {
  const ep = String(episode || "").toUpperCase(), relative = "build/audit_pass.json", read = readJsonFile(root, relative);
  if (!read.ok) return {ok:false, reason:`audit pass invalid: ${read.reason}`};
  const doc = read.doc;
  if (!plainObject(doc) || doc.episode !== ep || doc.status !== "PASS" || !text(doc.at)) return {ok:false, reason:"audit pass is not a current PASS receipt for the exact episode"};
  const chapters = canonicalAuditChaptersDir(root, ep, doc.chaptersDir);
  if (!chapters.ok) return {ok:false, reason:`audit pass chaptersDir invalid: ${chapters.reason}`};
  return {
    ok:true,
    reason:"audit PASS semantics validate",
    proof:{path:relative, sha256:semanticJsonSha256(doc, ["at"], {chaptersDir:chapters.relative}), bindingKind:"s24-audit-pass-semantic-v2"},
    doc,
  };
}

function rawJournalProof(root, relative, hashPath) {
  const raw = String(relative ?? "");
  if (!raw || path.isAbsolute(raw)) throw new Error(`stage evidence path must be repository-relative; absolute evidence is forbidden: ${raw || "(empty)"}`);
  const absolute = assertInside(root, path.resolve(root, raw));
  const canonicalRelative = path.relative(root, absolute);
  return {path:canonicalRelative, exists:fs.existsSync(absolute), sha256:hashPath(absolute)};
}

function semanticJournalProof(root, relative, sha256, bindingKind) {
  const base = rawJournalProof(root, relative, () => sha256);
  return {...base, sha256, bindingKind};
}

export function expandStageEvidenceProofs(root, episode, stageName, evidencePaths, hashPath) {
  const scopedStage = String(stageName || "");
  const ep = String(episode || "").toUpperCase(), out = [], keys = new Set();
  const push = proof => {
    const key = `${norm(proof.path).toLowerCase()}|${proof.bindingKind || "raw"}`;
    if (!keys.has(key)) { keys.add(key); out.push(proof); }
  };
  for (const value of evidencePaths || []) {
    const raw = String(value ?? "");
    if (!raw || path.isAbsolute(raw)) throw new Error(`stage evidence path must be repository-relative; absolute evidence is forbidden: ${raw || "(empty)"}`);
    const normalized = norm(raw);
    if (scopedStage === "composition-generation" && normalized === compositionManifestPath(ep)) {
      const result = validateCompositionEvidence(root, ep, {requireRenderPlan:false});
      if (!result.ok) throw new Error(result.reason);
      push(rawJournalProof(root, result.manifest.path, hashPath));
      for (const row of result.files) push(rawJournalProof(root, row.path, hashPath));
      continue;
    }
    if (scopedStage === "structural-audit" && normalized === sliceManifestPath(ep)) {
      const result = validateSliceEvidence(root, ep);
      if (!result.ok) throw new Error(result.reason);
      push(semanticJournalProof(root, result.manifest.path, result.manifest.sha256, result.manifest.bindingKind));
      for (const row of result.files) push(rawJournalProof(root, row.path, hashPath));
      continue;
    }
    if (scopedStage === "structural-audit" && normalized === "build/audit_pass.json") {
      const result = validateAuditPassEvidence(root, ep);
      if (!result.ok) throw new Error(result.reason);
      push(semanticJournalProof(root, result.proof.path, result.proof.sha256, result.proof.bindingKind));
      continue;
    }
    push(rawJournalProof(root, raw, hashPath));
  }
  return out;
}

export function validateJournalProof(root, episode, proof, hashPath) {
  const raw = String(proof?.path ?? "");
  if (!raw || path.isAbsolute(raw) || proof?.exists !== true || !HASH_RE.test(String(proof?.sha256 || ""))) {
    return {ok:false, reason:`journal binding is stale or malformed: ${raw || "(missing path)"}`};
  }
  const normalized = norm(raw);
  if (proof.bindingKind === "s24-slice-manifest-semantic-v2") {
    const current = validateSliceEvidence(root, episode);
    return current.ok && current.manifest.path === normalized && current.manifest.sha256 === proof.sha256
      ? {ok:true}
      : {ok:false, reason:`journal binding is stale: ${raw}${current.ok ? "" : ` (${current.reason})`}`};
  }
  if (proof.bindingKind === "s24-audit-pass-semantic-v2") {
    const current = validateAuditPassEvidence(root, episode);
    return current.ok && current.proof.path === normalized && current.proof.sha256 === proof.sha256
      ? {ok:true}
      : {ok:false, reason:`journal binding is stale: ${raw}${current.ok ? "" : ` (${current.reason})`}`};
  }
  if (proof.bindingKind) return {ok:false, reason:`journal binding uses unknown semantic contract: ${proof.bindingKind}`};
  let absolute;
  try { absolute = assertInside(root, path.resolve(root, raw)); }
  catch (error) { return {ok:false, reason:`journal binding is stale: ${raw} (${error.message})`}; }
  const canonicalRelative = norm(path.relative(root, absolute));
  if (canonicalRelative !== normalized || !fs.existsSync(absolute) || hashPath(absolute) !== proof.sha256) return {ok:false, reason:`journal binding is stale: ${raw}`};
  return {ok:true};
}

export function workflowOwnedEvidence(root, episode, stepId) {
  const ep = String(episode || "").toUpperCase();
  if (stepId === "generate-composition") {
    const result = validateCompositionEvidence(root, ep);
    if (!result.ok) return result;
    return {ok:true, paths:[result.renderPlan.path, result.manifest.path, ...result.files.map(row => row.path)], semantic:{}};
  }
  if (stepId === "slice-episode-before-audit") {
    const result = validateSliceEvidence(root, ep);
    if (!result.ok) return result;
    return {
      ok:true,
      paths:[result.manifest.path, ...result.files.map(row => row.path)],
      semantic:{[result.manifest.path]:{kind:"semantic-json", contract:result.manifest.bindingKind, sha256:result.manifest.sha256}},
    };
  }
  if (stepId === "run-structural-audit") {
    const result = validateAuditPassEvidence(root, ep);
    if (!result.ok) return result;
    return {ok:true, paths:[result.proof.path], semantic:{[result.proof.path]:{kind:"semantic-json", contract:result.proof.bindingKind, sha256:result.proof.sha256}}};
  }
  return null;
}

// 2026-07-17: an "active" stage record used to be judged stale purely by a 2-minute heartbeat
// timeout, even when its recorded pid had already exited (e.g. a tool call was forcibly
// interrupted rather than receiving SIGINT/SIGTERM, so stage_runner.mjs's own cleanup handlers
// never ran). That left genuinely-dead runs blocking new work for up to 2 minutes with no way
// to tell "slow but alive" from "already gone" apart from waiting it out. isAlive() gives an
// immediate, correct answer via a zero-signal liveness probe (process.kill(pid,0) does not
// actually signal the process -- it only reports ESRCH if no such pid exists) so a dead run is
// recognized instantly instead of on a timer.
function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error?.code !== "ESRCH"; } // unknown errno (e.g. EPERM) -> assume alive, fail safe
}

function actor() {
  if (process.env.PRODUCTION_AGENT) return process.env.PRODUCTION_AGENT.toLowerCase();
  if (process.env.CODEX_THREAD_ID || process.env.CODEX_SHELL) return "codex";
  if (process.env.CLAUDE_CODE || process.env.CLAUDECODE || process.env.ANTHROPIC_API_KEY) return "claude";
  return "user-shell";
}

function redact(value) {
  const text = String(value || "");
  if (text.length > 120 && /^[A-Za-z0-9._~-]+$/.test(text)) return "[REDACTED]";
  return redactSecretText(text);
}

export function hashPath(target) {
  if (!fs.existsSync(target)) return null;
  const stat = fs.statSync(target);
  const hash = crypto.createHash("sha256");
  if (stat.isFile()) hash.update(fs.readFileSync(target));
  else {
    const walk = dir => {
      for (const entry of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
        const file = path.join(dir,entry.name);
        if (entry.isDirectory()) walk(file);
        else if (entry.isFile()) { hash.update(path.relative(target,file).replaceAll("\\","/")); hash.update(fs.readFileSync(file)); }
      }
    };
    walk(target);
  }
  return hash.digest("hex");
}

// Exported as the single episode resolver (2026-07-26): tools that need "which episode is declared"
// must call this rather than hardcoding a literal or re-implementing the lookup. Two independent
// copies of a check drifting apart is this project's recurring failure mode (see episode_mode.mjs's
// header for the last two instances).
export function episodeFrom(root,explicit="") {
  if (/^EP\d{3}$/i.test(explicit)) return explicit.toUpperCase();
  const candidates = [];
  const add = (episode, source) => {
    if (/^EP\d{3}$/i.test(episode || "")) candidates.push({ episode: episode.toUpperCase(), source });
  };
  for (const relative of ["build/production_mode.json","build/storyboard/final.json","build/intake/current_input_binding.json"]) {
    const file=path.join(root,relative);
    if (!fs.existsSync(file)) continue;
    try { add(JSON.parse(fs.readFileSync(file,"utf8")).episode, relative); }
    catch (error) { throw new Error(`cannot resolve episode: ${relative} is malformed (${error.message})`); }
  }
  const jobsDir=path.join(root,"production","jobs");
  if (fs.existsSync(jobsDir)) {
    for (const entry of fs.readdirSync(jobsDir,{withFileTypes:true}).filter((item)=>item.isDirectory())) {
      const relative=path.join("production","jobs",entry.name,"job.json"), file=path.join(root,relative);
      if (!fs.existsSync(file)) continue;
      try { add(JSON.parse(fs.readFileSync(file,"utf8")).episode, relative.replaceAll("\\","/")); }
      catch (error) { throw new Error(`cannot resolve episode: ${relative} is malformed (${error.message})`); }
    }
  }
  const episodes=[...new Set(candidates.map((candidate)=>candidate.episode))];
  if (episodes.length > 1) throw new Error(`cannot resolve episode: persisted state conflicts (${candidates.map((candidate)=>`${candidate.source}=${candidate.episode}`).join(", ")})`);
  return episodes[0] || null;
}

function initial(root, explicitEpisode = "") {
  return {schemaVersion:1,project:path.basename(root),episode:episodeFrom(root, explicitEpisode),updatedAt:now(),lastCompleted:null,active:{},terminalIndex:{},history:[]};
}

const terminalEvents=new Set(["completed","failed","interrupted","parked","superseded"]);
function indexTerminal(journal,event) {
  if (!terminalEvents.has(event?.event) || !event?.stage) return;
  const episode=String(event.episode || "__GLOBAL__").toUpperCase();
  journal.terminalIndex ||= {};
  journal.terminalIndex[episode] ||= {};
  const prior=journal.terminalIndex[episode][event.stage];
  if (!prior || String(prior.updatedAt || "").localeCompare(String(event.updatedAt || "")) <= 0)
    journal.terminalIndex[episode][event.stage]=event;
}

function backfillTerminalIndex(journal) {
  journal.terminalIndex ||= {};
  for (const [episode,bucket] of Object.entries(journal.terminalIndex)) {
    if (!bucket || typeof bucket!=="object" || Array.isArray(bucket)) throw new Error(`stage journal terminalIndex.${episode} is malformed`);
    for (const stage of Object.keys(bucket)) indexedTerminalEvent(journal,episode,stage);
  }
  for (const event of journal.history || []) indexTerminal(journal,event);
}

export function indexedTerminalEvent(journal,episode,stage) {
  const episodeKey=String(episode || "__GLOBAL__").toUpperCase(), index=journal?.terminalIndex;
  if (index == null) return null; // legacy journals are migrated by their next terminal write
  if (typeof index!=="object" || Array.isArray(index)) throw new Error("stage journal terminalIndex is malformed");
  const bucket=index[episodeKey];
  if (bucket == null) return null;
  if (typeof bucket!=="object" || Array.isArray(bucket)) throw new Error(`stage journal terminalIndex.${episodeKey} is malformed`);
  const event=bucket[stage];
  if (event == null) return null;
  if (typeof event!=="object" || Array.isArray(event) || event.stage!==stage || String(event.episode || "__GLOBAL__").toUpperCase()!==episodeKey || !terminalEvents.has(event.event) || !Number.isFinite(Date.parse(event.updatedAt || "")))
    throw new Error(`stage journal terminalIndex entry is invalid for ${episodeKey}/${stage}`);
  return event;
}

export function renderStageStatus(journal,{nowMs=Date.now(),isRunAlive=isAlive}={}) {
  const active=Object.values(journal.active || {}).sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const lines=[`# STAGE STATUS — ${journal.project}`,`Updated: ${journal.updatedAt}`,"","This is the immediate operational checkpoint written by tools. It does not replace committed evidence in PIPELINE_STATE.md.","",`## Last completed`,`- ${journal.lastCompleted ? `${journal.lastCompleted.stage} by ${journal.lastCompleted.agent} at ${journal.lastCompleted.completedAt}` : "none"}`];
  if (journal.lastCompleted?.next) lines.push(`- Next: ${journal.lastCompleted.next}`);
  lines.push("","## Active or interrupted work");
  if (!active.length) lines.push("- none");
  for (const item of active) {
    const age=nowMs-Date.parse(item.updatedAt || item.startedAt || 0);
    // PARKED (2026-07-27, H1/GATE_HARDENING_AUDIT.md): a deliberate review-yield exit (e.g. the
    // semantic-QA yield) has no more heartbeats coming on purpose -- it is not stale/interrupted,
    // it is correctly waiting on a human. Never apply the staleness heuristic to it.
    const stale=item.status==="parked" ? "PARKED" : (age > STALE_MS || !isRunAlive(item.pid)) ? "STALE/INTERRUPTED" : item.status.toUpperCase();
    lines.push(`- ${item.stage} — ${stale} — ${item.agent} — run ${item.runId} — heartbeat ${item.updatedAt}`);
    if (item.next) lines.push(`  - Intended next: ${item.next}`);
    if (item.command?.length) lines.push(`  - Command: ${item.command.join(" ")}`);
  }
  lines.push("","## Recovery rule","1. If an active record is fresh, do not duplicate it.","2. If it is stale, inspect its command/evidence, then resume from the last completed stage or rerun only the interrupted idempotent stage.","3. Read PIPELINE_STATE.md for committed production truth and this file for the most recent tool boundary.","");
  return lines.join("\n");
}

function renderStatus(root,journal) {
  const file=path.join(root,"build","STAGE_STATUS.md"),tmp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(file),{recursive:true}); fs.writeFileSync(tmp,renderStageStatus(journal)); replaceWithRetry(tmp,file);
}

// Windows can briefly refuse an otherwise-valid atomic rename while an
// antivirus/indexer or a concurrent reader has the destination open. Keep
// the journal mutation fail-closed, but absorb only this transient collision
// inside a short bounded window; never fall back to a non-atomic write.
function replaceWithRetry(tmp,file) {
  let last=null;
  for (let attempt=0; attempt<5; attempt++) {
    try { fs.renameSync(tmp,file); return; }
    catch (error) {
      last=error;
      if (!['EPERM','EACCES','EBUSY'].includes(error?.code) || attempt===4) break;
      sleep(25 * (attempt + 1));
    }
  }
  try { fs.rmSync(tmp,{force:true}); } catch {}
  throw last;
}

function mutate(root,fn,initialEpisode = "") {
  const build=path.join(root,"build"),file=path.join(build,"stage_journal.json"),lock=`${file}.lock`;
  fs.mkdirSync(build,{recursive:true});
  let fd=null;
  for (let attempt=0;attempt<120;attempt++) {
    try { fd=fs.openSync(lock,"wx"); break; }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      try { if (Date.now()-fs.statSync(lock).mtimeMs > 120000) fs.rmSync(lock,{force:true}); } catch {}
      sleep(25);
    }
  }
  if (fd == null) throw new Error("stage journal lock timeout");
  try {
    let journal;
    if(fs.existsSync(file)) {
      try { journal=JSON.parse(fs.readFileSync(file,"utf8")); }
      catch(error) { throw new Error(`stage journal is corrupt; recover it from evidence before continuing: ${error.message}`); }
    } else {
      journal=initial(root, initialEpisode);
    }
    if(!journal||journal.schemaVersion!==1||typeof journal.active!=="object"||!Array.isArray(journal.history)||journal.terminalIndex!=null&&(typeof journal.terminalIndex!=="object"||Array.isArray(journal.terminalIndex)))throw new Error("stage journal has an unsupported shape; refusing to erase handoff history");
    // Upgrade every still-retained legacy terminal event before the rolling diagnostic history
    // is trimmed again. Already-evicted proof is recovered only by map-declared validators.
    backfillTerminalIndex(journal);
    journal=fn(journal) || journal;
    // An explicitly scoped stage operation is authoritative for the journal identity it writes.
    // Without this precedence, a stale top-level episode from an older handoff could survive even
    // though every event in the current operation was correctly bound to the explicit episode.
    journal.updatedAt=now(); journal.episode=episodeFrom(root,initialEpisode || journal.episode || "");
    journal.history=(journal.history || []).slice(-499);
    const tmp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(tmp,`${JSON.stringify(journal,null,2)}\n`); replaceWithRetry(tmp,file);
    renderStatus(root,journal);
    return journal;
  } finally { try { fs.closeSync(fd); } catch {} fs.rmSync(lock,{force:true}); }
}

export function beginStage(stage,{root=process.cwd(),episode="",next="",command=process.argv.slice(1),details={}}={}) {
  if (!stage || String(stage).trim().length < 2) throw new Error("stage name required");
  const runId=crypto.randomUUID();
  const base={runId,stage:String(stage),status:"started",agent:actor(),episode:episodeFrom(root,episode),pid:process.pid,parentRunId:process.env.PARENT_STAGE_RUN_ID || null,startedAt:now(),updatedAt:now(),next:redact(next),command:(command || []).map(redact),details:redactSecrets(details)};
  mutate(root,journal=>{
    journal.active ||= {};
    for (const [activeRunId, active] of Object.entries(journal.active)) {
      const pidDead = !isAlive(active.pid);
      // A dead owner is not concurrent work, regardless of its stage name. Ctrl-C, host shutdown,
      // or a killed process can leave several nested stage records behind; waiting for each exact
      // stage to be rerun strands the singleton guard. Any normal stage boundary may safely retire
      // those dead records, while live distinct stages remain untouched.
      if (active.stage !== base.stage && !pidDead) continue;
      // PARKED entries were deliberately left waiting on a human (H1 semantic-review yield) --
      // superseding one with a fresh rerun is the intended recovery path, not a stale/dead-run
      // recovery. Clear it plainly rather than fabricating an "interrupted" event that never happened.
      if (active.status === "parked") {
        const superseded={...active,event:"superseded",supersededAt:now(),updatedAt:now()};
        journal.history.push(superseded); indexTerminal(journal,superseded);
        delete journal.active[activeRunId];
        continue;
      }
      const age = Date.now() - Date.parse(active.updatedAt || active.startedAt || 0);
      if (age <= STALE_MS && !pidDead) throw new Error(`stage ${base.stage} already has a fresh active run ${activeRunId}; wait for it or inspect build/STAGE_STATUS.md instead of duplicating it`);
      const interrupted = {...active,status:"interrupted",failedAt:now(),updatedAt:now(),error:pidDead ? `recorded pid ${active.pid} is no longer running (forcibly interrupted before cleanup) -- recovered immediately without waiting out the heartbeat timeout` : "stale heartbeat recovered by an idempotent rerun"};
      journal.history.push({...interrupted,event:"interrupted"});
      indexTerminal(journal,{...interrupted,event:"interrupted"});
      journal.lastFailure = interrupted;
      delete journal.active[activeRunId];
    }
    journal.active[runId]=base;
    journal.history.push({...base,event:"started"});
    return journal;
  }, episode);
  let finished=false;
  const update=(status,payload={})=>mutate(root,journal=>{
    const current=journal.active?.[runId] || base;
    const event={...current,...payload,status,updatedAt:now()};
    const historyEvent={...event,event:status};
    journal.history.push(historyEvent);
    indexTerminal(journal,historyEvent);
    if (status === "completed") { event.completedAt=event.updatedAt; journal.lastCompleted=event; delete journal.active[runId]; }
    else if (status === "failed" || status === "interrupted") { event.failedAt=event.updatedAt; journal.lastFailure=event; delete journal.active[runId]; }
    else journal.active[runId]=event;
    return journal;
  }, episode);
  return {
    runId,
    heartbeat(note="") { if (!finished) update("running",note ? {note:redact(note)} : {}); },
    complete({evidence=[],next:nextOverride="",summary="",details:more={}}={}) {
      if (finished) return; finished=true;
      const proof=(stage==="composition-generation" || stage==="structural-audit")
        ? expandStageEvidenceProofs(root,base.episode,stage,evidence || [],hashPath)
        : (evidence || []).map(value=>{const absolute=assertInside(root,path.resolve(root,value));return {path:path.relative(root,absolute),exists:fs.existsSync(absolute),sha256:hashPath(absolute)};});
      update("completed",{summary:redact(summary),next:redact(nextOverride || next),evidence:proof,details:redactSecrets({...details,...more})});
    },
    fail(error,{next:nextOverride="",details:more={}}={}) { if (finished) return; finished=true; update("failed",{error:redact(error?.message || error),next:redact(nextOverride || next),details:redactSecrets({...details,...more})}); },
    interrupt(reason="process interrupted") { if (finished) return; finished=true; update("interrupted",{error:redact(reason)}); },
    // PARKED (2026-07-27, H1/GATE_HARDENING_AUDIT.md): a deliberate review-yield -- distinct from
    // complete (nothing to review yet) and fail (this is not a defect). No more heartbeats are
    // coming on purpose; renderStatus()/beginStage()'s duplicate-guard both special-case this status
    // so it reads as PARKED, not STALE/INTERRUPTED, and a rerun supersedes it cleanly.
    park(reason="awaiting human review",{next:nextOverride=""}={}) { if (finished) return; finished=true; update("parked",{note:redact(reason),next:redact(nextOverride || next)}); }
  };
}

// Shared exit-code contract (2026-07-27, H1): a stage that yields for mandatory human review
// (not a defect, not completion) exits with this code so stage_runner.mjs can call tracker.park()
// instead of tracker.fail() -- one source of truth so the two sides can never drift apart.
export const REVIEW_YIELD_EXIT_CODE = 42;

// Same reason (2026-08-06): reset_episode.mjs WRITES this stage name into the journal it rewrites,
// and stage_runner.mjs READS it to recognise that the journal was deliberately wiped by an accepted
// final reset (so it must not re-add a completion entry for a run that no longer exists). The
// literal lived independently in both files -- rename it in one and the other silently stops
// recognising the terminal state, leaving a phantom entry in a freshly reset journal.
export const TERMINAL_RESET_STAGE = "accepted-final-reset";

export function readStageJournal(root=process.cwd()) {
  const file=path.join(root,"build","stage_journal.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,"utf8")) : initial(root);
}

// stageTrustworthy (2026-08-02): renderStatus()'s STALE/INTERRUPTED label was, until now, only
// ever displayed (STAGE_STATUS.md) or consulted by beginStage()'s own duplicate-run guard --
// no verify_*/audit_* consumer of a stage's OUTPUT artifact ever asked the journal whether the
// run that produced it actually finished cleanly. In practice pipeline.contract.mjs's own
// hash/mtime/episode checks on each artifact independently caught every real incident so far,
// but that is two unrelated mechanisms happening to both hold, not one connected system -- a
// crash that leaves a byte-valid-but-wrong artifact (e.g. a producer killed mid-write that still
// flushes a complete, parseable, current-episode JSON file just before dying) would satisfy every
// existing check while its OWN journal record still reads STALE/INTERRUPTED. This closes that gap
// by giving downstream checks a direct, named signal instead of relying on it as a side effect.
export function stageTrustworthy(stage,{root=process.cwd(),episode=episodeFrom(root)}={}) {
  episode=episode ? String(episode).toUpperCase() : null;
  const journal=readStageJournal(root);
  for (const active of Object.values(journal.active || {})) {
    if (active.stage !== stage || active.status === "parked" || episode && active.episode !== episode) continue;
    const age=Date.now()-Date.parse(active.updatedAt || active.startedAt || 0);
    if (age > STALE_MS || !isAlive(active.pid)) return {ok:false,reason:`stage "${stage}" has a STALE/INTERRUPTED active run ${active.runId} in build/stage_journal.json -- its output cannot be trusted until the idempotent stage is rerun (see build/STAGE_STATUS.md)`};
    // A FRESH, still-running run used to fall straight through to the history check below, where
    // its own "started"/"running" event is not "failed"/"interrupted" -- so an unfinished stage was
    // reported TRUSTWORTHY and a consumer could bind to a half-written artifact (2026-08-06). In
    // progress is not the same as finished cleanly. The one exception is this very process asking
    // about its own stage (STAGE_RUN_ID), which is a self-check, not a concurrent producer.
    if (active.runId !== String(process.env.STAGE_RUN_ID || "")) return {ok:false,reason:`stage "${stage}" has run ${active.runId} still IN PROGRESS (heartbeat ${active.updatedAt}) -- wait for it to complete; its output is not final yet`};
  }
  const indexed=[];
  for(const [episodeKey,bucket] of Object.entries(journal.terminalIndex || {})) {
    if(!bucket||typeof bucket!=="object"||Array.isArray(bucket)) throw new Error(`stage journal terminalIndex.${episodeKey} is malformed`);
    if((!episode || episodeKey===episode) && Object.prototype.hasOwnProperty.call(bucket,stage)) indexed.push(indexedTerminalEvent(journal,episodeKey,stage));
  }
  const events=[...(journal.history || []).filter(e=>e.stage===stage&&(!episode||e.episode===episode)),...indexed].sort((a,b)=>String(a.updatedAt).localeCompare(String(b.updatedAt)));
  const last=events[events.length-1];
  if (last && (last.event==="failed" || last.event==="interrupted")) return {ok:false,reason:`most recent recorded run of stage "${stage}" ended ${last.event} at ${last.updatedAt} (run ${last.runId}) with no newer completed run -- rerun the idempotent stage before trusting its output`};
  return {ok:true,reason:null};
}
