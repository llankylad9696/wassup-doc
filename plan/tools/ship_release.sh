#!/usr/bin/env bash
# Ship the engine to a channel in one command (director tool, 2026-09-26):
#   release in the clean .worktrees/ENG-rel checkout at the current HEAD -> commit the evidence on top of that
#   tested commit and annotate-tag it there (main may advance meanwhile; main also gets the evidence file)
#   -> channel_sync --release from the tagged commit -> adopt-release -> commit channel pin -> restart autopilot.
# Replaces a hand-run sequence that cost full re-runs whenever an engine commit landed mid-build.
# Usage: plan/tools/ship_release.sh <channel-slug> <EPxxx> [--no-restart] [--restart-only] [--full] [--then-invalidate-s12 "reason"] [--genesis-release]
#   An existing annotated release tag for the current engine and qualification projection is reused (no rebuild).
#   --restart-only: only (re)start the channel autopilot watcher (e.g. after publishing a job revision).
#   --genesis-release: W449 bootstrap only - for a target with NO qualification lineage, export the generation-0 projection (zero qualified providers), release and tag it, then stop (no autopilot stop, sync or adopt).
set -euo pipefail
# Run from a private snapshot: bash reads a script incrementally, so editing this file while a ship runs corrupted
# the running ship (2026-09-26). The snapshot makes mid-run edits harmless; SHIP_ROOT keeps paths anchored.
if [ -z "${SHIP_SNAPSHOT:-}" ]; then
  export SHIP_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
  snap="$(mktemp "${TMPDIR:-/tmp}/ship_release.XXXXXX.sh")"; cp "$0" "$snap"
  SHIP_SNAPSHOT="$snap" exec bash "$snap" "$@"
fi
trap 'rm -f "$SHIP_SNAPSHOT"' EXIT
slug="${1:?channel slug}"; episode="${2:?episode}"; shift 2
restart=1; only_restart=0; rehearse=0; replace_rehearsal_scratch=0; genesis=0; full=0
invalidate_s12_reason=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --no-restart) restart=0; shift ;;
    --rehearse) rehearse=1; shift ;;
    --replace-rehearsal-scratch) replace_rehearsal_scratch=1; shift ;;
    --reuse-release) shift ;;
    --restart-only) only_restart=1; shift ;;
    --full) full=1; shift ;;
    --genesis-release) genesis=1; shift ;;
    --then-invalidate-s12)
      [ "$#" -ge 2 ] && [ -n "${2//[[:space:]]/}" ] && [[ "$2" != --* ]] || { echo "--then-invalidate-s12 requires a non-empty reason value" >&2; exit 2; }
      invalidate_s12_reason="$2"; shift 2 ;;
    *) echo "unknown ship option: $1" >&2; exit 2 ;;
  esac
done
unset PRESHIP_MODE PRESHIP_FAST_PATH_JSON
[ "$only_restart" = 0 ] || [ -z "$invalidate_s12_reason" ] || { echo "--then-invalidate-s12 requires a normal release ship" >&2; exit 2; }
[ "$replace_rehearsal_scratch" = 0 ] || [ "$rehearse" = 1 ] || { echo "--replace-rehearsal-scratch requires --rehearse" >&2; exit 2; }
[ "$genesis" = 0 ] || { [ "$only_restart" = 0 ] && [ "$rehearse" = 0 ] && [ -z "$invalidate_s12_reason" ]; } || { echo "--genesis-release cannot be combined with --restart-only, --rehearse or --then-invalidate-s12" >&2; exit 2; }
root="${SHIP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
ship_started_at="$(date +%s%3N)"
ship_id="${ship_started_at}-$$"
# Windows PID (not the Git Bash PID): the watcher checks ship liveness with the OS process table; an MSYS $ looked dead and the
# watcher deleted the ship's own drain request (ship 75 preship, 2026-10-12).
ship_winpid="$(cat /proc/$$/winpid 2>/dev/null || echo $$)"
export TQP_SHIP_PARENT_PID="$ship_winpid"
export -n SHIP_ROOT SHIP_SNAPSHOT 2>/dev/null || true
rel="$root/.worktrees/ENG-rel"
# Per-repo activity marker: lane_build waits on it before merging into this repo's .git (a process-name check also
# matched fixture repos and unrelated ships, 2026-10-09).
mkdir -p "$root/.tmp"; ship_lock="$root/.tmp/ship_release.active"
# One ship at a time: two concurrent ships raced the release worktree and one exited 1 with no message (2026-10-22 ship r).
# A marker whose process is gone is stale and replaced.
if [ -f "$ship_lock" ] && other_ship="$(cat "$ship_lock" 2>/dev/null)" && [ -n "$other_ship" ] && [ "$other_ship" != "$$" ] && kill -0 "$other_ship" 2>/dev/null; then
  echo "[ship] another ship is running (pid $other_ship, $ship_lock); refusing to start" >&2; exit 11
