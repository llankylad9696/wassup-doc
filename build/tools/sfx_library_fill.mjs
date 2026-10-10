#!/usr/bin/env node
// Manual, bounded acquisition only. Never invoked by production sourcing.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {normalizeArchivalRights} from "./lib/providers/archival_sources.mjs";
import {buildFreesoundSearchParams} from "./lib/provider_clients.mjs";
import {CUE_KINDS} from "./lib/sfx_cues.mjs";
import {renameWithRetry} from "./lib/files.mjs";

const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
function safePath(root, relative) {
  const target = path.resolve(root, relative);
  if (!target.startsWith(path.resolve(root) + path.sep)) throw new Error("Path escapes project");
  let cursor = path.resolve(root);
  for (const part of path.relative(cursor, target).split(path.sep)) {
    cursor = path.join(cursor, part);
    if (fs.existsSync(cursor) && fs.lstatSync(cursor).isSymbolicLink()) throw new Error("Symlink refused");
  }
  return target;
}
function atomicJson(file, value) {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", {flag: "wx"});
  renameWithRetry(temp, file, {removeSourceOnFailure: true});
}
async function boundedResponse(response, maxBytes) {
  if (!response.ok) throw new Error(`Freesound HTTP ${response.status}`);
  const parts = []; let total = 0;
  for await (const part of response.body) {
    total += part.byteLength;
    if (total > maxBytes) throw new Error("Response exceeds configured byte limit");
    parts.push(Buffer.from(part));
  }
  return Buffer.concat(parts);
}

