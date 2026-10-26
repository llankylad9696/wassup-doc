#!/usr/bin/env bash
# Run one work order through the approved lane route: Codex subscription for Luna, Agent.Space for every tier.
# Provider, sandbox, approval and feature settings are all passed inline so a Codex desktop app
# rewrite of ~/.codex/config.toml cannot break dispatch (2026-09-23: the app replaced config.toml,
# dropping the agent-space provider and the workspace-write default, which left lanes read-only;
# CLI 0.147's code-mode host also failed with "stale code-mode host generation", so it is off).
# Codex subscription accepts Luna only. Luna uses it first and may fall back to Agent.Space after
# quota exhaustion; other tiers stay on Agent.Space and never cross onto the Luna-only subscription.
# Usage: plan/tools/lane.sh <order.md> <report.md> <log> [model=gpt-6-luna] [net=web|0|1]
#   net=web (default, W598): network on (docs, package installs, web search), no credentials; net=1: network + the main
#   .env path for live provider probes; net=0: fully offline.
set -u
# Run from a private snapshot so editing this file while lanes run cannot corrupt them (bash reads incrementally).
if [ -z "${LANE_SNAPSHOT:-}" ]; then
  export LANE_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
  snap="$(mktemp "${TMPDIR:-/tmp}/lane.XXXXXX.sh")"; cp "$0" "$snap"
  LANE_SNAPSHOT="$snap" exec bash "$snap" "$@"
fi
trap 'rm -f "$LANE_SNAPSHOT"' EXIT
order="$1"; report="$2"; log="$3"; model="${4:-gpt-6-luna}"; net="${5:-${LANE_NET:-web}}"
case "$net" in 0|1|web) ;; *) echo "lane refused: net must be web|0|1 (got $net)" >&2; exit 64 ;; esac
root="${LANE_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
export -n LANE_ROOT LANE_SNAPSHOT 2>/dev/null || true
# Director dispatch evidence is part of the order, before any worktree or provider action.
# This checks the citation's presence; it cannot prove the director actually read it.
if [ ! -f "$order" ] || ! grep -qiE '^START FROM:[[:space:]]*[^[:space:]]' "$order" ||
   ! grep -qiE '^HISTORY:[[:space:]]*[^[:space:]]' "$order" ||
   ! grep -qiE '^Acceptance([[:space:]]|:|$)' "$order"; then
  echo "lane refused: order needs START FROM:, HISTORY:, and Acceptance evidence before dispatch" >&2
  exit 69
fi
kind_check="$(grep -m1 -iE '^Kind:[[:space:]]*' "$order" 2>/dev/null | sed -E 's/^[Kk]ind:[[:space:]]*//; s/[[:space:]]+$//' | tr 'A-Z' 'a-z')"
if [ "$kind_check" = implementation ]; then
  design_check="$(grep -m1 -iE '^Design:[[:space:]]*' "$order" 2>/dev/null | sed -E 's/^[Dd]esign:[[:space:]]*//; s/[[:space:]]+$//')"
  design_path="$root/$design_check"
  [ -f "$design_path" ] || design_path="$design_check"
  if [ -f "$design_path" ] && grep -q 'build/schemas/' "$design_path" && ! grep -q '^Consumers:' "$design_path"; then
    echo "lane refused: design changes a schema but has no Consumers: line" >&2
    exit 70
  fi
  # 2026-10-25: this refusal used to fire only after `git worktree add`, so four refused orders left empty worktrees that looked
  # like live lanes until the sweep retired them. Refuse here, before any worktree exists (the later check stays authoritative).
  case "$model" in *luna*)
    case "$design_check" in *.astra.md|*.opus.md) ;; *) echo "lane refused: Luna implementation order needs 'Design: <spec>.opus.md' (director decision spec) or <spec>.astra.md" >&2; exit 66 ;; esac
    [ -f "$design_path" ] || { echo "lane refused: design spec not found: $design_check" >&2; exit 66; } ;;
  esac
  # Official contract first (user 2026-10-26, rule official-contract-first): an order that changes code integrating an outside
  # ecosystem (HyperFrames, Remotion, catalog intake/qualification, provider adapters) cites that ecosystem's official docs.
  if grep -iE '^- [^ ]*(hyperframes|remotion|catalog|provider_adapter|query_builders)' "$order" >/dev/null 2>&1 \
     && ! grep -iE '^Design refs:.*(/docs/|https?://)' "$order" >/dev/null 2>&1; then
    echo "lane refused: order changes ecosystem-integration code but cites no official docs on a 'Design refs:' line (plan/orders/<id>/docs/ copy or official URL)" >&2
    exit 71
  fi