fi
echo "$$" > "$ship_lock"
ship_exit_review() {
  local rc="$1" final_status=failed
  [ "$rc" -eq 0 ] && final_status=completed
  # Observation is best effort. The original ship exit code remains authoritative.
  if ! node "$root/build/tools/lib/ship_wallclock_review.mjs" --root "$root" --channel-root "${channel:-$root}" \
    --episode "$episode" --ship-id "$ship_id" --release-id "${hash:-}" --started-ms "$ship_started_at" \
    --status "$final_status" --preship-log "$root/.tmp/preship.log" --release-log "$rel/.tmp/release.log"; then
    echo "[ship] note: wall-clock review failed (non-blocking)" >&2
  fi
  # W720: a failed ship never leaves its stage pause behind (an operator restart would pause the stage again).
  if [ "$rc" -ne 0 ] && [ "${ship_paused_stage:-0}" = 1 ]; then release_ship_pause; fi
  rm -f "$SHIP_SNAPSHOT" "$ship_lock"
  exit "$rc"
}
trap 'ship_exit_review $?' EXIT
refresh_packet_identity() {
  local target_root="$1" expected_branch="$2" label="$3" branch_before head_before branch_after head_after
  branch_before="$(git -C "$target_root" symbolic-ref --short -q HEAD)" || { say "$label packet refresh refused detached HEAD"; return 1; }
  [ "$branch_before" = "$expected_branch" ] || { say "$label packet refresh refused branch $branch_before (expected $expected_branch)"; return 1; }
  head_before="$(git -C "$target_root" rev-parse HEAD)" || { say "$label packet refresh could not capture HEAD"; return 1; }
  if ! (cd "$target_root" && PACKET_SYNC_BRANCH="$expected_branch" node "$root/plan/tools/packet_sync.mjs" --root "$target_root" --quiet); then
    say "$label packet writer failed; downstream work stopped"
    return 1
  fi
  branch_after="$(git -C "$target_root" symbolic-ref --short -q HEAD)" || { say "$label packet refresh ended detached; downstream work stopped"; return 1; }
  head_after="$(git -C "$target_root" rev-parse HEAD)" || { say "$label packet refresh could not verify final HEAD"; return 1; }
  [ "$branch_after" = "$branch_before" ] && [ "$head_after" = "$head_before" ] || { say "$label packet refresh observed branch or HEAD change; downstream work stopped"; return 1; }
  if node --input-type=module - "$root" "$target_root" "$head_before" <<'NODE'
import path from "node:path";
import {pathToFileURL} from "node:url";
const [engineRoot, channelRoot, expectedHead] = process.argv.slice(2);
const {readControlPacket} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/control_packet.mjs")));
const packet = readControlPacket(channelRoot);
if (packet.current_revision_sha !== expectedHead || packet.next_action?.exact_head !== expectedHead) {
  throw new Error(`effective channel packet identity is stale: expected ${expectedHead}`);
}
NODE
  then :; else say "$label packet readback failed; downstream work stopped"; return 1; fi
  say "$label packet identity verified at ${head_before:0:7}"
}
channel="$(cd "$root" && node --input-type=module -e 'import {readRegistry,channelBySlug} from "./build/tools/lib/channel_projects.mjs"; import {resolveQualificationTarget} from "./build/tools/lib/provider_qualification_release.mjs"; const engineRoot=process.argv[1],slug=process.argv[2],episode=process.argv[3],row=channelBySlug(readRegistry(engineRoot),slug); console.log(resolveQualificationTarget({engineRoot,targetRoot:row.root,targetSlug:slug,targetEpisode:episode}).root)' "$root" "$slug" "$episode")"
channel_branch="$(cd "$root" && node --input-type=module -e 'import {readRegistry,channelBySlug} from "./build/tools/lib/channel_projects.mjs"; const row=channelBySlug(readRegistry(process.argv[1]),process.argv[2]); if(!row.branch)process.exit(2); console.log(row.branch)' "$root" "$slug")"
[ "$channel_branch" = "channel/$slug" ] || { echo "registered channel branch $channel_branch does not match the canonical channel/$slug branch" >&2; exit 8; }
# W611 (user 2026-10-15): one batched release train - refuse while dispatched lane work is uncollected unless SHIP_HOTFIX_REASON
# names the live blocker. Runs before the qualification lineage read (ship f-1 2026-10-25 spent 25 min there, then refused here).
if [ "$only_restart" = 0 ]; then
  node "$root/build/tools/lib/release_train.mjs" "$root" || { echo "[ship $(date +%H:%M:%S)] refused: W611 release train has uncollected lane work (see JSON above)"; exit 3; }
fi
if [ "$only_restart" = 0 ] && [ "$genesis" = 0 ]; then
  (cd "$root" && node --input-type=module -e 'import fs from "node:fs"; import path from "node:path"; import {readQualificationPredecessor} from "./build/tools/lib/provider_qualification_release.mjs"; const root=process.argv[1],episode=process.argv[2],project=JSON.parse(fs.readFileSync(path.join(root,"build/channel_project.json"),"utf8")); readQualificationPredecessor({root,target:{slug:project.slug,episodeId:episode}})' "$channel" "$episode") || { echo "qualification lineage unavailable; authenticated migration is required before release/export" >&2; exit 8; }
fi
if [ "$genesis" = 1 ]; then
  (cd "$root" && node --input-type=module -e 'import fs from "node:fs"; import path from "node:path"; import {assertQualificationLineageAbsent} from "./build/tools/export_provider_qualification.mjs"; const root=process.argv[1],episode=process.argv[2],project=JSON.parse(fs.readFileSync(path.join(root,"build/channel_project.json"),"utf8")); assertQualificationLineageAbsent({root,target:{slug:project.slug,episodeId:episode}})' "$channel" "$episode") || { echo "genesis release refused: qualification lineage already exists or is inconsistent for $slug $episode" >&2; exit 8; }
fi
export PRODUCTION_AGENT=agent
say() { echo "[ship $(date +%H:%M:%S)] $*"; }
# W736 (W735 ship 2026-10-25): a git killed during preship (test timeout) left .git/worktrees/ENG-rel/index.lock and the release's
# git add failed after a 38-minute preship. A regular-file lock older than 120 s has no live writer (index writes take seconds):
# remove it with a SHIP_STALE_LOCK line. A link or a younger lock is left alone, so a live git still refuses as before.
clear_stale_index_lock() {
  local dir lock age
  dir="$(git -C "$1" rev-parse --absolute-git-dir 2>/dev/null)" || return 0
  lock="$dir/index.lock"
  [ -e "$lock" ] || [ -L "$lock" ] || return 0
  if [ -L "$lock" ] || [ ! -f "$lock" ]; then say "index lock $lock is not a regular file; leaving it"; return 0; fi
  age=$(( $(date +%s) - $(stat -c %Y "$lock") ))
  if [ "$age" -ge 120 ]; then rm -f -- "$lock"; echo "SHIP_STALE_LOCK removed $lock age=${age}s"; else say "index lock $lock is ${age}s old; a git may be running"; fi
}
clock_ms() { date +%s%3N; }
record_release_step() {
  local step="$1" started_ms="$2" started_at="$3" status="$4" ended_ms ended_at actual_ms
  ended_ms="$(clock_ms)"; ended_at="$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)"; actual_ms=$((ended_ms-started_ms))
  [ "$actual_ms" -ge 0 ] || actual_ms=0
  # Observational only: node (not npm.cmd, which re-splits paths with spaces through cmd) from the CURRENT engine
  # (the release checkout may predate --record-step and would start a release). A timing failure never blocks a ship.
  (cd "$root" && node build/tools/engine_release.mjs --record-step "$step" --release-id "$hash" --episode "$episode" --timing-root "$channel" --started-at "$started_at" --ended-at "$ended_at" --actual-ms "$actual_ms" --status "$status" > /dev/null 2>&1) || say "note: timing record failed for $step (non-blocking)"
}
stop_autopilot() {
  # Quick: channel_sync runs the authoritative deep sweep; a full walk here (287k files) held ship 134's stop for 6 min 14 s.
  node "$root/plan/tools/ship_sweep_report.mjs" --engine-root "$root" --root "$channel" --phase ship-before-autopilot-stop --quick
  local stop_rc=0
  (cd "$channel" && TQP_RETAIN_DRAIN_ON_TIMEOUT="${SHIP_QUEUE_ON_TIMEOUT:-0}" node "$root/build/tools/autopilot.mjs" --stop --wait-ms "${SHIP_DRAIN_WAIT_MS:-900000}") || stop_rc=$?
  # channel_sync performs the authoritative deep sweep immediately before its dirty check.
  # Keep this post-stop diagnostic quick to avoid walking the channel twice.
  node "$root/plan/tools/ship_sweep_report.mjs" --engine-root "$root" --root "$channel" --phase ship-after-autopilot-stop --quick
  # The stop's own status decides: a timed-out drain returned 0 through this diagnostic and ship 83 synced into a live P04.
  return "$stop_rc"
}
# W720: pause the stage that owns the channel and wait (bounded) for it to exit; on timeout the pause is released again.
ship_pause_running_stage() {
  node --input-type=module - "$root" "$channel" "$ship_id" "$tag" "${SHIP_PAUSE_WAIT_MS:-900000}" <<'NODE'
import path from "node:path";
import {pathToFileURL} from "node:url";
const [engineRoot, channelRoot, shipId, release, waitMs] = process.argv.slice(2);
const drain = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/autopilot_drain.mjs")));
if (!drain.liveStageOwners(channelRoot).length) process.exit(0);
const requestId = drain.requestShipAdoptionPause(channelRoot, {shipId, release});
console.log(`SHIP_STAGE_PAUSE requested ${requestId} owners=${drain.liveStageOwners(channelRoot).map(row => row.stage).join(",")}`);
const started = Date.now();
while (Date.now() - started < Number(waitMs)) {
  if (!drain.liveStageOwners(channelRoot).length) { console.log(`SHIP_STAGE_PAUSE stage exited after ${Math.round((Date.now() - started) / 1000)} s`); process.exit(0); }
  await new Promise(resolve => setTimeout(resolve, 5000));
}
drain.clearStagePauseRequest(channelRoot, requestId);
console.log("SHIP_STAGE_PAUSE timed out; pause released");
process.exit(1);
NODE
}
# A ship pause only brings the stage to a boundary; it never outlives the ship's adoption.
release_ship_pause() {
  node --input-type=module - "$root" "$channel" <<'NODE' || true
import path from "node:path";
import {pathToFileURL} from "node:url";
const [engineRoot, channelRoot] = process.argv.slice(2);
const drain = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/autopilot_drain.mjs")));
const id = drain.releaseShipAdoptionPause(channelRoot);
if (id) console.log(`SHIP_STAGE_PAUSE released ${id}`);
NODE
}
start_autopilot() {
  release_ship_pause
  exe="$root/build/runtime/tools/codex-cli/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe"
  wch="$(cygpath -w "$channel")"; wexe="$(cygpath -w "$exe")"
  # W590: rotate oversized watcher logs before the new watcher opens them (never blocks the start).
  node "$root/plan/tools/rotate_autopilot_logs.mjs" --channel "$channel" || say "note: autopilot log rotation failed (non-blocking)"
  powershell.exe -NoProfile -Command "\$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0}; \$cmd = 'cmd.exe /c \"cd /d \"$wch\" && set PRODUCTION_AGENT=agent&& set \"CODEX_CLI_PATH=$wexe\"&& npm.cmd run autopilot -- --watch 1>>build\\runtime\\autopilot_watch.stdout.log 2>>build\\runtime\\autopilot_watch.stderr.log\"'; \$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=\$cmd; ProcessStartupInformation=\$si}; 'autopilot pid=' + \$r.ProcessId"
  node "$root/plan/tools/ship_sweep_report.mjs" --engine-root "$root" --root "$channel" --phase ship-after-autopilot-start
}
if [ "$only_restart" = 1 ]; then
  node --input-type=module - "$root" "$channel" <<'NODE'
