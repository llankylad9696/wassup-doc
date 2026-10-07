#!/usr/bin/env bash
# Retire integrated lane worktrees without ever following a link out of the repo.
# For each named worktree: save its uncommitted diff + untracked file list as a recoverable patch under
# archive/worktree-patches-<date>/, unlink every junction/symlink inside it (rmdir removes the link only,
# never the target), re-scan and refuse if any reparse point remains, then `git worktree remove --force`.
# Usage: plan/tools/retire_worktrees.sh <name>...   (never pass an active lane)
set -uo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
out="$root/archive/worktree-patches-$(date +%Y%m%d)"
mkdir -p "$out"
for name in "$@"; do
  # Protected (MANDATE.md disk hygiene, 2026-10-07): release infrastructure and the active EP001 candidate trees.
  case "$name" in ENG-rel|EP001-readiness|W383|main-baseline) echo "skip $name: protected"; continue;; esac
  case "$name" in */*|..*|"") echo "skip $name: invalid name"; continue;; esac
  wt="$root/.worktrees/$name"
  [ -d "$wt" ] || { echo "skip $name: missing"; continue; }
  git -c safe.directory=* -C "$wt" diff HEAD --binary > "$out/$name.patch" || true
  git -c safe.directory=* -C "$wt" rev-parse HEAD > "$out/$name.head" 2>/dev/null || echo unregistered > "$out/$name.head"
  # Keep the worktree's commits reachable after removal (unmerged lane commits would otherwise be garbage-collected).
  h="$(cat "$out/$name.head")"; case "$h" in unregistered) ;; *) git -C "$root" update-ref "refs/archive/worktrees/$name" "$h" || { echo "REFUSED $name: could not archive HEAD ref"; continue; } ;; esac
  git -c safe.directory=* -C "$wt" status --short --untracked-files=all | grep '^??' > "$out/$name.untracked.txt" || true
  if [ -s "$out/$name.untracked.txt" ]; then
    (cd "$wt" && sed 's/^?? //' "$out/$name.untracked.txt" | tr '\n' '\0' | tar --null -cf "$out/$name.untracked.tar" -T - 2>/dev/null) || true
  fi
  w="$(cygpath -w "$wt")"
  powershell.exe -NoProfile -Command "
    \$links = Get-ChildItem -LiteralPath '$w' -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue
    foreach (\$l in \$links) { cmd /c rmdir \"\$(\$l.FullName)\" 2>\$null; if (Test-Path -LiteralPath \$l.FullName) { [IO.File]::Delete(\$l.FullName) } }
    \$left = @(Get-ChildItem -LiteralPath '$w' -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue)
    if (\$left.Count) { Write-Output ('REPARSE-LEFT ' + \$left.Count); exit 3 }
  " || { echo "REFUSED $name: reparse points remain"; continue; }
  if git -C "$root" worktree remove --force "$wt" 2>/dev/null; then echo "retired $name"; elif ! git -C "$root" worktree list --porcelain | grep -qF "worktree $(cygpath -m "$wt")"; then rm -rf --one-file-system "$wt" && echo "retired-unregistered $name"; else echo "REFUSED $name: worktree remove failed"; fi
done
git -C "$root" worktree prune
