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

echo "=== Mixing BGM underneath (sidechain-ducked, master §3.6) ==="
# Locked channel mix: no environment override can silently change the approved master.
BGM_IDLE="0.12"
DUCK_THRESH="0.02"
DUCK_RATIO="10"
DUR=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$TMP_CONCAT")
BGM_DIR="$ROOT/assets/bgm"
# RIGOROUS BGM SELECTION (2026-07-13, user-directed, all projects): pure random shuffle was the
# LEAST rigorous asset decision in the whole pipeline — every other asset type now requires an
# explicit, reasoned pick (fetch_stock/fetch_archive/fetch_openmedia candidates review,
# fetch_sfx --pick+--reason). BGM should be a deliberate storyboard-time mood/pacing decision,
# not a coin flip at concat time. The locked storyboard selection is the only legal source.
SB_FINAL="$(dirname "$0")/storyboard/final.json"
[ -f "$SB_FINAL" ] || { echo "HARD STOP: locked storyboard final is missing; no BGM fallback exists"; exit 1; }
BGM_DEFERRED=$(node -e '
  const f=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));
  const s=f.bgmSelection||{};
  process.stdout.write(s.deferred===true ? "1" : "0");
' "$SB_FINAL")
if [ "$BGM_DEFERRED" = "1" ]; then
  # DEFERRED BGM (2026-08-03, user-directed standing default): score generation was unavailable
  # at storyboard-lock time. Ship the concat with narration/SFX only; BGM is mixed in later as its
  # own separate post-final step (never silently skipped without a record of why).
  echo "BGM: deferred at storyboard lock (score generation unavailable) -- shipping this concat without BGM; add it later as a separate post-final mix step"
  cp "$TMP_CONCAT" "$TMP_FINAL"
else
BGM_FROM_SB=$(node -e '
  const f=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));
  const s=f.bgmSelection||{};
  if(typeof s.file!=="string"||s.file.length<5||typeof s.reason!=="string"||s.reason.length<40||Number(s.candidatesConsidered)<3) process.exit(2);
  process.stdout.write(s.file);
' "$SB_FINAL") || { echo "HARD STOP: storyboard bgmSelection lacks file, substantive reason, or >=3 compared candidates"; exit 1; }
[ "$BGM_FROM_SB" = "$(basename "$BGM_FROM_SB")" ] || { echo "HARD STOP: storyboard BGM must be a basename inside assets/bgm"; exit 1; }
BGM="$BGM_DIR/$BGM_FROM_SB"
[ -s "$BGM" ] || { echo "HARD STOP: storyboard-selected BGM is missing or empty: $BGM_FROM_SB"; exit 1; }
echo "BGM (storyboard-selected): $BGM_FROM_SB"
echo "BGM track: $BGM"

ffmpeg -y -i "$TMP_CONCAT" \
  -stream_loop -1 -i "$BGM" \
  -filter_complex \
  "[0:a]asplit=2[vo][sc]; \
   [1:a]volume=${BGM_IDLE},afade=t=in:st=0:d=3,afade=t=out:st=$(awk "BEGIN{print $DUR - 4}"):d=4[bgmpre]; \
   [bgmpre][sc]sidechaincompress=threshold=${DUCK_THRESH}:ratio=${DUCK_RATIO}:attack=180:release=650:makeup=1[bgmduck]; \
   [vo][bgmduck]amix=inputs=2:duration=first:normalize=0[mixed]; \
   [mixed]loudnorm=I=-16:TP=-1.5:LRA=11[out]" \
  -map 0:v -map "[out]" \
  -c:v copy -c:a aac -b:a 192k \
  "$TMP_FINAL"
fi

echo "=== Final ==="
node build/tools/verify_final_media.mjs "$EPISODE_ID" --candidate
mv -f "$TMP_FINAL" "$OUT"
node build/tools/verify_final_media.mjs "$EPISODE_ID"
ls -lh "$OUT"
echo "DONE: $OUT"
PIPELINE_INTERNAL_CALL=1 node "$(dirname "$0")/tools/state.mjs" step "final_concat $EPISODE_ID" --status done --note "$OUT" --auto