import path from "node:path";
import {pathToFileURL} from "node:url";
const [engineRoot, channelRoot] = process.argv.slice(2);
const from = relative => pathToFileURL(path.join(engineRoot, relative));
const [{adoptedEngineRelease}, {computeEngineTreeHash}, {readControlPacket}] = await Promise.all([
  import(from("build/tools/lib/automatic_repair.mjs")),
  import(from("build/tools/lib/engine_tree.mjs")),
  import(from("build/tools/lib/control_packet.mjs")),
]);
const adopted = adoptedEngineRelease(channelRoot), executed = computeEngineTreeHash(channelRoot, "HEAD").hash;
if (!adopted?.engineTreeHash || adopted.engineTreeHash !== executed) throw new Error("restart-only refused: adopted engine tree differs from executed channel bytes");
const packet = readControlPacket(channelRoot), head = (await import("node:child_process")).execFileSync("git", ["-C", channelRoot, "rev-parse", "HEAD"], {encoding:"utf8"}).trim();
if (packet.current_revision_sha !== head || packet.next_action?.exact_head !== head) throw new Error("restart-only refused: effective channel packet identity is stale");
NODE
  say "restarting autopilot for $slug with current adoption verified"; stop_autopilot; sleep 2; start_autopilot; exit 0
fi

# Run every release-independent refusal before packet sync, ENG-rel preparation, publishing, or suites.
if [ -d "$rel" ]; then
  node "$root/build/tools/storage_preflight.mjs" --root "$root" --release-root "$rel"
else
  node "$root/build/tools/storage_preflight.mjs" --root "$root"
fi
say "ship preflight"
node "$root/build/tools/ship_preflight.mjs" --engine-root "$root" --channel-root "$channel" --episode "$episode"

# Refuse a release when the approved channel profile is bound to a stale qualification snapshot.
profile_binding_status=0
profile_binding_output="$(cd "$root" && node "$root/plan/tools/refresh_profile_binding.mjs" --profile "$slug" --statement "ship-preflight-dry-run")" || profile_binding_status=$?
profile_binding_json="${profile_binding_output##*$'\n'}"
if ! profile_binding_flags="$(node -e 'const row=JSON.parse(process.argv[1]); if(!Array.isArray(row.changedFields)||!Array.isArray(row.unqualifiedRuleTreatments))process.exit(2); console.log([row.changedFields.includes("registrySnapshotHash")||row.changedFields.includes("qualificationRefs")?"stale":"current",row.unqualifiedRuleTreatments.join(",")||"-"].join("\t"))' "$profile_binding_json" 2>/dev/null)"; then
  echo "SHIP_PROFILE_BINDING_CHECK_FAILED"
  exit 9
fi
profile_binding_state="${profile_binding_flags%%$'\t'*}"
unqualified_rule_treatments="${profile_binding_flags#*$'\t'}"
if [ "$unqualified_rule_treatments" != "-" ]; then
  echo "SHIP_PROFILE_UNQUALIFIED $unqualified_rule_treatments"
  exit 9
fi
if [ "$profile_binding_status" -ne 0 ]; then
  echo "SHIP_PROFILE_BINDING_CHECK_FAILED"
  exit 9
fi
if [ "$profile_binding_state" = "stale" ]; then
  echo "SHIP_PROFILE_BINDING_STALE profile=$slug run: node plan/tools/refresh_profile_binding.mjs --profile $slug --statement \"Everything that needs to be approved for full channels and episodes going forward is appproved\" --write, re-pin profileHash in build/tools/test_audio_source_classes.mjs, commit"
  exit 9
fi
echo "SHIP_PROFILE_BINDING current"

