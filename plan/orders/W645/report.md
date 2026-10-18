# W645 implementation report

Requested/returned model: gpt-6-luna. Effort: unavailable. Protocol: exact W645 order, design steps one through four. Authority mode: Opus-director work order. Request/response identifiers and token usage: unavailable in this execution host. Completion: implemented; no ship was run, and no commit was made.

## Acceptance

| Command | Result |
| --- | --- |
| `node plan/tools/test_ship_profile_binding_check.mjs` | PASS — `test_ship_profile_binding_check: PASS` |
| `node plan/tools/test_collect_lane.mjs` | PASS — `PASS plan/tools/test_collect_lane.mjs` |
| `node plan/tools/test_ship_phase_reuse.mjs` | PASS — 5 tests passed |
| `node plan/tools/test_ship_release.mjs` | PASS — 7 tests passed |
| `node plan/tools/test_ship_validate_once.mjs` | PASS — 3 tests passed |
| `node plan/tools/test_stale_state.mjs` | PASS — registry, cleanup, retention, inventory, and candidate probe passed |
| `node plan/tools/test_rotate_autopilot_logs.mjs` | PASS |
| `node plan/tools/test_lane_build_one_shot.mjs` | FAIL — 11 fixture cases failed before exercising lane behavior because `mkdir` was denied for `/c/Users/munya`; the fixture’s Bash path resolves outside this worktree in this restricted runner. One independent source assertion passed. |
| `node plan/tools/test_bootstrap_qualification_lineage.mjs` | PASS — 8 tests passed |
| `node plan/tools/test_collect_lane.mjs` (collect consumer) | PASS — recorded above |
| `node build/tools/test_autopilot_drain.mjs` | PASS |
| `node build/tools/test_pending_adoption.mjs` | PASS — 9 tests passed |
| `node build/tools/test_resume_anytime.mjs` | PASS |
| `node build/tools/test_workspace_hygiene.mjs` | PASS |
| `node build/tools/test_ship_wallclock_review.mjs` | PASS |
| `node build/tools/test_rule_registry.mjs` | PASS — 298 rules and 15 hard-rule declarations |
| `bash -n plan/tools/ship_release.sh plan/tools/collect_lane.sh` | PASS |
| `git diff --check` | PASS |

The profile-binding test and both shell syntax checks were rerun after the final guard parsing change; they passed.

## Changed files

- `plan/tools/ship_release.sh`
- `plan/tools/collect_lane.sh`
- `plan/tools/test_collect_lane.mjs`
- `plan/tools/test_ship_profile_binding_check.mjs` (new)
- `build/config/rule_registry.json`

## `git diff --stat`

```text
 build/config/rule_registry.json  | 10 ++++++++++
 plan/tools/collect_lane.sh       | 32 ++++++++++++++++++++++++++++++++
 plan/tools/ship_release.sh       | 24 ++++++++++++++++++++++++
 plan/tools/test_collect_lane.mjs |  2 ++
 4 files changed, 68 insertions(+)
```

The stat above follows `git diff --stat`; the new test file is untracked and therefore is not included in that command’s output. No files outside the W645 implementation list and this required report were changed.

## Evidence hashes

SHA-256 of the final changed implementation files:

- `plan/tools/ship_release.sh`: `E0CCA6511EE769621E317C27D6D6616787EFCC0A8D1F03C666C3583AAB3588F0`
- `plan/tools/collect_lane.sh`: `A8D64AE795B8C55BBB46E8521AFBEEF4EF7F63CA0A7631728849EACF35276FF0`
- `plan/tools/test_collect_lane.mjs`: `97851629534A57F5FA6018913303345A3B7EDEDE154CEB0C899BB38EA233E727`
- `plan/tools/test_ship_profile_binding_check.mjs`: `4ED3D0830522D9C2EA6AC6F8ADE674629BA5B7F9920999791387B50C1FA3DA9C`
- `build/config/rule_registry.json`: `D85D329A5671539AC0CC9A3FAE945A29AB9A8DCC58B1961318370343A21E1FC5`

Next permitted action: director review and collection under W645.
