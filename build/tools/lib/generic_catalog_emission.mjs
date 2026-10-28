import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {applyGenericCatalogBindings, resolveGenericCatalogEmission, verifyCatalogRegistryFiles} from "./hyperframes_catalog.mjs";
import {renameWithRetry} from "./files.mjs";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/concepts/variables, https://hyperframes.heygen.com/packages/cli, and https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes-registry/SKILL.md — mounts carry declared values as data-variable-values and components are pasted into their host scene.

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
  return "default-src 'self' data:; base-uri 'none'; object-src 'none'; form-action 'none'; connect-src 'none'; img-src 'self' data:; media-src 'self' data:; frame-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; font-src 'self' file: data:";
}

const LOCALIZED_ASSET_MAX_BYTES = 5 * 1024 * 1024;
const sha256 = value => sha(value);
const fontPath = url => /\.(?:woff2?|ttf|otf)(?:$|[?#])/i.test(String(url));
const tail = value => String(value || "").slice(-4000);

function recordedAssetLicense(registryItem, url) {
  const rows = [registryItem?.assetLicenses, registryItem?.assets, registryItem?.licenses]
    .flatMap(value => Array.isArray(value) ? value : value && typeof value === "object" ? Object.values(value) : []);
  const row = rows.find(value => value && typeof value === "object" && String(value.url || value.source || "") === url);
  if (!row) return null;
  const name = String(row.license || row.spdx || "").trim();
  const normalized = /^(?:OFL(?:-1\.1)?|SIL Open Font License(?: Version 1\.1)?)$/i.test(name) ? "OFL-1.1"
    : /^(?:Apache(?: License)?(?:-2\.0| 2\.0)|Apache-2\.0)$/i.test(name) ? "Apache-2.0" : null;
  return normalized && String(row.licenseEvidence || row.evidence || "").trim()
    ? {license: normalized, licenseEvidence: String(row.licenseEvidence || row.evidence).trim()}
    : null;
}

// npm-CDN assets carry no per-URL licence row; their licence is read from the npm registry at the exact served version.
const CDN_ALLOWED_LICENSES = new Set(["MIT", "MIT-0", "ISC", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "Apache-2.0", "OFL-1.1", "BSL-1.0", "Zlib", "Unlicense"]);

function cdnPackageRef(url) {
  let parsed; try { parsed = new URL(url); } catch { return null; }
  if (parsed.hostname !== "cdn.jsdelivr.net" || parsed.search) return null;
  const npm = /^\/npm\/((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)@([^/]+)(\/.+)$/i.exec(parsed.pathname);
  if (npm) return {name: npm[1], spec: npm[2], exactUrl: version => `https://cdn.jsdelivr.net/npm/${npm[1]}@${version}${npm[3]}`};
  const font = /^\/fontsource\/fonts\/([a-z0-9-]+)(:vf)?@([^/]+)(\/.+)$/i.exec(parsed.pathname);
  if (font) return {name: `@fontsource${font[2] ? "-variable" : ""}/${font[1]}`, spec: font[3], exactUrl: version => `https://cdn.jsdelivr.net/fontsource/fonts/${font[1]}${font[2] || ""}@${version}${font[4]}`};
  return null;
}

/** Licence of a jsdelivr npm/fontsource asset at its exact version: an allowed SPDX id, or a licence grant row (build/config/licence_grants.json). */
export async function cdnPackageLicense(url, {grants = [], fetchJson} = {}) {
  const ref = cdnPackageRef(url);
  if (!ref) return {error: "no exact URL-bound licence is recorded and the host is not a version-resolvable npm CDN"};
  let version = ref.spec;
  if (!/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(version)) {
    try { version = (await fetchJson(`https://data.jsdelivr.com/v1/packages/npm/${ref.name}/resolved?specifier=${encodeURIComponent(ref.spec)}`)).json.version; }
    catch (error) { return {error: `${ref.name}@${ref.spec}: version could not be resolved: ${error.message}`}; }
    if (!/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(String(version || ""))) return {error: `${ref.name}@${ref.spec}: version could not be resolved`};
  }
  const metaUrl = `https://registry.npmjs.org/${ref.name}/${version}`;
  let meta;
  try { meta = await fetchJson(metaUrl); } catch (error) { return {error: `${ref.name}@${version}: npm metadata unavailable: ${error.message}`}; }
  if (meta.json?.name !== ref.name || meta.json?.version !== version) return {error: `${ref.name}@${version}: npm metadata does not match the asset's package`};
  const declared = String(typeof meta.json.license === "string" ? meta.json.license : meta.json.license?.type || "").trim();
  const evidence = `${metaUrl}#license=${encodeURIComponent(declared)}#sha256=${meta.sha256}`;
  if (CDN_ALLOWED_LICENSES.has(declared)) return {license: declared, licenseEvidence: evidence, fetchUrl: ref.exactUrl(version)};
  const grant = grants.find(row => Array.isArray(row.npmPackages) && row.npmPackages.includes(ref.name) && row.licenseId && row.licenseFieldPattern && new RegExp(row.licenseFieldPattern).test(declared));
  if (grant) return {license: grant.licenseId, licenseEvidence: `${evidence}#grant=${grant.id}`, fetchUrl: ref.exactUrl(version)};
  return {error: `${ref.name}@${version}: declared licence "${declared || "none"}" is not allowed and no licence grant covers it`};
}

function safeAssetUrl(value) {
  let parsed;
  try { parsed = new URL(String(value).startsWith("//") ? `https:${value}` : value); } catch { return null; }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
  parsed.hash = "";
  return parsed.href;
}

async function fetchAsset(url, fetchImpl) {
  const response = await fetchImpl(url, {redirect: "error", signal: AbortSignal.timeout(30_000)});
  if (!response?.ok) throw new Error(`HTTP ${response?.status ?? "unavailable"}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > LOCALIZED_ASSET_MAX_BYTES) throw new Error(`asset size outside 1..${LOCALIZED_ASSET_MAX_BYTES} byte intake limit`);
  return bytes;
}

function supportedLicenseText(text) {
  if (/SIL OPEN FONT LICENSE(?: Version 1\.1)?/i.test(text)) return "OFL-1.1";
  if (/Apache License[\s\S]{0,300}Version 2\.0/i.test(text)) return "Apache-2.0";
  return null;
}

function assetExtension(url) {
  let extension = "";
  try { extension = path.posix.extname(new URL(url).pathname).toLowerCase(); } catch {}
  return /^\.[a-z0-9]{1,8}$/.test(extension) ? extension : ".asset";
}

function relativeAssetUrl(sourcePath, targetPath) {
  const relative = path.posix.relative(path.posix.dirname(sourcePath), targetPath);
  return relative.startsWith(".") ? relative : `./${relative}`;
}

const HYPERFRAMES_GOOGLE_FONT_WEIGHTS = Object.freeze({
  "inter":"400;500;600;700;800;900", "roboto":"400;500;700;900", "montserrat":"400;500;600;700;800;900",
  "poppins":"400;500;600;700;800;900", "bebas neue":"400", "oswald":"400;500;600;700", "anton":"400",
  "playfair display":"400;500;600;700;800;900", "lora":"400;500;600;700", "pacifico":"400",
  "permanent marker":"400", "fira code":"400;500;600;700",
});

function splitFontFamilies(value) {
  const families=[];let current="",quote=null,depth=0;
  for(const char of String(value||"")){
    if(quote){if(char===quote)quote=null;else current+=char;continue;}
    if(char==='"'||char==="'"){quote=char;continue;}
    if(char==="("){depth++;current+=char;continue;}
    if(char===")"){depth=Math.max(0,depth-1);current+=char;continue;}
    if(char===","&&depth===0){if(current.trim())families.push(current.trim());current="";continue;}
    current+=char;
  }
  if(current.trim())families.push(current.trim());
  return families;
}

function fontFamilyCandidates(text) {
  const declared=new Set([...String(text).matchAll(/@font-face\s*\{[^}]*?font-family\s*:\s*(["']?)([^;"'}]+)\1/gi)].map(row=>row[2].trim().toLowerCase()));
  const candidates=new Map();
  for(const match of String(text).matchAll(/font-family\s*:\s*([^;}]+)/gi))for(const family of splitFontFamilies(match[1])){
    const key=family.trim().replace(/^(["'])(.*)\1$/,"$2").toLowerCase();
    if(HYPERFRAMES_GOOGLE_FONT_WEIGHTS[key]&&!declared.has(key))candidates.set(key,key);
  }
  return [...candidates.values()];
}

function googleFontsStylesheetUrl(family) {
  const key=String(family).toLowerCase(),canonical=Object.keys(HYPERFRAMES_GOOGLE_FONT_WEIGHTS).find(name=>name===key);
  if(!canonical)throw new Error(`unsupported HyperFrames Google font family: ${family}`);
  // The css2 API is case-sensitive: "family=inter" is HTTP 400, "family=Inter" is the font.
  const encoded=encodeURIComponent(canonical.replace(/\b[a-z]/g,char=>char.toUpperCase())).replaceAll("%20","+");
  return `https://fonts.googleapis.com/css2?family=${encoded}:wght@${HYPERFRAMES_GOOGLE_FONT_WEIGHTS[canonical]}&display=swap`;
}

function addLocalizedFontFaces(text, filePath, css) {
  if(/\.css$/i.test(filePath))return `${text}\n${css}`;
  const style=`<style data-catalog-local-fonts>${css}</style>`;
  if(/<head\b[^>]*>/i.test(text))return text.replace(/<head\b[^>]*>/i,match=>`${match}${style}`);
  return `${style}${text}`;
}

/** Localize only explicitly licensed static assets. Runtime network APIs are left untouched and fail qualification. */
export async function localizeCatalogAssets({files = [], registryItem = {}, fetchImpl = globalThis.fetch, licenceGrants = []} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("catalog asset localization requires fetch");
  const original = files.map(file => ({path: normalize(file.path), bytes: Buffer.from(file.bytes)}));
  const output = new Map(original.map(file => [file.path, Buffer.from(file.bytes)]));
  const assets = new Map(), licenses = [], failures = [], fetched = new Map();
  const fetchOnce = async url => {
    if (!fetched.has(url)) fetched.set(url, fetchAsset(url, fetchImpl));
    return fetched.get(url);
  };
  const fetchJson = async url => { const bytes = await fetchOnce(url); return {json: JSON.parse(bytes.toString("utf8")), sha256: sha256(bytes)}; };
  const storeAsset = (sourceUrl, bytes, relativePath, license, evidence) => {
    const hash = sha256(bytes);
    const filePath = relativePath || `assets/${hash}${assetExtension(sourceUrl)}`;
    assets.set(filePath, bytes);
    licenses.push({url: sourceUrl, path: filePath, sha256: hash, license, licenseEvidence: evidence});
    return filePath;
  };
  const fail = (failureClass, url, reason) => failures.push({class: failureClass, url, reason: tail(reason)});

  async function googleFontCss(url, hostPath) {
    let css;
    try { css = (await fetchOnce(url)).toString("utf8"); }
    catch (error) { fail("external-font-license-unverified", url, error.message); return null; }
    const faces = [...css.matchAll(/@font-face\s*\{[\s\S]*?\}/gi)];
    if (!faces.length) { fail("external-font-license-unverified", url, "Google Fonts returned no @font-face declarations"); return null; }
    const localFaces = [];
    for (const [face] of faces) {
      const family = /font-family\s*:\s*["']?([^;"'}]+)/i.exec(face)?.[1]?.trim();
      if (!family) { fail("external-font-license-unverified", url, "font family is missing from @font-face"); return null; }
      const slug = family.toLowerCase().replace(/[^a-z0-9]+/g, "");
      const licenseCandidates = [
        `https://raw.githubusercontent.com/google/fonts/main/ofl/${slug}/OFL.txt`,
        `https://raw.githubusercontent.com/google/fonts/main/apache/${slug}/LICENSE.txt`,
        `https://raw.githubusercontent.com/google/fonts/main/apache/${slug}/LICENSE`,
      ];
      let licenseBytes=null,license=null,licenseUrl=null,lastLicenseError=null;
      for (const candidate of licenseCandidates) {
        try {
          const bytes=await fetchOnce(candidate),recognized=supportedLicenseText(bytes.toString("utf8"));
          if(recognized){licenseBytes=bytes;license=recognized;licenseUrl=candidate;break;}
        } catch(error) { lastLicenseError=error; }
      }
      if (!license) { fail("font-license-not-allowed", url, `${family}: no matching OFL/Apache-2.0 license in the official Google Fonts source${lastLicenseError?`: ${lastLicenseError.message}`:""}`); return null; }
      const evidence = `${licenseUrl}#sha256=${sha256(licenseBytes)}`;
      let rewritten = face;
      const fontUrls = [...face.matchAll(/url\(\s*(["']?)(https?:\/\/[^)'"\s]+)\1\s*\)/gi)].map(row => row[2]);
      if (!fontUrls.length) { fail("external-font-license-unverified", url, `${family}: no downloadable font file was declared`); return null; }
      for (const fontUrl of fontUrls) {
        let safeUrl = safeAssetUrl(fontUrl);
        if (!safeUrl || !fontPath(safeUrl)) { fail("external-font-license-unverified", fontUrl, `${family}: unsafe or unsupported font URL`); return null; }
        let bytes;
        try { bytes = await fetchOnce(safeUrl); }
        catch (error) { fail("external-font-license-unverified", safeUrl, `${family}: ${error.message}`); return null; }
        const assetPath = storeAsset(safeUrl, bytes, `assets/fonts/${sha256(bytes)}${assetExtension(safeUrl)}`, license, evidence);
        const localUrl = relativeAssetUrl(hostPath, assetPath);
        rewritten = rewritten.replaceAll(fontUrl, localUrl);
      }
      localFaces.push(rewritten);
    }
    return localFaces.join("\n");
  }

  const textQueue = [...output.keys()].filter(file => /\.(?:html?|css|m?js|svg|xml)$/i.test(file));
  const processedTextFiles = new Set();
  while (textQueue.length) {
    const filePath = textQueue.shift();
    if (processedTextFiles.has(filePath)) continue;
    processedTextFiles.add(filePath);
    let text = output.get(filePath).toString("utf8");
    // Resource hints are not assets; remove them so they cannot trigger egress or false license failures.
    text = text.replace(/<link\b(?=[^>]*\brel\s*=\s*(["']?)(?:preconnect|dns-prefetch)\1)[^>]*>/gi, "");
    // Google font axes use semicolons inside the URL (for example wght@400;500;700).
    // A quote-aware URL capture prevents the old pattern from leaving a truncated axis in CSS.
    const importPattern = /@import\s+(?:url\(\s*)?(?:["'](https:\/\/fonts\.googleapis\.com\/[^"']+)["']|(https:\/\/fonts\.googleapis\.com\/[^)\s;]+))\s*\)?\s*([^;]*);/gi;
    const imports = [...text.matchAll(importPattern)];
    for (const match of imports) {
      const css = await googleFontCss(match[1]||match[2], filePath);
      if (css !== null) text = text.replace(match[0], css);
    }
    const links = [...text.matchAll(/<link\b[^>]*>/gi)];
    for (const [tag] of links) {
      const href = /\bhref\s*=\s*(["'])(https:\/\/fonts\.googleapis\.com\/[^"']+)\1/i.exec(tag)?.[2];
      if (!href) continue;
      const css = await googleFontCss(href, filePath);
      if (css !== null) text = text.replace(tag, `<style data-catalog-local-fonts>${css}</style>`);
    }

    // HyperFrames resolves named web fonts during its pre-render check, even when
    // the source names a family without an explicit Google Fonts URL. Localize
    // those families during intake so the isolated qualification never triggers
    // the compiler's own network font fetch.
    if (/\.(?:html?|css|svg)$/i.test(filePath)) {
      for(const family of fontFamilyCandidates(text)){
        const css=await googleFontCss(googleFontsStylesheetUrl(family),filePath);
        if(css!==null)text=addLocalizedFontFaces(text,filePath,css);
      }
    }

    const replacements = new Map();
    const candidates = new Set();
    for (const match of text.matchAll(/<(?:script|img|image|video|audio|source|link)\b[^>]*\b(?:src|href|poster)\s*=\s*(["'])(https?:\/\/[^"']+)\1[^>]*>/gi)) candidates.add(match[2]);
    for (const match of text.matchAll(/url\(\s*(["']?)(https?:\/\/[^)'"\s]+)\1\s*\)/gi)) candidates.add(match[2]);
    for (const match of text.matchAll(/\bsrcset\s*=\s*(["'])([^"']+)\1/gi)) for(const entry of match[2].split(",")){const url=/^\s*(https?:\/\/\S+)/i.exec(entry)?.[1];if(url)candidates.add(url);}
    for (const match of text.matchAll(/@import\s+(?:url\(\s*)?(?:["'](https?:\/\/[^"']+)["']|(https?:\/\/[^)\s;]+))\s*\)?\s*[^;]*;/gi)) candidates.add(match[1]||match[2]);
    const moduleSources=[];
    if(/\.(?:m?js)$/i.test(filePath))moduleSources.push(text);
    if(/\.html?$/i.test(filePath)){
      for(const match of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi))if(/\btype\s*=\s*["']module["']/i.test(match[1])&&!/\bsrc\s*=/.test(match[1]))moduleSources.push(match[2]);
      for(const match of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi))if(/\btype\s*=\s*["']importmap["']/i.test(match[1]))try{const map=JSON.parse(match[2]);const visit=value=>{if(typeof value==="string"&&/^https?:\/\//i.test(value))candidates.add(value);else if(Array.isArray(value))for(const row of value)visit(row);else if(value&&typeof value==="object")for(const row of Object.values(value))visit(row);};visit(map);}catch{}
    }
    for(const source of moduleSources)for(const match of source.matchAll(/\b(?:import|export)\s*(?:\(\s*["'](https?:\/\/[^"']+)["']\s*\)|["'](https?:\/\/[^"']+)["']|[^'";]*?\sfrom\s*["'](https?:\/\/[^"']+)["'])/g))candidates.add(match[1]||match[2]||match[3]);
    if (/\.(?:m?js)$/i.test(filePath)) {
      for (const match of text.matchAll(/\b(?:importScripts|require)\s*\(\s*["'](https?:\/\/[^"']+)["']/g)) candidates.add(match[1]);
      for (const match of text.matchAll(/\b(?:fetch|WebSocket)\s*\(\s*["'](https?:\/\/[^"']+)["']/g)) fail("network-asset-unlicensed", match[1], "runtime network endpoints cannot be localized as static catalog assets");
    }
    for (const originalUrl of candidates) {
      if ([...replacements.keys()].includes(originalUrl)) continue;
      const url = safeAssetUrl(originalUrl);
      if (!url) { fail(fontPath(originalUrl) ? "external-font-license-unverified" : "network-asset-unlicensed", originalUrl, "only credential-free HTTPS assets can be localized"); continue; }
      if (url.includes("fonts.googleapis.com")) { fail("external-font-license-unverified", url, "Google Fonts reference could not be localized"); continue; }
      let recorded = recordedAssetLicense(registryItem, url), fetchUrl = url;
      if (!recorded) {
        const cdn = await cdnPackageLicense(url, {grants: licenceGrants, fetchJson});
        if (cdn.error) { fail(fontPath(url) ? "external-font-license-unverified" : "network-asset-unlicensed", url, cdn.error); continue; }
        recorded = cdn; fetchUrl = cdn.fetchUrl;
      }
      let bytes;
      try { bytes = await fetchOnce(fetchUrl); }
      catch (error) { fail(fontPath(url) ? "external-font-license-unverified" : "network-asset-unlicensed", url, error.message); continue; }
      let assetPath = assets.get(`url:${url}`);
      if (!assetPath) {
        assetPath = storeAsset(fetchUrl, bytes, null, recorded.license, recorded.licenseEvidence);
        assets.set(`url:${url}`, assetPath);
      }
      replacements.set(originalUrl, relativeAssetUrl(filePath, assetPath));
      if (/\.(?:css|m?js|svg|xml)$/i.test(assetPath) && !processedTextFiles.has(assetPath)) {
        output.set(assetPath, Buffer.from(bytes));
        textQueue.push(assetPath);
      }
    }
    for (const [url, local] of replacements) text = text.replaceAll(url, local);
    output.set(filePath, Buffer.from(text));
  }

  for (const [filePath, bytes] of assets) if (!filePath.startsWith("url:") && !output.has(filePath)) output.set(filePath, bytes);
  const localized = [...output].map(([filePath, bytes]) => ({path: filePath, bytes})).sort((a, b) => a.path.localeCompare(b.path));
  const status = failures.length ? "failed" : licenses.length ? "localized" : "none";
  return {files: localized, assetLocalization: {status, assets: licenses.map(({url, path: assetPath, sha256: hash}) => ({url, path: assetPath, sha256: hash})), licenses: licenses.map(({url, path: assetPath, sha256: hash, license, licenseEvidence}) => ({url, path: assetPath, sha256: hash, license, licenseEvidence})), failures}};
}

function addCatalogCsp(html) {
  const emissionCsp = catalogIsolationCsp().replace("font-src 'self' file: data:", "font-src 'self' data:");
  const meta = `<meta http-equiv="Content-Security-Policy" content="${emissionCsp}">`;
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

function compatibleOption(variable, value) {
  const options = Array.isArray(variable?.options) ? variable.options.map(option => option?.value ?? option) : null;
  return value !== undefined && (!options || options.some(option => String(option) === String(value)));
}

function brandValueForVariable(variable, brandTokens) {
  const id = String(variable?.id || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const type = String(variable?.type || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const tokenEntries = Object.entries(brandTokens || {});
  const exact = tokenEntries.find(([key]) => key.toLowerCase() === String(variable?.id || "").toLowerCase());
  if (exact) return exact[1];
  const token = type === "font" || type === "fontfamily" || /font|typeface/.test(id) ? "fontFamily"
    : /background|backdrop|ground|canvas/.test(id) ? "background"
    : /foreground|textcolor|paper/.test(id) ? "foreground"
    : id === "ink" || id.startsWith("ink") ? "ink"
    : type === "color" || type === "colour" || /accent|signal|primary/.test(id) ? "accent"
    : null;
  if (!token) return undefined;
  return tokenEntries.find(([key]) => key.toLowerCase() === token.toLowerCase())?.[1];
}

export function buildCatalogVariableValues({variables = [], slots = {}, brandTokens = {}, suppliedVariableValues = null} = {}) {
  const values = {...(suppliedVariableValues || {})};
  const typeForVariable = variable => ({image:"image",video:"video",audio:"audio",data:"data",timing:"timing"}[String(variable?.type || "").toLowerCase()] || "text");
  for (const variable of Array.isArray(variables) ? variables : []) {
    if (!variable || typeof variable.id !== "string" || Object.hasOwn(values, variable.id)) continue;
    let selected;
    if (variable.role === "content") {
      const group = slots?.[typeForVariable(variable)];
      selected = group && typeof group === "object" && !Array.isArray(group) ? group[variable.id] : group;
    } else if (variable.role === "style") selected = brandValueForVariable(variable, brandTokens);
    if (!compatibleOption(variable, selected)) selected = variable.default;
    if (selected !== undefined) values[variable.id] = selected;
  }
  return values;
}

function componentTimelineIntegration(html) {
  for (const comment of String(html || "").matchAll(/<!--([\s\S]*?)-->/g)) {
    const offset=comment[1].search(/timeline\s+integration\s*:/i);
    if(offset<0)continue;
    const body=comment[1].slice(offset).replace(/^timeline\s+integration\s*:/i,"").split("\n").map(line=>line.replace(/^\s*\*\s?/,"")).join("\n").trim();
    const start=body.search(/\btl\s*\./);
    return start<0?"":body.slice(start).trim();
  }
  return "";
}

function variableValuesAttribute(values) {
  if (!values || !Object.keys(values).length) return "";
  const json = JSON.stringify(values).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/'/g, "&#39;");
  return ` data-variable-values='${json}'`;
}

export function registryComponentMarkup({sourceHtml, sourcePath = null, id, beatId, version, itemHash, slots, brandTokens, startSec, durationSec, track, width, height, variables = [], variableValues: suppliedVariableValues = null} = {}) {
  const bound = applyGenericCatalogBindings(sourceHtml, {slots, brandTokens, declaredVariables:variables});
  const safeId = String(id).replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "catalog-item";
  const safeInstance = `${safeId}-${sha(beatId).slice(0, 12)}`;
  const scenePath = `compositions/${safeInstance}.html`;
  const getAttr = (tag, name) => {
    const match = new RegExp(`\\b${name}\\s*=\\s*(?:([\"'])([\\s\\S]*?)\\1|([^\\s>]+))`, "i").exec(tag);
    return match ? String(match[2] ?? match[3] ?? "").replace(/&quot;/gi, "\"").replace(/&#39;|&apos;/gi, "'").replace(/&amp;/gi, "&") : null;
  };
  const setAttr = (tag, name, value) => {
    const encoded = escape(value);
    const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:([\"'])([\\s\\S]*?)\\1|([^\\s>]+))`, "i");
    return pattern.test(tag) ? tag.replace(pattern, `${name}=\"${encoded}\"`) : tag.replace(/>$/, ` ${name}=\"${encoded}\">`);
  };
  const fromDirectory = path.posix.dirname(String(sourcePath || `compositions/components/${id}.html`).replaceAll("\\", "/"));
  const toDirectory = path.posix.dirname(scenePath);
  const rewriteReference = value => {
    const input = String(value || "").trim();
    if (!input || /^(?:[a-z][a-z0-9+.-]*:|\/|#|\/\/)/i.test(input)) return value;
    const suffixMatch = /([?#].*)$/.exec(input), suffix = suffixMatch?.[1] || "";
    const pathname = suffix ? input.slice(0, -suffix.length) : input;
    const resolved = path.posix.normalize(path.posix.join(fromDirectory, pathname));
    if (resolved === ".." || resolved.startsWith("../") || path.posix.isAbsolute(resolved)) return value;
    let relative = path.posix.relative(toDirectory, resolved);
    if (!relative.startsWith(".")) relative = `./${relative}`;
    return `${relative}${suffix}`;
  };
  let prepared = String(bound.html)
    .replace(/\b(src|href|poster)\s*=\s*([\"'])(.*?)\2/gi, (_whole, name, quote, value) => `${name}=${quote}${escape(rewriteReference(value))}${quote}`)
    .replace(/url\(\s*([\"']?)([^)\"']+)\1\s*\)/gi, (_whole, quote, value) => `url(${quote}${escape(rewriteReference(value))}${quote})`)
    .replace(/<!--([\s\S]*?)-->/g, (whole, comment) => /timeline\s+integration\s*:/i.test(comment) ? "" : whole);
  let integrationRecipe = componentTimelineIntegration(bound.html);
  const styles = [], scripts = [], externalScripts = [];
  prepared = prepared.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_match, css) => { styles.push(css); return ""; });
  prepared = prepared.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (whole, attributes, script) => {
    const src = getAttr(attributes, "src");
    if (src) { if (!/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) externalScripts.push(whole); return ""; }
    if (script.trim()) scripts.push(script);
    return "";
  });
  const template = /<template\b[^>]*>([\s\S]*?)<\/template\s*>/i.exec(prepared);
  if (template) prepared = template[1];
  let content = prepared.replace(/<!doctype[^>]*>/gi, "").replace(/<\/?(?:html|head|body)\b[^>]*>/gi, "").replace(/<meta\b[^>]*>/gi, "");
  const variableValues = buildCatalogVariableValues({variables, slots, brandTokens, suppliedVariableValues});
  const rootCandidate = /<[a-z][\w:-]*\b(?=[^>]*\bid\s*=\s*[\"']root[\"']|[^>]*\bdata-composition-id\s*=)[^>]*>/i.exec(content);
  const brandStyle = Object.entries(brandTokens || {}).filter(([key, value]) => /^[a-zA-Z][\w-]{0,50}$/.test(key) && typeof value === "string" && value.length <= 200 && !/[<>\";]/.test(value)).map(([key, value]) => `--brand-${key}:${value}`).join(";");
  let rootMarkup;
  if (rootCandidate) {
    const oldTag = rootCandidate[0], oldRootId = getAttr(oldTag, "id");
    if (oldRootId && oldRootId !== "root") {
      const oldSelector = `#${oldRootId}`;
      for (let index = 0; index < styles.length; index++) styles[index] = styles[index].replaceAll(oldSelector, "#root");
      for (let index = 0; index < scripts.length; index++) scripts[index] = scripts[index].replaceAll(oldSelector, "#root").replaceAll(`getElementById(${JSON.stringify(oldRootId)})`, 'getElementById("root")');
      integrationRecipe = integrationRecipe.replaceAll(oldSelector, "#root");
    }
    let tag = setAttr(oldTag, "id", "root");
    tag = setAttr(tag, "data-composition-id", safeInstance);
    tag = setAttr(tag, "data-duration", Number(durationSec));
    tag = setAttr(tag, "data-width", Number(width));
    tag = setAttr(tag, "data-height", Number(height));
    if (variables.length && !/\bdata-composition-variables\s*=/.test(tag)) tag = setAttr(tag, "data-composition-variables", JSON.stringify(variables));
    tag = setAttr(tag, "style", `${getAttr(oldTag, "style") || ""};position:relative;width:${Number(width)}px;height:${Number(height)}px;overflow:hidden;${brandStyle}`);
    rootMarkup = content.replace(oldTag, tag);
  } else {
    rootMarkup = `<div id=\"root\" data-composition-id=\"${escape(safeInstance)}\" data-duration=\"${Number(durationSec)}\" data-width=\"${Number(width)}\" data-height=\"${Number(height)}\" style=\"position:relative;width:${Number(width)}px;height:${Number(height)}px;overflow:hidden;${brandStyle}\">${content}</div>`;
    if (variables.length) rootMarkup = rootMarkup.replace(/>$/, ` data-composition-variables='${escape(JSON.stringify(variables))}'>`);
  }
  const variableValuesJson = JSON.stringify(variableValues);
  const sourceScripts = scripts.map(script => script
    .replaceAll(`window.__timelines[${JSON.stringify(id)}]`, `window.__timelines[${JSON.stringify(safeInstance)}]`)
    .replaceAll(`window.__timelines['${id}']`, `window.__timelines[${JSON.stringify(safeInstance)}]`)
    .replaceAll('window.__timelines["main"]', `window.__timelines[${JSON.stringify(safeInstance)}]`)
    .replaceAll("window.__timelines['main']", `window.__timelines[${JSON.stringify(safeInstance)}]`)
    .replace(/window\.__hyperframes\s*&&\s*window\.__hyperframes\.getVariables\s*\?\s*window\.__hyperframes\.getVariables\(\)\s*:\s*\{\}/g, variableValuesJson)
    .replace(/window\.__hyperframes\.getVariables\(\)/g, variableValuesJson));
  const timelineScript = `(function(){window.__timelines=window.__timelines||{};const sceneId=${JSON.stringify(safeInstance)};const tl=window.__timelines[sceneId]||gsap.timeline({paused:true});const startTime=0,endTime=${Number(durationSec)},t0=0;${integrationRecipe};window.__timelines[sceneId]=tl;})();`;
  const css = styles.join("\n");
  const sceneHtml = `<template>\n${css ? `<style>${css}</style>\n` : ""}${rootMarkup}\n${externalScripts.join("\n")}\n${sourceScripts.map(script => `<script>${script}</script>`).join("\n")}\n<script>${timelineScript}</script>\n</template>\n`;
  const timelineKey = safeInstance;
  const markup = `<div id=\"${escape(safeInstance)}\" class=\"clip generic-catalog-component\" data-generic-catalog=\"true\" data-catalog-type=\"component\" data-storyboard-beat=\"${escape(beatId)}\" data-catalog-item-id=\"${escape(id)}\" data-catalog-item-version=\"${escape(version)}\" data-catalog-item-hash=\"${itemHash}\" data-catalog-timeline-key=\"${escape(timelineKey)}\" data-composition-id=\"${escape(safeInstance)}\" data-composition-src=\"${escape(scenePath)}\"${variableValuesAttribute(variableValues)} data-start=\"${Number(startSec).toFixed(4)}\" data-duration=\"${Number(durationSec).toFixed(4)}\" data-track-index=\"${Number(track)}\" data-width=\"${Number(width)}\" data-height=\"${Number(height)}\"></div>`;
  return {markup, timeline: timelineScript, css, sceneHtml, scenePath, sourceHtml: bound.html, timelineKey, variableValues};
}
function materializeCatalogCacheEmission({root, media, episodeRoot, chapterDir, beatId, startSec, durationSec, absoluteStartSec, absoluteEndSec, track, width, height} = {}) {
  const binding = catalogCacheFiles(root, media), {item, id, version, itemHash, type, html: current, files} = binding;
  if (typeof beatId !== "string" || !beatId || !Number.isFinite(Number(startSec)) || !Number.isFinite(Number(durationSec)) || Number(durationSec) <= 0) throw new Error("catalog-generic emission requires a locked beat timing window");
  const brandTokens = media.brandTokens || item.brandTokens;
  if (!brandTokens || typeof brandTokens !== "object" || Array.isArray(brandTokens)) throw new Error("catalog-generic emission is missing channel identity brand tokens");
  const slots = media.catalogBindings?.slots || item.slots || media.treatmentParams || media.params || {};
  if (!slots || typeof slots !== "object" || Array.isArray(slots)) throw new Error("catalog-generic emission slot values must be an object");
  const registryRecord = files.find(row => row.path.toLowerCase() === "registry-item.json");
  let registryItem = null;
  if (registryRecord) { try { registryItem = JSON.parse(fs.readFileSync(registryRecord.file, "utf8")); } catch { throw new Error(`catalog-generic item ${id} has malformed pinned variable declarations`); } }
  const variables = Array.isArray(item.variables) ? item.variables : Array.isArray(registryItem?.variables) ? registryItem.variables : [];
  const variableValues = buildCatalogVariableValues({variables, slots, brandTokens});
  const rootPath = fs.realpathSync(root), episodePath = assertNoSymlinkPath(rootPath, episodeRoot), chapterPath = assertNoSymlinkPath(rootPath, chapterDir);
  if (!within(episodePath, chapterPath)) throw new Error("generic catalog chapter must be inside its episode output directory");
  const emittedRoot = ensureDirectory(rootPath, path.join(episodePath, "catalog", `${id}@${itemHash}`));
  const emittedFiles = [], chapterMountedFiles = [];
  let emittedHtml = null, sourceSubstitutions = [];
  for (const record of files) {
    const target = assertNoSymlinkPath(rootPath, path.resolve(emittedRoot, record.path));
    ensureDirectory(rootPath, path.dirname(target));
    const bytes = fs.readFileSync(record.file);
    let outputBytes = bytes;
    if (record.path === current.path) {
      const bound = applyGenericCatalogBindings(bytes.toString("utf8"), {slots, brandTokens, declaredVariables:variables});
      outputBytes = Buffer.from(addCatalogCsp(bound.html), "utf8");
      sourceSubstitutions = bound.substitutions;
      emittedHtml = target;
    }
    atomicWrite(target, outputBytes);
    emittedFiles.push({path: record.path, sourceSha256: record.sha256, emittedSha256: sha(outputBytes)});
  }
  if (!emittedHtml) throw new Error(`catalog-generic item ${id} did not materialize its verified HTML`);
  for (const record of files) {
    if (record.path.toLowerCase() === "registry-item.json") continue;
    const target = assertNoSymlinkPath(rootPath, path.resolve(chapterPath, record.path));
    if (!within(chapterPath, target)) throw new Error(`catalog-generic CLI mount path escaped chapter: ${record.path}`);
    ensureDirectory(rootPath, path.dirname(target));
    const bytes = fs.readFileSync(path.resolve(emittedRoot, record.path));
    atomicWrite(target, bytes);
    chapterMountedFiles.push({path:normalize(path.relative(chapterPath,target)),sha256:sha(bytes)});
  }
  const htmlSource = fs.readFileSync(current.file, "utf8");
  const componentWidth = Number(registryItem?.dimensions?.width) || Number(width), componentHeight = Number(registryItem?.dimensions?.height) || Number(height);
  const component = type === "component" ? registryComponentMarkup({sourceHtml: htmlSource, sourcePath:current.path, id, beatId, version, itemHash, slots, brandTokens, startSec, durationSec, track, width:componentWidth, height:componentHeight, variables, variableValues}) : null;
  let componentSceneSha256 = null;
  if (component) {
    const sceneTarget = assertNoSymlinkPath(rootPath, path.resolve(chapterPath, component.scenePath));
    if (!within(chapterPath, sceneTarget)) throw new Error(`generic catalog component scene escaped chapter: ${component.scenePath}`);
    ensureDirectory(rootPath, path.dirname(sceneTarget));
    const sceneBytes = Buffer.from(component.sceneHtml, "utf8");
    atomicWrite(sceneTarget, sceneBytes);
    componentSceneSha256 = sha(sceneBytes);
    chapterMountedFiles.push({path:component.scenePath,sha256:componentSceneSha256});
  }
  // A pre-CLI cached registry row without a registry-item manifest has no
  // declared variable contract. Preserve its historical episode-cache mount;
  // current CLI installs (including empty-variable manifests) use add's paste
  // path copied into the chapter project.
  const legacyCacheMount = !registryRecord && variables.length === 0;
  const src = component ? component.scenePath : legacyCacheMount ? normalize(path.relative(chapterPath, emittedHtml)) : current.path;
  const identity = {schemaVersion: 1, episode: path.basename(episodePath), beatId, itemId: id, itemVersion: version, itemHash, type, sourceHtmlPath: current.path, sourceHtmlSha256: current.sha256, emittedHtmlPath: path.relative(rootPath, emittedHtml).replaceAll("\\", "/"), emittedHtmlSha256: sha(fs.readFileSync(emittedHtml)), ...(component ? {componentScenePath:component.scenePath,componentSceneSha256} : {}), slotBindingsHash: sha(JSON.stringify(slots)), brandTokensHash: sha(JSON.stringify(brandTokens)), variableValuesHash: sha(JSON.stringify(variableValues)), sourceSubstitutions, installedFiles: emittedFiles, chapterMountedFiles};
  const sidecarPath = assertNoSymlinkPath(rootPath, path.join(emittedRoot, "catalog-emission.json"));
  atomicWrite(sidecarPath, `${JSON.stringify(identity, null, 2)}\n`);
  const timing = absoluteStartSec != null && absoluteEndSec != null && Number.isFinite(Number(absoluteStartSec)) && Number.isFinite(Number(absoluteEndSec)) ? ` data-catalog-absolute-start="${Number(absoluteStartSec).toFixed(4)}" data-catalog-absolute-end="${Number(absoluteEndSec).toFixed(4)}"` : "";
  let markup;
  if (type === "block") {
    const mountWidth=Number(registryItem?.dimensions?.width)||Number(width),mountHeight=Number(registryItem?.dimensions?.height)||Number(height);
    markup = `<div class="clip generic-catalog-block" data-generic-catalog="true" data-catalog-type="block" data-storyboard-beat="${escape(beatId)}" data-catalog-item-id="${escape(id)}" data-catalog-item-version="${escape(version)}" data-catalog-item-hash="${itemHash}" data-catalog-source-sha256="${current.sha256}" data-catalog-emission-sha256="${identity.emittedHtmlSha256}"${timing} data-composition-id="${escape(id)}" data-composition-src="${escape(src)}"${variableValuesAttribute(variableValues)} data-start="${Number(startSec).toFixed(4)}" data-duration="${Number(durationSec).toFixed(4)}" data-track-index="${Number(track)}" data-width="${mountWidth}" data-height="${mountHeight}"></div>`;
  } else {
    markup = component.markup.replace('data-catalog-item-version="', `data-catalog-source-sha256="${current.sha256}" data-catalog-emission-sha256="${identity.emittedHtmlSha256}"${timing} data-catalog-item-version="`);
  }
  return {...identity, emittedHtml, sidecarPath, src, markup, variableValues, timeline: component?.timeline || "", frameId: `catalog_${sha(`${beatId}\n${id}\n${itemHash}`).slice(0, 20)}`, type, componentCss: component?.css || ""};
}

export function materializeGenericCatalogEmission(input = {}) {
  return input?.media?.catalogItem?.registry
    ? materializeCatalogCacheEmission({root: input.root || process.cwd(), track: 2, width: 1920, height: 1080, ...input})
    : materializeLegacyGenericCatalogEmission(input);
}

export function verifyMaterializedGenericCatalogEmission({root = process.cwd(), media, episodeRoot, chapterDir, beatId, src, hostAttributes = {}} = {}) {
  const item = media?.catalogItem;
  if (!item || !beatId || !(item.brandTokens || media.brandTokens)) throw new Error("generic catalog render verification lacks the locked storyboard binding");
  if (item.registry) {
    const binding = catalogCacheFiles(root, media), {id, version, itemHash, type, html: current, files} = binding;
    const rootPath = fs.realpathSync(root), episodePath = assertNoSymlinkPath(rootPath, episodeRoot), chapterPath = assertNoSymlinkPath(rootPath, chapterDir);
    const expectedHtml = path.resolve(episodePath, "catalog", `${id}@${itemHash}`, current.path);
    const registryRecord = files.find(row => row.path.toLowerCase() === "registry-item.json");
    let registryItem = null;
    if (registryRecord) { try { registryItem = JSON.parse(fs.readFileSync(registryRecord.file, "utf8")); } catch { throw new Error(`generic catalog item ${id} has malformed pinned variable declarations`); } }
    const variables = Array.isArray(item.variables) ? item.variables : Array.isArray(registryItem?.variables) ? registryItem.variables : [];
    const expectedSrc = !registryRecord && variables.length === 0 ? normalize(path.relative(chapterPath, expectedHtml)) : current.path;
    if (type === "block" && src !== expectedSrc) throw new Error(`generic catalog block path differs from its locked cache emission (${src})`);
    const htmlPath = assertNoSymlinkPath(rootPath, expectedHtml), emittedBytes = fs.readFileSync(htmlPath), sourceBytes = fs.readFileSync(current.file);
    const slots = media.catalogBindings?.slots || item.slots || media.treatmentParams || media.params || {}, brandTokens = media.brandTokens || item.brandTokens;
    const variableValues = buildCatalogVariableValues({variables,slots,brandTokens});
    const bound = applyGenericCatalogBindings(sourceBytes.toString("utf8"), {slots, brandTokens, declaredVariables:variables});
    const expectedBytes = Buffer.from(addCatalogCsp(bound.html), "utf8");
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
    const chapterMountedFiles = files.filter(record => record.path.toLowerCase() !== "registry-item.json").map(record => {
      const mountedPath = normalize(record.path), mountedFile = assertNoSymlinkPath(rootPath, path.resolve(chapterPath, record.path));
      if (!within(chapterPath, mountedFile)) throw new Error(`generic catalog mount path escaped chapter: ${record.path}`);
      const bytes = fs.readFileSync(mountedFile), expectedHash = record.path === current.path ? sha(expectedBytes) : record.sha256;
      if (sha(bytes) !== expectedHash) throw new Error(`generic catalog CLI mount copy differs from pinned cache: ${record.path}`);
      return {path:mountedPath,sha256:expectedHash};
    });
    let componentScenePath = null, componentSceneSha256 = null;
    if (type === "component") {
      const componentWidth = Number(hostAttributes["data-width"]) || Number(registryItem?.dimensions?.width) || 1920;
      const componentHeight = Number(hostAttributes["data-height"]) || Number(registryItem?.dimensions?.height) || 1080;
      const componentDuration = Number(hostAttributes["data-duration"]) || Number(registryItem?.duration) || Number(item.durationSec) || 5;
      const component = registryComponentMarkup({sourceHtml:sourceBytes.toString("utf8"),sourcePath:current.path,id,beatId,version,itemHash,slots,brandTokens,startSec:Number(hostAttributes["data-start"])||0,durationSec:componentDuration,track:Number(hostAttributes["data-track-index"])||1,width:componentWidth,height:componentHeight,variables,variableValues});
      componentScenePath = component.scenePath;
      componentSceneSha256 = sha(Buffer.from(component.sceneHtml,"utf8"));
      if (src !== componentScenePath) throw new Error(`generic catalog component path differs from its locked scene emission (${src})`);
      const sceneFile = assertNoSymlinkPath(rootPath, path.resolve(chapterPath, componentScenePath));
      const sceneBytes = fs.readFileSync(sceneFile);
      if (sha(sceneBytes) !== componentSceneSha256 || !sceneBytes.equals(Buffer.from(component.sceneHtml,"utf8"))) throw new Error(`generic catalog component scene differs from its current bound composition ${componentScenePath}`);
      chapterMountedFiles.push({path:componentScenePath,sha256:componentSceneSha256});
    }
    const expected = {schemaVersion: 1, episode: path.basename(episodePath), beatId, itemId: id, itemVersion: version, itemHash, type, sourceHtmlPath: current.path, sourceHtmlSha256: current.sha256, emittedHtmlPath: path.relative(rootPath, htmlPath).replaceAll("\\", "/"), emittedHtmlSha256: sha(expectedBytes), ...(type === "component" ? {componentScenePath,componentSceneSha256} : {}), slotBindingsHash: sha(JSON.stringify(slots)), brandTokensHash: sha(JSON.stringify(brandTokens)), variableValuesHash: sha(JSON.stringify(variableValues)), sourceSubstitutions:bound.substitutions, installedFiles, chapterMountedFiles};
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
      const result = verifyMaterializedGenericCatalogEmission({root, media: beat.media, episodeRoot, chapterDir, beatId, src: attrs.src || attrs["data-composition-src"],hostAttributes:attrs});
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