fi
# Every lane works in its own .worktrees/<ID> checkout, never the main checkout (2026-10-02: lanes whose orders did not
# name a worktree all edited the main checkout at once). The ID comes from the order path plan/orders/<ID>/...;
# a missing worktree is created fresh from HEAD. LANE_WORKTREE overrides the path (still never the main checkout).
case "$order" in *plan/orders/*/*) order_id="$(basename "$(dirname "$order")")" ;; *) order_id= ;; esac
# An order the director (or a director subagent) is building directly is CLAIMED: no lane may start it, so two builders never
# edit one worktree (user 2026-10-16: build with Sonnet/Haiku while Codex lanes wait). Remove plan/orders/<ID>/CLAIMED to release.
# A COLLECTED order is integrated: re-running it wastes a lane (2026-10-16: a queued Sol retry re-ran W626 minutes after collection).
# A qualification replay (LANE_FREE_QUALIFY=1, its own scratch worktree) deliberately re-runs a collected order.
if [ -n "$order_id" ] && [ -f "$(dirname "$order")/COLLECTED" ] && [ "${LANE_FREE_QUALIFY:-0}" != 1 ]; then
  echo "lane refused: $order_id is already COLLECTED (integrated); write a new order for follow-up work" >&2; exit 70
fi
if [ -n "$order_id" ] && [ -f "$(dirname "$order")/CLAIMED" ]; then
  echo "lane refused: $order_id is CLAIMED by the director ($(head -1 "$(dirname "$order")/CLAIMED"))" >&2; exit 70
fi
# Free models (rule free-lane-models-qualified; orca:<id> = OrcaRouter direct, omniroute:<id> = local OmniRoute) take Luna-class kinds only, once
# build/config/free_lane_models.json lists them qualified for that kind (a replay of a collected order passed its own and the
# hidden reference tests). LANE_FREE_QUALIFY=1 marks a qualification replay (scratch worktree from LANE_WORKTREE). Fail closed.
# Checked before any worktree exists (ship #9, 2026-10-19: a refused free-model dispatch had already added .worktrees/<ID>).
free_kind="$kind_check"; [ "${LANE_REPAIR_WORKER:-0}" != "1" ] || free_kind=
case "$model" in orca:*|omniroute:*|agy:*)
  case "${free_kind:-}" in facts|mechanical|implementation) ;; *) echo "lane refused: free model $model takes facts|mechanical|implementation only (Kind '${free_kind:-}')" >&2; exit 66 ;; esac
  if [ "${LANE_FREE_QUALIFY:-0}" = 1 ]; then
    [ -n "${LANE_WORKTREE:-}" ] || { echo "lane refused: a qualification replay needs LANE_WORKTREE (scratch worktree at the order's start commit)" >&2; exit 66; }
  elif ! node -e 'const [f,m,k]=process.argv.slice(1);const j=JSON.parse(require("fs").readFileSync(f,"utf8"));const r=(j.models||[]).find(x=>x.id===m);process.exit(r&&r.status==="qualified"&&(r.kinds||[]).includes(k)?0:1)' "$root/build/config/free_lane_models.json" "$model" "${free_kind:-}" 2>/dev/null; then
    echo "lane refused: free model $model is not qualified for Kind '${free_kind:-}' in build/config/free_lane_models.json" >&2; exit 66
  fi ;;
esac
wt="${LANE_WORKTREE:-}"
if [ -z "$wt" ]; then
  [ -n "$order_id" ] || { echo "lane refused: order path must be plan/orders/<ID>/<file> (got $order)" >&2; exit 68; }
  wt="$root/.worktrees/$order_id"
fi
case "$(cd "$wt" 2>/dev/null && pwd)" in "$root") echo "lane refused: a lane may not run in the main checkout" >&2; exit 68 ;; esac
# One live lane per worktree (2026-10-26: a W770b continuation started in .worktrees/W770 while the original W770 dispatcher was
# still running, so two Codex sessions edited one checkout). The owner pid is recorded next to the worktree; a dead owner is replaced.
wt_owner="$root/.tmp/lane_owner.$(basename "$wt").pid"; mkdir -p "$root/.tmp"
if [ -f "$wt_owner" ]; then
  owner_pid="$(cat "$wt_owner" 2>/dev/null)"
  if [ -n "$owner_pid" ] && [ "$owner_pid" != "$$" ] && kill -0 "$owner_pid" 2>/dev/null; then
    echo "lane refused: worktree $(basename "$wt") is in use by live lane pid $owner_pid ($wt_owner)" >&2; exit 68
  fi
fi
echo "$$" > "$wt_owner"
release_wt_owner() { [ "$(cat "$wt_owner" 2>/dev/null)" = "$$" ] && rm -f "$wt_owner"; return 0; }
trap 'rm -f "$LANE_SNAPSHOT"; release_wt_owner' EXIT
# 2026-10-19 W671: a retire left an empty .worktrees/<ID> (its rm hit a busy cwd); the lane then ran in a non-checkout and stopped.
# A directory that is not a registered worktree is removed only when empty and not a link; anything else refuses the dispatch.
if [ -d "$wt" ] && ! git -C "$root" worktree list --porcelain | grep -Fxq "worktree $(cygpath -m "$wt" 2>/dev/null || printf '%s' "$wt")"; then
  if [ ! -L "$wt" ] && [ -z "$(ls -A "$wt" 2>/dev/null)" ]; then rmdir "$wt" || { echo "lane refused: could not remove empty non-worktree $wt" >&2; exit 68; }
  else echo "lane refused: $wt exists but is not a registered git worktree" >&2; exit 68; fi
fi
if [ ! -d "$wt" ]; then
  # One dispatcher at a time sweeps and adds worktrees (2026-10-11: two parallel dispatches raced their sweeps over the
  # same old worktree and both `worktree add` calls failed). mkdir is atomic; a lock older than 10 min is stale.
  lock="$root/.tmp/lane_worktree.lock"; mkdir -p "$root/.tmp"
  for _ in $(seq 1 300); do
    mkdir "$lock" 2>/dev/null && break
    [ -n "$(find "$lock" -maxdepth 0 -mmin +10 2>/dev/null)" ] && { rmdir "$lock" 2>/dev/null; continue; }
    sleep 2
  done
  # Keep the repo lean (user 2026-10-10): before adding a worktree, retire every lane whose work is already on HEAD.
  # Wall clock (2026-10-12): a sweep costs ~35 s per kept worktree (git status + a process query each); three parallel dispatches paid
  # 8 min each, serially, behind this lock. Sweep at most once per 30 min; the stamp is touched only after a sweep ran.
  stamp="$root/.tmp/lane_close_sweep.stamp"
  if [ -z "$(find "$stamp" -maxdepth 0 -mmin -30 2>/dev/null)" ]; then
    bash "$root/plan/tools/lane_close.sh" --sweep >> "$root/.tmp/lane_close_sweep.log" 2>&1 || true
    touch "$stamp"
  fi
  # Non-blocking (2026-10-26): the lane reads the last measurement (<= 6 h) and starts one detached refresh when it is older
  # than 30 min; the 60 s cap of 2026-10-21 killed every walk, so the guard had silently never run. Over budget is a warning.
  timeout 20 node "$root/plan/tools/storage_guard.mjs" --lane >> "$root/.tmp/storage_guard.log" 2>&1 || echo "lane warning: storage over budget or storage check failed (see .tmp/storage_guard.log)" >&2
  added=0; git -C "$root" worktree add --no-checkout --detach "$wt" HEAD >/dev/null 2>&1 && added=1
  rmdir "$lock" 2>/dev/null
  [ "$added" = 1 ] || { echo "lane refused: could not create worktree $wt" >&2; exit 68; }
  if [ "${LANE_FULL_CHECKOUT:-0}" != "1" ]; then
    if ! git -C "$wt" sparse-checkout init --no-cone >/dev/null 2>&1 ||
       ! git -C "$wt" sparse-checkout set --no-cone '/*' '!/build/releases/*.json' >/dev/null 2>&1; then
      git -C "$root" worktree remove --force "$wt" >/dev/null 2>&1 || true
      echo "lane refused: could not configure sparse checkout for $wt" >&2; exit 68
    fi
  fi
  if ! git -C "$wt" checkout --detach HEAD >/dev/null 2>&1; then
    git -C "$root" worktree remove --force "$wt" >/dev/null 2>&1 || true
    echo "lane refused: could not check out $wt" >&2; exit 68
  fi
  if [ "${LANE_FULL_CHECKOUT:-0}" != "1" ] &&
     find "$wt/build/releases" -maxdepth 1 -type f -name '*.json' -print -quit 2>/dev/null | grep -q .; then
    git -C "$root" worktree remove --force "$wt" >/dev/null 2>&1 || true
    echo "lane refused: sparse checkout included build/releases JSON records" >&2; exit 68
  fi
  # W644: record the shared dependency junction so retirement can unlink only what this dispatcher created.
  if [ -d "$root/node_modules" ] && [ ! -e "$wt/node_modules" ]; then
    # Node creates the junction: cmd mklink fails under Git Bash argument conversion ("Invalid switch", live probe 2026-10-18).
    if node -e 'require("fs").symlinkSync(process.argv[1], process.argv[2], "junction")' "$(cygpath -w "$root/node_modules")" "$(cygpath -w "$wt")\\node_modules" >/dev/null 2>&1; then
      printf '%s\n' node_modules >> "$wt/.lane_links"
    else
      echo "lane note: node_modules junction not created" >&2
    fi
  fi
fi
# Bind the worktree identity and the dispatch authority (2026-10-02: lanes refused orders whose worktree had no
# runtime sidecar and whose order lacked the standard authority paragraph). The director owns both, not the lane.
PACKET_SYNC_BRANCH="$(git -C "$wt" rev-parse --abbrev-ref HEAD)" node "$root/plan/tools/packet_sync.mjs" --root "$wt" --quiet >/dev/null 2>&1 || true
dispatch="$(mktemp "${TMPDIR:-/tmp}/lane-order.XXXXXX.md")"
trap 'rm -f "$LANE_SNAPSHOT" "$dispatch"; release_wt_owner' EXIT
{
  printf 'Worktree: work ONLY in %s (this checkout). ORDER = %s.

' "$wt" "${order_id:-custom}"
  printf '## Authority
This file is the work order. The director (Opus) dispatches it through plan/tools/lane.sh under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity and lane.sh synced it for this worktree; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown; the output budget is the lane default. Never commit unless the order says so; never write outside this worktree.

'
  cat "$order"
} > "$dispatch"
# HARD RULE (user, 2026-10-02): "everything that is complex should go to astra not luna". Every order declares
# `Kind:`; Luna may take only `facts` (inventories/audits with citations) or `mechanical` (a small, fully
# specified change from an already-decided design). Every other kind requires gpt-6-astra. No override.
if [ "${LANE_REPAIR_WORKER:-0}" != "1" ]; then
  kind="$(grep -m1 -iE '^Kind:[[:space:]]*' "$order" 2>/dev/null | sed -E 's/^[Kk]ind:[[:space:]]*//; s/[[:space:]]+$//' | tr 'A-Z' 'a-z')"
  case "$kind" in
    facts|mechanical) ;;
    design|architecture|diagnosis|review|integration|implementation|complex) ;;
    *) echo "lane refused: order $order has no valid 'Kind:' line (facts|mechanical|design|architecture|diagnosis|review|integration|implementation|complex)" >&2; exit 65 ;;
  esac
  # User 2026-10-02: "ASTRA should simply decide what to do and then luna lanes ... can all implement". Luna may run an
  # implementation order only when it names an Astra decision spec (`Design: <path>.astra.md`, produced by
  # plan/tools/ask_astra.mjs) that exists. Design/architecture/diagnosis/review/integration/complex stay on Astra.
  case "$kind" in
    facts|mechanical) ;;
    implementation)
      case "$model" in gpt-6-astra) ;;
        # Free route (user 2026-10-16: "Free models only ... qualify the best free OmniRoute model"): an implementation order
        # whose design the director already froze in the order runs on a qualified free model (checked below).
        orca:*|omniroute:*|agy:*) ;;
        *luna*)
          design="$(grep -m1 -iE '^Design:[[:space:]]*' "$order" 2>/dev/null | sed -E 's/^[Dd]esign:[[:space:]]*//; s/[[:space:]]+$//')"
          # User 2026-10-17: "strictly instructed luna lanes on the codex accounts from now on" - the director (Opus) freezes the
          # design in a <spec>.opus.md (Astra specs <spec>.astra.md stay valid).
          case "$design" in *.astra.md|*.opus.md) ;; *) echo "lane refused: Luna implementation order needs 'Design: <spec>.opus.md' (director decision spec) or <spec>.astra.md" >&2; exit 66 ;; esac
          [ -f "$root/$design" ] || [ -f "$design" ] || { echo "lane refused: design spec not found: $design" >&2; exit 66; } ;;
        *) echo "lane refused: implementation runs on gpt-6-luna with an Astra design spec, or on gpt-6-astra (requested $model)" >&2; exit 66 ;;
      esac ;;
    # User 2026-10-09: design/architecture/creative work goes to Opus 5.5 (the director, not a lane). Lanes: complex
    # kinds run on Astra while Agent.Space lasts, else Sol 6.1; after Agent.Space expires Codex lanes are Sol + Luna only.
    *) case "$model" in gpt-6-astra|gpt-6.1-sol) ;; *) echo "lane refused: Kind '$kind' is complex work and must run on gpt-6-astra or gpt-6.1-sol (requested $model)" >&2; exit 66 ;; esac ;;
  esac
