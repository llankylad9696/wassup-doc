import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {assertValid} from "./lib/schema_check.mjs";
import {redactPersistedSecrets, redactSecretText} from "./lib/secret_redaction.mjs";
import {computeValidationScorecard, validationEpisode, validationPassId, validationStageDefinitions} from "./lib/validation_scorecard.mjs";

const ROOT = process.cwd();
const SCHEMA_FILE = new URL("../schemas/CanaryFixtureV1.schema.json", import.meta.url);
const SCHEMA = JSON.parse(fs.readFileSync(SCHEMA_FILE, "utf8"));
const TEXT_EXTENSIONS = new Set([".json", ".txt", ".md", ".csv", ".tsv", ".xml", ".yaml", ".yml", ".srt", ".vtt"]);
const MEDIA_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".mp4", ".mov", ".webm", ".mkv"]);
const BINARY_KEYS = /^(?:data|base64|bytes|buffer|binary|imageData|videoData|contentBytes)$/i;
function hashFile(file) {
  const descriptor = fs.openSync(file, "r"), hash = crypto.createHash("sha256"), buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytes;
    while ((bytes = fs.readSync(descriptor, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, bytes));
  } finally { fs.closeSync(descriptor); }
  return hash.digest("hex");
}
const safeRel = value => typeof value === "string" && value.length > 0 && !path.isAbsolute(value) && !path.win32.isAbsolute(value) && !value.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..");

function inside(root, relative) {
  if (!safeRel(relative)) throw new Error("path must be a safe project-relative path");
  const base = path.resolve(root), target = path.resolve(base, relative);
  if (!target.startsWith(`${base}${path.sep}`)) throw new Error("path escapes the project root");
  for (let current = target; current !== base; current = path.dirname(current)) {
    try { if (fs.lstatSync(current).isSymbolicLink()) throw new Error("path crosses a symbolic link"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  return target;
}

function readJson(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("canary source must be a regular file");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function expand(relative, episode) { return String(relative).replaceAll("EP###", episode).replaceAll("{episode}", episode); }

function eligibleKind(relative, episode) {
  const extension = path.extname(relative).toLowerCase();
  if (extension === ".mp3" && relative.replaceAll("\\", "/") === `assets/audio/narration/${episode}.mp3`) return "narration-audio";
  if (extension === ".json") return "json";
  return TEXT_EXTENSIONS.has(extension) ? "text" : null;
}

function collectDeclaredFiles(root, episode, definitions) {
  const files = new Map();
  const addFile = relative => {
    const kind = eligibleKind(relative, episode);
    if (!kind) return;
    const file = inside(root, relative);
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`canary source is not a regular file: ${relative}`);
      files.set(relative.replaceAll("\\", "/"), kind);
    } catch (error) { if (error.code !== "ENOENT") throw error; }
  };
  const addTree = relative => {
    const target = inside(root, relative);
    try {
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink()) throw new Error(`canary source is a symbolic link: ${relative}`);
      if (stat.isFile()) { addFile(relative); return; }
      if (!stat.isDirectory()) return;
      for (const entry of fs.readdirSync(target, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
        const child = `${relative.replaceAll("\\", "/")}/${entry.name}`;
        if (entry.isSymbolicLink()) throw new Error(`canary source tree contains a symbolic link: ${child}`);
        if (entry.isDirectory()) addTree(child);
        else if (entry.isFile()) addFile(child);
      }
    } catch (error) { if (error.code !== "ENOENT") throw error; }
  };

  for (const stage of definitions) {
    if (stage.family === "authoring") {
      if (Array.isArray(stage.outputs)) for (const output of stage.outputs) addTree(expand(output, episode));
      continue;
    }
    const receiptPath = (stage.evidence || []).map(item => expand(item, episode))[0];
    if (!receiptPath) continue;
    addFile(receiptPath);
    const receiptFile = inside(root, receiptPath);
    if (!fs.existsSync(receiptFile)) continue;
    const receipt = readJson(receiptFile);
    for (const output of receipt.outputs || []) if (typeof output.path === "string") addTree(output.path);
    for (const output of receipt.outputs || []) if (typeof output.manifestPath === "string") addTree(output.manifestPath);
  }
  addFile(`research/${episode}/authoring_run.json`);
  return [...files].sort(([left], [right]) => left.localeCompare(right)).map(([sourcePath, kind]) => ({sourcePath, kind}));
}

function objectWithoutBinary(value) {
  if (Array.isArray(value)) return value.map(objectWithoutBinary);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !BINARY_KEYS.test(key)).map(([key, item]) => [key, objectWithoutBinary(item)]));
}

