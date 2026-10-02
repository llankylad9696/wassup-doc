import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {computeCanonicalReportHash} from "./stage_input_fingerprint.mjs";

const HASH = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const STAGES = ["S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08"];
function fixedStatements(episodeId) {
  return [
    "S01-S08 were not rerun. Available configured artifacts were retained in place; missing configured artifacts are recorded explicitly.",
    `Stage IDs identify configured inventory associations; they do not certify stage completion or ${episodeId} applicability.`,
    "W272 readiness certifies completion of this baseline inventory and its validation only. It does not certify complete S01-S08 evidence, production readiness, or authorization to restart Hoover.",
  ];
}

function rootPath(repoRoot) {
  return path.resolve(repoRoot instanceof URL ? fileURLToPath(repoRoot) : repoRoot);
}

function safeRelative(relativePath, label = "artifact") {
  if (typeof relativePath !== "string" || !relativePath || path.isAbsolute(relativePath) || path.win32.isAbsolute(relativePath))
    throw new Error(`unsafe ${label} path: ${relativePath}`);
  const parts = relativePath.replaceAll("\\", "/").split("/");
  if (parts.some(part => !part || part === "." || part === "..")) throw new Error(`unsafe ${label} path: ${relativePath}`);
  return parts;
}

function assertConfig(config) {
  const required = ["schemaVersion", "orderId", "episodeId", "hashAlgorithm", "followSymlinks", "missingArtifactPolicy", "reportPath", "manifestPath", "scriptPath", "narrationPath", "transcriptPath", "artifactPaths"];
  if (!config || typeof config !== "object" || required.some(key => !Object.hasOwn(config, key)) ||
      config.schemaVersion !== "W260-BaselineConfigV2" || typeof config.orderId !== "string" || !config.orderId ||
      typeof config.episodeId !== "string" || !config.episodeId || config.hashAlgorithm !== "sha256" ||
      config.followSymlinks !== false || config.missingArtifactPolicy !== "record" || !Array.isArray(config.artifactPaths) || !config.artifactPaths.length)
    throw new Error("invalid W260 baseline configuration");
  for (const key of ["reportPath", "manifestPath", "scriptPath", "narrationPath", "transcriptPath"]) safeRelative(config[key], key);
  const seen = new Set();
  for (const row of config.artifactPaths) {
    if (!row || typeof row.path !== "string" || !Array.isArray(row.stageIds) || !row.stageIds.length || row.stageIds.some(id => typeof id !== "string" || !/^S\d{2}$/.test(id)) || typeof row.kind !== "string" || !row.kind || seen.has(row.path))
      throw new Error("invalid or duplicate configured artifact");
    safeRelative(row.path);
    seen.add(row.path);
  }
  if (seen.has(config.manifestPath)) throw new Error("manifest must not appear in artifact inventory");
  for (const identityPath of [config.scriptPath, config.narrationPath, config.transcriptPath])
    if (!seen.has(identityPath)) throw new Error(`identity path is not in artifact inventory: ${identityPath}`);
  if (!STAGES.every(stage => config.artifactPaths.some(row => row.stageIds.includes(stage)))) throw new Error("configured inventory must cover S01 through S08");
}

async function inspectPath(repoRoot, relativePath) {
  const root = await fs.realpath(rootPath(repoRoot));
  const parts = safeRelative(relativePath);
  let current = root;
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]);
    let stat;
    try { stat = await fs.lstat(current); }
    catch (error) {
      // ENOENT at a component means the configured path is absent. ENOTDIR means an existing
      // non-directory parent and must remain an error. Dangling symlinks are seen by lstat.
      if (error?.code === "ENOENT") return {status: "missing", absolutePath: current};
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error(`symlink component is not allowed: ${relativePath}`);
    const final = i === parts.length - 1;
    if (!final && !stat.isDirectory()) throw new Error(`non-directory parent in artifact path: ${relativePath}`);
    if (final && !stat.isFile()) throw new Error(`artifact is not a regular file: ${relativePath}`);
  }
  const absolutePath = path.resolve(root, ...parts);
  const relative = path.relative(root, absolutePath);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error(`artifact escapes repository: ${relativePath}`);
  return {status: "retained", absolutePath};
}

