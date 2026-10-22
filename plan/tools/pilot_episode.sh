#!/usr/bin/env bash
# Pilot rehearsal (DECISIONS "2026-10-21 Pilot rehearsal before the full EP001 run", user 2026-10-21): run the REAL P00-P13
# pipeline, with real providers, on a trimmed copy of the authored episode in a disposable channel clone, so every defect is
# found and fixed in one ship before the full episode runs. Run it right after A04 wrote the package (before the real A05/A06).
# Usage: plan/tools/pilot_episode.sh <channel-dir> <EPxxx> [--replace-scratch]
#   1 clone the channel into <engine>/.tmp/rehearsal/<slug>-pilot (link-free, no media; same recipe as ship_rehearsal.sh)
#   2 trim the authored package (plan/tools/pilot_trim.mjs: every chapter, first K paragraphs + structure anchors)
#   3 A05 narration + A06 publish of the pilot in the scratch copy (author_episode --from A05; real AI33)
#   4 adopt the release in scratch, then the supervisor runs the pilot job through P00-P13 (autopilot --canary)
# Every step is logged to .tmp/rehearsal/<slug>-pilot.<step>.log; the report is .tmp/rehearsal/<slug>-pilot.report.txt.
# PILOT_STOP_AFTER=A06 stops before the supervisor (to inspect the trimmed job first).
set -uo pipefail
channel="$(cd "${1:?channel dir}" && pwd)"; episode="${2:?episode}"; replace_scratch="${3:-}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
slug="$(basename "$channel")-pilot"; scratch="$root/.tmp/rehearsal/$slug"
case "$scratch" in "$root/.tmp/rehearsal/"?*-pilot) ;; *) echo "refusing unexpected scratch path $scratch" >&2; exit 2 ;; esac
report="$root/.tmp/rehearsal/$slug.report.txt"
say() { printf '[pilot %s] %s\n' "$(date +%H:%M:%S)" "$*" | tee -a "$report"; }
mkdir -p "$root/.tmp/rehearsal"; : > "$report"

