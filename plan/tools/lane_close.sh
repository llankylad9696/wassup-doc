#!/usr/bin/env bash
# Close a finished work order so nothing lingers on disk (user 2026-10-10: "the project folder storage has ballooned again
# ... always be kept lean ... cleaning up workorders when they are done"; 61 lane worktrees had accumulated).
#   plan/tools/lane_close.sh <ID> [--superseded-by <ID2>]   close one order after its work is merged (or superseded)
#   plan/tools/lane_close.sh --sweep                         close every lane worktree whose work is already on HEAD
# Closing = refuse unless every changed/untracked file in .worktrees/<ID> already matches HEAD (CRLF-insensitive) or the
# order is explicitly superseded; keep the order + report (tracked), shrink the lane log to its last 200 lines, drop
# dispatch.out, then retire the worktree through retire_worktrees.sh (patch archived, links unlinked, never followed).
# Also prunes: archive/worktree-patches-* older than 14 days, plan/orders/W449/ship_run*.out except the newest 3.
set -uo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root" || exit 1
PROTECTED='^(ENG-rel|EP001-readiness|W383|main-baseline)$'

integrated() { # 0 when the worktree's commits are on HEAD and every changed or untracked (non-.tmp) file equals HEAD's copy
  local wt="$1" f wt_head
  # Committed-but-uncollected lane work leaves a clean status, so the file check alone passed it and the sweep retired the
  # W684 worktree with its unmerged commits (2026-10-19). The worktree HEAD must already be an ancestor of HEAD.
  wt_head="$(git -C "$wt" rev-parse HEAD 2>/dev/null)" || { echo "  worktree HEAD unreadable"; return 1; }
  # A collection that cherry-picked the lane commit (W759, 2026-10-26) is integrated when every lane commit is patch-equivalent on HEAD.
  if ! git merge-base --is-ancestor "$wt_head" HEAD 2>/dev/null; then
    git cherry HEAD "$wt_head" 2>/dev/null | grep -q '^+' && { echo "  commits not on HEAD: ${wt_head:0:12}"; return 1; }
    [ "$(git cherry HEAD "$wt_head" 2>/dev/null | wc -l)" -gt 0 ] || { echo "  commits not on HEAD: ${wt_head:0:12}"; return 1; }
  fi
  while IFS= read -r f; do
    [ -z "$f" ] && continue
    # Machine-local live qualification evidence (written by live requalification runs, never lane deliverables) is not lane work
    # (2026-10-20: it kept four collected worktrees, 9 GB, from retiring).
    case "$f" in .tmp/*|plan/orders/*|build/qualification/*.progress.json*|build/qualification/gemini_actual_media_v1_live_*) continue ;; esac
    [ -d "$wt/$f" ] && { ( cd "$wt" && git ls-files --others --exclude-standard -- "$f" ) | grep -q . && { echo "  not on HEAD: $f/ (untracked dir)"; return 1; }; continue; }
    if [ ! -e "$wt/$f" ]; then git cat-file -e "HEAD:$f" 2>/dev/null && { echo "  deleted in lane, present on HEAD: $f"; return 1; }; continue; fi
    git cat-file -e "HEAD:$f" 2>/dev/null || { echo "  not on HEAD: $f"; return 1; }
    [ "$(tr -d '\r' < "$wt/$f" | git hash-object --stdin)" = "$(git show "HEAD:$f" | tr -d '\r' | git hash-object --stdin)" ] || { echo "  differs from HEAD: $f"; return 1; }
  done < <(git -C "$wt" status --porcelain --untracked-files=all 2>/dev/null | sed -E 's/^.. //; s/^"(.*)"$/\1/; s/.* -> //')
  return 0
}

active() { # a lane process is still running for this worktree/order, or the worktree changed recently (LANE_WORKTREE reuse)
  [ -d "$root/.worktrees/$1" ] && [ -n "$(find "$root/.worktrees/$1" -maxdepth 3 -newermt '-15 minutes' -not -path '*/.git*' -print -quit 2>/dev/null)" ] && return 0
  # Only bash lane runners count; the query's own powershell command line also contains the pattern.
  powershell.exe -NoProfile -Command "@(Get-CimInstance Win32_Process -Filter \"Name='bash.exe'\" | Where-Object { \$_.CommandLine -match 'lane[.A-Za-z0-9]*\.sh' -and \$_.CommandLine -match 'plan/orders/$1/' }).Count" 2>/dev/null | tr -d '\r' | grep -qv '^0$'
}

close_one() {
  local id="$1" superseded="${2:-}" wt="$root/.worktrees/$1" dir="$root/plan/orders/$1"
  [[ "$id" =~ $PROTECTED ]] && { echo "skip $id: protected"; return 0; }
  if [ -d "$wt" ]; then
    active "$id" && { echo "skip $id: lane still running"; return 0; }
    if [ -z "$superseded" ] && ! integrated "$wt"; then echo "REFUSED $id: lane work not on HEAD (merge it, or pass --superseded-by)"; return 1; fi
  fi
  if [ -d "$dir" ]; then
    [ -f "$dir/$id.log" ] && [ "$(stat -c %s "$dir/$id.log")" -gt 65536 ] && { tail -n 200 "$dir/$id.log" > "$dir/$id.log.tail"; rm -f -- "$dir/$id.log"; }
    rm -f -- "$dir/dispatch.out"
    [ -n "$superseded" ] && printf '\nSUPERSEDED by %s (closed %s)\n' "$superseded" "$(date '+%Y-%m-%d %H:%M')" >> "$dir/$id.report.md"
    git add -- "$dir"/*.md 2>/dev/null
  fi
  [ -d "$wt" ] && bash "$root/plan/tools/retire_worktrees.sh" "$id" | grep -v '^$'
  echo "closed $id"
}

prune_misc() {
  local d
  for d in "$root"/archive/worktree-patches-*; do
    [ -d "$d" ] || continue
    [ -n "$(find "$d" -maxdepth 0 -mtime +14 2>/dev/null)" ] && case "$(realpath "$d")" in "$(realpath "$root")"/archive/worktree-patches-*) rm -rf --one-file-system -- "$d" && echo "pruned $(basename "$d")";; esac
  done
  # Untracked logs only: a tracked log is history the director chose to keep.
  ls -t "$root"/plan/orders/W449/ship_run*.out 2>/dev/null | tail -n +4 | while IFS= read -r f; do
    git -C "$root" ls-files --error-unmatch -- "$f" >/dev/null 2>&1 || rm -f -- "$f"; done
}

case "${1:-}" in
  --sweep)
    for wt in "$root"/.worktrees/*/; do
      id="$(basename "$wt")"
      [[ "$id" =~ $PROTECTED ]] && continue
      active "$id" && { echo "skip $id: lane still running"; continue; }
      if integrated "$wt" >/dev/null; then close_one "$id"; else echo "keep $id: unmerged lane work"; fi
    done
    prune_misc ;;
  ""|-*) echo "usage: lane_close.sh <ID> [--superseded-by <ID2>] | --sweep" >&2; exit 2 ;;
  *) id="$1"; sup=""; [ "${2:-}" = "--superseded-by" ] && sup="${3:-?}"; close_one "$id" "$sup"; prune_misc ;;
esac
git -C "$root" worktree prune