fi
if [ "${LANE_REPAIR_WORKER:-0}" = "1" ]; then
  # Repair workers stay network-isolated whatever the lane default is.
  [ "$net" = "1" ] && { echo "repair workers are always network-isolated" >&2; exit 64; }
  net=0
  mkdir -p "$root/.git/tqp-cache"
  cache_root="$(cygpath -m "$root/.git/tqp-cache")"
  extra=(-c sandbox_workspace_write.network_access=false -c "sandbox_workspace_write.writable_roots=[\"$cache_root\"]")
else
  mkdir -p "$root/.git/tqp-cache"
  cache_root="$(cygpath -m "$root/.git/tqp-cache")"
  extra=(-c sandbox_workspace_write.network_access=false -c "sandbox_workspace_write.writable_roots=[\"$cache_root\"]")
  # W598 (user 2026-10-15: "if they would benefit from network access or anything like that aswell then give them access"):
  # network is on by default; credentials stay behind net=1 so a test cannot make a live paid call by accident.
  [ "$net" != "0" ] && extra=(-c sandbox_workspace_write.network_access=true -c "sandbox_workspace_write.writable_roots=[\"$cache_root\"]")
fi
# The canonical test cache, its traces and the reuse ledger live in the shared git dir, which the lane sandbox may not write
# (W646 lane: EPERM on .git/canonical_test_traces). Lanes keep them under their own worktree .tmp (gitignored) via the existing
# affected_tests.mjs local-root overrides; the value must equal the worktree root as node resolves it.
export TQP_TEST_LOCAL_CANONICAL_CACHE_ROOT="$(cygpath -w "$wt")" TQP_TEST_LOCAL_REUSE_LEDGER_ROOT="$(cygpath -w "$wt")"
# Lane worktrees have no build/runtime/venv-cv (gitignored runtime); CV tools read this env to use the main checkout venv.
export TQP_VENV_CV_PYTHON="$(cygpath -w "$root/build/runtime/venv-cv/Scripts/python.exe")"
# Lane worktrees have no .env (gitignored): W488's live probes reported PEXELS/DPLA keys "absent" though the main
# checkout had them (2026-10-11). Network lanes get the main .env PATH through the engine's ENGINE_ENV_FILE fallback
# (build/tools/lib/env.mjs resolveEnvFile); no value is copied or printed.
[ "$net" = "1" ] && [ -f "$root/.env" ] && export ENGINE_ENV_FILE="$root/.env"
# Codex CLI: the repo-pinned install (build/runtime/tools/codex-cli, gitignored; set up by
# plan/tools/setup_codex_cli.sh) — 0.156+ is required for gpt-6-* models on the ChatGPT login;
# the global npm codex (0.147) is only a fallback. Override with LANE_CODEX_BIN.
codex_bin="${LANE_CODEX_BIN:-$root/build/runtime/tools/codex-cli/node_modules/.bin/codex}"
[ -x "$codex_bin" ] || codex_bin=codex
# Effort. Kind sets the default for non-Luna models: design/architecture/diagnosis/review/complex run high, everything
# else medium. Luna always runs on the Fast tier; the user delegated its effort to the director (2026-10-19, DECISIONS:
# "you can determine the luna effort level ... in what you think is best"): facts/mechanical orders run high (W679a-c facts
# were complete at high), implementation/integration/complex orders run xhigh (a wrong multi-file build costs a director fix
# plus a 30-min collect gate, more than xhigh's extra reasoning). LANE_EFFORT may pick low|medium|high|xhigh; max is refused.
case "${kind:-}" in design|architecture|diagnosis|review|complex) effort=high ;; *) effort=medium ;; esac
case "$model" in *luna*) case "${kind:-}" in facts|mechanical) effort=high ;; *) effort=xhigh ;; esac ;; esac
if [ -n "${LANE_EFFORT:-}" ]; then
  case "$LANE_EFFORT" in low|medium|high|xhigh) effort="$LANE_EFFORT" ;;
    *) echo "lane refused: LANE_EFFORT '$LANE_EFFORT' is not allowed (low|medium|high|xhigh)" >&2; exit 67 ;; esac
