import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const inside = (base, target) => {
  const relative = path.relative(base, target);
  return relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};
const stat = file => { try { return fs.lstatSync(file); } catch (error) { if (error.code === "ENOENT") return null; throw error; } };

function runtimeRoot(root) {
  const repo = fs.realpathSync(root);
  let directory = repo;
  for (const name of [".tmp", "test-runtime"]) {
    directory = path.join(directory, name);
    const info = stat(directory);
    if (info?.isSymbolicLink()) throw new Error("test runtime ancestor is a reparse point");
    fs.mkdirSync(directory, {recursive: true});
    if (!inside(repo, fs.realpathSync(directory))) throw new Error("test runtime escapes repository");
  }
  return directory;
}

// Never use recursive rm: inspect each entry with lstat, unlink junctions/symlinks
// before descent, and verify physical containment for every ordinary directory.
export function removeContainedTemp(root, target) {
  const base = runtimeRoot(root), absolute = path.resolve(target);
  if (!inside(base, absolute)) throw new Error("refusing temp removal outside .tmp/test-runtime");
  let parent = path.dirname(absolute);
  while (parent !== base) {
    const info = stat(parent);
    if (!info) return;
    if (info.isSymbolicLink() || !inside(base, fs.realpathSync(parent))) throw new Error("temp removal has a reparse ancestor");
    parent = path.dirname(parent);
  }
  const visit = file => {
    const info = stat(file);
    if (!info) return;
    if (info.isSymbolicLink()) { fs.unlinkSync(file); return; }
    if (!inside(base, fs.realpathSync(file))) throw new Error("temp removal escapes physical runtime root");
    if (info.isDirectory()) {
      for (const name of fs.readdirSync(file)) visit(path.join(file, name));
      fs.rmdirSync(file);
    } else {
      try { fs.unlinkSync(file); }
      catch (error) {
        // Git object files may be read-only on Windows. The lstat/realpath
        // checks above have already excluded links and external targets.
        if (!["EPERM", "EACCES"].includes(error.code)) throw error;
        fs.chmodSync(file, 0o600);
        fs.unlinkSync(file);
      }
    }
  };
  for (let attempt = 0; ; attempt++) {
    try { visit(absolute); return; }
    catch (error) {
      if (error.code === "ENOENT") return;
      if (attempt >= 3 || !["EPERM", "EACCES", "EBUSY", "ENOTEMPTY"].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

export function createTestRuntime(root, testName) {
  const base = runtimeRoot(root);
  // Short names: baseline checkouts nest a git worktree in here, and long Windows paths made git fail with
  // "'$GIT_DIR' too big" (2026-10-11), so every pre-existing failure looked NEW.
  const run = fs.mkdtempSync(path.join(base, "r"));
  const name = (path.basename(String(testName)).replace(/.m?js$/, "").replace(/[^a-zA-Z0-9_.-]/g, "_") || "test").slice(0, 24);
  const directory = path.join(run, name);
  fs.mkdirSync(directory);
  let finished = false;
  return {
    directory,
    environment(source = process.env) {
      // Windows environment names are case-insensitive. Avoid duplicate Temp/TEMP.
      // Test temp lives inside the repo: without a ceiling, git run in a fixture dir finds the outer repo, so
      // "not a repository" fixtures stop failing and worktree adds break (preship 50, 2026-10-11).
      const env = Object.fromEntries(Object.entries(source).filter(([key]) => !/^(TEMP|TMP|TMPDIR|GIT_CEILING_DIRECTORIES)$/i.test(key)));
      return {...env, TEMP: directory, TMP: directory, TMPDIR: directory, GIT_CEILING_DIRECTORIES: base};
    },
    finish(passed) {
      if (finished) return;
      finished = true;
      if (passed) removeContainedTemp(root, run);
      else fs.writeFileSync(path.join(run, "failure.json"), JSON.stringify({finishedAt: Date.now(), id: crypto.randomUUID(), test: name}));
      const failures = [];
      for (const entry of fs.readdirSync(base, {withFileTypes: true})) {
        const candidate = path.join(base, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (!entry.isDirectory()) continue;
        const marker = path.join(candidate, "failure.json");
        if (stat(marker)?.isSymbolicLink()) continue;
        try { failures.push({directory: candidate, at: JSON.parse(fs.readFileSync(marker, "utf8")).finishedAt}); }
        catch (error) { if (error.code !== "ENOENT") throw error; }
      }
      failures.sort((a, b) => b.at - a.at || b.directory.localeCompare(a.directory));
      for (const failure of failures.slice(3)) removeContainedTemp(root, failure.directory);
    },
  };
}
