#!/usr/bin/env node
// Contained, guarded removal of scratch trees (MANDATE.md "Disk hygiene"): only paths whose realpath is inside this repo's .tmp/
// (or a build/.tmp-* scratch dir), never a protected tree. Every junction/symlink is unlinked first (the link only, never its
// target), the tree is re-scanned and refused if any reparse point remains, then files are deleted bottom-up (no recursive rm).
// Usage: node plan/tools/safe_remove_tree.mjs [--dry-run] <path>...
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const repo = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."));
const PROTECTED = [".git", ".worktrees", ".tmp/rehearsal/titanic-works"].map(rel => path.join(repo, rel));
const inside = (base, target) => target === base || target.startsWith(base + path.sep);

export function checkRemovable(target) {
  const absolute = path.resolve(target);
  if (!fs.existsSync(absolute)) return {ok: false, reason: "missing"};
  const st = fs.lstatSync(absolute);
  if (st.isSymbolicLink()) return {ok: false, reason: "target itself is a link"};
  const real = fs.realpathSync(absolute);
  const scratch = inside(path.join(repo, ".tmp"), real) && real !== path.join(repo, ".tmp");
  const buildScratch = path.dirname(real) === path.join(repo, "build") && /^\.tmp-/.test(path.basename(real));
  if (!scratch && !buildScratch) return {ok: false, reason: "not inside repo .tmp/ or a build/.tmp-* scratch dir"};
  if (PROTECTED.some(p => inside(p, real) || inside(real, p))) return {ok: false, reason: "protected tree"};
  return {ok: true, real};
}

function walk(dir, visit) {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const item = path.join(dir, entry.name), st = fs.lstatSync(item);
    if (st.isSymbolicLink()) { visit(item, "link"); continue; }
    if (st.isDirectory()) { walk(item, visit); visit(item, "dir"); continue; }
    visit(item, "file", st.size);
  }
}

export function removeTree(target, {dryRun = false} = {}) {
  const check = checkRemovable(target);
  if (!check.ok) return {target, removed: false, reason: check.reason};
  const stats = {links: 0, files: 0, dirs: 0, bytes: 0};
  if (fs.lstatSync(check.real).isFile()) { stats.files = 1; stats.bytes = fs.lstatSync(check.real).size; if (!dryRun) fs.unlinkSync(check.real); return {target, removed: !dryRun, ...stats}; }
  // 1. Unlink every link (junctions included) without touching its target.
  walk(check.real, (item, kind) => { if (kind !== "link") return; stats.links++; if (dryRun) return; try { fs.unlinkSync(item); } catch { fs.rmdirSync(item); } });
  // 2. Re-scan: refuse if any reparse point remains.
  if (!dryRun) { let left = 0; walk(check.real, (item, kind) => { if (kind === "link") left++; }); if (left) return {target, removed: false, reason: `${left} reparse point(s) remain after unlink`}; }
  // 3. Delete files, then directories bottom-up.
  walk(check.real, (item, kind, size) => { if (kind === "file") { stats.files++; stats.bytes += size || 0; if (!dryRun) fs.unlinkSync(item); } else if (kind === "dir") { stats.dirs++; if (!dryRun) fs.rmdirSync(item); } });
  if (!dryRun) fs.rmdirSync(check.real);
  return {target, removed: !dryRun, ...stats};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), dryRun = args.includes("--dry-run");
  let failed = 0;
  for (const target of args.filter(arg => arg !== "--dry-run")) {
    const result = removeTree(target, {dryRun});
    if (!result.removed && !dryRun) failed++;
    console.log(JSON.stringify({...result, gb: result.bytes ? +(result.bytes / 1024 ** 3).toFixed(2) : 0}));
  }
  process.exitCode = failed ? 1 : 0;
}
