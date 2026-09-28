Implemented W146 in `.worktrees/W146`: the sweeper removes dead-PID JSON temps and safe Python caches, and archives root junk and unreferenced `.codex` evidence. Reparse points are not followed. Preship now lists and blocks visible untracked files. HEAD identity lives in the ignored runtime sidecar; lane preparation, release setup, and the repair dispatcher read or copy it.

Tests passed: workspace hygiene, stale state, architecture regressions, failure policy, hardening harness, media retention, and automatic repair; shell and Node syntax checks passed.

No commit or production action. HEAD is unchanged. The pre-existing control-packet modification was left untouched.