# W650 implementation report

Implemented design steps one through three. Merge mode now creates and tests a detached `.worktrees/collect-<ID>` integration worktree, advances main only after the gate passes, retains main commits made during the gate, and leaves the integration worktree for the director if the final main merge conflicts. Gate failure and integration merge conflict retire the fixture integration worktree without creating a revert commit. The retire helper accepts `collect-W[0-9A-Z]+`, the collect fixtures cover the requested cases, and the rule registry now describes isolated integration.

No real collect or retire was run against this repository. The collect test used disposable fixture repositories under this checkout's ignored `.tmp`.

## Acceptance

- `node plan/tools/test_collect_lane.mjs` - PASS (exit 0).
- `node plan/tools/test_stale_state.mjs` - PASS: every registry rule, safe cleanup, evidence retention, report-only inventory, candidate probe.
- `node plan/tools/test_lane_worktree_links.mjs` - PASS (exit 0).
- `node build/tools/test_rule_registry.mjs` - PASS: 300 rules; 15 AGENTS HARD RULE declarations; all config files tiered.
- `bash -n plan/tools/collect_lane.sh plan/tools/retire_worktrees.sh` - PASS (exit 0).

## `git diff --stat`

```text
 build/config/rule_registry.json  |  2 +-
 plan/tools/collect_lane.sh       | 88 ++++++++++++++++++++++++++--------------
 plan/tools/retire_worktrees.sh   |  5 ++-
 plan/tools/test_collect_lane.mjs | 35 ++++++++++------
 4 files changed, 84 insertions(+), 46 deletions(-)
```