function mediaDetails(value) {
  const providerValue = value.providerId ?? value.provider ?? value.source?.providerId ?? value.source?.provider;
  const provider = typeof providerValue === "string" ? providerValue : providerValue?.id;
  const idValue = value.id ?? value.assetId ?? value.mediaId ?? value.candidateId ?? value.source?.id ?? value.source?.assetId;
  const id = typeof idValue === "string" || typeof idValue === "number" ? String(idValue) : "";
  const candidates = [value.localPath, value.mediaPath, value.assetPath, value.filePath, value.path, value.source?.localPath, value.source?.path];
  const rawPath = candidates.find(candidate => typeof candidate === "string" && MEDIA_EXTENSIONS.has(path.extname(candidate).toLowerCase()));
  if (!rawPath || !(provider || id)) return null;
  return {provider: typeof provider === "string" ? provider.trim() : "", id: id.trim(), rawPath, value};
}

function collectMediaRecipes(root, artifactSources, episode) {
  const found = new Map();
  const inspect = value => {
    if (Array.isArray(value)) { for (const item of value) inspect(item); return; }
    if (!value || typeof value !== "object") return;
    const details = mediaDetails(value);
    if (details) {
      if (!details.provider || !details.id) throw new Error(`media recipe for ${details.rawPath} must include provider and id`);
      const relative = details.rawPath.replaceAll("\\", "/");
      let resolved = relative;
      if (path.isAbsolute(details.rawPath) || path.win32.isAbsolute(details.rawPath)) {
        const relativeToRoot = path.relative(path.resolve(root), path.resolve(details.rawPath));
        if (!relativeToRoot || relativeToRoot.startsWith("..") || path.isAbsolute(relativeToRoot)) throw new Error("media recipe points outside the project root");
        resolved = relativeToRoot.replaceAll("\\", "/");
      }
      const file = inside(root, resolved), suppliedHash = String(value.sha256 ?? value.contentHash ?? value.hash ?? "").replace(/^sha256:/i, "");
      let hash = suppliedHash;
      try {
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("referenced source media is not a regular file");
        const actual = hashFile(file);
        if (hash && hash.toLowerCase() !== actual) throw new Error(`media recipe hash mismatch for ${resolved}`);
        hash = actual;
      } catch (error) { if (error.code !== "ENOENT") throw error; }
      if (!/^[a-f0-9]{64}$/i.test(hash)) throw new Error(`media recipe for ${resolved} has no content hash`);
      const recipe = redactPersistedSecrets(objectWithoutBinary(details.value), {root});
      const row = {sourcePath: resolved, sha256: hash.toLowerCase(), provider: details.provider, id: details.id, recipe};
      const prior = found.get(resolved);
      if (prior && (prior.sha256 !== row.sha256 || prior.provider !== row.provider || prior.id !== row.id)) throw new Error(`conflicting media recipes for ${resolved}`);
      found.set(resolved, row);
    }
    for (const item of Object.values(value)) inspect(item);
  };
  for (const relative of artifactSources) {
    if (path.extname(relative).toLowerCase() !== ".json") continue;
    const file = inside(root, relative);
    if (fs.existsSync(file)) inspect(readJson(file));
  }
  return [...found.values()].sort((a, b) => a.sourcePath.localeCompare(b.sourcePath));
}

function copyArtifact(root, outDir, source) {
  const sourceFile = inside(root, source.sourcePath), stat = fs.lstatSync(sourceFile);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`canary source changed type: ${source.sourcePath}`);
  const sha256 = hashFile(sourceFile);
  const fixturePath = `objects/${sha256}.bin`, destination = inside(outDir, fixturePath);
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  if (fs.existsSync(destination) && hashFile(destination) !== sha256) throw new Error("content-addressed canary object collision");
  if (!fs.existsSync(destination)) {
    fs.copyFileSync(sourceFile, destination, fs.constants.COPYFILE_EXCL);
    if (hashFile(destination) !== sha256) throw new Error(`canary source changed while copying: ${source.sourcePath}`);
  }
  return {sourcePath: source.sourcePath, fixturePath, sha256, bytes: stat.size, kind: source.kind};
}

