#!/usr/bin/env bash
# Retire integrated lane worktrees without ever following a link out of the repo.
# For each named worktree: save its uncommitted diff + untracked file list as a recoverable patch under
# archive/worktree-patches-<date>/, unlink every junction/symlink inside it (rmdir removes the link only,
# never the target), re-scan and refuse if any reparse point remains, then `git worktree remove --force`.
# Usage: plan/tools/retire_worktrees.sh <name>...   (never pass an active lane)
set -uo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
root="$(pwd)"
root_real="$(realpath "$root")"
out="$root/archive/worktree-patches-$(date +%Y%m%d)"
mkdir -p "$out"
for name in "$@"; do
  # Protected (MANDATE.md disk hygiene, 2026-10-07): release infrastructure and the active EP001 candidate trees.
  case "$name" in ENG-rel|EP001-readiness|W383|main-baseline) echo "skip $name: protected"; continue;; esac
  case "$name" in */*|..*|"") echo "skip $name: invalid name"; continue;; esac
  # RETIRE_PARENT selects the worktree parent; only the two repo-owned parents are allowed (2026-10-18: Claude agent worktrees).
  parent="${RETIRE_PARENT:-.worktrees}"; case "$parent" in .worktrees|.claude/worktrees) ;; *) echo "REFUSED $name: RETIRE_PARENT must be .worktrees or .claude/worktrees"; continue;; esac
  wt="$root/$parent/$name"
  [ -d "$wt" ] || { echo "skip $name: missing"; continue; }
  wt_real="$(realpath "$wt")" || { echo "REFUSED $name: worktree path cannot be resolved"; continue; }
  case "$wt_real" in "$root_real/$parent"/*) ;; *) echo "REFUSED $name: resolved worktree is outside the engine .worktrees root (parent $parent)"; continue ;; esac
  git -c safe.directory=* -C "$wt" diff HEAD --binary > "$out/$name.patch" || true
  git -c safe.directory=* -C "$wt" rev-parse HEAD > "$out/$name.head" 2>/dev/null || echo unregistered > "$out/$name.head"
  # Keep the worktree's commits reachable after removal (unmerged lane commits would otherwise be garbage-collected).
  h="$(cat "$out/$name.head")"; case "$h" in unregistered) ;; *) git -C "$root" update-ref "refs/archive/worktrees/$name" "$h" || { echo "REFUSED $name: could not archive HEAD ref"; continue; } ;; esac
  # Ignored evidence = lane logs/reports under .tmp only; copied node_modules/CLI payloads are reproducible, never archived.
  { git -c safe.directory=* -C "$wt" ls-files --others --exclude-standard; git -c safe.directory=* -C "$wt" ls-files --others --ignored --exclude-standard | grep -E '^\.tmp/.*\.(log|json|txt|md)$'; } | sort -u > "$out/$name.untracked.txt" || true
  # Large untracked payloads (e.g. renders) would fill the disk as a tar; refuse and list them for a manual decision.
  if [ -s "$out/$name.untracked.txt" ]; then
    ubytes=$(cd "$wt" && tr '\n' '\0' < "$out/$name.untracked.txt" | xargs -0 -r du -cb 2>/dev/null | tail -1 | cut -f1)
    if [ "${ubytes:-0}" -gt 524288000 ]; then echo "REFUSED $name: untracked files total ${ubytes} bytes (>500 MB); decide manually"; continue; fi
  fi
  if [ -s "$out/$name.untracked.txt" ]; then
    if ! (cd "$wt" && tr '\n' '\0' < "$out/$name.untracked.txt" | tar --null -cf "$out/$name.untracked.tar" -T - 2>/dev/null); then
      echo "REFUSED $name: could not archive ignored and untracked evidence"; continue
    fi
    [ -s "$out/$name.untracked.tar" ] || { echo "REFUSED $name: evidence archive is missing or empty"; continue; }
  fi
  w="$(cygpath -w "$wt")"
  powershell.exe -NoProfile -Command "
    \$manifest = Join-Path '$w' '.lane_links'
    if (Test-Path -LiteralPath \$manifest -PathType Leaf) {
      foreach (\$entry in [IO.File]::ReadAllLines(\$manifest)) {
        if ([string]::IsNullOrWhiteSpace(\$entry) -or \$entry.Contains('..') -or \$entry.Contains('/') -or \$entry.Contains('\\') -or [IO.Path]::IsPathRooted(\$entry)) {
          Write-Output ('REFUSED lane link entry: ' + \$entry); exit 4
        }
        \$target = Join-Path '$w' \$entry
        if (Test-Path -LiteralPath \$target) {
          \$item = Get-Item -LiteralPath \$target -Force
          if ((\$item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            # Non-recursive delete of a reparse point removes the link only, never its target (cmd rmdir quoting failed live, 2026-10-18).
            try { [IO.Directory]::Delete(\$target, \$false) } catch { }
            if (Test-Path -LiteralPath \$target) { Write-Output ('REFUSED lane link remains: ' + \$entry); exit 4 }
          }
        }
      }
    }
    \$links = Get-ChildItem -LiteralPath '$w' -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue
    foreach (\$l in \$links) { cmd /c rmdir \"\$(\$l.FullName)\" 2>\$null; if (Test-Path -LiteralPath \$l.FullName) { [IO.File]::Delete(\$l.FullName) } }
    \$left = @(Get-ChildItem -LiteralPath '$w' -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue)
    if (\$left.Count) { Write-Output ('REPARSE-LEFT ' + \$left.Count); exit 3 }
  " || { echo "REFUSED $name: reparse points remain"; continue; }
  if git -C "$root" worktree remove --force "$wt_real" 2>/dev/null; then echo "retired $name"; elif ! git -C "$root" worktree list --porcelain | grep -qF "worktree $(cygpath -m "$wt_real")"; then rm -rf --one-file-system "$wt_real" && echo "retired-unregistered $name"; else echo "REFUSED $name: worktree remove failed"; fi
done
git -C "$root" worktree prune
