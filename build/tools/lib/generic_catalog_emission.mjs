import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {applyGenericCatalogBindings, resolveGenericCatalogEmission, verifyCatalogRegistryFiles} from "./hyperframes_catalog.mjs";
import {renameWithRetry} from "./files.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const normalize = value => String(value).replaceAll("\\", "/");
const within = (parent, child) => {
  const relative = path.relative(parent, child);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

function assertNoSymlinkPath(root, target) {
  const rootPath = fs.realpathSync(root), absolute = path.resolve(target);
  if (!within(rootPath, absolute)) throw new Error(`catalog emission path escaped project root: ${target}`);
  let cursor = rootPath;
  for (const segment of path.relative(rootPath, absolute).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, segment);
    try {
      if (fs.lstatSync(cursor).isSymbolicLink()) throw new Error(`catalog emission path contains a symlink or junction: ${target}`);
      const real = fs.realpathSync(cursor);
      if (!within(rootPath, real)) throw new Error(`catalog emission path resolves outside project root: ${target}`);
      cursor = real;
    } catch (error) {
      if (error?.code === "ENOENT") break;
      throw error;
    }
  }
  return absolute;
}

function ensureDirectory(root, target) {
  const absolute = assertNoSymlinkPath(root, target);
  const relative = path.relative(fs.realpathSync(root), absolute);
  let cursor = fs.realpathSync(root);
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, segment);
    try { fs.mkdirSync(cursor); }
    catch (error) { if (error?.code !== "EEXIST") throw error; }
    assertNoSymlinkPath(root, cursor);
  }
  return absolute;
}

function escape(value) {
  return String(value).replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
}

export function catalogIsolationCsp() {
  return "default-src 'self' data:; base-uri 'none'; object-src 'none'; form-action 'none'; connect-src 'none'; img-src 'self' data:; media-src 'self' data:; frame-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; font-src 'self' data:";
}

function addCatalogCsp(html) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${catalogIsolationCsp()}">`;
  if (/<head\b[^>]*>/i.test(html)) return html.replace(/<head\b[^>]*>/i, match => `${match}${meta}`);
  if (/<html\b[^>]*>/i.test(html)) return html.replace(/<html\b[^>]*>/i, match => `${match}<head>${meta}</head>`);
  return `<!doctype html><html><head>${meta}</head><body>${html}</body></html>`;
}

function atomicWrite(file, contents) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  if (fs.existsSync(file)) {
    if (fs.readFileSync(file).equals(Buffer.isBuffer(contents) ? contents : Buffer.from(contents))) return;
    throw new Error(`catalog emission has an unexpected existing file: ${file}`);
  }
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, contents, {flag: "wx"});
  renameWithRetry(temp, file, {removeSourceOnFailure: true});
}

function verifiedSourceFiles(root, media) {
  const current = resolveGenericCatalogEmission({root, media});
  const item = media.catalogItem;
  const verified = verifyCatalogRegistryFiles({root, item: {id: item.id, version: item.version, compatibility: {pinnedHyperFrames: JSON.parse(fs.readFileSync(path.join(root, "build/config/hyperframes_registry_hashes.json"), "utf8")).pinnedHyperFramesVersion}}, files: item.installedFiles});
  const html = verified.files.find(row => row.path === current.relativeFile);
  if (!html || html.sha256 !== current.sha256) throw new Error(`generic catalog item ${item.id} pinned HTML differs from its verified render binding`);
  return {current, verified};
}

