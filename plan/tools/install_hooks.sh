#!/usr/bin/env bash
set -euo pipefail

script_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
hooks_dir=$(git -C "$script_root" rev-parse --git-path hooks)
case "$hooks_dir" in /*|?:*) ;; *) hooks_dir="$script_root/$hooks_dir" ;; esac
mkdir -p "$hooks_dir"
hook="$hooks_dir/pre-commit"
original="$hooks_dir/pre-commit.w690i-original"

if [[ -L "$hook" ]]; then
  echo "hook install refused: existing pre-commit is a symlink" >&2
  exit 1
fi
if [[ ! -f "$hook" ]] || ! grep -q 'W690I_BLOB_GUARD' "$hook"; then
  if [[ -e "$hook" ]]; then
    if [[ -e "$original" ]]; then
      echo "hook install refused: both an existing pre-commit and its W690i backup are present" >&2
      exit 1
    fi
    cp -p -- "$hook" "$original"
  fi

  temporary="$hook.w690i-tmp"
  cat > "$temporary" <<'HOOK'
#!/usr/bin/env bash
set -euo pipefail
# W690I_BLOB_GUARD
hook_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Run the guard from the MAIN checkout (git common dir): a lane worktree cut before the guard existed has no copy (2026-10-20).
repo_root="$(cd "$(git rev-parse --git-common-dir)/.." && pwd)"
[ -f "$repo_root/plan/tools/blob_guard.sh" ] || repo_root="$(git rev-parse --show-toplevel)"
original="$hook_dir/pre-commit.w690i-original"
if [[ -f "$original" ]]; then
  if [[ -x "$original" ]]; then
    "$original" "$@"
  else
    bash "$original" "$@"
  fi
fi
exec bash "$repo_root/plan/tools/blob_guard.sh"
HOOK
  chmod 755 "$temporary"
  mv -f -- "$temporary" "$hook"
fi

post_hook="$hooks_dir/post-commit"
cat > "$post_hook" <<'HOOK'
#!/usr/bin/env bash
# Keep the control packet identity at the new HEAD (plan/tools/packet_sync.mjs).
root="$(git rev-parse --show-toplevel)"
[ -f "$root/plan/tools/packet_sync.mjs" ] && node "$root/plan/tools/packet_sync.mjs" --quiet || true
HOOK
chmod +x "$post_hook"