export async function hashRetainedArtifact({repoRoot, relativePath}) {
  const inspected = await inspectPath(repoRoot, relativePath);
  if (inspected.status !== "retained") throw new Error(`artifact is missing: ${relativePath}`);
  const bytes = await fs.readFile(inspected.absolutePath);
  const after = await fs.lstat(inspected.absolutePath);
  if (!after.isFile() || after.isSymbolicLink()) throw new Error(`artifact changed type while reading: ${relativePath}`);
  const {createHash} = await import("node:crypto");
  return {bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex")};
}

function readinessFrom(reportText) {
  const lines = typeof reportText === "string" ? reportText.trimEnd().split(/\r?\n/) : [];
  const matches = lines.filter(line => /^W272-READY-TO-SHIP: (yes|no)$/.test(line));
  return matches.length === 1 && lines.at(-1) === matches[0] ? matches[0].match(/^W272-READY-TO-SHIP: (yes|no)$/)[1] : "no";
}
function validReadiness(reportText) {
  const lines = typeof reportText === "string" ? reportText.trimEnd().split(/\r?\n/) : [];
  const matches = lines.filter(line => /^W272-READY-TO-SHIP: (yes|no)$/.test(line));
  return matches.length === 1 && lines.at(-1) === matches[0];
}

function tableFor(manifest) {
  return manifest.artifacts.map(row => `| ${row.stageIds.join(", ")} | ${row.path} | ${row.kind} | ${row.status} | ${row.bytes === null ? "null" : row.bytes} | ${row.sha256 === null ? "null" : row.sha256} |`);
}

function reportFields(manifest) {
  return [
    `engineCommit: ${manifest.engineCommit}`,
    `scriptHash: ${manifest.scriptHash === null ? "null" : manifest.scriptHash}`,
    `narrationHash: ${manifest.narrationHash === null ? "null" : manifest.narrationHash}`,
    `transcriptHash: ${manifest.transcriptHash === null ? "null" : manifest.transcriptHash}`,
    `baselineReportHash: ${manifest.baselineReportHash}`,
    `artifactAvailability: ${manifest.artifactAvailability}`,
    `manifestPath: ${manifest.reportManifestPath || "plan/orders/W260/W260.retained_artifacts.json"}`,
  ];
}

/** Refresh the fixed report fields/table while retaining all unrelated report prose. */
export function refreshBaselineReport(reportText, manifest, readiness = readinessFrom(reportText)) {
  if (!manifest || !Array.isArray(manifest.artifacts) || !["yes", "no"].includes(readiness)) throw new Error("invalid report refresh input");
  const fields = reportFields(manifest);
  let text = typeof reportText === "string" ? reportText : "";
  const fieldNames = ["engineCommit", "scriptHash", "narrationHash", "transcriptHash", "baselineReportHash", "artifactAvailability", "manifestPath"];
  for (const [index, name] of fieldNames.entries()) {
    const re = new RegExp(`^${name}:[ \\t]*.*$`, "gm");
    const matches = [...text.matchAll(re)];
    if (matches.length > 1) throw new Error(`report must contain exactly one ${name} field`);
    if (matches.length === 1) text = text.replace(re, fields[index]);
    else if (!text.trim()) text = `# W260 retained evidence baseline\n\n${fields.join("\n")}\n`;
    else throw new Error(`report is missing ${name}`);
  }
  const header = "| stageIds | path | kind | status | bytes | sha256 |";
  const headerIndex = text.indexOf(header);
  if (headerIndex < 0) {
    text = `${text.trimEnd()}\n\n${header}\n| --- | --- | --- | --- | ---: | --- |\n${tableFor(manifest).join("\n")}\n`;
  } else {
    const lines = text.split(/(?<=\n)/);
    const headerLine = lines.findIndex(line => line.replace(/\r?\n$/, "") === header);
    if (headerLine < 0 || lines[headerLine + 1]?.replace(/\r?\n$/, "") !== "| --- | --- | --- | --- | ---: | --- |") throw new Error("report artifact table header is malformed");
    let end = headerLine + 2;
    while (end < lines.length && /^\|/.test(lines[end])) end++;
    lines.splice(headerLine + 2, end - headerLine - 2, ...tableFor(manifest).map(line => `${line}\n`));
    text = lines.join("");
  }
  const statements = fixedStatements(manifest.episodeId);
  text = text.split(/\r?\n/).filter(line =>
    !/^S01.*were not rerun/.test(line) && !/^Stage IDs identify configured inventory associations;/.test(line) &&
    !/^W272 readiness certifies completion/.test(line)
  ).join("\n");
  text = text.replace(/\n*\| stageIds \|/, `\n\n${statements.join("\n\n")}\n\n| stageIds |`);
  const readinessLines = text.split(/\r?\n/).filter(line => /^W272-READY-TO-SHIP: (yes|no)$/.test(line));
  if (readinessLines.length > 1) throw new Error("report must contain exactly one readiness marker");
  text = text.replace(/\n?W272-READY-TO-SHIP: (?:yes|no)\s*$/m, "").trimEnd();
  return `${text}\n\nW272-READY-TO-SHIP: ${readiness}\n`;
}

export function renderBaselineReport(manifest, readiness = "no", reportText = "") {
  if (!manifest || !["yes", "no"].includes(readiness)) throw new Error("readiness must be yes or no");
  const source = reportText || "";
  return refreshBaselineReport(source, manifest, readiness);
}

function identityHash(artifacts, targetPath) {
  return artifacts.find(row => row.path === targetPath)?.sha256 ?? null;
}

export async function createRetainedEvidenceManifest({repoRoot, config, engineCommit, reportText = ""}) {
  assertConfig(config);
  if (!COMMIT.test(engineCommit || "")) throw new Error("engineCommit must be a lowercase 40-character commit");
  const artifacts = [];
  for (const configured of config.artifactPaths) {
    const inspected = await inspectPath(repoRoot, configured.path);
    if (inspected.status === "missing") {
      artifacts.push({...configured, status: "missing", bytes: null, sha256: null});
      continue;
    }
    const record = await hashRetainedArtifact({repoRoot, relativePath: configured.path});
    artifacts.push({...configured, status: "retained", bytes: record.bytes, sha256: record.sha256});
  }
  const manifest = {
    schemaVersion: "W260-RetainedEvidenceV2", orderId: config.orderId, episodeId: config.episodeId,
    hashAlgorithm: config.hashAlgorithm, engineCommit,
    artifactAvailability: artifacts.every(row => row.status === "retained") ? "complete" : "incomplete",
    scriptHash: identityHash(artifacts, config.scriptPath), narrationHash: identityHash(artifacts, config.narrationPath),
    transcriptHash: identityHash(artifacts, config.transcriptPath), baselineReportHash: "0".repeat(64),
    reportPath: config.reportPath, artifacts,
  };
  const ready = readinessFrom(reportText);
  const rendered = renderBaselineReport({...manifest, reportManifestPath: config.manifestPath}, ready, reportText);
  manifest.baselineReportHash = computeCanonicalReportHash(rendered);
  return manifest;
}

function reportErrors(manifest, config, reportText, errors, allowReportHashRefresh) {
  if (typeof reportText !== "string") { errors.push("report text is missing"); return; }
  try {
    const stored = [...reportText.matchAll(/^baselineReportHash:[ \t]*([0-9a-f]{64})[ \t]*\r?$/gm)];
    if (stored.length !== 1) errors.push("report must contain exactly one valid baselineReportHash field");
    else {
      if (stored[0][1] !== manifest.baselineReportHash) errors.push("report baselineReportHash does not match manifest");
      if (!allowReportHashRefresh && stored[0][1] !== computeCanonicalReportHash(reportText)) errors.push("report baselineReportHash does not match canonical report hash");
      if (!allowReportHashRefresh && manifest.baselineReportHash !== computeCanonicalReportHash(reportText)) errors.push("manifest baselineReportHash does not match canonical report hash");
    }
    if (!validReadiness(reportText)) errors.push("readiness marker must be the single final line");
    renderBaselineReport({...manifest, baselineReportHash: manifest.baselineReportHash, reportManifestPath: config.manifestPath}, readinessFrom(reportText), reportText);
    const actualLines = reportText.split(/\r?\n/);
    for (const field of reportFields({...manifest, reportManifestPath: config.manifestPath})) {
      const [name] = field.split(":");
      if (actualLines.filter(line => line.startsWith(`${name}:`)).length !== 1 || !actualLines.includes(field)) errors.push(`report field does not match manifest: ${name}`);
    }
    for (const statement of fixedStatements(config.episodeId)) if (!reportText.includes(statement)) errors.push(`report is missing required statement: ${statement}`);
    const headerIndex = actualLines.indexOf("| stageIds | path | kind | status | bytes | sha256 |");
    const tableRows = headerIndex < 0 ? [] : actualLines.slice(headerIndex + 2).filter(line => line.startsWith("|"));
    if (headerIndex < 0 || tableRows.join("\n") !== tableFor(manifest).join("\n")) errors.push("report artifact table does not match manifest");
    // Verify report refresh did not hide malformed/doubled readiness markers.
    if (actualLines.filter(line => /^W272-READY-TO-SHIP: (yes|no)$/.test(line)).length !== 1 || reportText.trimEnd().split(/\r?\n/).at(-1) !== `W272-READY-TO-SHIP: ${readinessFrom(reportText)}`) errors.push("readiness marker must be the single final line");
  } catch (error) { errors.push(`report validation failed: ${error.message}`); }
}

export async function validateRetainedEvidenceManifest({repoRoot, config, manifest, reportText, expectedEngineCommit, allowReportHashRefresh = false}) {
  const errors = [];
  try { assertConfig(config); } catch (error) { errors.push(error.message); return {ok: false, errors}; }
  if (!manifest || manifest.schemaVersion !== "W260-RetainedEvidenceV2" || manifest.orderId !== config.orderId || manifest.episodeId !== config.episodeId || manifest.hashAlgorithm !== config.hashAlgorithm) errors.push("manifest schema or identity is invalid");
  if (!COMMIT.test(manifest?.engineCommit || "")) errors.push("engineCommit is invalid");
  if (expectedEngineCommit && manifest?.engineCommit !== expectedEngineCommit) errors.push("engineCommit does not match expected commit");
  if (manifest?.reportPath !== config.reportPath) errors.push("report path does not match configuration");
  const entries = Array.isArray(manifest?.artifacts) ? manifest.artifacts : [];
  if (entries.length !== config.artifactPaths.length) errors.push("manifest inventory length does not match configuration");
  for (const [index, configured] of config.artifactPaths.entries()) {
    const entry = entries[index];
    if (!entry) { errors.push(`manifest omits ${configured.path}`); continue; }
    if (entry.path !== configured.path) errors.push(`manifest inventory order mismatch at ${configured.path}`);
    if (JSON.stringify(entry.stageIds) !== JSON.stringify(configured.stageIds) || entry.kind !== configured.kind) errors.push(`configured association mismatch: ${configured.path}`);
    try {
      const inspected = await inspectPath(repoRoot, configured.path);
      if (entry.status === "missing") {
        if (entry.bytes !== null || entry.sha256 !== null) errors.push(`missing entry must use null size and hash: ${configured.path}`);
        if (inspected.status !== "missing") errors.push(`missing artifact has appeared: ${configured.path}`);
      } else if (entry.status === "retained") {
        if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || !HASH.test(entry.sha256 || "")) errors.push(`retained entry fields are invalid: ${configured.path}`);
        else if (inspected.status !== "retained") errors.push(`retained artifact disappeared: ${configured.path}`);
        else {
          const current = await hashRetainedArtifact({repoRoot, relativePath: configured.path});
          if (current.bytes !== entry.bytes || current.sha256 !== entry.sha256) errors.push(`retained artifact changed: ${configured.path}`);
        }
      } else errors.push(`invalid availability status: ${configured.path}`);
    } catch (error) { errors.push(`${configured.path}: ${error.message}`); }
  }
  const availability = entries.length === config.artifactPaths.length && entries.every(entry => entry?.status === "retained") ? "complete" : "incomplete";
  if (manifest?.artifactAvailability !== availability) errors.push("artifactAvailability does not match inventory");
  for (const [field, configuredPath] of [["scriptHash", config.scriptPath], ["narrationHash", config.narrationPath], ["transcriptHash", config.transcriptPath]]) {
    const expected = entries.find(entry => entry?.path === configuredPath)?.sha256 ?? null;
    if (manifest?.[field] !== expected || (expected !== null && !HASH.test(expected))) errors.push(`${field} does not match its retained artifact`);
  }
  if (!HASH.test(manifest?.baselineReportHash || "")) errors.push("baselineReportHash is invalid");
  reportErrors(manifest || {}, config, reportText, errors, allowReportHashRefresh);
  return {ok: errors.length === 0, errors};
}
