#!/usr/bin/env bash
set -euo pipefail

limit_bytes=$((20 * 1024 * 1024))
# Content-addressed engine release evidence (build/releases/<hash>[.<hash>].json) inlines every test trace and is highly
# repetitive (24 MB raw is a small compressed pack delta); it has its own cap below GitHub's 50 MB warning. Compacting the
# evidence to trace-set references is queued after EP001 (DECISIONS "2026-10-20 Release evidence size").
release_evidence_limit_bytes=$((48 * 1024 * 1024))
release_evidence_pattern='^build/releases/[0-9a-f]{64}(\.[0-9a-f]{64})?\.json$'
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
  path_limit=$limit_bytes
  if [[ "$staged_path" =~ $release_evidence_pattern ]]; then path_limit=$release_evidence_limit_bytes; fi
  if (( blob_bytes > path_limit )); then
    printf 'blob guard refused: staged blob %q is %s bytes (limit %s bytes)\n' \
      "$staged_path" "$blob_bytes" "$path_limit" >&2
    failed=1
  fi
done < <(git diff --cached --name-only --diff-filter=d -z --)  # deletions stage no blob (W753c 2026-10-25)

exit "$failed"