if [ "$genesis" != 1 ]; then
  say "requalify stale P09/P12 route qualifications"
  requalify_out="$(node "$root/build/tools/refresh_route_qualifications.mjs" --root "$root" 2>&1)" || say "route requalification could not run (readiness decides validity)"
  printf '%s\n' "$requalify_out"
  changed_records="$(printf '%s\n' "$requalify_out" | sed -n 's/^ROUTE_REQUALIFY changed=//p' | tail -1 | tr ',' ' ')"
  if [ -n "$changed_records" ]; then
    # -f: a promoted live evidence dir is referenced by the committed record, while unpromoted live runs stay ignored
    # (.gitignore /build/qualification/gemini_actual_media_v1_live_*/). Only the exact paths the requalifier names are added.
    git -C "$root" add -f -- $changed_records && git -C "$root" commit -q -m "ship: requalified route qualifications ($changed_records)" -- $changed_records \
      && say "committed requalified records: $changed_records" || { say "could not commit requalified records"; exit 9; }
  fi
fi

if [ -f "$root/.codex/control-packet.json" ]; then node "$root/plan/tools/packet_sync.mjs" --quiet; fi
[ -z "$(git -C "$root" status --porcelain --untracked-files=no -- . ':!.codex/control-packet.json')" ] || say "note: main tree has uncommitted edits (lanes); releasing committed HEAD only"
head="$(git -C "$root" rev-parse HEAD)"
# Use the exact base selection performed by preship_check.sh so classification and test selection share one change set.
ship_base="$(git -C "$root" log --format=%s --grep='^release: engine ' -1 | sed -n 's/.* from \([0-9a-f]\{7,40\}\)$/\1/p')"
[ -n "$ship_base" ] || ship_base=HEAD
[ -d "$rel" ] || { say "creating missing release worktree $rel"; bash "$root/plan/tools/prepare_lane_worktree.sh" ENG-rel >/dev/null || { say "cannot create $rel"; exit 2; }; }
node "$root/build/tools/storage_preflight.mjs" --root "$rel" --sweep --before-ms "$ship_started_at"
rel_head="$(git -C "$rel" rev-parse HEAD 2>/dev/null || true)"
rel_status="$(git -C "$rel" status --porcelain=v1 --untracked-files=all 2>/dev/null || true)"
if [ "$rel_head" = "$head" ] && [ -z "$rel_status" ]; then
  say "reusing clean release worktree at ${head:0:7}"
else
  # reset --hard, not checkout -- .: a failed earlier ship can leave the projection/evidence staged (run 16 preship refused).
  git -C "$rel" reset -q --hard ; git -C "$rel" clean -fdq build/releases
  git -C "$rel" checkout -q --detach "$head"
fi
if [ -f "$root/.codex/control-packet.runtime.json" ]; then
  mkdir -p "$rel/.codex"
  cp "$root/.codex/control-packet.runtime.json" "$rel/.codex/control-packet.runtime.json"
else
  rm -f "$rel/.codex/control-packet.runtime.json"
fi
# Fail fast: a channel that the release's own policy still considers dirty would block the sync AFTER a
# 10-17 minute release; check it first (runtime classification = channel policy + the release's policy).
dirty="$(cd "$rel" && node -e 'Promise.all([import("./build/tools/lib/channel_runtime_state.mjs"),import("./build/tools/lib/engine_tree.mjs")]).then(([r,t])=>{const pats=t.loadEngineTreePolicy(process.cwd()).runtimeStatePaths;console.log(r.statusEntries(process.argv[1],{incomingRuntimePatterns:pats}).filter(i=>!i.runtime&&i.path!=="build/stage_journal.json.lock").map(i=>i.path).join(" "))})' "$channel")"
[ -z "$dirty" ] || { say "channel has dirty non-runtime files (sync would block): $dirty"; exit 6; }
th() { (cd "$1" && node -e 'import("./build/tools/lib/engine_tree.mjs").then(m=>console.log(m.computeEngineTreeHash(process.cwd(),process.argv[1]).hash))' "$2"); }
hash="$(cd "$rel" && node -e 'import("./build/tools/lib/engine_tree.mjs").then(m=>console.log(m.computeEngineTreeHash(process.cwd()).hash))')"
# Export only the digest-bound qualification projection into the release overlay. Raw W287 receipts
# remain in the director checkout and are read only by the exporter.
genesis_export=()
# Refresh what expires within 48 h too: a provider that lapsed hours after ship o dropped out of EP001 P04 mid-episode
# (Wikimedia and commons-agency, 2026-10-22), sending archival shots to stock.
if [ "$genesis" != 1 ]; then say "refresh expired and expiring provider qualifications"; node "$root/build/tools/refresh_provider_qualifications.mjs" --root "$root" --within-hours 48 || say "qualification refresh could not run (export decides validity)"; fi
if [ "$genesis" = 1 ]; then genesis_export=(--genesis); say "export generation-0 genesis qualification projection (zero qualified providers)"; else say "export W287 provider qualification snapshot"; fi
snapshot_result="$(node "$root/build/tools/lib/ship_phase_reuse.mjs" check "$root" "$rel" "$channel" "$slug" "$episode" "$genesis")"
printf '%s\n' "$snapshot_result"
snapshot_identity="${snapshot_result##* }"
if [[ "$snapshot_result" != SHIP_PHASE_REUSED* ]]; then
  (cd "$rel" && node build/tools/export_provider_qualification.mjs --engine-root "$root" --source-root "$root" --source-receipts "$root/plan/orders/W287/receipts" --target-root "$channel" --target-slug "$slug" --target-episode "$episode" ${genesis_export[@]+"${genesis_export[@]}"} --output build/audit/provider_qualification_release.json)
  node "$root/build/tools/lib/ship_phase_reuse.mjs" record "$root" "$rel" "$channel" "$slug" "$episode" "$genesis" "$snapshot_identity"
fi
exported_tree="$(cd "$rel" && node -e 'import("./build/tools/lib/engine_tree.mjs").then(m=>console.log(m.computeEngineTreeHash(process.cwd()).hash))')"
[ "$exported_tree" = "$hash" ] || { say "qualification export changed engine identity unexpectedly"; exit 8; }

classify_ship_change_set() {
  local line
  line="$(cd "$root" && node build/tools/lib/ship_fast_path.mjs --base "$ship_base")"
  echo "$line"
  ship_class_json="$(cd "$root" && node --input-type=module - "$ship_base" <<'NODE'
import {classifyShipChangeSet} from "./build/tools/lib/ship_fast_path.mjs";
console.log(JSON.stringify(classifyShipChangeSet({root: process.cwd(), base: process.argv[2]})));
NODE
)"
  # The classification can list hundreds of paths (a release commit adds ~600 trace sets); pass it on stdin, never argv
  # (2026-10-21 ship m: "Argument list too long" on Windows).
  ship_fast_eligible="$(printf '%s' "$ship_class_json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).eligible))')"
  ship_fast_reasons="$(printf '%s' "$ship_class_json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).reasons.join(",")||"none"))')"
}
classify_ship_change_set
deferred_waited=0
while [[ ",$ship_fast_reasons," == *,deferred-running,* && "$deferred_waited" -lt 3600 ]]; do
  say "waiting for the earlier deferred full suite (elapsed ${deferred_waited}s)"
  sleep 30
  deferred_waited=$((deferred_waited+30))
  classify_ship_change_set