fi
# W595 (user 2026-10-15: "how do we allow the lanes to be able to spawn git and node that is approved ... elevate the sandbox
# permissions if necessary all should be allowed to work as intended"): the unelevated restricted-token sandbox refused every
# child process (spawnSync node/git/ffmpeg EPERM), so lanes could not run their own acceptance tests (W591/W592). The elevated
# sandbox (probe 2026-10-15) spawns node/git, still refuses writes outside the worktree and still blocks network when net=0.
# The elevated sandbox needs a one-time admin provisioning (`codex sandbox setup --elevated --current-user`, UAC prompt); without
# it every lane shell fails with Windows error 1223 (W592 close-out, 2026-10-15). The director writes the marker below only after a
# real `codex exec` probe spawns node/git elevated; until then lanes stay unelevated (cannot spawn, but run).
lane_sandbox=unelevated
[ -f "$root/.tmp/codex_elevated_sandbox_ready" ] && lane_sandbox=elevated
[ -n "${LANE_WINDOWS_SANDBOX:-}" ] && lane_sandbox="$LANE_WINDOWS_SANDBOX"
case "$lane_sandbox" in elevated|unelevated) ;; *) echo "lane refused: LANE_WINDOWS_SANDBOX must be elevated|unelevated" >&2; exit 67 ;; esac
echo "lane sandbox: $lane_sandbox" >&2
common=(-s workspace-write -c windows.sandbox="$lane_sandbox" -c notify=[] -c approval_policy="never" -c model_reasoning_effort="$effort"
  -c features.apps=false -c features.browser_use=false -c features.computer_use=false)
# W598: live web search on the Codex accounts when the lane has network; Agent.Space rejects the hosted tool (W480/W481).
codex_search=(-c web_search="disabled"); [ "$net" != "0" ] && codex_search=(-c web_search="live")
# Codex 0.156 sends the hosted web_search tool by default; Agent.Space rejects it ("Hosted tool web_search is not
# supported"), which failed every Sol/Astra lane at start (W480/W481, 2026-10-11). Lanes work offline anyway (net=0).