if [ -e "$scratch" ]; then
  resolved_scratch="$(realpath -m "$scratch")"; resolved_root="$(realpath -m "$root/.tmp/rehearsal")"
  case "$resolved_scratch" in "$resolved_root"/*-pilot) ;; *) echo "scratch replacement escapes rehearsal root; refusing" >&2; exit 2 ;; esac
  if find "$scratch" -type l -print -quit 2>/dev/null | grep -q .; then echo "scratch contains links; refusing to delete $scratch" >&2; exit 2; fi
  [ "$replace_scratch" = "--replace-scratch" ] || { echo "scratch is occupied; pass --replace-scratch to replace the contained pilot scratch" >&2; exit 2; }
  rm -rf "$scratch"
fi
say "clone $channel at $(git -C "$channel" rev-parse --short HEAD)"
common="$(git -C "$channel" rev-parse --path-format=absolute --git-common-dir)"
git -c core.longpaths=true -c core.autocrlf=false clone -q --local --no-hardlinks --config core.longpaths=true \
  --config core.autocrlf=false --config core.filemode=false "$channel" "$scratch" || { say "FAIL clone"; exit 1; }
[ -f "$common/info/exclude" ] && cp "$common/info/exclude" "$scratch/.git/info/exclude"
MSYS_NO_PATHCONV=1 robocopy "$(cygpath -w "$channel")" "$(cygpath -w "$scratch")" /E /XJ /R:0 /W:0 /NFL /NDL /NJH /NJS /NP \
  /XD .git node_modules .worktrees episode-media \
  /XF '*.mp4' '*.mov' '*.webm' '*.png' '*.jpg' '*.jpeg' '*.webp' > "$root/.tmp/rehearsal/$slug.robocopy.log" 2>&1
[ $? -lt 8 ] || { say "FAIL runtime copy (see $slug.robocopy.log)"; exit 1; }
MSYS_NO_PATHCONV=1 robocopy "$(cygpath -w "$channel/node_modules")" "$(cygpath -w "$scratch/node_modules")" /E /XJ /MT:16 /R:0 /W:0 /NFL /NDL /NJH /NJS /NP > /dev/null 2>&1
[ $? -lt 8 ] || { say "FAIL node_modules copy"; exit 1; }
git -C "$scratch" -c core.longpaths=true checkout -q -- . || { say "FAIL restoring tracked files"; exit 1; }

failures=0
step() { # $1 label, rest = command run in scratch
  local label="$1"; shift
  local out; out="$(cd "$scratch" && "$@" 2>&1)"; local rc=$?
  printf '%s\n' "$out" > "$root/.tmp/rehearsal/$slug.$label.log"
  if [ $rc -eq 0 ]; then say "PASS $label"; else failures=$((failures+1)); say "FAIL $label (exit $rc): $(printf '%s' "$out" | grep -v '^ *at ' | grep -v '^\s*$' | tail -3 | tr '\n' ' ' | cut -c1-500)"; fi
  return $rc
}
# A pilot never publishes over a real job: drop any copied publish receipt/job for this episode inside the scratch only.
episode_lower="$(printf '%s' "$episode" | tr 'A-Z' 'a-z')"
rm -f "$scratch/research/$episode/inbox_publish.json"
for base in production/inbox production/jobs production/completed; do rm -rf "${scratch:?}/$base/authoring-$episode_lower"; done
rm -rf "${scratch:?}/production/reservations/$episode"
step trim node "$root/plan/tools/pilot_trim.mjs" --episode "$episode" || { say "PILOT FAIL at trim"; exit 1; }
say "$(grep -h PILOT_TRIM "$root/.tmp/rehearsal/$slug.trim.log" | tail -1)"
export PRODUCTION_AGENT=agent
# The supervisor's stale-state sweep acts only on registered channel roots: register the clone as a temporary rehearsal
# channel and remove the entry whenever the pilot exits (2026-10-22: claim refused on an unregistered clone).
node "$root/plan/tools/pilot_registry.mjs" register "$(basename "$channel")" "$scratch" >> "$report" || { say "PILOT FAIL registering the clone"; exit 1; }
trap 'node "$root/plan/tools/pilot_registry.mjs" unregister "$(basename "$channel")" >> "$report" 2>&1' EXIT
# P readiness requires the HEAD-tracking control packet to match the checkout (2026-10-22: stale after post-adopt commits).
step packet env PACKET_SYNC_BRANCH="$(git -C "$scratch" symbolic-ref --short -q HEAD)" node "$root/plan/tools/packet_sync.mjs" --root "$scratch" --quiet || { say "PILOT FAIL at packet refresh"; exit 1; }
# The clone mirrors a channel that already adopted its release; re-adopting is refused there ("target root is not the
# registered channel for this engine", 2026-10-22) and cost 8 min. Require the copied gate baseline to be clean instead.
step gates node --input-type=module -e 'import {inspectGateIntegrity} from "./build/tools/lib/gate_integrity.mjs"; const r=inspectGateIntegrity(process.cwd()); if(!r.ok){console.error(`gate drift: ${[...r.driftedHardcoded,...r.driftedAuto].join(", ")} (${r.reason})`);process.exit(1);} console.log("gates clean")' || { say "PILOT FAIL at gates (adopt the release in the real channel first)"; exit 1; }
research_dirs="research/$episode"
step a05-a06 node build/tools/author_episode.mjs --episode "$episode" --channel "$(basename "$channel")" --research "$research_dirs" \
  --terms "research/$episode/archive_terms.json" --from A05 || { say "PILOT FAIL at A05/A06"; exit 1; }
if [ "${PILOT_STOP_AFTER:-}" = "A06" ]; then say "PILOT stopped after A06 (PILOT_STOP_AFTER)"; exit 0; fi
step supervisor npm.cmd run autopilot -- --canary
for n in $(seq 0 13); do s="$(printf 'P%02d' "$n")"
  if [ -f "$scratch/build/runtime/pipeline/$episode/receipts/$s.json" ]; then say "PASS $s-receipt"
  else failures=$((failures+1)); say "FAIL $s-receipt (no receipt; see $slug.supervisor.log)"; break; fi
done
say "PILOT $([ $failures -eq 0 ] && echo PASS || echo "FAIL ($failures steps)") - logs in .tmp/rehearsal/$slug.*.log"
[ $failures -eq 0 ]
