#!/usr/bin/env bash
# Install/refresh the repo-pinned Codex CLI used by plan/tools/lane.sh (isolated from the global npm
# codex so an update never replaces the binary under running lanes). Usage: setup_codex_cli.sh [version=latest]
set -eu
root="$(cd "$(dirname "$0")/../.." && pwd)"
npm install --prefix "$root/build/runtime/tools/codex-cli" "@openai/codex@${1:-latest}" --no-audit --no-fund
"$root/build/runtime/tools/codex-cli/node_modules/.bin/codex" --version
