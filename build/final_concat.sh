#!/usr/bin/env bash
# Concatenate the locked ordered chapter set and mix the storyboard-selected BGM underneath.
# Usage: EPISODE_ID=EP018 ./build/final_concat.sh
set -euo pipefail
[[ "${EPISODE_ID:-}" =~ ^EP[0-9]{3}$ ]] || { echo "HARD STOP: EPISODE_ID=EPxxx is required; no default episode exists"; exit 2; }
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BASE="$ROOT/videos/$EPISODE_ID"
CHAPTERS="$BASE/chapters"
OUT="$BASE/${EPISODE_ID}_FINAL.mp4"
TMP_CONCAT="$BASE/_tmp_concat.mp4"
TMP_FINAL="$BASE/_tmp_final.mp4"
trap 'rm -f "$TMP_CONCAT" "$TMP_FINAL"' EXIT

# HANDOFF-INVOCATION GUARD (2026-07-13, user-directed, all projects, hard rule) — closes the
# escape hatch where an agent runs this directly via Bash instead of handing the user
# `node build/tools/run_episode.mjs EPXXX` (PRODUCTION_MASTER.md §0). run_episode.mjs sets
# HYPERFRAMES_RUN_EPISODE=1 on its child; every other invocation is refused.
if [ "$HYPERFRAMES_RUN_EPISODE" != "1" ]; then
  echo "############################################################"
  echo "# BLOCKED: final_concat.sh invoked directly, not via run_episode.mjs."
  echo "# Use the complete mandatory wrapper:"
  echo "#     node build/tools/run_episode.mjs $EPISODE_ID"
  echo "# No diagnostic environment or direct-invocation bypass exists."
  echo "############################################################"
  exit 1
fi
node build/tools/verify_handoff_authorization.mjs "$EPISODE_ID" || {
  echo "HARD STOP: token-bound handoff authorization failed"
  exit 1
}

echo "=== Pre-concat audit gate (HARD STOP on any FAIL) ==="
node build/tools/audit_all.mjs "$CHAPTERS" --strict || {
  echo "HARD STOP: audit FAILED — fix all issues before concat. Run: npm run audit -- $CHAPTERS"
  exit 1
}

echo "=== Pre-concat visual QA gate (HARD STOP, PRODUCTION_MASTER §2 step 10) ==="
node build/tools/state.mjs verify visualqa || {
  echo "HARD STOP: post-render visual QA not satisfied — run: npm run audit:visual -- $CHAPTERS"
  exit 1
}

echo "=== Creating locked, hash-bound chapter concat manifest ==="
node build/tools/prepare_concat.mjs "$EPISODE_ID"
[ -s "$CHAPTERS/concat.txt" ] || { echo "ERROR: concat manifest did not produce a list"; exit 1; }
echo "--- concat list ---"; cat "$CHAPTERS/concat.txt"

echo "=== Concatenating chapters (stream copy) ==="
ffmpeg -y -f concat -safe 0 -i "$CHAPTERS/concat.txt" \
  -c copy "$TMP_CONCAT"

echo "=== Checking concat duration ==="
ffprobe -v error -show_entries format=duration -of csv=p=0 "$TMP_CONCAT"

echo "=== Mixing reviewed timed music underneath (sidechain-ducked, master §3.6) ==="
DUR=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$TMP_CONCAT")
node build/tools/mix_final_audio.mjs --episode "$EPISODE_ID" --input "$TMP_CONCAT" --output "$TMP_FINAL" --duration "$DUR" --manifest assets/audio/music/music_manifest.json --ambience-manifest build/ambience_manifest.json

echo "=== Final ==="
node build/tools/verify_final_media.mjs "$EPISODE_ID" --candidate
mv -f "$TMP_FINAL" "$OUT"
node build/tools/verify_final_media.mjs "$EPISODE_ID"
ls -lh "$OUT"
echo "DONE: $OUT"
PIPELINE_INTERNAL_CALL=1 node "$(dirname "$0")/tools/state.mjs" step "final_concat $EPISODE_ID" --status done --note "$OUT" --auto
