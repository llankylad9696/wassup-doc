#!/usr/bin/env bash
set -euo pipefail

limit_bytes=$((20 * 1024 * 1024))
if ! git rev-parse --show-toplevel >/dev/null 2>&1; then
  echo "blob guard refused: not inside a Git worktree" >&2
  exit 1
fi

failed=0
while IFS= read -r -d '' staged_path; do
  if ! blob_bytes=$(git cat-file -s ":${staged_path}" 2>/dev/null); then
    printf 'blob guard refused: could not inspect staged blob %q\n' "$staged_path" >&2
    failed=1
    continue
  fi
  if (( blob_bytes > limit_bytes )); then
    printf 'blob guard refused: staged blob %q is %s bytes (limit %s bytes)\n' \
      "$staged_path" "$blob_bytes" "$limit_bytes" >&2
    failed=1
  fi
done < <(git diff --cached --name-only -z --)

exit "$failed"
