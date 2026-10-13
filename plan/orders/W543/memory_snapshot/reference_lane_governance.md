---
name: lane-governance
description: "What gpt-6-luna lanes check before working (control packet identity, work-order registration, authority amendments) and how to dispatch so they don't hold"
metadata:
  node_type: memory
  type: reference
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-24T17:16:28.593Z
---

gpt-6-luna lanes (2026-09-24) enforce AGENTS.md strictly and HOLD (no edits) unless all of these are true:
- `.codex/control-packet.json` `current_revision_sha` == live HEAD. A committed packet can never name its own commit, so the identity is kept in the WORKING TREE by the post-commit hook (`plan/tools/install_hooks.sh` → `plan/tools/packet_sync.mjs`). Re-run install_hooks.sh if .git/hooks is ever reset.
- The order id is registered in the packet `work_orders` (id, status active, exact_head, order_file, report_file, authority_record if any).
- Any network/provider egress is covered by an authority record: the 2026-09-23 fallback record prohibits provider egress; `.codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260924_da95b75.json` (user statement, verbatim) grants read-only egress for W33-ARCH/W32-R1 and the fixture run for W32-R1. New egress needs a NEW user statement — the auto-mode classifier blocks Claude writing authorization in the user's name (quote the user only when they just said it).
- Runs that move the episode cursor/journal (fixture S01→S30) go in an isolated worktree (`.worktrees/<ORDER>`, excluded via .git/info/exclude) with node_modules / build/runtime/tools / venv-cv junctioned and `.env` hard-linked; the lane may refresh only its worktree's packet identity.
- `git reset` does NOT fire the post-commit hook: run `node plan/tools/packet_sync.mjs` after any reset (2026-09-24 a reset left the packet naming a vanished commit and W37 held).
- EVERY order's Authorization must say "HEAD may advance while you work" (bound to its work_orders entry, not a commit) — W49 held without it. Gated tools (stage_runner) refuse while protected-gate drift awaits re-pin: research lanes must use their own tooling, never bypass the gate.
- Dequeue finished lanes from `plan/tools/pending_lanes.txt` immediately (lane.sh exit codes are often 2 even on success, so the hourly task would relaunch them).

See [[agent-space-fallback]], [[luna-workers-opus-director]].

- 2026-09-25 lesson: lanes that ran in parallel on shared engine files each pass their own tests but break together (W53+W56+W58 -> 8 failures). After integrating concurrent lanes, run the full --critical/--all on a clean channel copy BEFORE the evidence/re-pin step, and order a single integration lane (W60 pattern) with the log when it fails.
- 2026-09-25: long lanes can die mid-run on Agent.Space "invalid_request" (context too large). Do not resume the same session; launch a fresh <ID>-FINISH order that completes from the tree state (W71-FINISH pattern). Keep lane scopes tight to avoid it.
- 2026-09-25 release-train lessons: build/gate_manifest.json is channel-owned (never runtime); after channel:sync --release, reset drifted engine-owned files (provider specs) to the release and check computeEngineTreeHash equals the release before --adopt-release; never use `git commit -- <paths>` to commit `git rm --cached` removals (it re-adds working-tree files).
- 2026-09-25: run engine:release AND channel_sync from the clean .worktrees/ENG-rel checkout (committed code only; `node build/tools/channel_sync.mjs --channel <slug> --engine-root <main repo> --release <tag>`), never from the main tree while lanes have uncommitted edits (W77 WIP once broke a sync).
- 2026-09-26: packet next_action is now generic ("every work_orders entry with status dispatched* is active") so new orders do not hold; still register every order in work_orders with status dispatched.
- 2026-09-26: real channel jobs have jobId != directory name (titanic-works-v1 / titanic-works-v1-hoover-dam); every lane order touching jobs must resolve by manifest jobId. Two lanes (W82, W86) assumed otherwise.

- 2026-10-02: lane worktrees are created from HEAD, so any plan or context file an order tells the lane to read must be committed (or copied into the worktree) BEFORE dispatch. W267 stopped because the uncommitted plan/READINESS_20261002.md was missing.

- 2026-10-02: lanes run Codex with `windows.sandbox="unelevated"` and `notify=[]` (lane.sh). The elevated sandbox refreshed its setup for every new worktree, and the user got repeated "allow" prompts.

2026-10-02: lane.sh now enforces worktree isolation (commits 8874caf, e55d400). The order path plan/orders/<ID>/... sets .worktrees/<ID>, which is created from HEAD if missing. Codex runs with `-C` set to that worktree. The main checkout is refused (rc 68). Before this, orders without a "Work ONLY in .worktrees/<id>" line had 9 lanes editing main at once; their edits are saved as stash "lane-collision-20261002-210754" and in .tmp/lane_collision_20261002-210754. Helper: plan/tools/luna_from_spec.sh <ID> <codex|agent-space> runs a Luna lane bound to WNNN-DESIGN.astra.md. Bash tool mangles backslashes in commands: edit regex lines with the Edit tool or avoid escapes.