function manifestHash(manifest) {
  const {fixtureId: _fixtureId, ...content} = manifest;
  return crypto.createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

export function captureCanary({root = ROOT, passId, out, now = new Date()} = {}) {
  const project = path.resolve(root), pass = validationPassId(passId), episode = validationEpisode(project);
  const scorecard = computeValidationScorecard({root: project, passId: pass, episode});
  if (scorecard.status !== "CLEAN") throw new Error(`canary capture requires a CLEAN pass; ${scorecard.blockers.length} blocker(s) remain`);
  if (typeof out !== "string" || !out.trim()) throw new Error("--out directory is required");
  const outRelative = path.isAbsolute(out) || path.win32.isAbsolute(out) ? path.relative(project, path.resolve(out)) : out;
  const outDir = inside(project, outRelative);
  fs.mkdirSync(outDir, {recursive: true});
  if (fs.readdirSync(outDir).length) throw new Error("canary output directory must be empty");
  try {
    const sources = collectDeclaredFiles(project, episode, validationStageDefinitions(project));
    const artifacts = sources.map(source => copyArtifact(project, outDir, source));
    const media = collectMediaRecipes(project, sources.map(row => row.sourcePath), episode);
    const manifest = redactPersistedSecrets({
      schemaVersion: "CanaryFixtureV1",
      fixtureId: "sha256:" + "0".repeat(64),
      passId: pass,
      episodeId: episode,
      createdAt: new Date(now).toISOString(),
      artifacts,
      media,
    }, {root: project});
    const fixtureDigest = manifestHash(manifest);
    manifest.fixtureId = `sha256:${fixtureDigest}`;
    assertValid(manifest, SCHEMA, "CanaryFixtureV1");
    const manifestName = `canary-${fixtureDigest}.json`, manifestPath = inside(outDir, manifestName);
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, {flag: "wx"});
    return {manifestPath: path.relative(project, manifestPath).replaceAll("\\", "/"), fixtureId: manifest.fixtureId, artifacts: artifacts.length, media: media.length};
  } catch (error) {
    fs.rmSync(outDir, {recursive: true, force: true});
    throw error;
  }
}

export function verifyCanary({root = ROOT, directory} = {}) {
  if (typeof directory !== "string" || !directory.trim()) throw new Error("fixture directory is required");
  const project = path.resolve(root), relative = path.isAbsolute(directory) || path.win32.isAbsolute(directory) ? path.relative(project, path.resolve(directory)) : directory;
  const dir = inside(project, relative), stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("fixture path must be a regular directory");
  const names = fs.readdirSync(dir), manifests = names.filter(name => /^canary-[a-f0-9]{64}\.json$/u.test(name));
  if (manifests.length !== 1) throw new Error("fixture directory must contain exactly one content-addressed canary manifest");
  if (names.some(name => !manifests.includes(name) && name !== "objects")) throw new Error("fixture contains an untracked top-level entry");
  const manifestFile = inside(dir, manifests[0]), manifest = readJson(manifestFile);
  assertValid(manifest, SCHEMA, "CanaryFixtureV1");
  const digest = manifestHash(manifest);
  if (manifest.fixtureId !== `sha256:${digest}` || manifests[0] !== `canary-${digest}.json`) throw new Error("canary manifest content hash mismatch");
  const listed = new Set();
  for (const artifact of manifest.artifacts) {
    const file = inside(dir, artifact.fixturePath), fileStat = fs.lstatSync(file);
    if (!fileStat.isFile() || fileStat.isSymbolicLink()) throw new Error(`canary artifact is not a regular file: ${artifact.fixturePath}`);
    if (hashFile(file) !== artifact.sha256 || fileStat.size !== artifact.bytes) throw new Error(`canary artifact hash or size mismatch: ${artifact.fixturePath}`);
    listed.add(artifact.fixturePath);
  }
  const actualObjects = [];
  const walk = (folder, prefix = "") => {
    for (const entry of fs.readdirSync(folder, {withFileTypes: true})) {
      const file = path.join(folder, entry.name), relPath = `${prefix}${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error("canary fixture contains a symbolic link");
      if (entry.isDirectory()) walk(file, `${relPath}/`);
      else if (entry.isFile()) actualObjects.push(relPath);
    }
  };
  const objects = inside(dir, "objects");
  if (fs.existsSync(objects)) walk(objects, "objects/");
  if (actualObjects.length !== listed.size || actualObjects.some(file => !listed.has(file))) throw new Error("fixture contains an unlisted or missing copied artifact");
  for (const recipe of manifest.media) {
    if (typeof recipe.provider !== "string" || !recipe.provider.trim() || typeof recipe.id !== "string" || !recipe.id.trim()) throw new Error("media recipe is missing provider or id");
    if (!/^[a-f0-9]{64}$/u.test(recipe.sha256)) throw new Error("media recipe content hash is malformed");
  }
  return {ok: true, fixtureId: manifest.fixtureId, artifacts: manifest.artifacts.length, media: manifest.media.length};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args[0] === "--verify" && args.length === 2) process.stdout.write(`${JSON.stringify(verifyCanary({directory: args[1]}))}\n`);
    else if (args.length === 5 && args[0] === "--pass" && args[2] === "--out" && args[4] === "capture") process.stdout.write(`${JSON.stringify(captureCanary({passId: args[1], out: args[3]}))}\n`);
    else throw new Error("usage: canary_capture.mjs --pass <id> --out <dir> capture | --verify <dir>");
  } catch (error) {
    process.stderr.write(`${redactSecretText(String(error?.message || error))}\n`);
    process.exitCode = 1;
  }
}
