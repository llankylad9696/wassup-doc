# ONE-OFF HISTORY REWRITE -- drops re-acquirable media from git history.
#
# WHY: ~1.9GB of the repo is episode media, competitor reference downloads, and cached library
# media committed in earlier sessions. All of it is re-fetchable (stock APIs, yt-dlp, Vecteezy Pro
# account) and none of it belongs in version control. EP001 is being rebuilt from scratch, so none
# of it is even current.
#
# THIS IS IRREVERSIBLE. Every commit hash changes. A backup of the pre-rewrite .git is at:
#   ..\WassupDoc-git-backup-prerewrite
# Restore with:
#   Remove-Item -Recurse -Force .git
#   Copy-Item -Recurse ..\WassupDoc-git-backup-prerewrite .git
#   git reset --hard
# Delete that backup once you have verified the result.
#
# There is no remote, so nothing needs force-pushing and no collaborator is affected.
#
# POWERSHELL, NOT BASH. The earlier .sh version failed because `bash` on this machine resolves to
# WSL, where a `C:/...` path does not exist -- the script's own guard correctly refused rather than
# rewriting history against a path it could not verify. This version runs in the shell the repo is
# actually driven from.
#
# Run from the repo root:  powershell -ExecutionPolicy Bypass -File build\tools\rewrite_history_drop_media.ps1

$ErrorActionPreference = "Stop"

$Backup = "..\WassupDoc-git-backup-prerewrite"

if (-not (Test-Path ".git")) {
  Write-Error "No .git here. Run this from the repo root (the folder containing package.json and .git)."
  exit 1
}

# Resolve git-filter-repo through Python's own import machinery rather than a hardcoded site-packages
# path, so a Python upgrade does not silently break this.
$FilterRepo = $null
try { $FilterRepo = (python -c "import git_filter_repo; print(git_filter_repo.__file__)" 2>$null) } catch {}
if ([string]::IsNullOrWhiteSpace($FilterRepo) -or -not (Test-Path $FilterRepo)) {
  Write-Error "git-filter-repo is not importable by this Python. Install it with:  pip install git-filter-repo"
  exit 1
}
Write-Host "Using git-filter-repo at $FilterRepo"

if (-not (Test-Path $Backup)) {
  Write-Error "Backup missing at $Backup. Refusing to rewrite history without one.`nCreate it with:  Copy-Item -Recurse .git $Backup"
  exit 1
}

$dirty = git status --porcelain
if (-not [string]::IsNullOrWhiteSpace($dirty)) {
  Write-Error "Working tree is dirty. Commit or stash first -- a rewrite on a dirty tree loses the changes."
  exit 1
}

Write-Host "`nBefore:"
git count-objects -vH | Select-String "size-pack"

# --invert-paths: every --path/--path-glob below is REMOVED from all history.
# These are path patterns, not file contents -- the working-tree files stay on disk untouched.
# Only what git stores is affected.
#
# Deliberately path filters rather than a size threshold: above 2MB everything is media EXCEPT
# build/analytics/llm_spend.json at 2.82MB, which is real data a blanket threshold would eat.
$filterArgs = @(
  "$FilterRepo", "--force", "--invert-paths",
  "--path-glob", "assets/history/*.mp4",
  "--path-glob", "assets/history/*.mov",
  "--path-glob", "assets/history/*.jpg",
  "--path-glob", "assets/history/*.jpeg",
  "--path-glob", "assets/history/*.png",
  "--path-glob", "assets/history/*.webp",
  "--path-glob", "assets/history/*.pdf",
  "--path", "build/media_library/media",
  "--path", "assets/vendor/backdrops",
  "--path", "Episode assets",
  "--path", "assets/VIdeo ai images",
  "--path", "assets/generated",
  "--path", "assets/credited_excerpts",
  "--path", "assets/audio",
  "--path", "assets/bgm",
  "--path", "assets/sfx"
)
& python @filterArgs
if ($LASTEXITCODE -ne 0) {
  Write-Error "git-filter-repo failed (exit $LASTEXITCODE). History is unchanged -- filter-repo does not partially apply. Nothing to undo."
  exit 1
}

# filter-repo already expires reflogs and repacks, but the loose objects it orphans need a prune.
git reflog expire --expire=now --expire-unreachable=now --all
git gc --prune=now

Write-Host "`nAfter:"
git count-objects -vH | Select-String "size-pack"
Write-Host "`nVerify the log and working tree, then delete the backup:  Remove-Item -Recurse -Force $Backup"
