import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SOURCE_DIRECTORIES = ["build/tools", "build/contracts", "engine"];
const SOURCE_FILES = ["build/gen.mjs", "package.json", "production/EXECUTION_MAP.json"];
const TEXT_EXTENSIONS = new Set([".css", ".html", ".js", ".json", ".md", ".mjs", ".srt", ".txt", ".xml"]);

function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function copyTextDirectory(sourceRoot, relativeDirectory, targetRoot, manifest) {
  const source = path.join(sourceRoot, ...relativeDirectory.split("/"));
  const target = path.join(targetRoot, ...relativeDirectory.split("/"));
  let copied = 0;
  if (!fs.existsSync(source)) return copied;
  const walk = (from, to) => {
    const info = fs.lstatSync(from);
    if (info.isSymbolicLink()) throw new Error(`engine overlay refuses a symbolic link: ${path.relative(sourceRoot, from)}`);
    if (info.isDirectory()) {
      fs.mkdirSync(to, {recursive: true});
      for (const entry of fs.readdirSync(from, {withFileTypes: true})) walk(path.join(from, entry.name), path.join(to, entry.name));
      return;
    }
    if (!info.isFile() || !TEXT_EXTENSIONS.has(path.extname(from).toLowerCase())) return;
    const targetInfo = fs.existsSync(to) ? fs.lstatSync(to) : null;
    if (targetInfo?.isSymbolicLink() || targetInfo && !targetInfo.isFile()) throw new Error(`engine overlay target is not a regular file: ${path.relative(targetRoot, to)}`);
    fs.mkdirSync(path.dirname(to), {recursive: true});
    fs.copyFileSync(from, to);
    manifest.push({path: path.relative(sourceRoot, from).replaceAll("\\", "/"), sha256: sha256File(from)});
    copied += 1;
  };
  walk(source, target);
  return copied;
}

export function overlayShadowEngineSources({engineRoot, shadowRoot} = {}) {
  const sourceRoot = path.resolve(engineRoot || "");
  const targetRoot = path.resolve(shadowRoot || "");
  if (!engineRoot || !shadowRoot || sourceRoot === targetRoot) throw new Error("shadow engine overlay requires distinct engine and shadow roots");
  let filesCopied = 0;
  const sourceManifest = [];
  for (const relative of SOURCE_DIRECTORIES) filesCopied += copyTextDirectory(sourceRoot, relative, targetRoot, sourceManifest);
  const files = [];
  for (const relative of SOURCE_FILES) {
    const source = path.join(sourceRoot, ...relative.split("/"));
    const target = path.join(targetRoot, ...relative.split("/"));
    if (!fs.existsSync(source)) continue;
    const targetInfo = fs.existsSync(target) ? fs.lstatSync(target) : null;
    if (targetInfo?.isSymbolicLink() || targetInfo && !targetInfo.isFile()) throw new Error(`engine overlay target is not a regular file: ${relative}`);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(source, target);
    filesCopied += 1;
    files.push({path: relative, sha256: sha256File(source)});
    sourceManifest.push({path: relative, sha256: sha256File(source)});
  }
  const identity = crypto.createHash("sha256");
  for (const file of sourceManifest.sort((a, b) => a.path.localeCompare(b.path))) identity.update(`${file.path}\0${file.sha256}\n`);
  return {filesCopied, sourceRoots: [...SOURCE_DIRECTORIES, ...SOURCE_FILES], entryFileHashes: files, sourceFileCount: sourceManifest.length, identitySha256: identity.digest("hex")};
}