run_agent_space() {
  "$codex_bin" exec -C "$wt" \
    -c model_providers.agent-space.name="Agent.Space" \
    -c model_providers.agent-space.base_url="https://api.agent.space/v1" \
    -c model_providers.agent-space.wire_api="responses" \
    -c model_providers.agent-space.env_key="AGENT_SPACE_API_KEY" \
    -c model_provider="agent-space" -m "$model" "${common[@]}" -c web_search="disabled" "${extra[@]}" \
    -o "$report" - < "$dispatch" >> "$log" 2>&1
}
# Fast tier (user 2026-09-24): the ChatGPT-login model list offers service tier "priority" = Fast
# (gpt-6-luna: 1.5x speed). Luna lanes only — Sol (and every other model) runs on the standard tier
# (user: "gpt sol doesn't get fast … only luna gets fast"). LANE_SERVICE_TIER overrides either way.
case "${LANE_CODEX_MODEL:-$model}" in *luna*) default_tier=priority ;; *) default_tier= ;; esac
tier_value="${LANE_SERVICE_TIER-$default_tier}"
tier=(); [ -n "$tier_value" ] && tier=(-c service_tier="$tier_value")
run_codex_subscription() {
  # User 2026-10-04: Astra may run on Codex ONLY when Agent.Space is out of balance (set LANE_ASTRA_ON_CODEX=1).
  # User 2026-10-07: "you can also use sol 6.1 if astra is having issues on codex lanes" (LANE_CODEX_MODEL=gpt-6.1-sol).
  case "${LANE_CODEX_MODEL:-$model}" in *luna*|*sol*) ;; *astra*) [ "${LANE_ASTRA_ON_CODEX:-0}" = 1 ] || { echo "[lane] Astra on Codex needs LANE_ASTRA_ON_CODEX=1 (Agent.Space exhausted)" >> "$log"; return 64; } ;; *) echo "[lane] Codex subscription is Luna-only; refusing model ${LANE_CODEX_MODEL:-$model}" >> "$log"; return 64 ;; esac
  # Codex names Sol "gpt-6-sol" (Agent.Space: "gpt-6.1-sol"); user 2026-10-11: Sol runs on both Codex accounts.
  local codex_model="${LANE_CODEX_MODEL:-$model}"; case "$codex_model" in gpt-6.1-sol) codex_model=gpt-6-sol ;; esac
  "$codex_bin" exec -C "$wt" -m "$codex_model" "${common[@]}" "${codex_search[@]}" "${tier[@]}" "${extra[@]}" \
    -o "$report" - < "$dispatch" >> "$log" 2>&1
}
# Agent.Space failed before any work happened (no command ran) with a route-level error.
agent_space_unavailable() {
  ! grep -aqE '^exec$|succeeded in|apply patch' "$log" && \
    grep -aqE 'unexpected status (401|402|403|404|429)|Reconnecting\.\.\. 5/5|insufficient_quota|invalid_api_key|allowance is exhausted|usage limit|provider .* not found' "$log"
}

# Codex subscription quota exhausted (user 2026-09-25: "if my codex cli runs out of quota obviously
# route everything through agent space for all things sol Luna Astra").
codex_quota_exhausted() {
  # Only Codex CLI error lines count (2026-10-08: a lane that read lane.sh echoed this very pattern into its log and
  # falsely marked a healthy account exhausted).
  tail -n "+${codex_log_from:-1}" "$log" | grep -aqiE "^ERROR: .*(usage limit|hit your usage|rate limit reached|insufficient_quota|quota (exceeded|exhausted)|plan limit|401 Unauthorized|Incorrect API key)"
}
# Agent.Space transport drop (websocket closed / reconnect exhausted) is usually transient (2026-09-26).
agent_space_transient() {
  grep -aqE "Reconnecting... 5/5|stream disconnected before completion|websocket closed by server|unexpected status 50[234]|unexpected status 422 Unprocessable Entity: The request result could not be confirmed|The model request could not be completed" "$log"
}
# Codex exhaustion marker (usage limit until a stated date): skip the Codex route until then.
codex_marker="${LANE_CODEX_QUOTA_MARKER:-$root/.tmp/codex_quota_exhausted_until}"
codex_available() {
  [ -f "$codex_marker" ] || return 0
  local until_epoch; until_epoch="$(date -d "$(cat "$codex_marker")" +%s 2>/dev/null || echo 0)"
  [ "$(date +%s)" -ge "$until_epoch" ]
}
note_codex_exhausted() {
  local when
  when="$(tail -n "+${codex_log_from:-1}" "$log" | grep -aoE 'try again at [A-Z][a-z]+ [0-9]+(st|nd|rd|th)?, [0-9]{4} [0-9:]+ ?[AP]M' | tail -1 | sed -E 's/try again at //; s/([0-9]+)(st|nd|rd|th)/\1/')"
  if [ -z "$when" ]; then
    # 5-hour window resets are stated as a time only ("try again at 3:46 PM"): today, or tomorrow if already past.
    local clock; clock="$(tail -n "+${codex_log_from:-1}" "$log" | grep -aoE 'try again at [0-9]{1,2}:[0-9]{2} ?[AP]M' | tail -1 | sed -E 's/try again at //')"
    if [ -n "$clock" ]; then
      when="$(date -d "today $clock")"
      [ "$(date -d "$when" +%s)" -le "$(date +%s)" ] && when="$(date -d "tomorrow $clock")"
    fi
  fi
  # ISO 8601 with offset: parseable by both `date -d` here and Date.parse in lib/codex_accounts.mjs.
  if [ -n "$when" ]; then date -d "$when" -Iseconds > "$codex_marker"; else date -d "+6 hours" -Iseconds > "$codex_marker"; fi
}
# Multiple Codex subscription accounts (user 2026-10-01: rotate two accounts by usage availability).
# Each account is a CODEX_HOME directory holding its own `codex login`: the default home plus every
# directory listed one per line in .tmp/codex_homes (e.g. C:/Users/<you>/.codex-b). Each account
# keeps its own exhaustion marker, so an exhausted account is skipped until its stated reset time.
# Load sharing (user 2026-10-03): each lane starts at the next account in round-robin order (.tmp/codex_rr);
# the other accounts stay fallbacks. LANE_CODEX_ACCOUNT=<n> (0 = first listed home) pins the starting account.
# User 2026-10-18 (DECISIONS "Overnight 2026-10-18"): only Codex B and C carry quota, so lanes alternate over the listed homes and
# the default home is the last fallback.
codex_all_homes() {
  [ -f "$root/.tmp/codex_homes" ] && grep -vE '^\s*(#|$)' "$root/.tmp/codex_homes"
  echo "default"
}
codex_home_count="$(codex_all_homes | wc -l)"
if [ -n "${LANE_CODEX_ACCOUNT:-}" ]; then codex_rr_start=$(( LANE_CODEX_ACCOUNT % codex_home_count ))
else
  codex_rr="$(cat "$root/.tmp/codex_rr" 2>/dev/null || echo 0)"; case "$codex_rr" in ''|*[!0-9]*) codex_rr=0 ;; esac
  echo $(( codex_rr + 1 )) > "$root/.tmp/codex_rr"; codex_rr_start=$(( codex_rr % codex_home_count ))
