import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export class RenderProvider {
  constructor(name) { this.name = name; }
  async renderShard(_manifest) { throw new Error(`${this.name} provider does not implement renderShard`); }
  async close() {}
}

export class LocalRenderProvider extends RenderProvider {
  constructor(render) { super("local"); this.render = render; }
  async renderShard(manifest) { return this.render(manifest); }
}

export function readModalWorkspaces(env = process.env, dotEnvPath = ".env", modalTomlPath = path.join(os.homedir(), ".modal.toml")) {
  const values = new Map();
  for (const line of (awaitRead(dotEnvPath)).split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match) values.set(match[1], match[2].replace(/^(['"])(.*)\1$/, "$2"));
  }
  for (const [key, value] of Object.entries(env)) if (value) values.set(key, value);
  const workspaces = new Map();
  for (const [key, value] of values) {
    const match = key.match(/^MODAL_([A-Z0-9]+)_TOKEN_(ID|SECRET)$/);
    if (!match || !value) continue;
    const workspace = workspaces.get(match[1]) || {};
    workspace[match[2] === "ID" ? "tokenId" : "tokenSecret"] = value;
    workspaces.set(match[1], workspace);
  }
  const complete = new Map([...workspaces.entries()]
    .filter(([, auth]) => auth.tokenId && auth.tokenSecret)
    .map(([id, auth]) => [id, { id, workspaceId: id, ...auth }]));
  let profileText;
  try { profileText = fs.readFileSync(modalTomlPath, "utf8"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (profileText !== undefined) {
    const profiles = parseModalProfiles(profileText);
    for (const [profile, credentials] of Object.entries(profiles)) {
      const tokenId = credentials?.token_id || credentials?.tokenId;
      const tokenSecret = credentials?.token_secret || credentials?.tokenSecret;
      if (tokenId && tokenSecret) complete.set(profile, {
        id: profile, workspaceId: profile, profile, tokenId, tokenSecret,
      });
    }
  }
  return [...complete.values()];
}

function parseModalProfiles(source) {
  const profiles = {};
  let current = null;
  for (const rawLine of source.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = rawLine.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#")) continue;
    const section = line.match(/^\[([A-Za-z0-9_-]+)\]$/);
    if (section) { current = profiles[section[1]] ||= {}; continue; }
    if (!current) continue;
    const pair = line.match(/^(token_id|token_secret|tokenId|tokenSecret)\s*=\s*(['"])(.*?)\2\s*$/);
    if (pair) current[pair[1]] = pair[3];
  }
  return profiles;
}

function awaitRead(file) {
  try { return fs.readFileSync(file, "utf8"); } catch { return ""; }
}
export function collectChapterInputs(root, chapterPath) {
  const project = path.resolve(root), chapter = path.resolve(project, chapterPath);
  if (!chapter.startsWith(`${project}${path.sep}`)) throw new Error("chapter path escapes project root");
  const files = new Set();
  const addTree = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) addTree(file);
      else if (entry.isFile()) files.add(path.relative(project, file).split(path.sep).join("/"));
      else throw new Error("chapter input contains a link or special file");
    }
  };
  addTree(chapter);
  const queue = [path.join(chapter, "index.html")], scanned = new Set();
  const refPattern = /(?:src|href|poster|data-src)\s*=\s*["']([^"']+)["']|url\(\s*["']?([^"')]+)["']?\s*\)|@import\s+["']([^"']+)["']/gi;
  while (queue.length) {
    const source = queue.pop();
    if (scanned.has(source)) continue;
    scanned.add(source);
    if (!fs.existsSync(source)) throw new Error("chapter index or referenced local asset is missing");
    const body = fs.readFileSync(source, "utf8");
    for (const match of body.matchAll(refPattern)) {
      const value = (match[1] || match[2] || match[3] || "").trim().split(/[?#]/, 1)[0];
      if (!value || /^(?:[a-z]+:|\/\/|data:|#)/i.test(value)) continue;
      const decoded = decodeURIComponent(value);
      const absolute = decoded.startsWith("/")
        ? path.resolve(project, decoded.slice(1))
        : path.resolve(path.dirname(source), decoded.replaceAll("/", path.sep));
      if (!absolute.startsWith(`${project}${path.sep}`)) throw new Error("chapter asset reference escapes project root");
      if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) throw new Error("chapter references a missing local asset");
      files.add(path.relative(project, absolute).split(path.sep).join("/"));
      if (/\.css$/i.test(absolute)) queue.push(absolute);
    }
  }
  return [...files].sort().map(file => ({ source: file, path: file }));
}
