#!/usr/bin/env bash
# Install repo-local git hooks (not versioned by git itself). Idempotent.
set -eu
root="$(cd "$(dirname "$0")/../.." && pwd)"
hooks="$(git -C "$root" rev-parse --git-path hooks)"
case "$hooks" in /*|?:*) ;; *) hooks="$root/$hooks" ;; esac
mkdir -p "$hooks"
cat > "$hooks/post-commit" <<'HOOK'
#!/usr/bin/env bash
# Keep the control packet identity at the new HEAD (plan/tools/packet_sync.mjs).
root="$(git rev-parse --show-toplevel)"
[ -f "$root/plan/tools/packet_sync.mjs" ] && node "$root/plan/tools/packet_sync.mjs" --quiet || true
HOOK
chmod +x "$hooks/post-commit"
echo "installed $hooks/post-commit"
