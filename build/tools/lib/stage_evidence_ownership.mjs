import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { assertInside, sha256File } from "./files.mjs";
import { resolveEpisodeMode, sliceBasename } from "./episode_mode.mjs";
import { resolveMediaTool } from "./media_tool_resolver.mjs";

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
  const rows = [...source.matchAll(/id:\s*['"](ch[^'"]+)['"],\s*start:\s*([\d.]+),\s*end:\s*([\d.]+)/g)]
    .map(match => ({id:match[1], start:Number(match[2]), end:Number(match[3])}));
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
    const ffprobe = resolveMediaTool("ffprobe").path;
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