export async function fillSfxLibrary({root = process.cwd(), query, kind, limit = 10, assetClass,
  env = process.env, fetchImpl = globalThis.fetch} = {}) {
  root = path.resolve(root);
  if (assetClass !== "sfx" || !CUE_KINDS.includes(kind) || !String(query || "").trim() || !Number.isInteger(limit) || limit < 1 || limit > 150)
    throw new Error("Declare --asset-class sfx, a valid --kind, --query and --limit (1..150)");
  const policy = JSON.parse(fs.readFileSync(safePath(root, "build/config/disk_budget.json"), "utf8")).smallAssetPersistence;
  if (!policy?.allowedClasses?.sfx?.includes("audio") || !Number.isSafeInteger(policy.maxFileBytes) || policy.maxFileBytes <= 0 || !Number.isSafeInteger(policy.maxTotalBytes) || policy.maxTotalBytes <= 0)
    throw new Error("Invalid small-asset persistence budget");
  const manifest = safePath(root, "production/OWNED_SFX_LIBRARY.json");
  if (!policy.externalManifestPaths?.includes("production/OWNED_SFX_LIBRARY.json")) throw new Error("SFX manifest is not retained by disk policy");
  const library = JSON.parse(fs.readFileSync(manifest, "utf8"));
  if (!Array.isArray(library.cues) || !Array.isArray(library.review?.reviewedCueNames)) throw new Error("Malformed SFX library");
  const directory = safePath(root, policy.libraryPath);
  fs.mkdirSync(directory, {recursive: true});
  const lock = safePath(root, `${policy.libraryPath}/.freesound-fill.lock`);
  const lockFd = fs.openSync(lock, "wx");
  try {
    const files = new Map();
    function measure(file) {
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) throw new Error("Symlink refused");
      if (stat.isDirectory()) { for (const name of fs.readdirSync(file)) measure(safePath(root, path.relative(root, path.join(file, name)))); }
      else if (stat.isFile()) {
        if (stat.size > policy.maxFileBytes) throw new Error("Small-asset per-file budget exceeded");
        files.set(file, stat.size);
      }
    }
    measure(directory);
    function references(value) {
      if (!value || typeof value !== "object") return;
      if (value.assetClass && value.file) measure(safePath(root, value.file));
      if (value.smallAssetPath) measure(safePath(root, value.smallAssetPath));
      for (const child of Object.values(value)) if (child && typeof child === "object") references(child);
    }
    for (const relative of [...policy.externalManifestPaths, "build/media_library/index.json"]) {
      const file = safePath(root, relative);
      if (fs.existsSync(file)) references(JSON.parse(fs.readFileSync(file, "utf8")));
    }
    let total = [...files.values()].reduce((a, b) => a + b, 0);
    if (total > policy.maxTotalBytes) throw new Error("Small-asset total budget exceeded");
    const token = env.FREESOUND_API_KEY;
    if (!token) throw new Error("FREESOUND_API_KEY missing");
    const json = async url => JSON.parse((await boundedResponse(await fetchImpl(url, {
      headers: {authorization: `Token ${token}`, accept: "application/json"}, redirect: "error", signal: AbortSignal.timeout(30000),
    }), 2 * 1024 * 1024)).toString("utf8"));
    const search = buildFreesoundSearchParams({query, limit, nativeQuery: {params: {filter: 'license:"Creative Commons 0"'}}});
    const result = await json(search.url);
    if (!Array.isArray(result.results)) throw new Error("Malformed Freesound search response");
    const report = {added: [], reused: [], refused: []};
    for (const hit of result.results.slice(0, limit)) {
      const id = String(hit.id);
      if (!/^\d+$/.test(id)) throw new Error("Malformed sound ID");
      // The search filter is not evidence: fetch and recheck every individual sound.
      const sound = await json(`https://freesound.org/apiv2/sounds/${id}/`);
      const name = `freesound-${id}`;
      if (String(sound.id) !== id || normalizeArchivalRights("freesound", sound.license).license !== "cc0" || !String(sound.username || "").trim()) {
        const prior = library.cues.find(row => row.name === name);
        if (prior) { prior.status = "rights-revoked"; library.review.reviewedCueNames = library.review.reviewedCueNames.filter(value => value !== name); atomicJson(manifest, library); }
        report.refused.push(id); continue;
      }
      const prior = library.cues.find(row => row.name === name);
      if (prior) {
        const file = safePath(root, prior.file);
        if (prior.status !== "approved" || prior.licenseUri !== sound.license || prior.uploader !== sound.username || hash(fs.readFileSync(file)) !== prior.sha256) throw new Error("Existing SFX provenance mismatch");
        report.reused.push(id); continue;
      }
      const preview = sound.previews?.["preview-hq-mp3"];
      if (!Number.isFinite(sound.duration) || sound.duration <= 0) throw new Error("Missing sound duration");
      const url = new URL(preview);
      if (url.protocol !== "https:" || !(url.hostname === "freesound.org" || url.hostname.endsWith(".freesound.org")) || url.username || url.password) throw new Error("Untrusted Freesound preview URL");
      const bytes = await boundedResponse(await fetchImpl(url.href, {signal: AbortSignal.timeout(30000), redirect: "error"}), policy.maxFileBytes);
      if (!bytes.length || total + (files.has(safePath(root, `${policy.libraryPath}/${name}.mp3`)) ? 0 : bytes.length) > policy.maxTotalBytes) throw new Error("Small-asset byte budget exceeded");
      const relative = `${policy.libraryPath}/${name}.mp3`;
      const file = safePath(root, relative);
      const sha256 = hash(bytes);
      if (fs.existsSync(file)) {
        if (hash(fs.readFileSync(file)) !== sha256) throw new Error("Unindexed SFX file conflicts with download");
      } else { fs.writeFileSync(file, bytes, {flag: "wx"}); total += bytes.length; }
      const sourceUrl = `https://freesound.org/s/${id}/`;
      library.cues.push({name, kind, roles: [kind], status: "approved", assetClass, mediaType: "audio", provider: "freesound",
        file: relative, directUrl: pathToFileURL(file).href, sourceUrl, freesoundId: id, license: "cc0", licenseUri: sound.license,
        uploader: sound.username, sha256, durationSeconds: sound.duration, description: String(sound.description || ""),
        tags: sound.tags || [], attribution: `${sound.username}; ${sourceUrl}`, rightsStatement: sound.license,
        provenance: {id, licenseUri: sound.license, uploader: sound.username, sha256, retrievedAt: new Date().toISOString()}});
      library.review.reviewedCueNames.push(name);
      library.status = "ready";
      atomicJson(manifest, library);
      report.added.push(id);
    }
    return report;
  } finally { fs.closeSync(lockFd); fs.unlinkSync(lock); }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2), value = key => args.includes(key) ? args[args.indexOf(key) + 1] : undefined;
  if (args.includes("--help")) console.log("node build/tools/sfx_library_fill.mjs --query whoosh --kind whoosh --limit 10 --asset-class sfx");
  else try { console.log(JSON.stringify(await fillSfxLibrary({query: value("--query"), kind: value("--kind"), limit: Number(value("--limit") || 10), assetClass: value("--asset-class")}))); }
  catch { console.error("SFX fill failed; inspect inputs, credential availability, rights and disk budget. No provider error details emitted."); process.exitCode = 1; }
}
