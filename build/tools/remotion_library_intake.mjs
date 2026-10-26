import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";

const DEFAULT_CONFIG = "build/config/remotion_library_intake.json";
const DEFAULT_INDEX = "build/config/remotion_catalog_index.json";
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const safeId = value => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(String(value || ""));
const atomicJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
};

function relativeFile(root, relative) {
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || path.win32.isAbsolute(relative) || relative.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..")) throw new TypeError(`unsafe relative path: ${relative}`);
  const base = path.resolve(root), file = path.resolve(base, relative);
  if (!file.startsWith(`${base}${path.sep}`)) throw new TypeError(`path escapes worktree: ${relative}`);
  return file;
}

function readJson(file, label) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`${label} is missing or malformed (${error.message})`); }
}

function walkSourceFiles(root, {maxFiles = 5000, includeDist = false} = {}) {
  const files = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === ".git" || entry.name === "node_modules" || !includeDist && entry.name === "dist" || entry.name === "build" || entry.name === ".next") continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && /\.(?:[cm]?[jt]sx?|json|css|svg)$/i.test(entry.name)) {
        files.push(file);
        if (files.length > maxFiles) throw new Error("Remotion source exceeds the bounded source-file inventory");
      }
    }
  };
  visit(root);
  return files;
}

function packageRoot(root, packageName) {
  return path.join(root, "node_modules", ...packageName.split("/"));
}

function normalizeRepoUrl(value) {
  const raw = String(value || "").replace(/\.git\/?$/i, "").replace(/\/(?:tree|commit)\/.*$/i, "");
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password) throw new TypeError("Remotion sources must use an HTTPS GitHub repository URL");
  return `${url.origin}${url.pathname.replace(/\/$/, "")}`;
}

function pinnedRef(value) {
  const ref = String(value || "");
  if (!ref || ref.length > 160 || /[\s\\]|\.\./.test(ref)) throw new TypeError("Remotion source requires one pinned tag or commit ref");
  return ref;
}

function gitSourceRoot({root, source, cacheRoot, offlineFixture, fixtureRoot}) {
  if (offlineFixture) {
    if (!fixtureRoot) throw new TypeError("offline fixture mode requires --fixture-root");
    const fixture = path.join(fixtureRoot, source.id);
    return fs.existsSync(fixture) ? fixture : null;
  }
  const repoUrl = normalizeRepoUrl(source.repoUrl), ref = pinnedRef(source.pinnedRef);
  const cacheKey = sha256(`${repoUrl}\n${ref}`), destination = path.join(root, ...cacheRoot.split("/"), cacheKey);
  if (fs.existsSync(path.join(destination, ".git"))) {
    const checked = spawnSync("git", ["-C", destination, "rev-parse", "HEAD"], {encoding: "utf8", windowsHide: true, shell: false});
    if (checked.status === 0 && String(checked.stdout || "").trim().toLowerCase() === ref.toLowerCase()) return destination;
    const isCommit = /^[a-f0-9]{40}$/i.test(ref);
    if (!isCommit && checked.status === 0) return destination;
  }
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  const temp = `${destination}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const clone = spawnSync("git", ["-c", "core.longpaths=true", "clone", "--filter=blob:none", "--no-checkout", repoUrl, temp], {encoding: "utf8", windowsHide: true, shell: false, timeout: 600000});
  if (clone.status !== 0) throw Object.assign(new Error(`pinned Remotion source clone failed for ${source.id}`), {code: "REMOTION_SOURCE_FETCH_FAILED"});
  const fetch = spawnSync("git", ["-c", "core.longpaths=true", "-C", temp, "fetch", "--depth=1", "origin", ref], {encoding: "utf8", windowsHide: true, shell: false, timeout: 600000});
  if (fetch.status !== 0) {
    fs.rmSync(temp, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
    throw Object.assign(new Error(`pinned Remotion ref fetch failed for ${source.id}`), {code: "REMOTION_SOURCE_REF_UNAVAILABLE"});
  }
  const checkout = spawnSync("git", ["-c", "core.longpaths=true", "-C", temp, "checkout", "--detach", "FETCH_HEAD"], {encoding: "utf8", windowsHide: true, shell: false, timeout: 600000});
  if (checkout.status !== 0) {
    fs.rmSync(temp, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
    throw Object.assign(new Error(`pinned Remotion source checkout failed for ${source.id}`), {code: "REMOTION_SOURCE_CHECKOUT_FAILED"});
  }
  const actualRef = String(spawnSync("git", ["-C", temp, "rev-parse", "HEAD"], {encoding: "utf8", windowsHide: true, shell: false}).stdout || "").trim();
  if (/^[a-f0-9]{40}$/i.test(ref) && actualRef.toLowerCase() !== ref.toLowerCase()) {
    fs.rmSync(temp, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
    throw Object.assign(new Error(`Remotion source resolved a different commit for ${source.id}`), {code: "REMOTION_SOURCE_REF_MISMATCH"});
  }
  if (fs.existsSync(destination)) fs.rmSync(destination, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
  fs.renameSync(temp, destination);
  return destination;
}

function licenseGrant(root, id) {
  let config;
  try { config = readJson(path.join(root, "build/config/licence_grants.json"), "licence grant registry"); }
  catch { return null; }
  return (config.grants || []).find(row => row.id === id) || null;
}

function observedLicense(sourceRoot) {
  let pkg = {};
  const pkgFile = path.join(sourceRoot, "package.json");
  if (fs.existsSync(pkgFile)) {
    try { pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8")); } catch { return null; }
  }
  const raw = String(pkg.license || "").trim();
  if (/^MIT-?0$/i.test(raw)) return raw.toUpperCase().replace("MIT0", "MIT-0");
  if (/^MIT$/i.test(raw)) return "MIT";
  for (const candidate of ["LICENSE", "LICENSE.md", "LICENSE.txt", "LICENCE", "LICENCE.md"]) {
    const file = path.join(sourceRoot, candidate);
    if (!fs.existsSync(file)) continue;
    const head = fs.readFileSync(file, "utf8").slice(0, 2500);
    if (/\bMIT No Attribution\b|SPDX-License-Identifier:\s*MIT-0/i.test(head)) return "MIT-0";
    if (/\bMIT License\b|SPDX-License-Identifier:\s*MIT\b/i.test(head)) return "MIT";
  }
  return raw || null;
}

function verifyLicense(root, source, sourceRoot) {
  if (source.licenseGrantId) {
    const grant = licenseGrant(root, source.licenseGrantId);
    const evidence = source.licenseEvidencePath && relativeFile(root, source.licenseEvidencePath);
    const official = source.kind === "official-package" || source.kind === "official-resource";
    if (official && grant && fs.existsSync(evidence) && /official Remotion packages/.test(grant.scope || "")) {
      return {verified: true, license: source.declaredLicense, basis: grant.id, evidencePath: source.licenseEvidencePath};
    }
    return {verified: false, reason: "official-remotion-grant-or-evidence-missing"};
  }
  const evidence = source.licenseEvidencePath && relativeFile(root, source.licenseEvidencePath);
  const actual = sourceRoot ? observedLicense(sourceRoot) : null;
  const declared = String(source.declaredLicense || "").toUpperCase();
  const allowed = declared === "MIT" || declared === "MIT-0";
  if (!allowed) return {verified: false, reason: "declared-license-not-allow-listed"};
  if (!actual || actual.toUpperCase() !== declared) return {verified: false, reason: "pinned-source-license-does-not-match-declaration", actualLicense: actual};
  if (!evidence || !fs.existsSync(evidence) || !String(source.licenseEvidenceUrl || "").startsWith("https://")) return {verified: false, reason: "license-evidence-path-or-url-missing"};
  return {verified: true, license: declared, basis: "verified-pinned-repository-license", evidencePath: source.licenseEvidencePath, evidenceUrl: source.licenseEvidenceUrl};
}

function hashSourceFiles(sourceRoot, files) {
  const base = path.resolve(sourceRoot);
  return files.map(file => ({path: path.relative(base, file).replaceAll("\\", "/"), sha256: sha256(fs.readFileSync(file))}));
}

function readBalanced(source, start, opening = "{", closing = "}") {
  if (source[start] !== opening) return null;
  let depth = 0, quote = null, escaped = false;
  for (let index = start; index < source.length; index++) {
    const char = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "\"" || char === "'" || char === "`") { quote = char; continue; }
    if (char === opening) depth++;
    else if (char === closing) { depth--; if (depth === 0) return source.slice(start, index + 1); }
  }
  return null;
}

