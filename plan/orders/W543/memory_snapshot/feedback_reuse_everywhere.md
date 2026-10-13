---
name: feedback-reuse-everywhere
description: User 2026-10-09 HARD RULE - every stage/test/check/probe/LLM call/fetch/render reuses prior passing results with unchanged input identity; only changed or failed work is redone
metadata:
  node_type: memory
  type: feedback
  originSessionId: 468d03d2-3379-441d-a7a0-5c19543b1155
  modified: 2026-10-12T13:27:35.449Z
---

Never redo work whose inputs did not change. After a fix to 2 failing tests, only those (and tests whose input
closure changed) re-run; everything else reuses its recorded pass. Applies at every stage, not just tests.

**Why:** user saw full 45-75 min preship/release cycles re-run after 2-test fixes and called it a bad waste of wall
clock (2026-10-09); closing out EP001 fast is the priority.

**How to apply:** identity = per-unit input closure (files, config, env, model/route), never the whole engine commit;
before any rerun ask "what actually changed?"; record every pass with its identity; design reuse into every new stage.
Order W454 audits the whole system.

**Enforcement (user 2026-10-09, angry it wasn't caught):** reuse paths existing is not enough; MEASURE that they hit.
Runs 24-27 reused 0 tests (per-run env path in the identity) and nobody noticed. Every step must log hit/miss with a
named reason; a miss on unchanged identity is a failure (W456). Before retrying any failing step, pick the fastest
route: rehearse that step alone with its fix, never rerun the whole 45-min chain to test one fix.

**Standing duty (user 2026-10-12):** "always be finding ways to reduce wall clock time and opportunities for cache or save ... not only
for the build but for the project when running many episodes". Proactively profile while waiting on other work; prefer caches that persist
across processes/episodes (per-process memos die with each P-stage process). Example: W520 (qualification history re-verified per stage
process, 46-77 s each). Related: [[feedback-validate-once]], [[feedback-reuse-identity]], [[feedback-wall-clock-watchdog]].

**HARD RULE restated (user 2026-10-12, "how can a ship take 80 minutes"):** for every phase ask "is this the fastest time; is this wall
clock acceptable?" If one thing errors/changes, only that thing is redone, never the whole sequence, in build AND episodes. Also time the
*reuse proof itself*: ship 69 spent ~9 of 20 release min proving 438 tests reusable (identity 2-3 s/test). Ship target: one-file fix <= 12 min (W523).

**Restated again (user 2026-10-13, ship 97 = 39 min, DECISIONS row W538):** "if 2 things fail it shouldn't re run the full pre flight";
after any failure/fix, everything that passed (in the last ship or at stages that passed) is saved and continued from. Recurring
root causes found: untraceable tests (git/ffmpeg cwd in root, nested traces -> 68 tests re-run every ship), sequential test pools,
P-stage reuse bound to run id + every config file. Hunt these classes, not instances (W538/W539/W540).
