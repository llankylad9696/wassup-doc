#!/usr/bin/env bash
# Bootstrap a target's qualification lineage through an explicit zero-provider genesis release and user-approved W425 root.
# Usage: plan/tools/bootstrap_qualification_lineage.sh <channel-slug> <EPxxx> [--dry-run] [--refresh-receipts]
# Exit codes: 0 complete / dry-run finished; 2 usage; 3 refused; 10 awaiting user approval; 11 stale receipts.
# This runbook never records or fabricates user approval.
set -euo pipefail
if [ -z "${BOOTSTRAP_SNAPSHOT:-}" ]; then
  export BOOTSTRAP_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
  snap="$(mktemp "${TMPDIR:-/tmp}/bootstrap_qualification_lineage.XXXXXX.sh")"; cp "$0" "$snap"
  BOOTSTRAP_SNAPSHOT="$snap" exec bash "$snap" "$@"
fi
trap 'rm -f "$BOOTSTRAP_SNAPSHOT"' EXIT
root="${BOOTSTRAP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
helper="$root/plan/tools/bootstrap_qualification_lineage.mjs"
if [ "$#" -lt 2 ]; then echo "usage: plan/tools/bootstrap_qualification_lineage.sh <channel-slug> <EPxxx> [--dry-run] [--refresh-receipts]" >&2; exit 2; fi
slug="$1"; episode="$2"; shift 2
dry_run=0; refresh=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run) dry_run=1; shift ;;
    --refresh-receipts) refresh=1; shift ;;
    *) echo "unknown bootstrap option: $1" >&2; exit 2 ;;
  esac
done
channel=""
ledger_rel=""
step="startup"
say() { echo "[bootstrap $(date +%H:%M:%S)] $*"; }
run() { if [ "$dry_run" = 1 ]; then echo "DRY-RUN would run: $*"; return 0; fi; "$@" || { rc=$?; echo "BOOTSTRAP_FAILED step=$step exit=$rc" >&2; exit "$rc"; }; }
helper_out() { node "$helper" "$@" || { rc=$?; echo "BOOTSTRAP_FAILED step=$step exit=$rc" >&2; exit "$rc"; }; }
commit_ledger() {
  local ledger="$ledger_rel"; if [ -z "$ledger" ] || [ "$ledger" = "none" ]; then ledger="research/channel/provider-qualification/$episode/lineage.jsonl"; fi
  [ -f "$channel/$ledger" ] || { echo "BOOTSTRAP_REFUSED migration-root ledger $ledger is missing in $channel" >&2; exit 3; }
  if [ -n "$(git -C "$channel" status --porcelain -- "$ledger")" ]; then
    run git -C "$channel" add -f -- "$ledger"
    run git -C "$channel" commit -q -m "channel: qualification migration root $episode" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- "$ledger"
    say "committed migration-root ledger $ledger in $channel"
  else say "migration-root ledger already committed"; fi
}

step="status"
status_out="$(helper_out status --engine-root "$root" --channel "$slug" --episode "$episode")"
channel="$(printf '%s\n' "$status_out" | sed -n 's/^CHANNEL_ROOT //p')"
state="$(printf '%s\n' "$status_out" | sed -n 's/^STATE //p')"
ledger_rel="$(printf '%s\n' "$status_out" | sed -n 's/^LINEAGE_LEDGER //p')"
case "$state" in
  absent) phase="genesis" ;;
  migration-root\ *) phase="successor" ;;
  generation=*\ root=migration-root\ *) echo "BOOTSTRAP_COMPLETE $state"; exit 0 ;;
  generation=*) echo "BOOTSTRAP_REFUSED lineage for $slug $episode exists without a migration root ($state)" >&2; exit 3 ;;
  *) echo "BOOTSTRAP_REFUSED unrecognized lineage state: $state" >&2; exit 3 ;;
esac

