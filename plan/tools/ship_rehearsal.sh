#!/usr/bin/env bash
# Rehearse every post-sync operator step on a disposable copy of a synced channel (2026-10-04).
# EP001 lost about 3 hours to ship cycles that each found only the next failing step (adopt route, stage context,
# migrate route). This runs adopt -> migrate dry-run -> migrate apply -> autopilot dry-run/status in a scratch clone and
# reports EVERY step, so all defects are fixed in one batch before the real channel is touched.
# Usage: plan/tools/ship_rehearsal.sh <channel-dir> <EPxxx>     (ship_release.sh --rehearse calls it after sync)
# Safety: the scratch copy lives under <engine>/.tmp/rehearsal and contains no junctions or symlinks (node resolves
# node_modules from the engine root above it), so removing it can never follow a link out of the repo.
set -uo pipefail
channel="$(cd "${1:?channel dir}" && pwd)"; episode="${2:?episode}"; replace_scratch="${3:-}"
[ "$#" -le 3 ] && { [ "$#" -lt 3 ] || [ "$replace_scratch" = "--replace-scratch" ]; } || { echo "usage: ship_rehearsal.sh <channel-dir> <EPxxx> [--replace-scratch]" >&2; exit 2; }
root="$(cd "$(dirname "$0")/../.." && pwd)"
slug="$(basename "$channel")"; scratch="$root/.tmp/rehearsal/$slug"
case "$scratch" in "$root/.tmp/rehearsal/"?*) ;; *) echo "refusing unexpected scratch path $scratch" >&2; exit 2 ;; esac
report="$root/.tmp/rehearsal/$slug.report.txt"
say() { printf '[rehearsal %s] %s\n' "$(date +%H:%M:%S)" "$*" | tee -a "$report"; }
mkdir -p "$root/.tmp/rehearsal"; : > "$report"

refresh_packet_identity() {
  local branch_before head_before branch_after head_after
  branch_before="$(git -C "$scratch" symbolic-ref --short -q HEAD)" || { say "FAIL $1 packet refresh refused detached rehearsal HEAD"; return 1; }
  [ -n "$branch_before" ] || { say "FAIL $1 packet refresh refused detached rehearsal HEAD"; return 1; }
  head_before="$(git -C "$scratch" rev-parse HEAD)" || { say "FAIL $1 packet refresh could not capture rehearsal HEAD"; return 1; }
  if ! (cd "$scratch" && PACKET_SYNC_BRANCH="$branch_before" node "$root/plan/tools/packet_sync.mjs" --root "$scratch" --quiet); then
    say "FAIL $1 packet writer failed; downstream rehearsal steps stopped"
    return 1
  fi
  branch_after="$(git -C "$scratch" symbolic-ref --short -q HEAD)" || { say "FAIL $1 packet refresh ended detached; downstream rehearsal steps stopped"; return 1; }
  head_after="$(git -C "$scratch" rev-parse HEAD)" || { say "FAIL $1 packet refresh could not verify final rehearsal HEAD"; return 1; }
  [ "$branch_after" = "$branch_before" ] && [ "$head_after" = "$head_before" ] || { say "FAIL $1 packet refresh observed branch or HEAD change; downstream rehearsal steps stopped"; return 1; }
  if node --input-type=module - "$root" "$scratch" "$head_before" <<'NODE'
import path from "node:path";
import {pathToFileURL} from "node:url";
const [engineRoot, rehearsalRoot, expectedHead] = process.argv.slice(2);
const {readControlPacket} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/control_packet.mjs")));
const packet = readControlPacket(rehearsalRoot);
if (packet.current_revision_sha !== expectedHead || packet.next_action?.exact_head !== expectedHead) {
  throw new Error(`effective rehearsal packet identity is stale: expected ${expectedHead}`);
}
NODE
  then :; else say "FAIL $1 packet readback stale or invalid; downstream rehearsal steps stopped"; return 1; fi
  say "PASS $1 packet identity verified at ${head_before:0:7} (branch $branch_before)"
}

