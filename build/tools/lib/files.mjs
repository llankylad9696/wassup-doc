import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

export function safeName(value) {
  return String(value || "asset").normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 120) || "asset";
}

export function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

export function assertInside(root, target) {
  const base = path.resolve(root);
  const resolved = path.resolve(target);
  if (resolved !== base && !resolved.startsWith(`${base}${path.sep}`)) throw new Error(`Path escapes project root: ${target}`);
  return resolved;
}

export function timestamp() {
  return new Date().toISOString();
}