function parseLiteral(source) {
  const value = String(source || "").trim();
  if (!value) return undefined;
  if (value[0] === "{") {
    const body = value.slice(1, -1), result = {};
    let cursor = 0;
    while (cursor < body.length) {
      while (/[\s,]/.test(body[cursor] || "")) cursor++;
      if (cursor >= body.length) break;
      const match = body.slice(cursor).match(/^(?:([A-Za-z_$][\w$]*)|"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')\s*:/);
      if (!match) return undefined;
      const key = match[1] || match[2] || match[3];
      cursor += match[0].length;
      const start = cursor;
      let braces = 0, brackets = 0, quote = null, escaped = false;
      for (; cursor < body.length; cursor++) {
        const char = body[cursor];
        if (quote) {
          if (escaped) escaped = false;
          else if (char === "\\") escaped = true;
          else if (char === quote) quote = null;
          continue;
        }
        if (char === "\"" || char === "'" || char === "`") { quote = char; continue; }
        if (char === "{") braces++;
        else if (char === "}") braces--;
        else if (char === "[") brackets++;
        else if (char === "]") brackets--;
        else if (char === "," && braces === 0 && brackets === 0) break;
      }
      const parsed = parseLiteral(body.slice(start, cursor));
      if (parsed === undefined) return undefined;
      result[key] = parsed;
      if (body[cursor] === ",") cursor++;
    }
    return result;
  }
  if (value[0] === "[") {
    const inner = value.slice(1, -1), result = [];
    let start = 0, braces = 0, brackets = 0, quote = null, escaped = false;
    for (let cursor = 0; cursor <= inner.length; cursor++) {
      const char = inner[cursor];
      if (quote) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === quote) quote = null;
        continue;
      }
      if (char === "\"" || char === "'" || char === "`") { quote = char; continue; }
      if (char === "{") braces++;
      else if (char === "}") braces--;
      else if (char === "[") brackets++;
      else if (char === "]") brackets--;
      else if ((char === "," || cursor === inner.length) && braces === 0 && brackets === 0) {
        const item = inner.slice(start, cursor).trim();
        if (item) { const parsed = parseLiteral(item); if (parsed === undefined) return undefined; result.push(parsed); }
        start = cursor + 1;
      }
    }
    return result;
  }
  if (value[0] === '"') { try { return JSON.parse(value); } catch { return undefined; } }
  if (value[0] === "'") return value.slice(1, -1).replace(/\\'/g, "'").replace(/\\\\/g, "\\");
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null") return null;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return Number(value);
  return undefined;
}

function parseJsxAttributes(tag) {
  const attributes = {};
  const source = String(tag || "").replace(/^<Composition\b/, "").replace(/\s*\/?\s*>\s*$/, "");
  let cursor = 0;
  while (cursor < source.length) {
    while (/\s/.test(source[cursor] || "")) cursor++;
    const match = source.slice(cursor).match(/^([A-Za-z_$][\w$-]*)/);
    if (!match) { cursor++; continue; }
    const name = match[1]; cursor += match[0].length;
    while (/\s/.test(source[cursor] || "")) cursor++;
    if (source[cursor] !== "=") { attributes[name] = true; continue; }
    cursor++;
    while (/\s/.test(source[cursor] || "")) cursor++;
    const char = source[cursor];
    if (char === "\"" || char === "'") {
      const end = source.indexOf(char, cursor + 1);
      if (end < 0) return attributes;
      attributes[name] = source.slice(cursor + 1, end); cursor = end + 1;
    } else if (char === "{") {
      const expression = readBalanced(source, cursor);
      if (!expression) return attributes;
      attributes[name] = {expression: expression.slice(1, -1).trim(), value: parseLiteral(expression.slice(1, -1))};
      cursor += expression.length;
    } else {
      const end = source.slice(cursor).search(/\s/), raw = end < 0 ? source.slice(cursor) : source.slice(cursor, cursor + end);
      attributes[name] = raw; cursor += raw.length;
    }
  }
  return attributes;
}

function compositionTags(source) {
  const text = String(source || ""), result = [];
  for (const match of text.matchAll(/<Composition\b/g)) {
    let quote = null, escaped = false, braces = 0;
    for (let index = match.index; index < text.length; index++) {
      const char = text[index];
      if (quote) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === quote) quote = null;
        continue;
      }
      if (char === "\"" || char === "'" || char === "`") { quote = char; continue; }
      if (char === "{") braces++;
      else if (char === "}") braces--;
      else if (char === ">" && braces === 0) { result.push(parseJsxAttributes(text.slice(match.index, index + 1))); break; }
    }
  }
  return result;
}

