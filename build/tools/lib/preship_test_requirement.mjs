import { spawnSync } from "node:child_process";

const normalize = (value) => String(value || "").replaceAll("\\", "/").replace(/^\.\//, "");

export function isTestFilePath(relative) {
  const value = normalize(relative);
  const base = value.split("/").at(-1) || "";
  if (/^test_[^/]+\.(?:mjs|cjs|js|ts|tsx|jsx)$/i.test(base)) return true;
  if (/(?:^|[._-])test(?:[._-]|$)/i.test(base) && /\.[^.]+$/.test(base)) return true;
  return /(?:^|\/)tests\/.*\.(?:mjs|cjs|js|ts|tsx|jsx)$/i.test(value);
}

export function evaluatePreshipTestRequirement({ changedPaths = [], commitMessages = "" } = {}) {
  const changed = [...new Set(changedPaths.map(normalize))];
  const enginePaths = changed.filter((file) => file.startsWith("build/tools/") || file.startsWith("engine/"));
  const testPaths = changed.filter(isTestFilePath);
  const noTestReason = String(commitMessages).match(/\[no-test:\s*([^\]\r\n]*\S)\s*\]/i)?.[1]?.trim() || null;
  if (!enginePaths.length) return { ok: true, reason: "no engine source paths changed", enginePaths, testPaths, noTestReason };
  if (testPaths.length) return { ok: true, reason: "the commit range includes a test file", enginePaths, testPaths, noTestReason };
  if (noTestReason) return { ok: true, reason: `explicit no-test reason: ${noTestReason}`, enginePaths, testPaths, noTestReason };
  return {
    ok: false,
    reason: "engine changes require a test file in the commit range; add a regression test or put [no-test: reason] in a commit message for a pure refactor/docs change",
    enginePaths,
    testPaths,
    noTestReason: null,
  };
}

function git(root, args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return String(result.stdout || "");
}

export function checkPreshipCommitRange({ root = process.cwd(), base = "HEAD", head = "HEAD" } = {}) {
  const changedPaths = new Set(git(root, ["diff", "--name-only", "-z", base, head]).split("\0").filter(Boolean));
  if (base !== head) {
    // Preserve paths touched then reverted inside the range; a net diff alone would hide that engine work.
    for (const relative of git(root, ["log", "--format=", "--name-only", "--no-renames", `${base}..${head}`]).split(/\r?\n/)) {
      if (relative.trim()) changedPaths.add(relative.trim());
    }
  }
  const commitMessages = base === head ? "" : git(root, ["log", "--format=%B", `${base}..${head}`]);
  return evaluatePreshipTestRequirement({ changedPaths: [...changedPaths], commitMessages });
}

if (process.argv[1] && process.argv[1].replaceAll("\\", "/").endsWith("/preship_test_requirement.mjs")) {
  try {
    const result = checkPreshipCommitRange({ root: process.cwd(), base: process.argv[2] || "HEAD", head: process.argv[3] || "HEAD" });
    if (result.ok) console.log(`preship: ${result.reason}`);
    else {
      console.error(`preship: ${result.reason}`);
      console.error(`preship: changed engine paths: ${result.enginePaths.join(", ")}`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(`preship: test coverage check failed: ${error.message}`);
    process.exitCode = 2;
  }
}