fi
codex_homes() {
  codex_all_homes | tail -n +$(( codex_rr_start + 1 ))
  codex_all_homes | head -n "$codex_rr_start"
}
account_marker() {  # sets codex_marker and CODEX_HOME for one account
  local home="$1" tag; tag="$(printf '%s' "$home" | tr -c 'A-Za-z0-9' '_')"
  if [ "$home" = "default" ]; then codex_marker="$base_codex_marker"; unset CODEX_HOME; else codex_marker="${base_codex_marker}.${tag}"; export CODEX_HOME="$home"; fi
  sync_sandbox_secrets "$home"
}
# W599 (user 2026-10-15: "i keep getting codex windows sandbox .exe windows to approve they should all be appproved once"):
# every Codex home shares the SAME Windows sandbox users (CodexSandboxOffline/Online) but stores its own copy of their
# passwords (.sandbox-secrets/sandbox_users.json + .sandbox/setup_marker.json). Provisioning from one home resets the
# passwords, so the other homes saw "sandbox users missing or incompatible", re-provisioned and raised a UAC prompt in turn.
# Before each run the target home gets the newest copy (atomic replace; files only, never links).
sync_sandbox_secrets() {
  local target="$1" newest="" newest_m=0 h dir m
  [ "$target" = "default" ] && target="$HOME/.codex"
  while IFS= read -r h; do
    [ "$h" = "default" ] && h="$HOME/.codex"
    [ -f "$h/.sandbox-secrets/sandbox_users.json" ] && [ ! -L "$h/.sandbox-secrets/sandbox_users.json" ] || continue
    m="$(stat -c %Y "$h/.sandbox-secrets/sandbox_users.json" 2>/dev/null || echo 0)"
    [ "$m" -gt "$newest_m" ] && { newest="$h"; newest_m="$m"; }
  done < <(codex_all_homes)
  [ -n "$newest" ] && [ "$newest" != "$target" ] || return 0
  cmp -s "$newest/.sandbox-secrets/sandbox_users.json" "$target/.sandbox-secrets/sandbox_users.json" 2>/dev/null && return 0
  for rel in .sandbox-secrets/sandbox_users.json .sandbox/setup_marker.json; do
    [ -f "$newest/$rel" ] || continue; dir="$target/$(dirname "$rel")"; mkdir -p "$dir"
    cp -p "$newest/$rel" "$dir/.sync.$$" && mv -f "$dir/.sync.$$" "$target/$rel"
  done
  echo "[lane] sandbox secrets synced $newest -> $target" >> "$log"
}
base_codex_marker="$codex_marker"
# True when at least one listed Codex account is not marked exhausted.
any_codex_available() {
  local home ok=1
  while IFS= read -r home; do account_marker "$home"; if codex_available; then ok=0; break; fi; done < <(codex_homes)
  codex_marker="$base_codex_marker"; unset CODEX_HOME
  return $ok
}
# Try each available account in order; returns the last Codex exit status (1 when none was available).
run_codex_accounts() {
  local rc=1 home
  while IFS= read -r home; do
    account_marker "$home"
    if codex_available; then
      echo "[lane] Codex account: $home" >> "$log"
      codex_log_from=$(( $(wc -l < "$log") + 1 ))  # judge exhaustion on this account's output only
      run_codex_subscription; rc=$?
      if [ $rc -ne 0 ] && codex_quota_exhausted; then note_codex_exhausted; echo "[lane] Codex account $home exhausted until $(cat "$codex_marker")" >> "$log"; continue; fi
      # 2026-10-11: account B rejected gpt-6-sol ("model is not supported ... ChatGPT account"); try the next account.
      if [ $rc -ne 0 ] && tail -n +"$codex_log_from" "$log" | grep -q "model is not supported"; then echo "[lane] Codex account $home does not offer this model; trying the next account" >> "$log"; continue; fi
      break
    else
      echo "[lane] Codex account $home marked exhausted until $(cat "$codex_marker")" >> "$log"
    fi
  done < <(codex_homes)
  codex_marker="$base_codex_marker"; codex_log_from=1; unset CODEX_HOME
  return $rc
}
# Earliest epoch at which any listed Codex account's exhaustion marker expires (empty when none is marked).
earliest_codex_reset() {
  local home best="" epoch
  while IFS= read -r home; do
    account_marker "$home"
    [ -f "$codex_marker" ] || continue
    epoch="$(date -d "$(cat "$codex_marker")" +%s 2>/dev/null)" || continue
    { [ -z "$best" ] || [ "$epoch" -lt "$best" ]; } && best="$epoch"
  done < <(codex_homes)
  codex_marker="$base_codex_marker"; unset CODEX_HOME
  printf '%s' "$best"
}
run_codex_or_agent_space() {
  local rc waits=0 reset now
  run_codex_accounts; rc=$?
  # 2026-10-26: Agent.Space returns 403 (no active plan), so the old fallback killed W755a and W760 mid-order. Agent.Space is
  # used only when LANE_AGENT_SPACE=1; otherwise a quota stop waits for the earliest account reset (bounded) and resumes on Codex
  # in the same worktree, keeping the lane's uncommitted work.
  while [ $rc -ne 0 ] && ! any_codex_available; do
    if [ "${LANE_AGENT_SPACE:-0}" = 1 ] && [ -n "${AGENT_SPACE_API_KEY:-}" ]; then
      echo "[lane] Codex subscription quota exhausted; continuing on Agent.Space (LANE_AGENT_SPACE=1)" >> "$log"
      route=agent-space; run_agent_space; return $?
    fi
    reset="$(earliest_codex_reset)"; now="$(date +%s)"
    if [ -z "$reset" ] || [ $(( reset - now )) -gt $(( ${LANE_QUOTA_WAIT_MAX_HOURS:-6} * 3600 )) ] || [ "$waits" -ge "${LANE_QUOTA_WAITS:-3}" ]; then
      echo "[lane] Codex quota exhausted; no account resets within ${LANE_QUOTA_WAIT_MAX_HOURS:-6} h (waits=$waits); stopping" >> "$log"
      break
    fi
    waits=$((waits + 1))
    echo "[lane] Codex quota exhausted; waiting until $(date -d "@$((reset + 60))" '+%Y-%m-%d %H:%M') to resume on Codex (wait $waits)" >> "$log"
    sleep $(( reset - now + 60 ))
    run_codex_accounts; rc=$?
  done
  return $rc
}