function moduleImports(source) {
  const imports = new Map();
  for (const match of String(source || "").matchAll(/import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+["']([^"']+)["']/g)) {
    if (!match[2].startsWith(".")) continue;
    for (const item of match[1].split(",")) {
      const parts = item.trim().split(/\s+as\s+/);
      if (parts.length) imports.set(parts.at(-1).trim(), {exportName: parts[0].trim(), specifier: match[2]});
    }
  }
  for (const match of String(source || "").matchAll(/import\s+([A-Za-z_$][\w$]*)\s+from\s+["']([^"']+)["']/g)) {
    if (match[2].startsWith(".")) imports.set(match[1], {exportName: "default", specifier: match[2]});
  }
  return imports;
}

function resolveLocalModule(sourceRoot, importer, specifier) {
  const base = path.resolve(path.dirname(importer), specifier);
  const candidates = [base, ...[".tsx", ".ts", ".jsx", ".js", ".mjs", ".css"].map(extension => `${base}${extension}`), ...["index.tsx", "index.ts", "index.jsx", "index.js"].map(name => path.join(base, name))];
  return candidates.find(candidate => candidate.startsWith(`${path.resolve(sourceRoot)}${path.sep}`) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) || null;
}

function sourceClosure(sourceRoot, entryFiles) {
  const seen = new Set(), pending = entryFiles.filter(Boolean).map(file => path.resolve(file));
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file) || !file.startsWith(`${path.resolve(sourceRoot)}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    seen.add(file);
    if (!/\.[cm]?[jt]sx?$|\.css$/i.test(file)) continue;
    const source = fs.readFileSync(file, "utf8");
    for (const match of source.matchAll(/(?:from\s*|import\s*\()\s*["']([^"']+)["']/g)) {
      if (match[1].startsWith(".")) {
        const resolved = resolveLocalModule(sourceRoot, file, match[1]);
        if (resolved) pending.push(resolved);
      }
    }
  }
  return [...seen].sort().map(file => path.relative(sourceRoot, file).replaceAll("\\", "/"));
}

function typeDeclaration(sourceRoot, typeName, files, visited = new Set()) {
  if (visited.has(typeName)) return {properties: {}, required: [], files: [], unresolved: []};
  visited.add(typeName);
  const declaration = new RegExp(`(?:export\\s+)?(?:type|interface)\\s+${typeName}(?:<[^>]*>)?\\s*(?:=\\s*)?`, "m");
  let matched = null, sourceFile = null, startIndex = -1;
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8"), found = declaration.exec(source);
    if (found) { matched = source; sourceFile = file; startIndex = found.index + found[0].length; break; }
  }
  if (!matched) return {properties: {}, required: [], files: [], unresolved: [typeName]};
  const tail = matched.slice(startIndex), blocks = [];
  let statementEnd = tail.length, braces = 0, angle = 0, quote = null, escaped = false;
  for (let index = 0; index < Math.min(tail.length, 12000); index++) {
    const char = tail[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "\"" || char === "'") { quote = char; continue; }
    if (char === "{") braces++;
    else if (char === "}") braces--;
    else if (char === "<") angle++;
    else if (char === ">") angle = Math.max(0, angle - 1);
    else if (char === ";" && braces === 0 && angle === 0) { statementEnd = index; break; }
    if (braces === 0 && angle === 0 && index > 0 && /\n\s*(?:export\s+)?(?:declare\s+)?(?:const|type|interface|function)\b/.test(tail.slice(Math.max(0, index - 1), index + 32))) { statementEnd = index; break; }
  }
  const expression = tail.slice(0, statementEnd);
  for (let index = 0; index < expression.length; index++) {
    if (expression[index] !== "{") continue;
    const block = readBalanced(expression, index);
    if (block) { blocks.push(block.slice(1, -1)); index += block.length - 1; }
  }
  const properties = {}, required = [], unresolved = [];
  for (const block of blocks) {
    const propertyPattern = /(?:readonly\s+)?([A-Za-z_$][\w$]*)(\?)?\s*:\s*([^;,]+)(?:[,;]|$)/g;
    for (const prop of block.matchAll(propertyPattern)) {
      const [, name, optional, rawType] = prop, type = rawType.trim();
      const jsonType = /^(?:string|`[^`]+`)(?:\s*\|\s*(?:string|"[^"]*"|'[^']*'))*$/.test(type) ? "string"
        : /^(?:number|\d+)(?:\s*\|\s*(?:number|\d+))*$/.test(type) ? "number"
        : /^(?:boolean|true|false)(?:\s*\|\s*(?:boolean|true|false))*$/.test(type) ? "boolean"
        : /\[\s*\]|Array\s*</.test(type) ? "array"
        : /^(?:Record\s*<|\{)/.test(type) ? "object" : null;
      if (!jsonType) continue;
      const descriptor = {type: jsonType, "x-role": /(?:text|label|title|value|series|points|data|caption|location|name)/i.test(name) ? "content" : "decorative"};
      if (jsonType === "string" && /\|/.test(type)) {
        const values = [...type.matchAll(/["']([^"']+)["']/g)].map(match => match[1]);
        if (values.length) descriptor.enum = values;
      }
      properties[name] = descriptor;
      if (!optional) required.push(name);
    }
  }
  const identifiers = [...expression.matchAll(/\b([A-Z][A-Za-z0-9_$]*(?:Props|Config))\b/g)].map(match => match[1]);
  for (const nested of new Set(identifiers)) {
    if (nested === typeName) continue;
    const result = typeDeclaration(sourceRoot, nested, files, visited);
    Object.assign(properties, result.properties);
    required.push(...result.required);
    unresolved.push(...result.unresolved);
  }
  return {properties, required: [...new Set(required)], files: [path.relative(sourceRoot, sourceFile).replaceAll("\\", "/")], unresolved: [...new Set(unresolved)]};
}

