# W784 report

## Outcome

Removed the Agent.Space provider path from `lane.sh`, including its retry, unavailable, and quota fallback handling. Luna and Sol now use the Codex subscription path; the existing bounded Codex quota wait remains. Unsupported Codex models fail with exit code 64 before account or quota checks. Astra still requires `LANE_ASTRA_ON_CODEX=1`.

Removed the provider-only `ask_astra.mjs` and `lane_resume.sh` tools. `lane_cycle.sh` and `spec_amend.sh` stop with a clear refusal when the independent review tool is unavailable; neither silently skips review.

## Changed paths

- Modified: `plan/tools/lane.sh`
- Modified: `plan/tools/lane_build.sh`
- Modified: `plan/tools/lane_cycle.sh`
- Modified: `plan/tools/diagnose_fix.sh`
- Modified: `plan/tools/luna_from_spec.sh`
- Modified: `plan/tools/spec_amend.sh`
- Modified: `plan/tools/requirements_check.mjs`
- Modified: `plan/tools/test_lane_build_one_shot.mjs`
- Modified: `plan/tools/test_lane_worktree_links.mjs`
- Deleted: `plan/tools/ask_astra.mjs`
- Deleted: `plan/tools/lane_resume.sh`

## Validation

- `bash -n` on every remaining changed `.sh`: PASS.
- `node --check` on every remaining changed `.mjs`: PASS.
- `node plan/tools/test_lane_worktree_links.mjs`: PASS. It verifies the Codex route and typed unsupported-model refusal; a dry invocation of the model gate returned 64 for `gpt-6-unsupported`.
- `node --test --test-name-pattern="build flow invokes|lane build exposes" plan/tools/test_lane_build_one_shot.mjs`: PASS, two selected source assertions.
- `node plan/tools/test_lane_build_one_shot.mjs`: FAIL in this environment (2 passed, 9 failed). All nine fixture scenarios stop before lane dispatch when Git Bash reports `mkdir: cannot create directory '/c/Users/munya': Permission denied`. The alternate installed Git Bash path produced the same failure.
- `git diff --check`: PASS.

## Requested grep

Command: `git grep -n -i -e agent-space -e agentspace -e agent_space -e "agent.space" -- plan/tools`

Remaining output, all in files outside this order's file list:

```text
plan/tools/pending_lanes.sh:2:# Relaunch queued lane continuations when worker capacity returns (Agent.Space allowance reset or the
plan/tools/wave_run.sh:3:# Agent.Space, max 6 at once. A wave starts only when the previous wave fully merged; on any BLOCKED order the runner
plan/tools/wave_run.sh:18:    route=codex  # Luna on Codex A/B (lane.sh round-robin); Agent.Space only for Astra (user 2026-10-03)
```

## Evidence and execution metadata

- Requested model/effort: `gpt-6-luna` / `xhigh`.
- Returned model/effort: unavailable from this host context; provider request/response IDs and exact token usage are unavailable.
- Protocol: W784 isolated worktree; implementation and checks ran locally, with no provider call from this session.
- Authority: W784 order and its cited standing user authorization; no control-packet entry was required by the order.
- Tracked diff SHA-256 (before this report): `069e5faefde663795b821627cab828b2b1e1b6f5b818fe7a42300fdf38c7d817`.
- Next permitted action: director review of W784 and the sandbox-blocked test result; a separate order is needed to update the two remaining out-of-scope tools or restore an independent review route.

## Blockers

The full one-shot acceptance test could not complete because Git Bash fixture writes are denied by this host's filesystem sandbox. The three remaining grep output lines are in two files outside the authorized file list.