export function materializeGenericCatalogEmission({root = process.cwd(), media, episodeRoot, chapterDir, beatId, startSec, durationSec, absoluteStartSec = null, absoluteEndSec = null, track = 2, width = 1920, height = 1080} = {}) {
  const item = media?.catalogItem;
  if (!item || typeof beatId !== "string" || !beatId || !Number.isFinite(Number(startSec)) || !Number.isFinite(Number(durationSec)) || Number(durationSec) <= 0) throw new Error("generic catalog emission requires a verified item, beat id, and locked timing window");
  if (!item.brandTokens || typeof item.brandTokens !== "object") throw new Error("generic catalog emission is missing the locked brand-token binding");
  const rootPath = fs.realpathSync(root), episodePath = assertNoSymlinkPath(rootPath, episodeRoot), chapterPath = assertNoSymlinkPath(rootPath, chapterDir);
  if (!within(episodePath, chapterPath)) throw new Error("generic catalog chapter must be inside its episode output directory");
  const {current, verified} = verifiedSourceFiles(rootPath, media);
  const emittedRoot = ensureDirectory(rootPath, path.join(episodePath, "catalog", item.fixtureCacheKey));
  const installedFiles = [];
  let emittedHtml = null;
  for (const record of verified.files) {
    const sourcePath = assertNoSymlinkPath(rootPath, path.resolve(rootPath, record.path));
    const sourceBytes = fs.readFileSync(sourcePath);
    if (sha(sourceBytes) !== record.sha256) throw new Error(`generic catalog source changed during emission: ${record.path}`);
    const target = assertNoSymlinkPath(rootPath, path.resolve(emittedRoot, record.path));
    ensureDirectory(rootPath, path.dirname(target));
    let outputBytes = sourceBytes;
    if (record.path === current.relativeFile) {
      const bound = applyGenericCatalogBindings(sourceBytes.toString("utf8"), {slots: item.slots || {}, brandTokens: item.brandTokens});
      outputBytes = Buffer.from(addCatalogCsp(bound.html), "utf8");
      emittedHtml = target;
    }
    atomicWrite(target, outputBytes);
    installedFiles.push({path: record.path, sourceSha256: record.sha256, emittedSha256: sha(outputBytes)});
  }
  if (!emittedHtml) throw new Error(`generic catalog item ${item.id} has no emitted pinned HTML`);
  const htmlRecord = installedFiles.find(row => row.path === current.relativeFile);
  const sidecar = {
    schemaVersion: 1,
    episode: path.basename(episodePath),
    beatId,
    itemId: item.id,
    itemVersion: item.version,
    fixtureCacheKey: item.fixtureCacheKey,
    sourceHtmlPath: current.relativeFile,
    sourceHtmlSha256: current.sha256,
    emittedHtmlPath: path.relative(rootPath, emittedHtml).replaceAll("\\", "/"),
    emittedHtmlSha256: htmlRecord.emittedSha256,
    slotBindingsHash: sha(JSON.stringify(item.slots || {})),
    brandTokensHash: sha(JSON.stringify(item.brandTokens)),
    installedFiles,
  };
  const sidecarPath = assertNoSymlinkPath(rootPath, path.join(emittedRoot, "catalog-emission.json"));
  atomicWrite(sidecarPath, `${JSON.stringify(sidecar, null, 2)}\n`);
  const src = normalize(path.relative(chapterPath, emittedHtml));
  const id = `catalog_${sha(`${beatId}\n${item.id}\n${item.fixtureCacheKey}`).slice(0, 20)}`;
  const absoluteTiming = absoluteStartSec != null && absoluteEndSec != null && Number.isFinite(Number(absoluteStartSec)) && Number.isFinite(Number(absoluteEndSec)) ? ` data-catalog-absolute-start="${Number(absoluteStartSec).toFixed(4)}" data-catalog-absolute-end="${Number(absoluteEndSec).toFixed(4)}"` : "";
  const lineageFields = ["allocationId", "treatmentId", "treatmentParams", "treatmentParamsHash", "assetClass", "rightsPolicyId", "qaProfileId", "treatmentRationale", "motionTreatment", "topicPoolMatch", "generatedResidual", "treatmentLadder", "catalogItem", "catalogBindings", "sourceType", "sourceCandidateId"];
  const lineage = Object.fromEntries(lineageFields.filter(field => media?.[field] !== undefined && media?.[field] !== null).map(field => [field, media[field]]));
  lineage.catalogItem ??= {id: item.id, version: item.version, fixtureCacheKey: item.fixtureCacheKey};
  lineage.catalogEmission = {sourceSha256: current.sha256, emissionSha256: htmlRecord.emittedSha256, fixtureCacheKey: item.fixtureCacheKey};
  const markup = `<iframe id="${id}" class="clip generic-catalog-clip" data-generic-catalog="true" data-storyboard-beat="${escape(beatId)}" data-treatment-id="${escape(media?.treatmentId || item.id)}" data-treatment-lineage="${escape(encodeURIComponent(JSON.stringify(lineage)))}" data-catalog-item-id="${escape(item.id)}" data-catalog-item-version="${escape(item.version)}" data-catalog-fixture-cache-key="${escape(item.fixtureCacheKey)}" data-catalog-source-sha256="${current.sha256}" data-catalog-emission-sha256="${htmlRecord.emittedSha256}"${absoluteTiming} data-start="${Number(startSec).toFixed(4)}" data-duration="${Number(durationSec).toFixed(4)}" data-track-index="${Number(track)}" src="${escape(src)}" title="Verified ${escape(item.id)} visual" sandbox="allow-scripts" referrerpolicy="no-referrer" style="position:absolute;left:0;top:0;width:${Number(width)}px;height:${Number(height)}px;border:0;z-index:6;"></iframe>`;
  return {...sidecar, emittedHtml, sidecarPath, src, markup, frameId: id};
}

