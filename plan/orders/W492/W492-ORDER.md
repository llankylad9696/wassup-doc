# W492 Supervisor pass: compute once, time every phase (inter-stage gap was 2.5-4.5 min)

Kind: complex

START FROM: HEAD (256d44c or later). Prior work to build on, not redo: W473 (267b591) per-unit reuse P04/P06/P07/P11/P12; W454 reuse-everywhere; 0a83a52 readiness free-space probe. Audit evidence: plan/orders/W490/AUDIT_P04_P13.md (read it first).
Rules: content identity only (never weaken reuse identity: every reused unit must be bound to the exact content/config/route it was produced from); fail closed; no shell:true; never hardcode episode ids; node --check every edited file; run every test you touch plus test_architecture_regressions.mjs and test_p_supervisor.mjs; leave changes uncommitted; write the report with exact files, before/after behaviour and test output.

Problem (measured): stage runs 3-8 s, next stage starts minutes later. Per pass the recovery resolver runs 3x (autopilot_supervisor.mjs
:7652, again inside collectPReadiness p_readiness.mjs:92 although the boundary is passed in, again :7697); assessP00Currency re-hashes
all P00 inputs incl. the 15 MB mp3 per gate (p00_context.mjs:91-101, p_stage_runtime.mjs:58); readiness re-hashes 751 protected files
(:98) and full-file SHA-256 of ffmpeg/ffprobe/browser (:161); computePStageInputIdentity runs repeatedly (:7662, :166); results dir
walked twice (:7684,7687); OmniRoute health can wait 180 s each pass even when the next stage does not use it (omniroute_lifecycle.mjs
:45,64-71; autopilot.mjs:377-391, startup pays it twice :422,:424).
Do: per-pass memo (boundary/recovery, P00 currency, stage input identity) passed down instead of recomputed; binary/protected-file
hashes memoized by (size, mtimeMs, ino) per process; OmniRoute check only when nextStageUsesOmniRoute, bounded ~5 s otherwise;
per-phase timers written to build/runtime/stage_timing (supervisor-pass events) so gaps are attributable. Correctness: a memo never
outlives the pass for anything that a stage writes. Files: lib/autopilot_supervisor.mjs (P branch only), lib/p_readiness.mjs,
lib/p00_context.mjs, autopilot.mjs, lib/omniroute_lifecycle.mjs, lib/p_recovery_resolver.mjs (memo plumbing only), + tests.
Also: the autopilot watcher's stage_runner heartbeat died on an EPERM rename of build/stage_journal.json (stage_runner.mjs:230 ->
lib/stage_journal.mjs:330; channel build/runtime/autopilot_watch.stderr.log tail). A transient Windows rename EPERM (AV/indexer
handle) must retry with short backoff and never kill the heartbeat; add a test that injects EPERM once. Files add: lib/stage_journal.mjs
(atomic write retry only), stage_runner.mjs (heartbeat error handling only).
