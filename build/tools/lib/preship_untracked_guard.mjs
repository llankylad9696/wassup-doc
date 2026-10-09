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

// The release candidate projection is written by ship_release.sh before preship and is excluded from engine-tree identity;
// engine_release.mjs (QUALIFICATION_CANDIDATE_PATH) already accepts it untracked. Only this exact path is exempt
// (2026-10-09: the first W449 genesis release failed preship on it; every non-genesis ship would have too).
export const RELEASE_CANDIDATE_PATHS = Object.freeze(["build/audit/provider_qualification_release.json"]);

// One definition of the exempt porcelain line, matching engine_release.mjs: the projection is untracked ("??") on a
// genesis ship and an unstaged worktree modification (" M") once a prior ship committed it (successor ships;
// 2026-10-09 bootstrap run 23 failed the hardening clean check on " M"). Staged or other states stay dirty.
export function isReleaseCandidateStatusLine(line) {
  const text = String(line || "");
  return ["?? ", " M "].includes(text.slice(0, 3)) && RELEASE_CANDIDATE_PATHS.includes(text.slice(3).trim());
}

export function listPreshipUntracked(root = process.cwd()) {
  const base = path.resolve(root);
  const raw = execFileSync("git", ["-C", base, "ls-files", "--others", "--exclude-standard", "-z"], {
    encoding: "utf8", windowsHide: true, maxBuffer: 256 * 1024 * 1024,
  });
  return [...new Set(raw.split("\0").filter(Boolean).map(value => value.replaceAll("\\", "/")))].sort();
}

export function checkPreshipUntracked(root = process.cwd()) {
  const paths = listPreshipUntracked(root).filter(relative => !RELEASE_CANDIDATE_PATHS.includes(relative));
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
