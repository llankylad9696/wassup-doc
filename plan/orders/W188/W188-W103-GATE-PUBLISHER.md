# Work order W188-W103-GATE-PUBLISHER — a supported way to pass the W103 pool-first gate so Video 2 runs sourcing-first

Worker: gpt-6-luna. Work ONLY in `.worktrees/W188` (fresh at current HEAD incl. W185). ORDER = W188. No provider calls. Never write the live channel.

## Evidence (plan/orders/W185/W185.report.md)
The selector reads build/config/media_flow.json. It needs selectable=true, W103 status=passed with a 64-hex evidence SHA, the exact six required checks, and canonical S10/S16 status=passed with its own evidence SHA. No W103 evidence publisher or selector-status writer exists, so pool-first can never become selectable. Acceptance for W103: `node --test engine/tests/metadata_library_rights.test.mjs`, the unchanged S10/S16 identity proof, and the W185 offline S09-S18 fixture (`engine/tests/pool_first_w103_offline.test.mjs`).

## Task
1. Build `build/tools/publish_media_flow_gate.mjs`, the supported publisher. It runs the declared acceptance commands in a clean process, verifies each of the six required checks from test output or artifacts (never by assertion alone), hashes the evidence bundle (test outputs, engine tree hash, fixture proof hash), and only when everything passes writes media_flow.json W103 and S10/S16 status=passed with their evidence SHAs and selectable=true. On any failure it writes nothing. The write is atomic and recorded through the existing authority/evidence pattern, and it names the standing user authorization.
2. Make the selector re-verify at use time that the evidence SHAs still match a fresh engine tree (or a declared compatible range), so a later engine change that breaks pool-first fails closed until the gate is republished. The ship pipeline (plan/tools/ship_release.sh) runs the publisher after preship, so every release republishes automatically.
3. Tests: publisher refuses on any failing check; passes on green; selector fails closed on a stale SHA; EP001 stays legacy; EP002 resolves pool-first after publication.
4. Run the publisher in your worktree and report the resulting media_flow.json state (do not commit).

## Authorization and rules
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". User 2026-09-30 (verbatim excerpt): "I trust with video 2 with sourcing first we will get better results than this video 1". Protected edits authorized; this order authorizes publishing the W103 gate ONLY through the new publisher after its checks pass. Never hand-edit gate records. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Never write tests that only pass while changes are uncommitted. Acceptance: focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint`, defect ledger row. End with exactly `W188-READY-TO-SHIP: yes` or `W188-READY-TO-SHIP: no`.