if [ "$phase" = "genesis" ]; then
  step="genesis-tag"
  tag_out="$(helper_out genesis-tag --engine-root "$root" --channel "$slug" --episode "$episode")"
  tag="${tag_out#GENESIS_TAG }"
  if [ "$tag" = "$tag_out" ]; then echo "BOOTSTRAP_REFUSED unrecognized genesis tag output" >&2; exit 3; fi
  if [ "$tag" = "none" ]; then
    step="genesis-release"
    run bash "$root/plan/tools/ship_release.sh" "$slug" "$episode" --genesis-release
    if [ "$dry_run" = 1 ]; then echo "DRY-RUN stops here: the migration-root plan needs the genesis release tag"; exit 0; fi
    step="genesis-tag"
    tag_out="$(helper_out genesis-tag --engine-root "$root" --channel "$slug" --episode "$episode")"
    tag="${tag_out#GENESIS_TAG }"
    if [ "$tag" = "none" ]; then echo "BOOTSTRAP_REFUSED genesis release finished but no valid genesis tag exists for $slug $episode" >&2; exit 3; fi
  fi
  say "genesis release tag $tag"
  step="plan"
  if [ "$dry_run" = 1 ]; then
    echo "DRY-RUN would run: node $root/plan/tools/plan_qualification_migration_root.mjs plan --engine-root $root --target-root $channel --target-slug $slug --episode $episode --release-tag $tag --output -"
  else
    node "$root/plan/tools/plan_qualification_migration_root.mjs" plan --engine-root "$root" --target-root "$channel" --target-slug "$slug" --episode "$episode" --release-tag "$tag" --output - || { rc=$?; echo "BOOTSTRAP_FAILED step=$step exit=$rc" >&2; exit "$rc"; }
  fi
  helper_out approval-request --engine-root "$root" --channel "$slug" --episode "$episode" --release-tag "$tag"
  step="authorization"
  auth_out="$(helper_out authorization-status --engine-root "$root" --channel "$slug" --episode "$episode" --release-tag "$tag")"
  echo "$auth_out"
  if [[ "$auth_out" == AUTHORIZATION\ absent* ]]; then
    echo "BOOTSTRAP_STOPPED awaiting the user's exact approval of the manifest above. Show the user MANIFEST_DIGEST and APPROVAL_STATEMENT; record only the user's own verbatim reply with the RECORD_WITH command, then re-run this runbook."
    exit 10
  fi
  step="commit-""root"
  run node "$helper" commit-root --engine-root "$root" --channel "$slug" --episode "$episode" --release-tag "$tag"
  if [ "$dry_run" = 1 ]; then echo "DRY-RUN would commit research/channel/provider-qualification/$episode/lineage.jsonl in $channel, then run the generation-1 successor release"; exit 0; fi
  step="ledger"; commit_ledger
  phase="successor"
fi

if [ "$phase" = "successor" ]; then
  step="ledger"; commit_ledger
  step="receipts"
  if [ "$refresh" = 1 ]; then
    run node "$root/build/tools/provider_probe.mjs" --live
  fi
  rec="$(helper_out receipts --engine-root "$root")"
  echo "$rec"
  n="$(printf '%s\n' "$rec" | awk '{print $2}')"
  if [ "${n:-0}" -eq 0 ]; then
    message="no W287 live PASS receipt is reusable (identity-bound up to 7 days less 1 h, legacy 10800 s); re-run with --refresh-receipts (or run node build/tools/provider_probe.mjs --live) first"
    if [ "$dry_run" = 1 ]; then echo "DRY-RUN would stop: $message"; exit 11; fi
    echo "BOOTSTRAP_STOPPED $message" >&2; exit 11
  fi
  step="successor-release"
  run bash "$root/plan/tools/ship_release.sh" "$slug" "$episode"
  if [ "$dry_run" = 1 ]; then exit 0; fi
  step="verify"
  status_out="$(helper_out status --engine-root "$root" --channel "$slug" --episode "$episode")"
  state="$(printf '%s\n' "$status_out" | sed -n 's/^STATE //p')"
  case "$state" in generation=1\ root=migration-root\ *) ;; *) echo "BOOTSTRAP_REFUSED expected generation 1 after the successor ship, found: $state" >&2; exit 3 ;; esac
  echo "BOOTSTRAP_COMPLETE $state"
  case "$state" in *qualified=0) echo "WARNING generation 1 qualifies no provider; refresh W287 receipts and ship again" ;; esac
fi
