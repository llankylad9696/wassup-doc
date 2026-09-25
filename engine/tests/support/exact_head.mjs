import {execFileSync} from "node:child_process";

export function resolveExactHead(repoRoot) {
  try {
    const candidate = execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (/^[0-9a-f]{40}$/i.test(candidate)) return {exactHead: candidate, exactHeadSource: "git-rev-parse"};
  } catch {}

  const envHead = process.env.TQP_EXACT_HEAD?.trim();
  if (/^[0-9a-f]{40}$/i.test(envHead ?? "")) return {exactHead: envHead, exactHeadSource: "env"};
  return {exactHead: null, exactHeadSource: "unresolved"};
}
