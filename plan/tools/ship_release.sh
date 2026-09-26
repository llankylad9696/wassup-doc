#!/usr/bin/env bash
# Ship the engine to a channel in one command (director tool, 2026-09-26):
#   release (clean .worktrees/ENG-rel) -> verify HEAD tree hash == release -> commit report + annotated tag
#   -> channel_sync --release from the clean checkout -> adopt-release -> commit channel pin -> restart autopilot.
# Replaces a hand-run sequence that cost full re-runs whenever an engine commit landed mid-build.
# Usage: plan/tools/ship_release.sh <channel-slug> <EPxxx> [--no-restart] [--reuse-release] [--restart-only]
#   --restart-only: only (re)start the channel autopilot watcher (e.g. after publishing a job revision).
#   --reuse-release: skip engine:release when build/releases/<current engine tree hash>.json already exists.
set -euo pipefail
slug="${1:?channel slug}"; episode="${2:?episode}"; shift 2
restart=1; reuse=0; only_restart=0
for a in "$@"; do case "$a" in --no-restart) restart=0 ;; --reuse-release) reuse=1 ;; --restart-only) only_restart=1 ;; esac; done
root="$(cd "$(dirname "$0")/../.." && pwd)"
rel="$root/.worktrees/ENG-rel"
channel="$(cd "$root/../channels/$slug" && pwd)"
export PRODUCTION_AGENT=agent
say() { echo "[ship $(date +%H:%M:%S)] $*"; }
stop_autopilot() {
  powershell.exe -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { \$_.CommandLine -match 'production-autopilot|autopilot\\.mjs' } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force -ErrorAction SilentlyContinue }" || true
}
start_autopilot() {
  exe="$root/build/runtime/tools/codex-cli/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe"
  wch="$(cygpath -w "$channel")"; wexe="$(cygpath -w "$exe")"
  powershell.exe -NoProfile -Command "\$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0}; \$cmd = 'cmd.exe /c \"cd /d \"$wch\" && set PRODUCTION_AGENT=agent&& set \"CODEX_CLI_PATH=$wexe\"&& npm.cmd run autopilot -- --watch 1>>build\\runtime\\autopilot_watch.stdout.log 2>>build\\runtime\\autopilot_watch.stderr.log\"'; \$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=\$cmd; ProcessStartupInformation=\$si}; 'autopilot pid=' + \$r.ProcessId"
}
if [ "$only_restart" = 1 ]; then say "restarting autopilot for $slug"; stop_autopilot; sleep 2; start_autopilot; exit 0; fi

[ -z "$(git -C "$root" status --porcelain --untracked-files=no -- . ':!.codex/control-packet.json')" ] || say "note: main tree has uncommitted edits (lanes); releasing committed HEAD only"
head="$(git -C "$root" rev-parse HEAD)"
[ -d "$rel" ] || { say "missing $rel (create: git worktree add --detach .worktrees/ENG-rel HEAD + junctions)"; exit 2; }
git -C "$rel" checkout -q -- . ; git -C "$rel" clean -fdq build/releases
git -C "$rel" checkout -q --detach "$head"
hash="$(cd "$rel" && node -e 'import("./build/tools/lib/engine_tree.mjs").then(m=>console.log(m.computeEngineTreeHash(process.cwd()).hash))')"
if [ "$reuse" = 1 ] && [ -f "$root/build/releases/$hash.json" ]; then
  say "reusing existing release $hash"
else
  say "engine:release at ${head:0:7}"
  (cd "$rel" && npm.cmd run engine:release > .tmp/release.log 2>&1) || { grep -E 'HARDENING_SUMMARY|blocked|affected test failed' "$rel/.tmp/release.log" | tail -5; say "release FAILED"; exit 1; }
  # HEAD may advance with channel-owned/director-only commits (research, plan); only engine content matters.
  moved="$(cd "$root" && node -e 'import("./build/tools/lib/engine_tree.mjs").then(m=>console.log(m.computeEngineTreeHash(process.cwd(),"HEAD").hash))')"
  [ "$moved" = "$hash" ] || { say "engine content changed during the release build ($moved); rerun"; exit 3; }
  cp "$rel/build/releases/$hash.json" "$root/build/releases/"
  git -C "$root" add "build/releases/$hash.json"
  git -C "$root" commit -q -m "release: engine $hash from ${head:0:7}" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- "build/releases/$hash.json"
fi
tag="engine-release-$hash"
git -C "$root" rev-parse -q --verify "refs/tags/$tag" >/dev/null || git -C "$root" tag -a "$tag" -m "engineTreeHash=$hash"
now="$(git -C "$root" rev-parse HEAD)"
check="$(cd "$root" && node -e 'import("./build/tools/lib/engine_tree.mjs").then(m=>console.log(m.computeEngineTreeHash(process.cwd(),"HEAD").hash))')"
[ "$check" = "$hash" ] || { say "HEAD engine tree $check != release $hash"; exit 3; }
say "stopping autopilot for $slug"
powershell.exe -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { \$_.CommandLine -match 'production-autopilot|autopilot\\.mjs' } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force -ErrorAction SilentlyContinue }" || true
sleep 2
git -C "$rel" checkout -q -- . ; git -C "$rel" clean -fdq build/releases
git -C "$rel" checkout -q --detach "$now"
say "sync $slug to $tag"
(cd "$rel" && node build/tools/channel_sync.mjs --channel "$slug" --engine-root "$root" --release "$tag") | tail -1
[ -z "$(git -C "$channel" diff --name-only --diff-filter=U)" ] || { say "merge conflicts in channel"; exit 4; }
chash="$(cd "$channel" && node -e 'import("./build/tools/lib/engine_tree.mjs").then(m=>console.log(m.computeEngineTreeHash(process.cwd()).hash))')"
[ "$chash" = "$hash" ] || { say "channel engine tree $chash != $hash (reset drifted engine-owned files)"; exit 5; }
(cd "$channel" && npm.cmd run mode -- --adopt-release --episode "$episode" 2>&1 | tail -1)
git -C "$channel" add -f build/gate_manifest.json
git -C "$channel" diff --cached --quiet || git -C "$channel" commit -q -m "channel: adopt engine release ${hash:0:7}" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
say "adopted ${hash:0:7} in $slug"
[ "$restart" = 1 ] && start_autopilot