export function verifyMaterializedGenericCatalogEmission({root = process.cwd(), media, episodeRoot, chapterDir, beatId, src} = {}) {
  const item = media?.catalogItem;
  if (!item || !beatId || !item.brandTokens) throw new Error("generic catalog render verification lacks the locked storyboard binding");
  const {current, verified} = verifiedSourceFiles(root, media);
  const rootPath = fs.realpathSync(root), episodePath = assertNoSymlinkPath(rootPath, episodeRoot), chapterPath = assertNoSymlinkPath(rootPath, chapterDir);
  const expectedHtml = path.resolve(episodePath, "catalog", item.fixtureCacheKey, current.relativeFile);
  const expectedSrc = normalize(path.relative(chapterPath, expectedHtml));
  if (src !== expectedSrc) throw new Error(`generic catalog frame path does not match its locked emission (${src})`);
  const htmlPath = assertNoSymlinkPath(rootPath, expectedHtml);
  const bytes = fs.readFileSync(htmlPath);
  const sidecarPath = path.join(episodePath, "catalog", item.fixtureCacheKey, "catalog-emission.json");
  let sidecar;
  try { sidecar = JSON.parse(fs.readFileSync(sidecarPath, "utf8")); }
  catch { throw new Error(`generic catalog item ${item.id} has no materialized emission record`); }
  const sourceBytes = fs.readFileSync(current.file);
  const expectedHtmlBytes = Buffer.from(addCatalogCsp(applyGenericCatalogBindings(sourceBytes.toString("utf8"), {slots: item.slots || {}, brandTokens: item.brandTokens}).html), "utf8");
  if (!bytes.equals(expectedHtmlBytes)) throw new Error(`generic catalog emitted HTML differs from the current pinned source and locked slots for beat ${beatId}`);
  const expectedHtmlSha = sha(expectedHtmlBytes);
  for (const record of verified.files) {
    const emittedFile = assertNoSymlinkPath(rootPath, path.resolve(episodePath, "catalog", item.fixtureCacheKey, record.path));
    const liveBytes = fs.readFileSync(emittedFile);
    const expectedSha = record.path === current.relativeFile ? expectedHtmlSha : record.sha256;
    if (sha(liveBytes) !== expectedSha) throw new Error(`generic catalog emitted registry content differs from its pinned hash: ${record.path}`);
  }
  const expectedFiles = verified.files.map(record => ({
    path: record.path,
    sourceSha256: record.sha256,
    emittedSha256: record.path === current.relativeFile ? expectedHtmlSha : record.sha256,
  }));
  const expected = {
    schemaVersion: 1,
    episode: path.basename(episodePath),
    beatId,
    itemId: item.id,
    itemVersion: item.version,
    fixtureCacheKey: item.fixtureCacheKey,
    sourceHtmlPath: current.relativeFile,
    sourceHtmlSha256: current.sha256,
    emittedHtmlPath: path.relative(rootPath, htmlPath).replaceAll("\\", "/"),
    emittedHtmlSha256: expectedHtmlSha,
    slotBindingsHash: sha(JSON.stringify(item.slots || {})),
    brandTokensHash: sha(JSON.stringify(item.brandTokens)),
    installedFiles: expectedFiles,
  };
  if (sha(bytes) !== expectedHtmlSha || JSON.stringify(sidecar) !== JSON.stringify(expected)) throw new Error(`generic catalog materialization proof differs from the current pinned inputs for beat ${beatId}`);
  return {status: "verified", beatId, itemId: item.id, sourceSha256: current.sha256, emittedSha256: expectedHtmlSha, installedFileCount: expectedFiles.length};
}

