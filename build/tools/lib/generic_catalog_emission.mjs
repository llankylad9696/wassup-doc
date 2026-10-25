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

function materializeLegacyGenericCatalogEmission({root = process.cwd(), media, episodeRoot, chapterDir, beatId, startSec, durationSec, absoluteStartSec = null, absoluteEndSec = null, track = 2, width = 1920, height = 1080} = {}) {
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

function catalogCacheFiles(root, media) {
  const item = media?.catalogItem, registry = item?.registry;
  if (!item || !registry || typeof registry !== "object") return null;
  const id = String(item.id || "").replace(/^catalog:/, "");
  const itemHash = String(registry.itemHash || "").toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(id) || !/^[a-f0-9]{64}$/.test(itemHash)) throw new Error("catalog-generic emission requires a safe item id and content hash");
  const version = String(registry.pin || item.version || "");
  if (!version) throw new Error(`catalog-generic item ${id} has no pinned registry version`);
  const filesInput = registry.files;
  const files = Array.isArray(filesInput)
    ? filesInput
    : filesInput && typeof filesInput === "object"
      ? Object.entries(filesInput).map(([file, sha256]) => typeof sha256 === "string" ? {path: file, sha256} : {path: file, ...sha256})
      : [];
  if (!files.length) throw new Error(`catalog-generic item ${id} has no pinned registry files`);
  const expectedPrefix = `build/runtime/catalog-cache/${id}@${itemHash}/`;
  const normalizedFiles = files.map(row => {
    const raw = String(row?.path || "").replaceAll("\\", "/");
    const relative = raw.startsWith(expectedPrefix) ? raw.slice(expectedPrefix.length) : raw;
    const digest = String(row?.sha256 || row?.hash || "").toLowerCase();
    if (!relative || path.posix.isAbsolute(relative) || relative.split("/").some(part => !part || part === "." || part === "..") || !/^[a-f0-9]{64}$/.test(digest)) throw new Error(`catalog-generic item ${id} has a malformed pinned registry file`);
    return {path: relative, sha256: digest};
  }).sort((a, b) => a.path.localeCompare(b.path));
  if (new Set(normalizedFiles.map(row => row.path)).size !== normalizedFiles.length) throw new Error(`catalog-generic item ${id} repeats a pinned registry file`);
  const rootPath = fs.realpathSync(root), cacheDir = assertNoSymlinkPath(rootPath, path.join(rootPath, expectedPrefix));
  const verified = normalizedFiles.map(record => {
    const file = assertNoSymlinkPath(rootPath, path.resolve(cacheDir, record.path));
    if (!within(cacheDir, file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`catalog-generic cache file is missing: ${record.path}`);
    if (sha(fs.readFileSync(file)) !== record.sha256) throw new Error(`catalog-generic cache file hash differs from registry pin: ${record.path}`);
    return {...record, file};
  });
  const html = verified.find(row => row.path.toLowerCase().endsWith(".html"));
  if (!html) throw new Error(`catalog-generic item ${id} has no pinned HTML`);
  const type = String(registry.type || item.type || (html.path.toLowerCase().includes("/components/") ? "component" : "block")).toLowerCase();
  if (!['block', 'component'].includes(type)) throw new Error(`catalog-generic item ${id} has unsupported registry type ${type}`);
  return {item, id, version, itemHash, type, cacheDir, html, files: verified};
}

function registryComponentMarkup({sourceHtml, id, beatId, version, itemHash, slots, brandTokens, startSec, durationSec, track, width, height} = {}) {
  const bound = applyGenericCatalogBindings(sourceHtml, {slots, brandTokens});
  const safeInstance = `${id}-${sha(beatId).slice(0, 12)}`;
  let content = bound.html;
  const styles = [], scripts = [];
  content = content.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_match, css) => { styles.push(css); return ""; });
  content = content.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (_match, attributes, script) => {
    if (/\bsrc\s*=\s*["']https?:/i.test(attributes)) return "";
    if (script.trim()) scripts.push(script);
    return "";
  });
  const template = /<template\b[^>]*>([\s\S]*?)<\/template\s*>/i.exec(content);
  if (template) content = template[1];
  content = content.replace(/<!doctype[^>]*>/gi, "").replace(/<\/?(?:html|head|body)\b[^>]*>/gi, "").replace(/<meta\b[^>]*>/gi, "");
  content = content.replace(/\bid\s*=\s*(["'])root\1/i, `id="${safeInstance}"`);
  content = content.replace(/data-composition-id\s*=\s*(["'])[^"']+\1/i, `data-composition-id="${safeInstance}"`);
  content = content.replace(/data-duration\s*=\s*(["'])[^"']+\1/i, `data-duration="${Number(durationSec)}"`);
  const instanceVars = JSON.stringify(slots || {});
  const timelineKey = `${safeInstance}-timeline`;
  const css = styles.join("\n").replaceAll("#root", `#${safeInstance}`);
  const js = scripts.map(script => {
    let output = script.replaceAll('document.getElementById("root")', `document.getElementById(${JSON.stringify(safeInstance)})`)
      .replaceAll("document.getElementById('root')", `document.getElementById(${JSON.stringify(safeInstance)})`)
      .replaceAll("#root", `#${safeInstance}`)
      .replaceAll(`window.__timelines[${JSON.stringify(id)}]`, `window.__timelines[${JSON.stringify(timelineKey)}]`)
      .replaceAll(`window.__timelines['${id}']`, `window.__timelines[${JSON.stringify(timelineKey)}]`);
    output = output.replace(/window\.__hyperframes\s*&&\s*window\.__hyperframes\.getVariables\s*\?\s*window\.__hyperframes\.getVariables\(\)\s*:\s*\{\}/g, instanceVars)
      .replace(/window\.__hyperframes\.getVariables\(\)/g, instanceVars);
    return output;
  }).join("\n");
  const rootStyle = Object.entries(brandTokens || {}).filter(([key, value]) => /^[a-zA-Z][\w-]{0,50}$/.test(key) && typeof value === "string" && value.length <= 200 && !/[<>";]/.test(value))
    .map(([key, value]) => `--brand-${key}:${value}`).join(";");
  const child = `${content}<style>${css}</style>`;
  const markup = `<div class="clip generic-catalog-component" data-generic-catalog="true" data-catalog-type="component" data-storyboard-beat="${escape(beatId)}" data-catalog-item-id="${escape(id)}" data-catalog-item-version="${escape(version)}" data-catalog-item-hash="${itemHash}" data-catalog-timeline-key="${escape(timelineKey)}" data-start="${Number(startSec).toFixed(4)}" data-duration="${Number(durationSec).toFixed(4)}" data-track-index="${Number(track)}" data-width="${Number(width)}" data-height="${Number(height)}" style="position:absolute;inset:0;overflow:hidden;${rootStyle}">${child}</div>`;
  const timelineSuffix = sha(beatId).slice(0, 8);
  const hasTimeline = scripts.some(script => /window\.__timelines/.test(script));
  const hook = hasTimeline ? `const catalogTimeline_${timelineSuffix}=window.__timelines&&window.__timelines[${JSON.stringify(timelineKey)}];if(catalogTimeline_${timelineSuffix}){const catalogDriver_${timelineSuffix}={progress:0};tl.call(()=>catalogTimeline_${timelineSuffix}.progress(0),[],t0);tl.to(catalogDriver_${timelineSuffix},{progress:1,duration:${Number(durationSec).toFixed(4)},ease:"none",onUpdate:()=>catalogTimeline_${timelineSuffix}.progress(catalogDriver_${timelineSuffix}.progress)},t0);}` : "";
  return {markup, timeline: [js, hook].filter(Boolean).join("\n"), css, sourceHtml: bound.html, timelineKey};
}

function materializeCatalogCacheEmission({root, media, episodeRoot, chapterDir, beatId, startSec, durationSec, absoluteStartSec, absoluteEndSec, track, width, height} = {}) {
  const binding = catalogCacheFiles(root, media), {item, id, version, itemHash, type, html: current, files} = binding;
  if (typeof beatId !== "string" || !beatId || !Number.isFinite(Number(startSec)) || !Number.isFinite(Number(durationSec)) || Number(durationSec) <= 0) throw new Error("catalog-generic emission requires a locked beat timing window");
  const brandTokens = media.brandTokens || item.brandTokens;
  if (!brandTokens || typeof brandTokens !== "object" || Array.isArray(brandTokens)) throw new Error("catalog-generic emission is missing channel identity brand tokens");
  const slots = media.catalogBindings?.slots || item.slots || media.treatmentParams || media.params || {};
  if (!slots || typeof slots !== "object" || Array.isArray(slots)) throw new Error("catalog-generic emission slot values must be an object");
  const rootPath = fs.realpathSync(root), episodePath = assertNoSymlinkPath(rootPath, episodeRoot), chapterPath = assertNoSymlinkPath(rootPath, chapterDir);
  if (!within(episodePath, chapterPath)) throw new Error("generic catalog chapter must be inside its episode output directory");
  const emittedRoot = ensureDirectory(rootPath, path.join(episodePath, "catalog", `${id}@${itemHash}`));
  const emittedFiles = [];
  let emittedHtml = null;
  for (const record of files) {
    const target = assertNoSymlinkPath(rootPath, path.resolve(emittedRoot, record.path));
    ensureDirectory(rootPath, path.dirname(target));
    const bytes = fs.readFileSync(record.file);
    let outputBytes = bytes;
    if (record.path === current.path) {
      const bound = applyGenericCatalogBindings(bytes.toString("utf8"), {slots, brandTokens});
      outputBytes = Buffer.from(addCatalogCsp(bound.html), "utf8");
      emittedHtml = target;
    }
    atomicWrite(target, outputBytes);
    emittedFiles.push({path: record.path, sourceSha256: record.sha256, emittedSha256: sha(outputBytes)});
  }
  if (!emittedHtml) throw new Error(`catalog-generic item ${id} did not materialize its verified HTML`);
  const htmlSource = fs.readFileSync(current.file, "utf8");
  const component = type === "component" ? registryComponentMarkup({sourceHtml: htmlSource, id, beatId, version, itemHash, slots, brandTokens, startSec, durationSec, track, width, height}) : null;
  const src = normalize(path.relative(chapterPath, emittedHtml));
  const identity = {schemaVersion: 1, episode: path.basename(episodePath), beatId, itemId: id, itemVersion: version, itemHash, type, sourceHtmlPath: current.path, sourceHtmlSha256: current.sha256, emittedHtmlPath: path.relative(rootPath, emittedHtml).replaceAll("\\", "/"), emittedHtmlSha256: sha(fs.readFileSync(emittedHtml)), slotBindingsHash: sha(JSON.stringify(slots)), brandTokensHash: sha(JSON.stringify(brandTokens)), installedFiles: emittedFiles};
  const sidecarPath = assertNoSymlinkPath(rootPath, path.join(emittedRoot, "catalog-emission.json"));
  atomicWrite(sidecarPath, `${JSON.stringify(identity, null, 2)}\n`);
  const timing = absoluteStartSec != null && absoluteEndSec != null && Number.isFinite(Number(absoluteStartSec)) && Number.isFinite(Number(absoluteEndSec)) ? ` data-catalog-absolute-start="${Number(absoluteStartSec).toFixed(4)}" data-catalog-absolute-end="${Number(absoluteEndSec).toFixed(4)}"` : "";
  let markup;
  if (type === "block") {
    markup = `<div class="clip generic-catalog-block" data-generic-catalog="true" data-catalog-type="block" data-storyboard-beat="${escape(beatId)}" data-catalog-item-id="${escape(id)}" data-catalog-item-version="${escape(version)}" data-catalog-item-hash="${itemHash}" data-catalog-source-sha256="${current.sha256}" data-catalog-emission-sha256="${identity.emittedHtmlSha256}"${timing} data-composition-id="${escape(id)}" data-composition-src="${escape(src)}" data-start="${Number(startSec).toFixed(4)}" data-duration="${Number(durationSec).toFixed(4)}" data-track-index="${Number(track)}" data-width="${Number(width)}" data-height="${Number(height)}"></div>`;
  } else {
    markup = component.markup.replace('data-catalog-item-version="', `data-catalog-source-sha256="${current.sha256}" data-catalog-emission-sha256="${identity.emittedHtmlSha256}"${timing} data-catalog-item-version="`);
  }
  return {...identity, emittedHtml, sidecarPath, src, markup, timeline: component?.timeline || "", frameId: `catalog_${sha(`${beatId}\n${id}\n${itemHash}`).slice(0, 20)}`, type, componentCss: component?.css || ""};
}

export function materializeGenericCatalogEmission(input = {}) {
  return input?.media?.catalogItem?.registry
    ? materializeCatalogCacheEmission({root: input.root || process.cwd(), track: 2, width: 1920, height: 1080, ...input})
    : materializeLegacyGenericCatalogEmission(input);
}

export function verifyMaterializedGenericCatalogEmission({root = process.cwd(), media, episodeRoot, chapterDir, beatId, src} = {}) {
  const item = media?.catalogItem;
  if (!item || !beatId || !(item.brandTokens || media.brandTokens)) throw new Error("generic catalog render verification lacks the locked storyboard binding");
  if (item.registry) {
    const binding = catalogCacheFiles(root, media), {id, version, itemHash, type, html: current, files} = binding;
    const rootPath = fs.realpathSync(root), episodePath = assertNoSymlinkPath(rootPath, episodeRoot), chapterPath = assertNoSymlinkPath(rootPath, chapterDir);
    const expectedHtml = path.resolve(episodePath, "catalog", `${id}@${itemHash}`, current.path);
    const expectedSrc = normalize(path.relative(chapterPath, expectedHtml));
    if (type === "block" && src !== expectedSrc) throw new Error(`generic catalog block path differs from its locked cache emission (${src})`);
    const htmlPath = assertNoSymlinkPath(rootPath, expectedHtml), emittedBytes = fs.readFileSync(htmlPath), sourceBytes = fs.readFileSync(current.file);
    const slots = media.catalogBindings?.slots || item.slots || media.treatmentParams || media.params || {}, brandTokens = media.brandTokens || item.brandTokens;
    const expectedBytes = Buffer.from(addCatalogCsp(applyGenericCatalogBindings(sourceBytes.toString("utf8"), {slots, brandTokens}).html), "utf8");
    if (!emittedBytes.equals(expectedBytes)) throw new Error(`generic catalog emission for ${id} differs from its pinned cache HTML and bindings`);
    for (const record of files) {
      const emittedFile = assertNoSymlinkPath(rootPath, path.resolve(episodePath, "catalog", `${id}@${itemHash}`, record.path));
      const bytes = fs.readFileSync(emittedFile), expectedHash = record.path === current.path ? sha(expectedBytes) : record.sha256;
      if (sha(bytes) !== expectedHash) throw new Error(`generic catalog copied file hash differs from its content-addressed cache: ${record.path}`);
    }
    const sidecarPath = path.join(episodePath, "catalog", `${id}@${itemHash}`, "catalog-emission.json");
    let sidecar;
    try { sidecar = JSON.parse(fs.readFileSync(sidecarPath, "utf8")); } catch { throw new Error(`generic catalog item ${id} has no materialized emission record`); }
    const installedFiles = files.map(row => ({path: row.path, sourceSha256: row.sha256, emittedSha256: row.path === current.path ? sha(expectedBytes) : row.sha256}));
    const expected = {schemaVersion: 1, episode: path.basename(episodePath), beatId, itemId: id, itemVersion: version, itemHash, type, sourceHtmlPath: current.path, sourceHtmlSha256: current.sha256, emittedHtmlPath: path.relative(rootPath, htmlPath).replaceAll("\\", "/"), emittedHtmlSha256: sha(expectedBytes), slotBindingsHash: sha(JSON.stringify(slots)), brandTokensHash: sha(JSON.stringify(brandTokens)), installedFiles};
    if (JSON.stringify(sidecar) !== JSON.stringify(expected)) throw new Error(`generic catalog sidecar differs from current cache bindings for beat ${beatId}`);
    return {status: "verified", beatId, itemId: id, itemVersion: version, itemHash, type, sourceSha256: current.sha256, emittedSha256: sha(expectedBytes), installedFileCount: files.length};
  }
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
  const frames = [...indexHtml.matchAll(/<(?:iframe|div|section)\b([^>]*\bdata-generic-catalog="true"[^>]*)>/gi)];
  if (!frames.length) return {status: "no-generic-catalog", verified: 0};
  const beats = Array.isArray(storyboard?.beats) ? storyboard.beats : [];
  const seen = new Set();
  for (const [, rawAttrs] of frames) {
    const attrs = Object.fromEntries([...rawAttrs.matchAll(/\s([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]));
    const beatId = attrs["data-storyboard-beat"], beat = beats.find(row => row.id === beatId);
    const item = beat?.media?.catalogItem;
    if (!beat || !item || item.tier !== "catalog" || seen.has(beatId)) throw new Error(`generic catalog frame does not match one unique locked storyboard beat: ${beatId || "missing beat id"}`);
    if (item.registry) {
      const expectedId = String(item.id || "").replace(/^catalog:/, ""), expectedHash = String(item.registry.itemHash || "").toLowerCase();
      if (attrs["data-catalog-item-id"] !== expectedId || attrs["data-catalog-item-hash"] !== expectedHash || attrs["data-catalog-source-sha256"] !== (attrs["data-catalog-source-sha256"] || "") || !attrs["data-catalog-emission-sha256"]) throw new Error(`generic catalog identity differs from locked beat ${beatId}`);
      const result = verifyMaterializedGenericCatalogEmission({root, media: beat.media, episodeRoot, chapterDir, beatId, src: attrs.src || attrs["data-composition-src"]});
      if (attrs["data-catalog-source-sha256"] !== result.sourceSha256 || attrs["data-catalog-emission-sha256"] !== result.emittedSha256) throw new Error(`generic catalog frame hashes differ from current cache emission for beat ${beatId}`);
      const start = Number(attrs["data-start"]), duration = Number(attrs["data-duration"]), absoluteStart = Number(attrs["data-catalog-absolute-start"]), absoluteEnd = Number(attrs["data-catalog-absolute-end"]);
      const manifestPath = path.join(path.dirname(chapterDir), "manifest.json");
      let chapter;
      try { chapter = JSON.parse(fs.readFileSync(manifestPath, "utf8")).find(row => row.id === path.basename(chapterDir)); } catch {}
      if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) throw new Error(`generic catalog timing is malformed for beat ${beatId}`);
      if (attrs["data-catalog-absolute-start"] !== undefined && (!Number.isFinite(absoluteStart) || !Number.isFinite(absoluteEnd) || !Number.isFinite(Number(chapter?.start)) || Math.abs(start - (absoluteStart - Number(chapter.start))) > 0.0001 || Math.abs(duration - (absoluteEnd - absoluteStart)) > 0.0001)) throw new Error(`generic catalog frame timing differs from its chapter manifest for beat ${beatId}`);
      seen.add(beatId);
      continue;
    }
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
