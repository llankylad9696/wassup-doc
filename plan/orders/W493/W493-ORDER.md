# W493 Engine rebind reopens only affected stages and archives only their checkpoints

Kind: complex

START FROM: HEAD (256d44c or later). Prior work to build on, not redo: W473 (267b591) per-unit reuse P04/P06/P07/P11/P12; W454 reuse-everywhere; 0a83a52 readiness free-space probe. Audit evidence: plan/orders/W490/AUDIT_P04_P13.md (read it first).
Rules: content identity only (never weaken reuse identity: every reused unit must be bound to the exact content/config/route it was produced from); fail closed; no shell:true; never hardcode episode ids; node --check every edited file; run every test you touch plus test_architecture_regressions.mjs and test_p_supervisor.mjs; leave changes uncommitted; write the report with exact files, before/after behaviour and test output.

Problem: lib/p_stage_gates.mjs:8-34 statically imports P03/P07/P08/P09/P11 entry helpers and p_media_adapters, and
p_stage_runtime.mjs:14 imports p_stage_gates, so any edit to those files counts as a code change for EVERY stage: rebind reopens
from P00 and lib/p_engine_rebind.mjs:285,300,385 archives the run's whole checkpoint directory. Each mid-episode ship therefore
restarts the episode.
Do: load stage gate handlers lazily per stage (dynamic import / per-stage gate modules) so each stage's code identity covers only its
own closure; rebind archives only checkpoints of reopened stages and keeps the rest. Prove with a test: editing the P11 gate reopens
P11+ only and P04-P10 checkpoints remain. Files: lib/p_stage_gates.mjs (split allowed), lib/p_engine_rebind.mjs,
lib/p_stage_runtime.mjs (import only), lib/p_code_identity*.mjs if present, + tests.