function deriveTypeScriptProps(sourceRoot, sourceFiles, exportName) {
  const declarationFiles = sourceFiles.filter(file => /\.[cm]?tsx?$|\.d\.ts$/i.test(file));
  let result = typeDeclaration(sourceRoot, `${exportName}Props`, declarationFiles);
  if (!Object.keys(result.properties).length) {
    const name = `${exportName}Props`;
    for (const file of declarationFiles) {
      const source = fs.readFileSync(file, "utf8"), match = new RegExp(`(?:export\\s+)?(?:type|interface)\\s+${name}(?:<[^>]*>)?\\s*(?:=\\s*)?`, "m").exec(source);
      if (!match) continue;
      const tail = source.slice(match.index + match[0].length), opening = tail.indexOf("{"), block = opening >= 0 ? readBalanced(tail, opening) : null;
      if (!block) continue;
      const properties = {}, required = [];
      for (const property of block.slice(1, -1).matchAll(/(?:readonly\s+)?([A-Za-z_$][\w$]*)(\?)?\s*:\s*(string|number|boolean)(?:\s*\|\s*(?:string|number|boolean|["'][^"']+["']))*\s*[;,]/g)) {
        const [, prop, optional, type] = property;
        properties[prop] = {type, "x-role": /(?:text|label|title|value|series|points|data|caption|location|name)/i.test(prop) ? "content" : "decorative"};
        if (!optional) required.push(prop);
      }
      if (Object.keys(properties).length) result = {properties, required, files: [path.relative(sourceRoot, file).replaceAll("\\", "/")], unresolved: []};
      break;
    }
  }
  if (!Object.keys(result.properties).length) return null;
  return {schema: {type: "object", required: result.required, additionalProperties: false, properties: result.properties}, evidence: {declarationFiles: result.files, unresolvedAliases: result.unresolved}};
}

