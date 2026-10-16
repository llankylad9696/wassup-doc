// Ship quiet window (UPDATE 305 evidence: ships 94/95 took 42/46 min with tests running beside the preship vs 18 min quiet).
// While ship_release.sh is live, tests may run only inside the release worktree (.worktrees/ENG-rel); a test started from
// any other checkout is refused with a typed error, never silently allowed. ship_release.sh writes the Windows pid of its
// shell to <main>/.tmp/ship_release.active.winpid (the .active file holds the Git Bash pid, which node cannot probe).
import fs from "node:fs";
import path from "node:path";

export const RELEASE_WORKTREE = "ENG-rel";

export function mainRootOf(root) {
  const resolved = path.resolve(root), parts = resolved.split(path.sep), at = parts.lastIndexOf(".worktrees");
  return at > 0 ? {main: parts.slice(0, at).join(path.sep), worktree: parts[at + 1] || null} : {main: resolved, worktree: null};
}

const live = pid => {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
};

export function activeShip(root) {
  const {main} = mainRootOf(root), marker = path.join(main, ".tmp", "ship_release.active.winpid");
  let text;
  try { text = fs.readFileSync(marker, "utf8").trim(); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
  const pid = Number(text);
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error(`SHIP_QUIET_MARKER_INVALID ${marker}: ${JSON.stringify(text)}`);
  return live(pid) ? {pid, marker} : null;
}

export function assertShipQuiet(root = process.cwd(), {what = "tests"} = {}) {
  const {worktree} = mainRootOf(root);
  if (worktree === RELEASE_WORKTREE) return {allowed: "release-worktree"};
  const ship = activeShip(root);
  if (ship) throw new Error(`SHIP_IN_PROGRESS: ${what} refused outside .worktrees/${RELEASE_WORKTREE} while ship pid ${ship.pid} runs its preship (CPU contention slows the ship); rerun after it exits`);
  return {allowed: "no-ship"};
}