: > "$log"
# Free route: the same Codex CLI, sandbox and dispatch, pointed at an OpenAI Responses-compatible free endpoint.
run_free_route() {
  local prefix="${model%%:*}" id="${model#*:}" base envk value lease_pid=""
  case "$prefix" in
    orca) base="https://api.orcarouter.ai/v1"; envk=ORCAROUTER_API_KEY ;;
    omniroute) base="http://localhost:20128/v1"; envk=OMNIROUTE_KEY
      # OmniRoute runs on demand; start it and keep its idle lease fresh while the lane works (idle stop is 30 min).
      # Judge readiness over HTTP: node can abort on exit after spawning the daemon (libuv UV_HANDLE_CLOSING assertion on Windows).
      ( cd "$root" && node -e 'import("./build/tools/lib/omniroute_lifecycle.mjs").then(async m=>{await m.ensureOmniRoute({root:process.cwd()});m.touchOmniRouteLease(process.cwd())})' ) >/dev/null 2>&1
      [ "$(curl -s -m 10 -o /dev/null -w '%{http_code}' http://localhost:20128/)" != "000" ] || { echo "[lane] OmniRoute did not start" >> "$log"; return 1; }
      ( while sleep 300; do ( cd "$root" && node -e 'import("./build/tools/lib/omniroute_lifecycle.mjs").then(m=>m.touchOmniRouteLease(process.cwd()))' ) >/dev/null 2>&1; done ) &
      lease_pid=$! ;;
    *) echo "[lane] unknown free route $prefix" >> "$log"; return 64 ;;
  esac
  value="$(grep -E "^${envk}=" "$root/.env" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '\r' | sed -E 's/^["'"'"']|["'"'"']$//g')"
  [ -n "$value" ] || { echo "[lane] $envk missing in .env" >> "$log"; [ -n "$lease_pid" ] && kill "$lease_pid" 2>/dev/null; return 1; }
  export "$envk=$value"
  echo "[lane] free route $prefix model=$id" >> "$log"
  "$codex_bin" exec -C "$wt" \
    -c model_providers.free.name="free-$prefix" -c model_providers.free.base_url="$base" \
    -c model_providers.free.wire_api="responses" -c model_providers.free.env_key="$envk" \
    -c model_providers.free.request_max_retries="${LANE_FREE_RETRIES:-12}" -c model_providers.free.stream_max_retries="${LANE_FREE_RETRIES:-12}" \
    -c model_provider="free" -m "$id" "${common[@]}" -c web_search="disabled" "${extra[@]}" \
    -o "$report" - < "$dispatch" >> "$log" 2>&1
  local rc=$?
  [ -n "$lease_pid" ] && kill "$lease_pid" 2>/dev/null
  return $rc
}
# Antigravity CLI route (user 2026-10-16: "use my gemini pro account through cli ... setting the model you use to high giving it strict
# instructions so it can't deviate from the task at hand ... check if it can before incorporating it"; Gemini CLI sign-in for Google
# AI Pro was retired 2026-06-18, so the CLI is `agy`). Headless `agy -p` in the order worktree on the user's Google sign-in (cached
# by an interactive `agy` login). build/config/agy_lane_permissions.json is the single source of the model, effort and the command
# allow/deny policy; it is written into ~/.gemini/antigravity-cli/settings.json before every run (agy reads permissions only from
# there) and the run fails closed if that write does not hold. Same Kind + qualification gate as the free routes above.
run_agy_route() {
  local id="${model#*:}" agy policy prompt out rc
  agy="$(command -v agy || true)"; [ -n "$agy" ] || agy="${LOCALAPPDATA:-$HOME/AppData/Local}/agy/bin/agy.exe"
  [ -x "$agy" ] || command -v "$agy" >/dev/null 2>&1 || { echo "[lane] agy is not installed (PowerShell: irm https://antigravity.google/cli/install.ps1 | iex)" >> "$log"; return 1; }
  policy="$root/build/config/agy_lane_permissions.json"
  node -e 'const fs=require("fs"),path=require("path"),os=require("os");const pol=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const f=path.join(os.homedir(),".gemini","antigravity-cli","settings.json");const s=fs.existsSync(f)?JSON.parse(fs.readFileSync(f,"utf8")):{};s.permissions=pol.permissions;fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,JSON.stringify(s,null,2)+"\n");const back=JSON.parse(fs.readFileSync(f,"utf8"));if(JSON.stringify(back.permissions)!==JSON.stringify(pol.permissions))process.exit(3);if(!(pol.models||[]).includes(process.argv[2]))process.exit(4)' "$policy" "$id" \
    || { echo "[lane] agy permission policy not applied, or model $id is not a policy model (build/config/agy_lane_permissions.json models)" >> "$log"; return 1; }
  prompt="$wt/plan/orders/${order_id:-custom}/LANE_PROMPT.md"; mkdir -p "$(dirname "$prompt")"
  {
    printf 'STRICT WORKER RULES (Antigravity lane). You implement the frozen order below and nothing else:\n'
    printf -- '- Work only inside %s. Change only the files the order names (Files:/ownership); never touch any other path.\n' "$wt"
    printf -- '- Make no design decisions; if the order is ambiguous or a needed change is outside its files, stop and say so in the report.\n'
    printf -- '- No network, no package installs, no git writes (commit/push/stash/checkout/reset), no deleting files you did not create.\n'
    printf -- '- Never start background tasks, background commands or subagents. Run every command in the foreground and wait for it to exit.\n'
    printf -- '- Edit the code first; run the Acceptance commands only after the edits are complete.\n'
    printf -- '- Run every Acceptance command and paste the real results. Never claim a test passed without running it.\n'
    printf -- '- Your final answer is the report: what changed per file, every Acceptance result, what is left.\n\n'
    cat "$dispatch"
  } > "$prompt"
  out="$(mktemp "${TMPDIR:-/tmp}/lane-agy.XXXXXX.json")"
  # Effort is per model: agy rejects --effort for models without the setting (claude-opus-4-6-thinking); null = flag omitted.
  local effort effort_args=()
  effort="$(node -p 'String(require(process.argv[1]).effort?.[process.argv[2]] ?? "")' "$policy" "$id")"
  [ -n "$effort" ] && [ "$effort" != null ] && effort_args=(--effort "$effort")
  echo "[lane] agy route model=$id effort=${effort:-none}" >> "$log"
  ( cd "$wt" && env -u GEMINI_API_KEY -u GOOGLE_API_KEY "$agy" \
      -p "Read the file plan/orders/${order_id:-custom}/LANE_PROMPT.md in this workspace and carry out that order exactly under its STRICT WORKER RULES. Your final answer is the report." \
      --model "$id" "${effort_args[@]}" --output-format json \
      --print-timeout "$(node -p 'require(process.argv[1]).printTimeout' "$policy")" ) > "$out" 2>> "$log"
  rc=$?
  node -e 'const fs=require("fs");const [o,r]=process.argv.slice(1);let j={};try{j=JSON.parse(fs.readFileSync(o,"utf8"))}catch{};fs.writeFileSync(r,String(j.response||"(agy returned no response; status "+(j.status||"none")+")")+"\n");console.log("[lane] agy status="+(j.status||"none")+" usage="+JSON.stringify(j.usage||{}));process.exit(j.status==="SUCCESS"&&j.response?0:5)' "$out" "$report" >> "$log" 2>&1 || { [ "$rc" -eq 0 ] && rc=5; }
  rm -f "$out" "$prompt"
  return $rc
}
case "$model" in agy:*)
  route=agy; run_agy_route; status=$?
  echo "[lane] route=$route model=$model exit=$status" >> "$log"
  exit $status ;;
