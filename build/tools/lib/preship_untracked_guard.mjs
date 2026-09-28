import {execFileSync} from "node:child_process";
import path from "node:path";
import {fileURLToPath} from "node:url";

export const DECLARED_IGNORED_RUNTIME_PATHS = Object.freeze([
  ".codex/control-packet.runtime.json",
  ".tmp/**",
  "archive/untracked-leftovers-*/**",
  "build/runtime/**",
  "build/stage_journal.json",
  "build/STAGE_STATUS.md",
  "build/episode_cursor.json",
  "build/production_mode.json",
  "production/jobs/**",
  "production/reservations/**",
  "production/completed/**",
]);

export function listPreshipUntracked(root = process.cwd()) {
  const base = path.resolve(root);
  const raw = execFileSync("git", ["-C", base, "ls-files", "--others", "--exclude-standard", "-z"], {
    encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024 * 1024,
  });
  return [...new Set(raw.split("\0").filter(Boolean).map(value => value.replaceAll("\\", "/")))].sort();
}

export function checkPreshipUntracked(root = process.cwd()) {
  const paths = listPreshipUntracked(root);
  return {ok: paths.length === 0, paths, declaredIgnoredRuntimePaths: [...DECLARED_IGNORED_RUNTIME_PATHS]};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = checkPreshipUntracked(process.argv[2] || process.cwd());
    if (result.ok) console.log("preship: no visible untracked engine files; declared runtime paths are gitignored");
    else {
      console.error(`preship: ${result.paths.length} untracked engine path(s) must be archived, removed when disposable, or explicitly added to .gitignore:`);
      for (const relative of result.paths) console.error(`  ${relative}`);
      console.error(`preship: declared gitignored runtime locations: ${result.declaredIgnoredRuntimePaths.join(", ")}`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(`preship: could not enumerate untracked engine paths safely: ${String(error?.message || error)}`);
    process.exitCode = 1;
  }
}
