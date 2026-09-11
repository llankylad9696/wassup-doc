#!/usr/bin/env node
// Static asset-reference preflight for generated chapter HTML/CSS.
//
// Cloud renderers stage only the files a chapter references.  A reference that is
// root-relative, escapes the project, or is hidden inside an external stylesheet
// therefore becomes a cloud-only failure.  This module intentionally has no
// provider/AWS dependency: it resolves and checks references locally so callers
// can run it before constructing an EC2/Lambda payload.
import fs from "node:fs";
import path from "node:path";
import { sha256File } from "./files.mjs";

const LOCAL_ASSET_EXT = /\.(?:avif|bmp|css|gif|html?|jpe?g|js|json|m4a|mp3|mp4|mov|ogg|png|svg|ttf|wav|webm|woff2?)(?:[?#]|$)/i;
const ASSET_PREFIX = /^(?:\.\/|\.\.\/)*(?:assets|fonts|vendor)\//i;
const REMOTE_REFERENCE = /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i;
const WINDOWS_ABSOLUTE = /^(?:[a-z]:[\\/]|\\\\|[\\/])/i;

function withoutQueryOrFragment(value) {
  return String(value).trim().replace(/[?#].*$/, "");
}

/** True for references which are not local files and should not be staged. */
export function isExternalAssetReference(value) {
  const clean = String(value).trim();
  return !clean || REMOTE_REFERENCE.test(clean) || /^(?:data|blob|javascript):/i.test(clean);
}

/** True for a local path which is intended to identify an asset/file. */
export function isAssetReference(value) {
  const clean = withoutQueryOrFragment(value);
  if (!clean || isExternalAssetReference(clean)) return false;
  return ASSET_PREFIX.test(clean) || LOCAL_ASSET_EXT.test(clean) || /(?:^|[\\/])(?:assets|fonts|vendor)[\\/]/i.test(clean);
}

function lineAt(text, offset) {
  return text.slice(0, offset).split(/\r?\n/).length;
}

function collectCssUrls(text, offsetBase = 0) {
  const out = [];
  const re = /url\(\s*(["']?)(.*?)\1\s*\)/gi;
  for (const match of text.matchAll(re)) {
    const raw = match[2].trim();
    if (!isAssetReference(raw)) continue;
    out.push({ raw, offset: offsetBase + match.index, kind: "css-url" });
  }
  // @import is a CSS resource edge just like url().  Keep media-query tails
  // out of the path while retaining the source offset for diagnostics.
  const importRe = /@import\s+(?:url\(\s*)?(["'])([^"']+)\1(?:\s*\))?/gi;
  for (const match of text.matchAll(importRe)) {
    const raw = match[2].trim();
    if (!isAssetReference(raw)) continue;
    out.push({ raw, offset: offsetBase + match.index, kind: "css-import" });
  }
  return out;
}

/**
 * Extract local asset references from one HTML or CSS file.
 *
 * HTML attributes are deliberately limited to resource-bearing attributes;
 * normal navigation links do not become asset staging obligations.  Inline
 * style attributes and <style> blocks are scanned with the same CSS URL parser
 * as external stylesheets.
 */
export function collectAssetReferences(text, { kind = "html" } = {}) {
  const source = String(text);
  if (kind === "css") return collectCssUrls(source);

  const out = [];
  const push = (raw, offset, attribute) => {
    const value = String(raw).trim();
    if (!isAssetReference(value)) return;
    out.push({ raw: value, offset, kind: "html-attribute", attribute });
  };

  // srcset may carry multiple candidates; keep the first token of each entry.
  const attrRe = /\b(src|href|poster|srcset)\s*=\s*(["'])([\s\S]*?)\2/gi;
  for (const match of source.matchAll(attrRe)) {
    const attribute = match[1].toLowerCase();
    if (attribute === "srcset") {
      for (const candidate of match[3].split(",")) {
        const raw = candidate.trim().split(/\s+/)[0];
        push(raw, match.index + match[0].indexOf(match[3]) + match[3].indexOf(raw), attribute);
      }
    } else push(match[3], match.index + match[0].indexOf(match[3]), attribute);
  }

  const styleAttrRe = /\bstyle\s*=\s*(["'])([\s\S]*?)\1/gi;
  for (const match of source.matchAll(styleAttrRe))
    out.push(...collectCssUrls(match[2], match.index + match[0].indexOf(match[2])));

  const styleBlockRe = /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi;
  for (const match of source.matchAll(styleBlockRe))
    out.push(...collectCssUrls(match[1], match.index + match[0].indexOf(match[1])));

  // A URL in an inline style can also be written outside a style attribute in
  // generated HTML (for example in an SVG/style fragment).  Deduplicate by
  // source offset and value so the diagnostic remains stable.
  out.push(...collectCssUrls(source));
  return [...new Map(out.map(item => [`${item.offset}:${item.raw}`, item])).values()];
}

function isInside(root, target) {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

const SHARED_STAGE_ROOTS = new Set(["assets", "fonts", "vendor"]);
function slash(value) { return String(value).replaceAll("\\", "/"); }

/**
 * Map a validated source file to the path used by the referenced-assets-only
 * cloud staging layout. Shared junction targets retain their canonical
 * assets/fonts/vendor prefix; chapter-local files retain their chapter-relative
 * path. Anything else is refused instead of silently copying bytes under a
 * path the generated HTML cannot resolve.
 */
export function stagingRelativePath({ row, chapterDir, projectRoot }) {
  const root = path.resolve(projectRoot), chapter = path.resolve(chapterDir), resolved = path.resolve(row?.resolved || "");
  const rootRel = slash(path.relative(root, resolved));
  const rootParts = rootRel.split("/");
  const sharedIndex = rootParts.findIndex(part => SHARED_STAGE_ROOTS.has(part.toLowerCase()));
  if (sharedIndex >= 0 && !rootRel.startsWith("../") && !path.isAbsolute(rootRel)) return rootParts.slice(sharedIndex).join("/");
  const chapterRel = slash(path.relative(chapter, resolved));
  if (chapterRel && chapterRel !== ".." && !chapterRel.startsWith("../") && !path.isAbsolute(chapterRel)) return chapterRel;
  throw new Error(`asset-reference preflight cannot map resolved file into staging layout: ${row?.reference || resolved}`);
}

function resolveLocalReference(reference, sourceFile, projectRoot) {
  const clean = withoutQueryOrFragment(reference);
  if (isExternalAssetReference(clean)) return { skipped: true };
  // A leading slash is root-relative in HTML/CSS, not relative to the chapter
  // file.  Drive-letter and UNC paths are absolute on Windows as well.
  if (WINDOWS_ABSOLUTE.test(clean)) {
    return { error: { code: "root-relative", reference: clean, message: "root-relative or absolute asset URL is not portable" } };
  }
  const lexical = path.resolve(path.dirname(sourceFile), clean.replaceAll("/", path.sep));
  if (!isInside(projectRoot, lexical)) {
    return { error: { code: "out-of-tree", reference: clean, message: "asset URL resolves outside the project root" } };
  }
  if (!fs.existsSync(lexical)) {
    return { error: { code: "missing", reference: clean, message: "referenced local asset does not exist" } };
  }
  let stat;
  try { stat = fs.statSync(lexical); }
  catch { return { error: { code: "unreadable", reference: clean, message: "referenced local asset cannot be inspected" } }; }
  if (!stat.isFile()) {
    return { error: { code: "missing", reference: clean, message: "referenced local asset is not a file" } };
  }
  let real;
  try { real = fs.realpathSync(lexical); }
  catch { return { error: { code: "unreadable", reference: clean, message: "referenced local asset cannot be resolved" } };
  }
  if (!isInside(projectRoot, real)) {
    return { error: { code: "symlink-out-of-tree", reference: clean, message: "asset symlink resolves outside the project root" } };
  }
  let sha256;
  try { sha256 = sha256File(real); }
  catch { return { error: { code: "hashless", reference: clean, message: "referenced local asset has no readable SHA-256 identity" } }; }
  if (!/^[a-f0-9]{64}$/i.test(String(sha256))) {
    return { error: { code: "hashless", reference: clean, message: "referenced local asset has no valid SHA-256 identity" } };
  }
  return { path: real, sha256: String(sha256).toLowerCase() };
}

/**
 * Scan a chapter's index.html and every referenced CSS file recursively.
 * `projectRoot` is the only permitted boundary; chapter asset junctions or
 * symlinks are followed only when their real target remains inside it.
 */
export function scanChapterAssetReferences({ chapterDir, projectRoot }) {
  const root = path.resolve(projectRoot);
  const indexFile = path.resolve(chapterDir, "index.html");
  const errors = [];
  const references = [];
  const queue = [{ file: indexFile, kind: "html" }];
  const seen = new Set();
  while (queue.length) {
    const current = queue.shift();
    const key = path.resolve(current.file).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (!fs.existsSync(current.file)) {
      errors.push({ file: current.file, code: "missing", reference: path.basename(current.file), message: "chapter resource does not exist" });
      continue;
    }
    let text;
    try { text = fs.readFileSync(current.file, "utf8"); }
    catch (error) {
      errors.push({ file: current.file, code: "unreadable", reference: path.basename(current.file), message: error.message });
      continue;
    }
    for (const found of collectAssetReferences(text, { kind: current.kind })) {
      const resolved = resolveLocalReference(found.raw, current.file, root);
      if (resolved.error) {
        errors.push({ file: current.file, line: lineAt(text, found.offset), ...resolved.error });
        continue;
      }
      if (resolved.skipped) continue;
      const row = { file: current.file, line: lineAt(text, found.offset), reference: found.raw, resolved: resolved.path, sha256: resolved.sha256, kind: found.kind };
      references.push(row);
      if (/\.css$/i.test(resolved.path)) queue.push({ file: resolved.path, kind: "css" });
    }
  }
  return { filesScanned: [...seen], references, errors };
}

export function assertSafeChapterAssetReferences(options) {
  const report = scanChapterAssetReferences(options);
  if (report.errors.length) {
    const detail = report.errors.map(e => `${e.file}:${e.line || 1} ${e.code} ${e.reference} — ${e.message}`).join("\n");
    throw new Error(`asset-reference preflight failed:\n${detail}`);
  }
  return report;
}