export function parseZodFields(source, requestedName = null) {
  const sourceText = String(source || "");
  const name = requestedName ? String(requestedName).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "(?:schema|propsSchema)";
  const requestedMatch = sourceText.match(new RegExp(`(?:const|let|var)\\s+${name}\\s*=\\s*z\\.object\\(\\s*\\{([\\s\\S]*?)\\}\\s*\\)`));
  const fallbackMatch = !requestedName ? sourceText.match(/(?:schema|propsSchema)\s*=\s*z\.object\(\s*\{([\s\S]*?)\}\s*\)/) : null;
  const body = requestedMatch ? requestedMatch[1] : fallbackMatch ? fallbackMatch[1] : undefined;
  if (body === undefined) return null;
  const properties = {}, required = [];
  const pattern = /([A-Za-z_$][\w$]*)\s*:\s*(z\.(?:string|number|boolean|array|object|enum)\s*\((?:[^()]|\([^()]*\))*\)|z(?:Color|Textarea|Matrix)\s*\(\s*\))((?:\.[A-Za-z]+\((?:[^()]|\([^()]*\))*\))*)/g;
  for (const match of body.matchAll(pattern)) {
    const [, propName, call, modifiers] = match;
    const method = call.match(/z\.([A-Za-z]+)/)?.[1];
    const remotionType = call.match(/\bz(Color|Textarea|Matrix)\s*\(/)?.[1];
    const type = remotionType === "Matrix" ? "array" : remotionType ? "string"
      : method === "number" ? "number" : method === "boolean" ? "boolean" : method === "array" ? "array" : method === "object" ? "object" : "string";
    const row = {type, "x-role": /(?:text|label|title|value|series|points|data|caption|location|name)/i.test(propName) ? "content" : "decorative"};
    const defaultValue = modifiers.match(/\.default\(([^()]*)\)/)?.[1];
    const minimum = modifiers.match(/\.min\((-?\d+(?:\.\d+)?)\)/)?.[1];
    const maximum = modifiers.match(/\.max\((-?\d+(?:\.\d+)?)\)/)?.[1];
    if (defaultValue !== undefined) {
      const parsed = parseLiteral(defaultValue);
      if (parsed !== undefined) row.default = parsed;
    } else required.push(propName);
    if (minimum !== undefined) row.minimum = Number(minimum);
    if (maximum !== undefined) row.maximum = Number(maximum);
    if (/\.int\s*\(/.test(modifiers)) row.integer = true;
    const enumValues = [...call.matchAll(/["']([^"']+)["']/g)].map(value => value[1]);
    if (method === "enum" && enumValues.length) row.enum = enumValues;
    properties[propName] = row;
  }
  return body === undefined ? null : {type: "object", required, additionalProperties: false, properties};
}

function findRegisteredRootEntry(sourceRoot, source) {
  const files = walkSourceFiles(sourceRoot).filter(file => /\.[jt]sx?$/i.test(file));
  const registrations = files.filter(file => /\bregisterRoot\s*\(/.test(fs.readFileSync(file, "utf8")));
  if (registrations.length > 1) throw new Error("pinned Remotion repository has multiple registerRoot entrypoints");
  const entry = registrations[0] || null;
  const configured = (source.compositionRootCandidates || []).map(relative => {
    try { return relativeFile(sourceRoot, relative); } catch { return null; }
  }).filter(file => file && fs.existsSync(file));
  const roots = configured.length ? configured : files;
  const found = roots.flatMap(file => {
    const contents = fs.readFileSync(file, "utf8");
    return compositionTags(contents).map(attributes => ({file, contents, attributes}));
  }).filter(row => typeof row.attributes.id === "string" && row.attributes.component?.expression);
  if (!found.length || !entry) return null;
  const allSourceFiles = walkSourceFiles(sourceRoot);
  const allSource = allSourceFiles.filter(file => /\.[jt]sx?$/i.test(file)).map(file => fs.readFileSync(file, "utf8")).join("\n");
  return found.map(({file, contents, attributes}) => {
    const componentName = attributes.component.expression;
    const imported = moduleImports(contents).get(componentName);
    const componentFile = imported ? resolveLocalModule(sourceRoot, file, imported.specifier) : file;
    const schemaName = attributes.schema?.expression || null;
    const parsedSchema = schemaName ? parseZodFields(allSource, schemaName) : null;
    const defaultProps = attributes.defaultProps?.value;
    const metadata = {};
    for (const key of ["width", "height", "fps", "durationInFrames"]) {
      if (Number.isInteger(attributes[key]?.value) && attributes[key].value > 0) metadata[key] = attributes[key].value;
    }
    return {
      id: attributes.id,
      title: attributes.id,
      description: "Registered composition from the pinned Remotion repository Root.",
      entryPoint: path.relative(sourceRoot, entry).replaceAll("\\", "/"),
      componentEntry: path.relative(sourceRoot, componentFile || file).replaceAll("\\", "/"),
      componentExport: imported?.exportName === "default" ? null : imported?.exportName || null,
      propsSchema: parsedSchema,
      schemaSource: parsedSchema ? "composition-zod" : "typescript-derived",
      schemaName,
      defaultProps: object(defaultProps) ? defaultProps : {},
      calculatedMetadata: {...metadata, calculateMetadata: Boolean(attributes.calculateMetadata), source: "registered-composition"},
      width: metadata.width, height: metadata.height, fps: metadata.fps, durationInFrames: metadata.durationInFrames,
      sourceFiles: [...new Set([path.relative(sourceRoot, entry).replaceAll("\\", "/"), path.relative(sourceRoot, file).replaceAll("\\", "/"), ...sourceClosure(sourceRoot, [componentFile || file])])],
    };
  });
}

function packageExportEntry(sourceRoot, sourceFiles, exportName) {
  const indexFiles = sourceFiles.filter(file => /(?:^|[\\/])(?:index\.d\.ts|index\.mjs)$/.test(file));
  for (const indexFile of indexFiles) {
    const sourceText = fs.readFileSync(indexFile, "utf8");
    const exportLine = [...sourceText.matchAll(/export\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g)]
      .find(match => match[1].split(",").some(row => row.trim().split(/\s+as\s+/).at(-1).trim() === exportName));
    if (exportLine) {
      const resolved = resolveLocalModule(sourceRoot, indexFile, exportLine[2]);
      if (resolved) return resolved;
    }
  }
  return null;
}

function exportedVisualComponents(sourceRoot, sourceFiles) {
  const indexFiles = sourceFiles.filter(file => /(?:^|[\\/])index\.d\.ts$/.test(file));
  const components = new Set();
  for (const indexFile of indexFiles) {
    const source = fs.readFileSync(indexFile, "utf8");
    for (const match of source.matchAll(/export\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g)) {
      const target = resolveLocalModule(sourceRoot, indexFile, match[2]);
      if (!target) continue;
      const declarations = fs.readFileSync(target, "utf8");
      for (const entry of match[1].split(",")) {
        const parts = entry.trim().split(/\s+as\s+/), declaredName = parts[0].replace(/^type\s+/, "").trim(), exportedName = (parts.at(-1) || "").trim();
        if (!/^[A-Za-z_$][\w$]*$/.test(exportedName) || /Props$/.test(exportedName)) continue;
        const componentType = new RegExp(`(?:export\\s+)?declare\\s+const\\s+${declaredName}\\s*:\\s*(?:React\\.)?(?:FC|FunctionComponent|ComponentType|ForwardRefExoticComponent)\\s*<|(?:export\\s+)?declare\\s+function\\s+${declaredName}\\s*\\([^)]*\\)\\s*:\\s*(?:React\\.)?ReactElement`);
        if (componentType.test(declarations)) components.add(exportedName);
      }
    }
  }
  return [...components].sort();
}

function officialPackageCompositions(source, sourceRoot, sourceFiles) {
  const compositions = Array.isArray(source.compositions) ? source.compositions.map(row => ({...row})) : [];
  const existingExports = new Set(compositions.map(row => row.componentExport).filter(Boolean));
  const exportNames = [...new Set([...(source.compositionExports || []), ...exportedVisualComponents(sourceRoot, sourceFiles)])];
  for (const exportName of exportNames) {
    if (existingExports.has(exportName)) continue;
    const derived = deriveTypeScriptProps(sourceRoot, sourceFiles, exportName);
    const componentEntry = packageExportEntry(sourceRoot, sourceFiles, exportName);
    const runtimeSourceFiles = componentEntry ? sourceClosure(sourceRoot, [componentEntry]) : [];
    compositions.push({
      id: `${source.id}-${String(exportName).toLowerCase()}`,
      title: String(exportName),
      description: `Official ${source.packageName} ${String(exportName)} component with serializable props derived from its published TypeScript declaration.`,
      componentPackage: source.packageName,
      componentExport: exportName,
      propsSchema: derived?.schema || null,
      schemaSource: "typescript-derived",
      schemaEvidence: derived?.evidence || {declarationFiles: [], reason: "published-props-declaration-unavailable"},
      componentEntry: componentEntry ? path.relative(sourceRoot, componentEntry).replaceAll("\\", "/") : null,
      sourceFiles: [...new Set([...runtimeSourceFiles, ...(derived?.evidence.declarationFiles || [])])],
      defaultProps: {},
    });
  }
  return compositions.map(composition => {
    if (!composition.componentPackage || !composition.componentExport) return composition;
    const componentEntry = composition.componentEntry
      ? path.resolve(sourceRoot, composition.componentEntry)
      : packageExportEntry(sourceRoot, sourceFiles, composition.componentExport);
    const scanFiles = composition.sourceFiles || (componentEntry ? sourceClosure(sourceRoot, [componentEntry]) : []);
    return {...composition,
      ...(componentEntry ? {componentEntry: path.relative(sourceRoot, componentEntry).replaceAll("\\", "/")} : {}),
      sourceFiles: scanFiles,
    };
  });
}

function sourceManifest(sourceRoot, source = {}) {
  for (const name of [".remotion-catalog.json", "remotion-catalog.json"]) {
    const file = path.join(sourceRoot, name);
    if (fs.existsSync(file)) {
      const manifest = readJson(file, "Remotion composition manifest");
      if (!Array.isArray(manifest.compositions)) throw new Error("Remotion composition manifest must contain a compositions array");
      return manifest.compositions.map(row => ({...row, entryPoint: row.entryPoint || "src/index.tsx"}));
    }
  }
  if (source.kind === "official-package") {
    const paths = walkSourceFiles(sourceRoot, {includeDist: true});
    return officialPackageCompositions(source, sourceRoot, paths);
  }
  if (source.kind === "git-repository") {
    const registered = findRegisteredRootEntry(sourceRoot, source);
    return registered || [];
  }
  const candidates = walkSourceFiles(sourceRoot).filter(file => /\.[jt]sx?$/i.test(file));
  const compositions = [];
  for (const file of candidates) {
    const text = fs.readFileSync(file, "utf8");
    if (!/<Composition\b/.test(text)) continue;
    const ids = [...text.matchAll(/<Composition\b[^>]*\bid\s*=\s*["']([^"']+)["'][^>]*>/g)];
    for (const match of ids) {
      const propsSchema = parseZodFields(text);
      if (!propsSchema) continue;
      compositions.push({id: match[1], title: match[1], entryPoint: path.relative(sourceRoot, file).replaceAll("\\", "/"), propsSchema, defaultProps: Object.fromEntries(Object.entries(propsSchema.properties).filter(([, row]) => Object.hasOwn(row, "default")).map(([key, row]) => [key, row.default]))});
    }
  }
  return compositions;
}

function safeDefaults(schema, defaults) {
  const properties = schema?.properties;
  if (!object(properties) || !object(defaults)) throw new TypeError("composition props schema and defaultProps must be objects");
  for (const [key, value] of Object.entries(defaults)) {
    if (!Object.hasOwn(properties, key)) throw new TypeError(`default prop ${key} is absent from its schema`);
    const type = properties[key]?.type;
    const ok = type === "string" ? typeof value === "string" : type === "number" ? Number.isFinite(value) : type === "boolean" ? typeof value === "boolean" : type === "array" ? Array.isArray(value) : type === "object" ? object(value) : false;
    if (!ok) throw new TypeError(`default prop ${key} does not match its schema type`);
  }
  const missing = (schema.required || []).filter(name => !Object.hasOwn(defaults, name));
  if (missing.length) throw Object.assign(new Error(`documented defaults are missing required props: ${missing.join(", ")}`), {code: "REMOTION_DEFAULTS_MISSING"});
  return structuredClone(defaults);
}

function compositionItem({source, composition, sourceRoot, root, sourceFiles, observed, fixtureMode}) {
  const id = String(composition.id || "");
  if (!safeId(id)) throw new TypeError(`composition from ${source.id} requires a safe id`);
  let propsSchema = composition.propsSchema;
  let schemaSource = composition.schemaSource || (source.kind === "official-package" ? "typescript-derived" : "composition-zod");
  let schemaEvidence = composition.schemaEvidence || null;
  if (composition.componentExport) {
    const derived = deriveTypeScriptProps(sourceRoot, sourceFiles, composition.componentExport);
    if (derived) {
      propsSchema = {...derived.schema, ...(object(propsSchema) ? propsSchema : {}), type: "object", additionalProperties: false,
        required: [...new Set([...(derived.schema.required || []), ...(propsSchema?.required || [])])],
        properties: {...derived.schema.properties, ...(propsSchema?.properties || {})}};
      schemaEvidence ||= derived.evidence;
      if (!composition.propsSchema || source.kind === "official-package") schemaSource = composition.schemaSource || "typescript-derived";
    }
  }
  if (!object(propsSchema) || !object(propsSchema.properties)) throw new TypeError(`composition ${id} has no extractable props schema`);
  const defaultProps = safeDefaults(propsSchema, composition.defaultProps || {});
  const entryPoint = composition.componentPackage ? "generated" : String(composition.entryPoint || "");
  if (!entryPoint) throw new TypeError(`composition ${id} has no entryPoint or official component adapter`);
  if (entryPoint !== "generated") relativeFile(sourceRoot, entryPoint);
  const license = verifyLicense(root, source, sourceRoot);
  if (!license.verified) return {excluded: {id, sourceId: source.id, title: composition.title || id, reason: license.reason, license: observed || source.declaredLicense || "NONE"}};
  const fileHashes = hashSourceFiles(sourceRoot, sourceFiles);
  const identityPayload = {
    kind: "remotion-sidecar", id, sourceId: source.id, sourceType: source.kind,
    repoUrl: source.repoUrl || null, pinnedRef: source.pinnedRef || source.version || null,
    packageName: source.packageName || null, packageVersion: source.version || null,
    sourceRootRelative: path.relative(root, sourceRoot).replaceAll("\\", "/"),
    license: license.license, licenseBasis: license.basis, licenseVerified: license.verified,
    licenseEvidencePath: license.evidencePath, ...(license.evidenceUrl ? {licenseEvidenceUrl: license.evidenceUrl} : {}),
    ...(Array.isArray(composition.assetClasses) ? {assetClasses: composition.assetClasses} : {}),
    entryPoint, componentEntry: composition.componentEntry || null, componentPackage: composition.componentPackage || null, componentExport: composition.componentExport || null,
    publishedZodSchemaExport: composition.publishedZodSchemaExport || null,
    compositionId: composition.compositionId || id, title: composition.title || id, description: composition.description || "",
    schemaSource, schemaEvidence, propsSchema, defaultProps,
    compositionSource: {entry: entryPoint, compositionId: composition.compositionId || id, schemaSource, defaultProps,
      calculatedMetadata: composition.calculatedMetadata || {width: composition.width || 1920, height: composition.height || 1080, fps: composition.fps || 24, durationInFrames: composition.durationInFrames || 48, calculateMetadata: false, source: "intake-defaults"}},
    scanFiles: Array.isArray(composition.sourceFiles) ? composition.sourceFiles : composition.componentEntry ? [composition.componentEntry] : entryPoint === "generated" ? [] : [entryPoint],
    role: composition.role || (Object.keys(propsSchema.properties).some(name => /text|title|label|value|data|series|caption/i.test(name)) ? "data-carrier" : "decorative"),
    families: Array.isArray(composition.families) ? composition.families : ["remotion"],
    durationInFrames: Number.isInteger(composition.calculatedMetadata?.durationInFrames) ? composition.calculatedMetadata.durationInFrames : Number.isInteger(composition.durationInFrames) && composition.durationInFrames > 0 ? composition.durationInFrames : 48,
    fps: Number.isInteger(composition.calculatedMetadata?.fps) ? composition.calculatedMetadata.fps : Number.isInteger(composition.fps) && composition.fps > 0 ? composition.fps : 24,
    width: Number.isInteger(composition.calculatedMetadata?.width) ? composition.calculatedMetadata.width : Number.isInteger(composition.width) && composition.width > 0 ? composition.width : 1920,
    height: Number.isInteger(composition.calculatedMetadata?.height) ? composition.calculatedMetadata.height : Number.isInteger(composition.height) && composition.height > 0 ? composition.height : 1080,
    fileHashes,
  };
  identityPayload.dataRole = identityPayload.role === "decorative" ? "decorative" : "data-carrier";
  identityPayload.itemHash = sha256(JSON.stringify(identityPayload));
  return {item: identityPayload};
}

function officialSourceFiles(root, source) {
  const pkgRoot = packageRoot(root, source.packageName);
  const pkgFile = path.join(pkgRoot, "package.json");
  if (!fs.existsSync(pkgFile)) return {sourceRoot: null, files: []};
  const pkg = readJson(pkgFile, `${source.packageName} package.json`);
  if (pkg.version !== source.version) throw new Error(`${source.packageName} version ${pkg.version} does not match pinned ${source.version}`);
  const candidates = walkSourceFiles(pkgRoot, {includeDist: true});
  return {sourceRoot: pkgRoot, files: candidates};
}

export async function intakeRemotionLibrary({
  root = process.cwd(), configPath = DEFAULT_CONFIG, fixtureMode = false, fixtureRoot = null, only = [], now = () => new Date(),
} = {}) {
  const configFile = path.isAbsolute(configPath) ? configPath : path.join(root, configPath);
  const config = readJson(configFile, "Remotion library intake config");
  if (config.kind !== "remotion-library-intake-config" || !Array.isArray(config.sources)) throw new TypeError("Remotion intake config is malformed");
  const cacheRoot = String(config.cacheRoot || "build/cache/remotion_library");
  relativeFile(root, cacheRoot);
  const selected = new Set(only.map(value => String(value).toLowerCase()));
  const sources = selected.size ? config.sources.filter(source => selected.has(String(source.id).toLowerCase())
    || (source.compositions || []).some(row => selected.has(String(row.id).toLowerCase()))
    || (source.compositionExports || []).some(name => selected.has(`${source.id}-${String(name).toLowerCase()}`))) : config.sources;
  if (selected.size && !sources.length) throw new Error(`no configured Remotion source matched ${[...selected].join(", ")}`);
  const items = [], excluded = [];
  for (const source of sources) {
    if (!safeId(source.id)) throw new TypeError("Remotion source id must be a safe identifier");
    if (source.excludedReason) {
      excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: source.excludedReason, license: source.declaredLicense || "NONE", repoUrl: source.repoUrl || null});
      continue;
    }
    if (source.kind === "website-listing" || !source.repoUrl || !source.pinnedRef) {
      excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: source.excludedReason || "source-repository-or-pinned-ref-missing", license: source.declaredLicense || "NONE", repoUrl: source.repoUrl || null});
      continue;
    }
    let sourceRoot, sourceFiles;
    if (source.kind === "official-package") {
      if (fixtureMode) {
        sourceRoot = path.join(fixtureRoot || "", source.id);
        if (!fixtureRoot || !fs.existsSync(sourceRoot)) {
          excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: "offline-fixture-source-missing", license: source.declaredLicense || "NONE"});
          continue;
        }
        sourceFiles = walkSourceFiles(sourceRoot);
      } else ({sourceRoot, files: sourceFiles} = officialSourceFiles(root, source));
    } else if (source.kind === "git-repository") {
      try { sourceRoot = gitSourceRoot({root, source, cacheRoot, offlineFixture: fixtureMode, fixtureRoot}); }
      catch (error) { excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: `${error.code || "source-fetch-failed"}: ${error.message}`, license: source.declaredLicense || "NONE", repoUrl: source.repoUrl || null, pinnedRef: source.pinnedRef || null}); continue; }
      if (!sourceRoot) {
        excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: "offline-fixture-source-missing", license: source.declaredLicense || "NONE"});
        continue;
      }
      sourceFiles = walkSourceFiles(sourceRoot);
    } else if (source.kind === "official-resource") {
      sourceRoot = path.join(root, "plan/orders/W759/docs/remotion");
      sourceFiles = [path.join(sourceRoot, "docs-license.md")].filter(file => fs.existsSync(file));
    } else {
      excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: "unsupported-source-kind", license: source.declaredLicense || "NONE"});
      continue;
    }
    if (!sourceRoot || !fs.existsSync(sourceRoot)) {
      excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: "pinned-source-not-installed-or-fetched", license: source.declaredLicense || "NONE"});
      continue;
    }
    const observed = source.kind === "official-package" ? source.declaredLicense : observedLicense(sourceRoot);
    let compositions;
    try { compositions = source.kind === "official-package" || !Array.isArray(source.compositions) ? sourceManifest(sourceRoot, source) : source.compositions; }
    catch (error) { excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: `${error.code || "composition-extraction-failed"}: ${error.message}`, license: source.declaredLicense || "NONE", repoUrl: source.repoUrl || null, pinnedRef: source.pinnedRef || null}); continue; }
    if (!compositions.length) {
      excluded.push({id: source.id, sourceId: source.id, title: source.id, reason: "no-composition-with-extractable-id-props-schema-and-defaults", license: observed || source.declaredLicense || "NONE"});
      continue;
    }
    for (const composition of compositions) {
      try {
        const result = compositionItem({source, composition, sourceRoot, root, sourceFiles, observed, fixtureMode});
        if (result.item) items.push(result.item);
        else excluded.push({...result.excluded, repoUrl: source.repoUrl || null, pinnedRef: source.pinnedRef || null});
      } catch (error) {
        excluded.push({id: String(composition.id || source.id), sourceId: source.id, title: composition.title || composition.id || source.id,
          reason: String(error?.message || error).slice(0, 320), license: observed || source.declaredLicense || "NONE"});
      }
    }
  }
  const unique = new Set();
  for (const item of items) {
    if (unique.has(item.id.toLowerCase())) throw new Error(`duplicate Remotion composition id ${item.id}`);
    unique.add(item.id.toLowerCase());
  }
  const configRelative = path.isAbsolute(configPath) ? path.relative(root, configFile).replaceAll("\\", "/") : String(configPath).replaceAll("\\", "/");
  const index = {
    schemaVersion: 1,
    kind: "remotion-catalog-index",
    generatedAt: now().toISOString(),
    sourceConfig: configRelative,
    sourceConfigSha256: sha256(fs.readFileSync(configFile)),
    items: items.sort((a, b) => a.id.localeCompare(b.id)),
    excluded: excluded.sort((a, b) => String(a.id).localeCompare(String(b.id))),
    counts: {indexed: items.length, excluded: excluded.length},
  };
  const output = relativeFile(root, String(config.output || DEFAULT_INDEX));
  atomicJson(output, index);
  return {status: "built", output: String(config.output || DEFAULT_INDEX), indexHash: sha256(fs.readFileSync(output)), items: index.items, excluded: index.excluded};
}