if [ -e "$scratch" ]; then
  resolved_scratch="$(realpath -m "$scratch")"; resolved_root="$(realpath -m "$root/.tmp/rehearsal")"
  case "$resolved_scratch" in "$resolved_root"/*) ;; *) echo "scratch replacement escapes rehearsal root; refusing" >&2; exit 2 ;; esac
  if find "$scratch" -type l -print -quit 2>/dev/null | grep -q .; then echo "scratch contains links; refusing to delete $scratch" >&2; exit 2; fi
  if [ "$replace_scratch" != "--replace-scratch" ]; then echo "scratch is occupied; pass --replace-scratch to replace the contained rehearsal scratch" >&2; exit 2; fi
  rm -rf "$scratch"
fi
say "clone $channel at $(git -C "$channel" rev-parse --short HEAD)"
# The channel is a worktree of the engine repo: carry its repo-level git config (autocrlf=false) and excludes,
# or the clone rewrites line endings (gate evidence hash mismatch) and shows ignored runtime as untracked.
common="$(git -C "$channel" rev-parse --path-format=absolute --git-common-dir)"
git -c core.longpaths=true -c core.autocrlf=false clone -q --local --no-hardlinks --config core.longpaths=true \
  --config core.autocrlf=false --config core.filemode=false "$channel" "$scratch" || { say "FAIL clone"; exit 1; }
[ -f "$common/info/exclude" ] && cp "$common/info/exclude" "$scratch/.git/info/exclude"
# Runtime state is gitignored; copy it without media or dependencies (the sealed ledger archive is required:
# the active invocation ledger links to it).
# MSYS_NO_PATHCONV stops Git Bash rewriting robocopy's /E /XD switches into drive paths.
MSYS_NO_PATHCONV=1 robocopy "$(cygpath -w "$channel")" "$(cygpath -w "$scratch")" /E /XJ /R:0 /W:0 /NFL /NDL /NJH /NJS /NP \
  /XD .git node_modules .worktrees episode-media \
  /XF '*.mp4' '*.mov' '*.webm' '*.png' '*.jpg' '*.jpeg' '*.webp' > "$root/.tmp/rehearsal/$slug.robocopy.log" 2>&1
rc=$?; [ $rc -lt 8 ] || { say "FAIL runtime copy (robocopy $rc; see $slug.robocopy.log)"; exit 1; }
# Adoption replays the critical suite in an isolated checkout that links <root>/node_modules; copy the channel's
# dependencies (no junctions: /XJ) so the scratch tree stays link-free and safe to delete.
MSYS_NO_PATHCONV=1 robocopy "$(cygpath -w "$channel/node_modules")" "$(cygpath -w "$scratch/node_modules")" /E /XJ /MT:16 /R:0 /W:0 /NFL /NDL /NJH /NJS /NP > /dev/null 2>&1
[ $? -lt 8 ] || { say "FAIL node_modules copy"; exit 1; }
# robocopy rewrote tracked files with the channel's checkout line endings; restore them so the copy is as clean as the channel.
git -C "$scratch" -c core.longpaths=true checkout -q -- . || { say "FAIL restoring tracked files"; exit 1; }
[ -z "$(git -C "$scratch" status --porcelain)" ] || say "note: scratch differs from HEAD: $(git -C "$scratch" status --porcelain | head -5 | tr '\n' ' ')"
job="$(cd "$scratch" && node -e 'const fs=require("fs"),p=require("path"),ep=process.argv[1];for(const d of fs.readdirSync("production/jobs")){try{const j=JSON.parse(fs.readFileSync(p.join("production/jobs",d,"job.json"),"utf8"));if(String(j.episode).toUpperCase()===ep){console.log("production/jobs/"+d);break;}}catch{}}' "$episode")"
[ -n "$job" ] || { say "FAIL no job for $episode"; exit 1; }
say "job $job"

already_migrated=0
if node --input-type=module - "$root" "$scratch" "$job" <<'NODE'
import path from "node:path";
import {pathToFileURL} from "node:url";
const [engineRoot, scratchRoot, jobRelative] = process.argv.slice(2);
const fs = await import("node:fs/promises");
const job = JSON.parse(await fs.readFile(path.join(scratchRoot, jobRelative, "job.json"), "utf8"));
if (job.pipelineId !== "p00-p13-v1" || !job.migrationReceiptPath) process.exit(1);
const receiptPath = path.resolve(scratchRoot, job.migrationReceiptPath);
if (path.isAbsolute(job.migrationReceiptPath) || !receiptPath.startsWith(`${path.resolve(scratchRoot)}${path.sep}`)) throw new Error("existing migration receipt path escapes rehearsal scratch");
const {validateMigrationReceipt} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/p_pipeline_migration.mjs")));
const receipt = JSON.parse(await fs.readFile(receiptPath, "utf8"));
const checked = await validateMigrationReceipt({root:scratchRoot, receipt});
if (receipt.phase !== "DONE" || !checked.ok) throw new Error("existing P migration receipt is invalid");
process.stdout.write("already-migrated\n");
NODE
then already_migrated=1; fi

failures=0
step() { # $1 label, rest = command run in scratch
  local label="$1"; shift
  local out; out="$(cd "$scratch" && "$@" 2>&1)"; local rc=$?
  printf '%s\n' "$out" > "$root/.tmp/rehearsal/$slug.$label.log"
  if [ $rc -eq 0 ]; then say "PASS $label"; else failures=$((failures+1)); say "FAIL $label (exit $rc): $(printf '%s' "$out" | grep -v '^ *at ' | grep -v '^\s*$' | tail -3 | tr '\n' ' ' | cut -c1-500)"; fi
  return $rc
}
export PRODUCTION_AGENT=agent
step adopt npm.cmd run mode -- --adopt-release --episode "$episode" || exit 1
refresh_packet_identity after-adoption || exit 1
plan_hash=""
if [ "$already_migrated" = 1 ]; then say "PASS migration already-migrated (valid DONE receipt)"
else
  if step migrate-dry-run npm.cmd run pipeline:migrate -- --dry-run --episode "$episode" --job "$job"; then
    plan_hash="$(grep -oE '"planSha256":"(sha256:)?[a-f0-9]{64}"' "$root/.tmp/rehearsal/$slug.migrate-dry-run.log" | tail -1 | grep -oE '[a-f0-9]{64}')"
  fi
  if [ -n "$plan_hash" ]; then step migrate-apply npm.cmd run pipeline:migrate -- --apply --episode "$episode" --job "$job" --plan-sha256 "$plan_hash"
  else failures=$((failures+1)); say "FAIL migrate-apply (no plan hash from dry-run)"; fi
fi
refresh_packet_identity after-migration || exit 1
step autopilot-dry-run npm.cmd run autopilot -- --dry-run
step autopilot-status npm.cmd run autopilot:status
# Real dispatch of the first P stage only (local work, no provider calls): a dry-run never exercises the stage_runner
# P dispatch path, which failed on the first real EP001 P00 (job directory != jobId, 2026-10-04).
# REHEARSAL_STOP_BEFORE (default P01) runs the real stages up to that one; every earlier stage must leave a receipt.
stop="${REHEARSAL_STOP_BEFORE:-P01}"
step canary npm.cmd run autopilot -- --canary --stop-before "$stop"
for n in $(seq 0 $((10#${stop#P} - 1))); do s="$(printf 'P%02d' "$n")"
  if [ -f "$scratch/build/runtime/pipeline/$episode/receipts/$s.json" ]; then say "PASS $s-receipt"
  else failures=$((failures+1)); say "FAIL $s-receipt (no build/runtime/pipeline/$episode/receipts/$s.json after the canary)"; break; fi
done
say "REHEARSAL $([ $failures -eq 0 ] && echo PASS || echo "FAIL ($failures steps)") — logs in .tmp/rehearsal/$slug.*.log"
[ $failures -eq 0 ]
