#!/usr/bin/env bash
# ONE-OFF HISTORY REWRITE — drops re-acquirable media from git history.
#
# WHY: ~1.9GB of the repo is episode media, competitor reference downloads, and cached library
# media committed in earlier sessions. All of it is re-fetchable (stock APIs, yt-dlp, Vecteezy Pro
# account) and none of it belongs in version control. EP001 is being rebuilt from scratch, so none
# of it is even current.
#
# THIS IS IRREVERSIBLE. Every commit hash changes. A backup of the pre-rewrite .git is at:
#   ../WassupDoc-git-backup-prerewrite
# Restore with:  rm -rf .git && cp -r ../WassupDoc-git-backup-prerewrite .git && git reset --hard
# Delete that backup once you have verified the result.
#
# There is no remote, so nothing needs force-pushing and no collaborator is affected.
#
# Run from the repo root:  bash build/tools/rewrite_history_drop_media.sh
set -euo pipefail

FILTER_REPO="C:/Users/munya/AppData/Roaming/Python/Python314/site-packages/git_filter_repo.py"
BACKUP="../WassupDoc-git-backup-prerewrite"

if [ ! -f "$FILTER_REPO" ]; then
  echo "git_filter_repo.py not found at $FILTER_REPO — run: pip install git-filter-repo" >&2
  exit 1
fi
if [ ! -d "$BACKUP" ]; then
  echo "Backup missing at $BACKUP. Refusing to rewrite history without one." >&2
  echo "Create it with:  cp -r .git $BACKUP" >&2
  exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
  echo "Working tree is dirty. Commit or stash first — a rewrite on a dirty tree loses the changes." >&2
  exit 1
fi

echo "Before:"
git count-objects -vH | grep size-pack

# --invert-paths: every --path/--path-glob below is REMOVED from all history.
# Note these are path patterns, not file contents — the working-tree files stay on disk untouched.
# Only what git stores is affected.
python "$FILTER_REPO" --force --invert-paths \
  --path-glob 'assets/history/*.mp4'  \
  --path-glob 'assets/history/*.mov'  \
  --path-glob 'assets/history/*.jpg'  \
  --path-glob 'assets/history/*.jpeg' \
  --path-glob 'assets/history/*.png'  \
  --path-glob 'assets/history/*.webp' \
  --path-glob 'assets/history/*.pdf'  \
  --path 'build/media_library/media' \
  --path 'assets/vendor/backdrops'   \
  --path 'Episode assets'            \
  --path 'assets/VIdeo ai images'    \
  --path 'assets/generated'          \
  --path 'assets/credited_excerpts'  \
  --path 'assets/audio'              \
  --path 'assets/bgm'                \
  --path 'assets/sfx'

# filter-repo already expires reflogs and repacks, but the loose objects it orphans need a prune.
git reflog expire --expire=now --expire-unreachable=now --all
git gc --prune=now

echo "After:"
git count-objects -vH | grep size-pack
echo
echo "Verify, then delete the backup:  rm -rf $BACKUP"
