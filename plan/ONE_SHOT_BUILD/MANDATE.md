# One-shot build mandate (user, 2026-10-07) — governs all work until EP001 is delivered

Source: user directive pasted 2026-10-07 ~20:00 SAST ("I want this build done now all at once not step by step
finding new issues every incremental step. A full fix one shot"). Condensed by the director; the user's terms win.

## Workflow (no stage may be skipped)
COMPLETE INSPECTION -> COMPLETE GAP MAP -> COMPLETE REPAIR DESIGN -> FROZEN LUNA ORDERS -> PARALLEL IMPLEMENTATION
-> COMPLETE VALIDATION (static, targeted, integration, full offline P00-P13, live) -> EP001 RUN.
Never: fix one failure -> run -> find the next. A blocker in one stage never stops inspection of downstream stages.

## Roles
- Architects (Opus 5.5, Sol, Astra — equal): inspect, reconcile evidence, decide target architecture and contracts,
  freeze exact Luna orders, review Luna output. They do not do bulk implementation.
- Luna (up to 6 parallel lanes): implement frozen orders only. A file not in the write set is never touched.
  Contradictions are reported, never redesigned locally. Two packages never share a file (combine or sequence).

## Rules
- Each subsystem is assessed retain / correct / simplify / replace / rebuild. Replace when patching is riskier.
  Replacement keeps all required behaviour and every valid S-system lesson (port knowledge, not necessarily code).
- Every stage gets an explicit contract: inputs+schema+provenance, validation, outputs+schema, state transitions,
  persisted evidence, handoff, success and refusal conditions.
- Classify every blocker: code defect / architecture defect / contract mismatch / fixture-test defect /
  environment defect / missing genuine evidence / missing authorization / unavailable external dependency.
  Only defects change code. Missing evidence -> run the evidence-producing process. Missing authorization ->
  one exact bounded request. Never weaken a gate, mock evidence, or call synthetic success production proof.
- Live validation is planned during design (operation, expected result, variance, prerequisites, spend=zero,
  state mutations, authorization, evidence kept). User authorized director-run zero-cost live calls for validation.
- Hard limits stay: zero paid spend; no .env edits unasked; no secrets printed; no provider removal; narration
  numbers as words; every HyperFrames render --gpu; no local media library; never `git checkout` in main.

## Readiness standard
READY only when, for every stage P00-P13, the matrix shows PASS for: input contract, output contract, unit/contract
tests, integration handoff, offline end-to-end, live validation where required, evidence/provenance, production
readiness. Ask: "If EP001 started now, what material failure could still occur that we should have caught?"
Any known answer means not ready.

## First deliverable: plan/ONE_SHOT_BUILD/REPORT.md
1 architecture and execution path; 2 stage input/output dependency graph; 3 S-system lessons; 4 complete gap
inventory; 5 bugs vs evidence gaps vs authorization gaps; 6 retain; 7 repair; 8 replace/rebuild; 9 target end state;
10 exact stage contracts; 11 implementation plan; 12 parallel Luna packages; 13 write scope per package;
14 acceptance per package; 15 integration validation plan; 16 live validation plan; 17 user authorizations needed
(batched into ONE ask).

## Disk hygiene (user, 2026-10-07: "clean up space safely ... the process must keep space clean and free always
cleaning up SAFELY making sure that other delete can't happen")
- Every lane worktree is retired right after integration with plan/tools/retire_worktrees.sh (saves a recovery
  patch, unlinks every junction/symlink first, refuses if any reparse point remains, then `git worktree remove`).
- Temporary run outputs live only under repo `.tmp/`; each run deletes its own outputs on success.
- Deletion is allowed ONLY for paths whose realpath is inside this repo, after a reparse-point scan, and never for:
  the main checkout's tracked files, `.git`, the active candidate `.worktrees/EP001-readiness`, `.worktrees/W383`,
  `.worktrees/ENG-rel`, `.tmp/rehearsal/titanic-works` while in use, any channel directory, or anything outside
  the repo. Nothing outside the repo is ever deleted or recycled without the user's explicit per-path approval.
- Large trees are deleted by `git worktree remove` or a contained guarded tool, never by recycling (it silently
  hard-deletes big trees) and never by a broad recursive command on an unverified path.

## Real readiness, not fake readiness (user, 2026-10-08)
"we need full live validation if you need to know anything on how a certain stage works etc or to fix it actually
run it I don't want fake readiness I want real readiness".
- When a stage's behaviour is uncertain, RUN it (scratch copy, real inputs, zero-cost live providers) instead of
  reasoning about it.
- The final gate before the real channel run is a FULL LIVE DRESS REHEARSAL: a scratch copy of the Titanic channel
  with the real EP001 inputs runs P00-P13 end to end with real zero-cost providers, real Luna/Opus calls and a real
  --gpu render, producing a real final video and delivery package. Every failure found in one rehearsal pass is
  collected and fixed as one batch before rerunning; never fix-one-rerun-one.
- Offline tests and the offline P00-P13 harness are prerequisites, never proof. READY requires the dress rehearsal
  to reach P13 with verified final media.

## Thumbnails (user, 2026-10-08 — corrects REPORT.md s17(d) and the W422 "NanoBanana prompt" wording)
Thumbnails are NOT prompts handed to the user. P12 derives three thumbnail concepts from measured competitor outlier,
high-performing / high-CTR thumbnails (each variant cites its pattern) and generates the three images automatically
with the latest GPT image model via the existing Codex in-house image route (build/tools/generate_image_codex.mjs,
build/config/codex_image_routing.json): three options for A/B testing. No user hand-off for thumbnails.