esac
case "$model" in orca:*|omniroute:*)
  route=free; run_free_route; status=$?
  echo "[lane] route=$route model=$model net=$net exit=$status" >> "$log"
  exit $status ;;
esac
if [ "${LANE_ROUTE:-}" = "codex-subscription" ]; then
  route=codex-subscription; run_codex_or_agent_space; status=$?
  echo "[lane] route=$route model=$model tier=${tier_value:-standard} net=$net exit=$status" >> "$log"
  exit $status
fi
# Luna lanes default to the Codex subscription; Agent.Space carries other tiers and is the configured
# quota fallback for Luna.
# Sol joins Luna on the Codex subscription by default (user 2026-10-11; Agent.Space quota is scarce).
# 2026-10-26: with every Codex account exhausted, Luna/Sol still take the Codex route (it waits for the reset); Agent.Space is
# only an explicit opt-in (LANE_AGENT_SPACE=1) because it returns 403 without an active plan.
if [ -z "${LANE_ROUTE:-}" ] && case "$model" in *luna*|*sol*) true ;; *) false ;; esac && { any_codex_available || [ "${LANE_AGENT_SPACE:-0}" != 1 ]; }; then
  route=codex-subscription; run_codex_or_agent_space; status=$?
  echo "[lane] route=$route model=$model tier=${tier_value:-standard} net=$net exit=$status" >> "$log"
  exit $status
fi
route=agent-space
if [ -n "${AGENT_SPACE_API_KEY:-}" ]; then
  run_agent_space; status=$?
  if [ $status -ne 0 ] && agent_space_transient && ! grep -aqE "^exec$|succeeded in|apply patch" "$log"; then
    echo "[lane] agent-space transport dropped before any work; retrying Agent.Space in 90s" >> "$log"
    sleep 90; run_agent_space; status=$?
  fi
  if [ $status -ne 0 ] && agent_space_transient && grep -aqE "^exec$|succeeded in|apply patch" "$log"; then
    # Mid-run transport loss (504 / reconnect exhaustion) after work began: orders tolerate partial tree
    # state, so one fresh session of the same order continues from what is already on disk.
    echo "[lane] agent-space dropped mid-run; one fresh Agent.Space session continues the order in 120s" >> "$log"
    sleep 120; run_agent_space; status=$?
  fi
  if [ $status -ne 0 ] && agent_space_unavailable && case "$model" in *luna*) any_codex_available ;; *) false ;; esac; then
    echo "[lane] agent-space unavailable before any work; falling back to the Codex subscription" >> "$log"
    route=codex-subscription; run_codex_accounts; status=$?
  elif [ $status -ne 0 ] && grep -aq '"code":"invalid_request"' "$log"; then
    # Agent.Space rejects some long sessions mid-run (2026-09-25, W71). Orders tolerate partial tree
    # state, so a fresh run continues from what is already on disk: Codex when available, else a fresh
    # Agent.Space session (Codex usage limit, 2026-09-26).
    if case "$model" in *luna*) any_codex_available ;; *) false ;; esac; then
      echo "[lane] agent-space rejected the session mid-run (invalid_request); continuing on the Codex subscription" >> "$log"
      route=codex-subscription; run_codex_accounts; status=$?
    fi
    if [ $status -ne 0 ]; then
      echo "[lane] continuing the order in a fresh Agent.Space session" >> "$log"
      route=agent-space; run_agent_space; status=$?
    fi
  fi
else
  case "$model" in
    *luna*)
      echo "[lane] AGENT_SPACE_API_KEY not set; using the Codex subscription for Luna" >> "$log"
      route=codex-subscription; run_codex_or_agent_space; status=$?
      ;;
    *)
      echo "[lane] AGENT_SPACE_API_KEY not set; no authorized route is available for model $model" >> "$log"
      route=agent-space; status=64
      ;;
  esac
fi
echo "[lane] route=$route model=$model tier=${tier_value:-standard} net=$net exit=$status" >> "$log"
exit $status