export function verifyGenericCatalogChapter({root = process.cwd(), chapterDir, storyboard, episodeRoot = path.resolve(chapterDir, "../.."), html = null} = {}) {
  const indexHtml = html ?? fs.readFileSync(path.join(chapterDir, "index.html"), "utf8");
  const frames = [...indexHtml.matchAll(/<iframe\b([^>]*\bdata-generic-catalog="true"[^>]*)>/gi)];
  if (!frames.length) return {status: "no-generic-catalog", verified: 0};
  const beats = Array.isArray(storyboard?.beats) ? storyboard.beats : [];
  const seen = new Set();
  for (const [, rawAttrs] of frames) {
    const attrs = Object.fromEntries([...rawAttrs.matchAll(/\s([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]));
    const beatId = attrs["data-storyboard-beat"], beat = beats.find(row => row.id === beatId);
    const item = beat?.media?.catalogItem;
    if (!beat || !item || item.tier !== "catalog" || seen.has(beatId)) throw new Error(`generic catalog frame does not match one unique locked storyboard beat: ${beatId || "missing beat id"}`);
    if (attrs.sandbox !== "allow-scripts" || attrs["data-catalog-item-id"] !== item.id || attrs["data-catalog-item-version"] !== item.version || attrs["data-catalog-fixture-cache-key"] !== item.fixtureCacheKey) throw new Error(`generic catalog frame identity differs from locked storyboard beat ${beatId}`);
    const manifestPath = path.join(path.dirname(chapterDir), "manifest.json");
    let chapter;
    try { chapter = JSON.parse(fs.readFileSync(manifestPath, "utf8")).find(row => row.id === path.basename(chapterDir)); } catch {}
    const absoluteStart = Number(attrs["data-catalog-absolute-start"]), absoluteEnd = Number(attrs["data-catalog-absolute-end"]), chapterStart = Number(chapter?.start);
    if (!Number.isFinite(absoluteStart) || !Number.isFinite(absoluteEnd) || !Number.isFinite(chapterStart) || absoluteStart < Number(beat.timelineStartSec) - 0.0001 || absoluteEnd > Number(beat.timelineEndSec) + 0.0001 || Math.abs(Number(attrs["data-start"]) - (absoluteStart - chapterStart)) > 0.0001 || Math.abs(Number(attrs["data-duration"]) - (absoluteEnd - absoluteStart)) > 0.0001) throw new Error(`generic catalog frame timing differs from locked storyboard beat ${beatId}`);
    const result = verifyMaterializedGenericCatalogEmission({root, media: {catalogItem: item}, episodeRoot, chapterDir, beatId, src: attrs.src});
    if (attrs["data-catalog-source-sha256"] !== result.sourceSha256 || attrs["data-catalog-emission-sha256"] !== result.emittedSha256) throw new Error(`generic catalog frame hashes differ from current verified emission for beat ${beatId}`);
    seen.add(beatId);
  }
  return {status: "verified", verified: frames.length, beatIds: [...seen].sort()};
}