done
ship_fast_mode=0
if [ "$ship_fast_eligible" = true ] && [ "$full" -eq 0 ]; then
  ship_fast_mode=1
  PRESHIP_MODE=fast
  PRESHIP_FAST_PATH_JSON="$(printf '%s' "$ship_class_json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const row=JSON.parse(s);console.log(JSON.stringify({changedPaths:row.changedPaths,classifierSha256:row.classifierSha256}))})')"
  export PRESHIP_MODE PRESHIP_FAST_PATH_JSON
  say "SHIP_MODE fast"
else
  full_reasons="$ship_fast_reasons"
  [ "$full" -eq 0 ] || full_reasons=--full
  say "SHIP_MODE full reasons=$full_reasons"
fi
projection_path="build/audit/provider_qualification_release.json"
projection_digest="$(cd "$rel" && node --input-type=module -e 'import fs from "node:fs"; import {exactDigest} from "./build/tools/lib/provider_qualification_release.mjs"; console.log(exactDigest(fs.readFileSync(process.argv[1])))' "$projection_path")"
release_path="build/releases/$hash.$projection_digest.json"
tag="engine-release-$hash-$projection_digest"
verify_projection_bytes() {
  # projection_path is repo-relative to the release worktree (git show :path needs it); never read it from the caller cwd.
  (cd "$rel" && node --input-type=module -e 'import fs from "node:fs"; import {spawnSync} from "node:child_process"; const {pathToFileURL}=await import("node:url"); const {exactDigest}=await import(pathToFileURL(process.argv[1])); const root=process.argv[2], commit=process.argv[3], projectionPath=process.argv[4], evidencePath=process.argv[5], evidence=JSON.parse(fs.readFileSync(evidencePath,"utf8")), projectionBytes=Buffer.from(evidence.qualificationProjection,"base64"), evidenceBytes=fs.readFileSync(evidencePath), actual=fs.readFileSync(projectionPath); if(!actual.equals(projectionBytes)||exactDigest(actual)!==evidence.qualificationBinding?.projectionDigest) throw new Error("working projection differs from protected evidence bytes"); for(const [file,expected] of [[projectionPath,projectionBytes],[evidencePath,evidenceBytes]]) {const staged=spawnSync("git",["show",`:${file}`],{cwd:root,encoding:null,maxBuffer:256*1024*1024}); if(staged.status!==0||!Buffer.from(staged.stdout).equals(expected)) throw new Error(`staged bytes differ from source: ${file}`); if(commit){const committed=spawnSync("git",["show",`${commit}:${file}`],{cwd:root,encoding:null,maxBuffer:256*1024*1024}); if(committed.status!==0||!Buffer.from(committed.stdout).equals(expected)) throw new Error(`committed bytes differ from source: ${file}`);}}' "$rel/build/tools/lib/provider_qualification_release.mjs" "$rel" "${1:-}" "$projection_path" "$release_path")
}
verify_release_tag() {
  # The verifier resolves trace sets from the engine root's working tree; write the tag's own trace sets there first
  # (2026-10-21: a valid tag failed verification because the root copy ran after it). Content-addressed, so idempotent.
  if [ -n "$(git -C "$root" ls-tree --name-only "refs/tags/$1^{commit}" -- build/releases/tracesets)" ]; then
    git -C "$root" archive --format=tar "refs/tags/$1^{commit}" -- build/releases/tracesets | tar -x -C "$root" || { say "cannot materialize trace sets of $1"; exit 8; }
  fi
  node --input-type=module -e 'import {spawnSync} from "node:child_process"; const {pathToFileURL}=await import("node:url"); const {verifyAnnotatedReleaseEvidence}=await import(pathToFileURL(process.argv[1])); const root=process.argv[2], tag=process.argv[3], ref=`refs/tags/${tag}`; const peeled=spawnSync("git",["rev-parse",`${ref}^{commit}`],{cwd:root,encoding:"utf8",maxBuffer:256*1024*1024}); if(peeled.status!==0) throw new Error("tag does not peel to commit"); const match=tag.match(/^engine-release-([0-9a-f]{64})-([0-9a-f]{64})$/); if(!match) throw new Error("release tag is not canonical dual-digest identity"); const evidencePath=`build/releases/${match[1]}.${match[2]}.json`, raw=spawnSync("git",["show",`${peeled.stdout.trim()}:${evidencePath}`],{cwd:root,encoding:"utf8",maxBuffer:256*1024*1024}); if(raw.status!==0) throw new Error("tagged protected evidence is missing"); const evidence=JSON.parse(raw.stdout); verifyAnnotatedReleaseEvidence(root,evidence,{targetRef:tag,requireAncestor:false});' "$rel/build/tools/protected_validation_evidence.mjs" "$root" "$1"
}
commit_release_to_root() {
  # Idempotent, and run for a new or a reused tag: the root checkout commits what the release commit changed. Trace sets are
  # content-addressed and verify_release_tag already wrote them, so existing ones are never rewritten (2026-10-22 ship d:
  # rewriting ~600 just-extracted files hit "Permission denied" on one still held open by another process; a reused tag
  # skipped this commit entirely).
  git -C "$root" cat-file -e "HEAD:$release_path" 2>/dev/null && return 0
  local changed_paths
  changed_paths="$(mktemp "${TMPDIR:-/tmp}/release_root_paths.XXXXXX")"
  git -C "$root" diff-tree --no-commit-id --name-only -r "$relcommit" > "$changed_paths"
  while IFS= read -r changed_path; do
    case "$changed_path" in build/releases/tracesets/*) [ -f "$root/$changed_path" ] && continue ;; esac
    mkdir -p "$root/$(dirname "$changed_path")"
    git -C "$root" show "$relcommit:$changed_path" > "$root/$changed_path"
  done < "$changed_paths"
  git -C "$root" add -f --pathspec-from-file="$changed_paths"
  git -C "$root" commit -q -m "release: engine $hash from ${head:0:7}" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" --pathspec-from-file="$changed_paths" || { say "root checkout could not commit release $tag"; exit 8; }
  rm -f "$changed_paths"
}
# Fast gate first (1-3 min): affected tests since the last shipped release plus the repo-wide scanners, in
# parallel. engine:release reports NEW failures only after 15-20 min (a release was lost that way 2026-09-26).
say "preship check"
step_started_ms="$(clock_ms)"; step_started_at="$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)"
if [ "$ship_fast_mode" -eq 0 ] && preship_reuse="$(node "$root/plan/tools/ship_validation_record.mjs" check --kind preship --engine-root "$root" --release-root "$rel" 2>/dev/null)"; then
  record_release_step preship "$step_started_ms" "$step_started_at" not-required
  say "preship reused (validate-once identity unchanged): $preship_reuse"
  preship_identity="${preship_reuse#*identity=}"
  preship_identity="${preship_identity%% *}"
  echo "SHIP_PHASE_REUSED bootstrap $preship_identity"
  echo "SHIP_PHASE_REUSED test_pool $preship_identity"
# Run preship from a private copy: bash reads incrementally, and a lane merge edited it mid-run (2026-10-09).
elif preship_snap="$(mktemp "${TMPDIR:-/tmp}/preship_check.XXXXXX.sh")" && cp "$root/plan/tools/preship_check.sh" "$preship_snap" &&   PRESHIP_ROOT="$rel" bash "$preship_snap" "$ship_base" > "$root/.tmp/preship.log" 2>&1; then
  rm -f "$preship_snap"
  record_release_step preship "$step_started_ms" "$step_started_at" completed
  node "$root/plan/tools/ship_validation_record.mjs" record --kind preship --engine-root "$root" --release-root "$rel" || say "note: preship pass record failed (non-blocking)"
else
  record_release_step preship "$step_started_ms" "$step_started_at" failed
  tail -25 "$root/.tmp/preship.log"; say "preship FAILED (release not started)"; exit 7
fi
say "preship completed"
if git -C "$root" rev-parse -q --verify "refs/tags/$tag" >/dev/null; then
  verify_release_tag "$tag"
  say "reusing existing release $tag"
  echo "SHIP_PHASE_REUSED engine:release $tag"
  relcommit="$(git -C "$root" rev-parse "$tag^{commit}")"
  commit_release_to_root
  step_now="$(clock_ms)"; step_at="$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)"
  for step in affected critical all stress; do record_release_step "$step" "$step_now" "$step_at" not-required; done
else
  # What the candidate engine's supervisor would do with the live jobs (read-only). A job that would stay idle is a
  # behaviour defect a green suite cannot show (2026-09-26: two releases shipped before the job was claimable).
  # The probe runs candidate code/config from ENG-rel against channel job state; a pre-sync config shape cannot mask or crash candidate behavior.
  if [ "$genesis" = 0 ]; then
  probe="$(cd "$channel" && node "$rel/build/tools/supervisor_probe.mjs" --candidate-engine-tree-hash "$hash" 2>&1 || echo "probe-error: candidate-engine supervisor probe failed")"; say "$(echo "$probe" | tr '\n' ' ' | cut -c1-300)"
  if echo "$probe" | grep -Fq "probe-error:"; then say "probe: candidate-engine supervisor simulation failed"; exit 8; fi
  if echo "$probe" | grep -Fq "would stay idle"; then say "probe: a live job would stay idle under this engine (not claimable and no typed eligibility)"; exit 8; fi
  fi
  clear_stale_index_lock "$rel"
  say "engine:release at ${head:0:7}"
  # The release marker records this ship as its parent: a release orphaned by a stopped ship is stopped by the next one.
  TQP_SHIP_PARENT_PID="$(cat /proc/$$/winpid 2>/dev/null || echo $$)"; export TQP_SHIP_PARENT_PID
  (cd "$rel" && node build/tools/engine_release.mjs --episode "$episode" --engine-root "$root" --target-root "$channel" --timing-root "$channel" > .tmp/release.log 2>&1) || { grep -E 'HARDENING_SUMMARY|blocked|affected test failed' "$rel/.tmp/release.log" | tail -5; say "release FAILED"; exit 1; }
  # The release is pinned to the commit it tested: the evidence is committed on top of that commit inside
  # ENG-rel and tagged there, so the main branch may advance (even with engine edits) while a release runs.
  # The evidence references content-addressed trace sets (W701b); they are committed with it or the tag cannot verify
  # (2026-10-21: a tag without its 604 trace sets failed verifyAnnotatedReleaseEvidence). Paths go via a file: Windows
  # command lines cannot carry ~600 paths.
  trace_paths="$(node "$root/plan/tools/release_traceset_paths.mjs" "$rel" "$release_path")" || { say "release evidence trace sets are missing or corrupt"; exit 8; }
  release_paths_file="$(mktemp "${TMPDIR:-/tmp}/release_paths.XXXXXX")"
  { printf '%s\n%s\n' "$projection_path" "$release_path"; [ -z "$trace_paths" ] || printf '%s\n' "$trace_paths"; } | sort -u > "$release_paths_file"
  git -C "$rel" add -f --pathspec-from-file="$release_paths_file"
  # Staged changes must be a subset of the expected paths, and every expected path must be in the index: trace sets already
  # committed by an earlier release are unchanged and stage nothing (2026-10-22 ship n: 407 of 607 were already tracked).
  unexpected_paths="$(git -C "$rel" diff --cached --name-only | sort | comm -23 - "$release_paths_file")"
  untracked_expected="$(git -C "$rel" ls-files --cached -- "$projection_path" build/releases | sort | comm -13 - "$release_paths_file")"
  [ -z "$unexpected_paths" ] && [ -z "$untracked_expected" ] || { say "release index must hold the qualification projection, protected evidence and every trace set it references, and nothing else (unexpected: $(printf '%s' "$unexpected_paths" | head -3 | paste -sd' ') missing: $(printf '%s' "$untracked_expected" | head -3 | paste -sd' '))"; exit 8; }
  verify_projection_bytes ""
  git -C "$rel" commit -q -m "release: engine $hash from ${head:0:7}" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  relcommit="$(git -C "$rel" rev-parse HEAD)"
  verify_projection_bytes "$relcommit"
  git -C "$root" tag -a "$tag" -m "engineTreeHash=$hash" -m "qualificationProjectionDigest=$projection_digest" "$relcommit"
  verify_release_tag "$tag"
  commit_release_to_root
fi
[ "$(th "$root" "$relcommit")" = "$hash" ] || { say "tagged commit engine tree != release $hash"; exit 3; }
if [ "$genesis" = 1 ]; then
  say "genesis release $tag is tagged; no autopilot stop, sync or adopt (next: migration-root plan and user approval)"
  echo "GENESIS_RELEASE_TAG=$tag"
  exit 0
fi
if [ "$rehearse" = 0 ] && [ -z "$invalidate_s12_reason" ]; then
  if adopted_state="$(node --input-type=module - "$root" "$channel" "$hash" "$tag" <<'NODE'
import path from "node:path";
import {pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
const [engineRoot, channelRoot, hash, tag] = process.argv.slice(2);
const from = relative => pathToFileURL(path.join(engineRoot, relative));
const [{adoptedEngineRelease}, {computeEngineTreeHash}, {readControlPacket}, {inspectAutopilotStop}] = await Promise.all([
  import(from("build/tools/lib/automatic_repair.mjs")), import(from("build/tools/lib/engine_tree.mjs")),
  import(from("build/tools/lib/control_packet.mjs")), import(from("build/tools/lib/autopilot_drain.mjs")),
]);
const adopted = adoptedEngineRelease(channelRoot), current = computeEngineTreeHash(channelRoot, "HEAD").hash;
const packet = readControlPacket(channelRoot);
const head = String(execFileSync("git", ["-C", channelRoot, "rev-parse", "HEAD"], {encoding: "utf8", shell: false})).trim();
if (adopted?.engineTreeHash !== hash || adopted.tagName !== tag || current !== hash || packet.current_revision_sha !== head || packet.next_action?.exact_head !== head) process.exitCode = 3;
else console.log(inspectAutopilotStop(channelRoot).supervisorPid ? "running" : "stopped");
NODE
  )"; then
    echo "SHIP_PHASE_REUSED channel_sync $tag"
    echo "SHIP_PHASE_REUSED adopt $tag"
    if [ "$restart" = 1 ] && [ "$adopted_state" = stopped ]; then start_autopilot; fi
    exit 0
  fi
fi
# W744 item 4 (2026-10-25): channel node_modules is a junction to the engine's, so a dependency change applied while a stage runs is a
# hot swap under the live episode. Dependencies are installed only here, after the drain, and only when the committed lockfile differs
# from the installed packages (each package.json version). The queued-adoption path cannot install, so it refuses a dependency change.
deps_differ() {
  (cd "$root" && node -e 'const fs=require("fs"),path=require("path");const want=JSON.parse(fs.readFileSync("package-lock.json","utf8")).packages||{};const installed=k=>{try{return JSON.parse(fs.readFileSync(path.join(k,"package.json"),"utf8")).version;}catch{return null;}};const diff=Object.entries(want).filter(([k,v])=>k.startsWith("node_modules/")&&!v.dev&&!v.optional&&!v.devOptional&&!v.link&&installed(k)!==v.version);if(diff.length){console.log(diff.slice(0,8).map(([k,v])=>`${k.slice(13)}@${v.version}`).join(" "));process.exit(0);}process.exit(1);')
}
say "stopping autopilot for $slug"
stop_rc=0; stop_output="$(SHIP_QUEUE_ON_TIMEOUT=1 SHIP_DRAIN_WAIT_MS="${SHIP_DRAIN_WAIT_MS:-60000}" stop_autopilot 2>&1)" || stop_rc=$?
# W720 (2026-10-24): a long P stage (P05: 4 h budget) ignores the drain until its own end. Pause it at its next dispatch check
# (its work is checkpointed), keep the ship's drain so the old watcher exits at that boundary, then stop and adopt now.
if [ "$stop_rc" != 0 ] && [[ "$stop_output" == *"autopilot drain timed out"* ]]; then
  printf '%s\n' "$stop_output" | tail -1
  if ship_pause_running_stage; then
    ship_paused_stage=1; say "running stage paused for ship $ship_id; stopping autopilot again"
    # W732: the paused stage still writes its receipts and wall-clock review after its last dispatch check (EP001 P05 4 min 20 s,
    # 2026-10-24); a 3-minute wait released the pause just before the boundary, so wait 15 minutes.
    stop_rc=0; stop_output="$(SHIP_QUEUE_ON_TIMEOUT=1 SHIP_DRAIN_WAIT_MS="${SHIP_PAUSED_DRAIN_WAIT_MS:-900000}" stop_autopilot 2>&1)" || stop_rc=$?
  fi
fi
if [ "$stop_rc" = 0 ]; then
  printf '%s\n' "$stop_output"
elif [[ "$stop_output" == *"autopilot drain timed out"* ]] && pending_deps="$(deps_differ)"; then
  release_ship_pause
  printf '%s
' "$stop_output" | tail -1
  say "refused: dependency change ($pending_deps) needs a drained stop; queued adoption cannot install it (W744)"
  exit 1
elif [[ "$stop_output" == *"autopilot drain timed out"* ]]; then
  release_ship_pause
  printf '%s\n' "$stop_output" | tail -1
  node "$root/build/tools/lib/pending_adoption.mjs" --queue --channel-root "$channel" --engine-root "$root" \
    --release "$tag" --hash "$hash" --ship-id "$ship_id" --ship-started-at "$ship_started_at" \
    --slug "$slug" --episode "$episode" >/dev/null
  # A watcher started from an older engine cannot load the new boundary hook.
  # The bridge owns a separate scoped drain, then invokes the same adoption path.
  if [ ! -f "$channel/build/tools/lib/pending_adoption.mjs" ]; then
    node "$root/build/tools/lib/pending_adoption.mjs" --launch-bridge --channel-root "$channel" --engine-root "$root"
  fi
  node "$root/build/tools/lib/pending_adoption.mjs" --clear-ship-drain --channel-root "$channel" --ship-pid "$ship_winpid"
  say "adoption queued for next stage boundary: $tag (ship $ship_id)"
  exit 0
else
  release_ship_pause
  printf '%s\n' "$stop_output" | tail -1
  exit 1
fi
# A safely drained package can still leave a dead-owner lock. The sync sweep clears dead-owner locks only after
# they are >= 30 s old, so wait that out once when needed and let channel_sync perform its authoritative sweep.
if ls "$channel"/build/*.lock "$channel"/build/runtime/*.lock >/dev/null 2>&1; then
  say "waiting 31 s for dead-owner locks to become sweepable"; sleep 31
fi
if pending_deps="$(deps_differ)"; then
  say "installing dependency change while drained: $pending_deps"
  deps_started=$(date +%s)
  (cd "$root" && npm install --no-audit --no-fund >"$root/.tmp/ship_deps.log" 2>&1) || { tail -15 "$root/.tmp/ship_deps.log"; say "dependency install FAILED; autopilot stays stopped"; exit 9; }
  ! deps_differ >/dev/null || { say "dependency install left the tree different from the lockfile; autopilot stays stopped"; exit 9; }
  echo "SHIP_DEPS installed in $(( $(date +%s) - deps_started )) s"
fi
git -C "$rel" reset -q --hard ; git -C "$rel" clean -fdq build/releases
git -C "$rel" checkout -q --detach "$relcommit"
say "sync $slug to $tag"
step_started_ms="$(clock_ms)"; step_started_at="$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)"
if sync_identity="$(node --input-type=module - "$root" "$channel" "$relcommit" "$release_path" "$hash" <<'NODE'
import fs from "node:fs";
import path from "node:path";
import {execFileSync, spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
const [engineRoot, channelRoot, releaseCommit, releasePath, expectedHash] = process.argv.slice(2);
try {
  const {computeEngineTreeHash} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/engine_tree.mjs")));
  const ancestor = spawnSync("git", ["-C", channelRoot, "merge-base", "--is-ancestor", releaseCommit, "HEAD"], {shell: false});
  if (ancestor.error || ![0, 1].includes(ancestor.status)) throw new Error("cannot verify channel release ancestry");
  const currentHash = computeEngineTreeHash(channelRoot, "HEAD").hash;
  if (ancestor.status !== 0 || currentHash !== expectedHash || !fs.existsSync(path.join(channelRoot, releasePath))) process.exitCode = 3;
  else {
    const expectedEvidence = execFileSync("git", ["-C", engineRoot, "show", `${releaseCommit}:${releasePath}`], {encoding: null, shell: false});
    const actualEvidence = fs.readFileSync(path.join(channelRoot, releasePath));
    if (!actualEvidence.equals(expectedEvidence)) process.exitCode = 3;
    else console.log(expectedHash);
  }
} catch (error) { console.error(`SHIP_PHASE_FAILED channel_sync ${error.message}`); process.exitCode = 1; }
NODE
)"; then
  echo "SHIP_PHASE_REUSED channel_sync $sync_identity"
  record_release_step sync "$step_started_ms" "$step_started_at" not-required
else
  sync_check_rc=$?
  [ "$sync_check_rc" -eq 3 ] || exit "$sync_check_rc"
  echo "SHIP_PHASE_REQUIRED channel_sync $tag"
  pre_sync_head="$(git -C "$channel" rev-parse HEAD)"
  if (cd "$rel" && node build/tools/channel_sync.mjs --channel "$slug" --engine-root "$root" --release "$tag") | tail -1; then
    record_release_step sync "$step_started_ms" "$step_started_at" completed
  else
    record_release_step sync "$step_started_ms" "$step_started_at" failed
    exit 1
  fi
fi
[ -z "$(git -C "$channel" diff --name-only --diff-filter=U)" ] || { say "merge conflicts in channel"; exit 4; }
chash="$(cd "$channel" && node -e 'import("./build/tools/lib/engine_tree.mjs").then(m=>console.log(m.computeEngineTreeHash(process.cwd()).hash))')"
[ "$chash" = "$hash" ] || { say "channel engine tree $chash != $hash (reset drifted engine-owned files)"; exit 5; }
if [ "$rehearse" = 1 ]; then
  # Adopt/migrate/autopilot run on a scratch clone; the real channel stays synced-but-unadopted and its autopilot stopped.
  say "rehearsing post-sync steps on a scratch copy"
  if [ "$replace_rehearsal_scratch" = 1 ]; then bash "$root/plan/tools/ship_rehearsal.sh" "$channel" "$episode" --replace-scratch
  else bash "$root/plan/tools/ship_rehearsal.sh" "$channel" "$episode"; fi
  exit $?
fi
step_started_ms="$(clock_ms)"; step_started_at="$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)"
if adopt_output="$(cd "$channel" && PRODUCTION_AGENT=agent npm.cmd run mode -- --adopt-release --episode "$episode" 2>&1)"; then
  printf '%s\n' "$adopt_output" | awk '/^(SHIP_SUBSTEP |adopt:)/{print; next} {last=$0} END{if(last!="")print last}'
  record_release_step adopt "$step_started_ms" "$step_started_at" completed
else
  adopt_status=$?
  printf '%s\n' "$adopt_output" | awk '/^(SHIP_SUBSTEP |adopt:)/{print; next} {last=$0} END{if(last!="")print last}'
  record_release_step adopt "$step_started_ms" "$step_started_at" failed
  say "adopt FAILED (exit $adopt_status)"
  # A synced-but-unadopted channel carries the new release's qualification projection while its lineage still ends at the
  # last adoption, so every later ship refused at the snapshot export (ship 114, 2026-10-14). Return to the adopted commit.
  if [ -n "${pre_sync_head:-}" ] && git -C "$channel" reset --keep "$pre_sync_head"; then say "channel returned to last adopted commit ${pre_sync_head:0:7}"
  elif [ -n "${pre_sync_head:-}" ]; then say "channel could NOT return to ${pre_sync_head:0:7}; fix before the next ship"; fi
  exit 1
fi
# The manifest references its validation evidence by hash; an uncommitted evidence file failed the next preflight.
git -C "$channel" add -f build/gate_manifest.json build/gate_evidence
lineage_ledger="$(cd "$root" && node --input-type=module -e 'import fs from "node:fs"; import {resolveQualificationLineageLocation} from "./build/tools/lib/provider_qualification_release.mjs"; const root=process.argv[1],project=JSON.parse(fs.readFileSync(`${root}/build/channel_project.json`,"utf8")); console.log(resolveQualificationLineageLocation({root,target:{slug:project.slug,episodeId:null}}).ledgerPath||"")' "$channel")"
if [ -f "$channel/$lineage_ledger" ]; then git -C "$channel" add -f -- "$lineage_ledger"; fi
git -C "$channel" diff --cached --quiet || git -C "$channel" commit -q -m "channel: adopt engine release ${hash:0:7}" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
say "adopted ${hash:0:7} in $slug"
if [ -n "$invalidate_s12_reason" ]; then
  say "invalidate S12 sourcing state for $episode"
  if (cd "$channel" && npm.cmd run history:invalidate -- --episode "$episode" --reason "$invalidate_s12_reason"); then
    say "S12 invalidation completed"
  else
    invalidation_status=$?
    say "S12 invalidation FAILED (exit $invalidation_status); autopilot remains stopped"
    exit "$invalidation_status"
  fi
fi
refresh_packet_identity "$channel" "channel/$slug" "release" || exit 1
node "$root/build/tools/lib/pending_adoption.mjs" --clear --channel-root "$channel" --ship-started-at "$ship_started_at"
say "resume audit (advisory)"
(cd "$channel" && npm.cmd run resume:audit -- --episode "$episode") || say "resume audit reports upcoming stops; see the stage/gate rows above"
if [ "$restart" = 1 ]; then start_autopilot; fi
if [ "$ship_fast_mode" -eq 1 ]; then
  deferred_state="$(node --input-type=module - "$channel" "$hash" <<'NODE'
import fs from "node:fs";
import path from "node:path";
const [channelRoot, expectedHash] = process.argv.slice(2);
try {
  const adoption = JSON.parse(fs.readFileSync(path.join(channelRoot, "build/runtime/engine_release_adoption.json"), "utf8"));
  if (adoption.engineTreeHash !== expectedHash) process.exit(3);
  const evidence = JSON.parse(fs.readFileSync(path.join(channelRoot, adoption.releaseFile), "utf8"));
  if (!evidence.fastPath) process.exit(4);
  const receipt = JSON.parse(fs.readFileSync(path.join(channelRoot, "build/runtime/engine_deferred_validation.json"), "utf8"));
  if (receipt.engineTreeHash === expectedHash && ["running", "passed", "failed"].includes(receipt.status)) console.log(receipt.status);
  else console.log("pending");
} catch { console.log("pending"); }
NODE
)"
  if [ "$deferred_state" = pending ]; then
    deferred_log="$root/.tmp/deferred_full_${hash:0:12}.log"
    mkdir -p "$root/.tmp"
    nohup bash "$root/plan/tools/deferred_full_validation.sh" "$hash" "$head" "$channel" >> "$deferred_log" 2>&1 </dev/null &
    echo "SHIP_DEFERRED_FULL_SUITE started ${hash:0:12}"
  fi
fi