function discovery(config) {
  const changes = [];
  const excluded = [];
  for (const source of config.sources || []) {
    if (source.excludedReason || source.kind === "website-listing" || !source.repoUrl || !source.pinnedRef) {
      excluded.push({id: source.id, reason: source.excludedReason || "source-repository-or-pinned-ref-missing", license: source.declaredLicense || "NONE"});
      continue;
    }
    changes.push({id: source.id, name: source.id, license: source.declaredLicense || "NONE", repoUrl: source.repoUrl, ref: source.pinnedRef});
  }
  return {status: "current", changes, excluded};
}

function parseArgs(argv) {
  const options = {only: []};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--config") options.configPath = argv[++index];
    else if (arg === "--fixture-root") options.fixtureRoot = argv[++index];
    else if (arg === "--offline-fixture") options.fixtureMode = true;
    else if (arg === "--items" || arg === "--only") options.only.push(...String(argv[++index] || "").split(/[\s,]+/).filter(Boolean));
    else if (arg === "--discover") options.discover = true;
    else if (arg === "--intake") options.intake = true;
    else if (arg === "--kind") options.kind = argv[++index];
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write("Usage: node build/tools/remotion_library_intake.mjs [--discover|--intake] [--offline-fixture --fixture-root <dir>] [--items <id,...>] [--json]\n");
    return;
  }
  if (options.kind && options.kind !== "remotion-sidecar") throw new Error("--kind must be remotion-sidecar");
  const configFile = options.configPath ? path.resolve(options.configPath) : path.resolve(DEFAULT_CONFIG);
  const config = readJson(configFile, "Remotion library intake config");
  if (options.discover) {
    const result = discovery(config);
    process.stdout.write(options.json ? `${JSON.stringify(result)}\n` : `REMOTION_DISCOVERY sources=${result.changes.length} excluded=${result.excluded.length}\n`);
    return;
  }
  if (!options.intake && !options.fixtureMode) throw new Error("choose --discover, --intake, or --offline-fixture");
  const result = await intakeRemotionLibrary({configPath: configFile, fixtureMode: options.fixtureMode, fixtureRoot: options.fixtureRoot, only: options.only});
  const summary = {status: result.status, output: result.output, indexHash: result.indexHash,
    changes: result.items.map(item => ({id: item.id, name: item.id, license: item.license})), excluded: result.excluded};
  process.stdout.write(options.json ? `${JSON.stringify(summary)}\n` : `REMOTION_INTAKE indexed=${result.items.length} excluded=${result.excluded.length} indexHash=${result.indexHash}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { process.stderr.write(`${String(error?.message || error).replace(/[\r\n]+/g, " ")}\n`); process.exitCode = 1; });
}
