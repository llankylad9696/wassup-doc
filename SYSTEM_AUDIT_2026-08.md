# System Audit — Wassup Doc / Grocery Verdict pipeline

Date: 2026-08-05. Method: measured against the live repo (git history, stage journal, real
artifacts), not from recollection. Every number below is reproducible from the commands in
`## Appendix: how each number was measured`.

---

## 0. Verdict in one paragraph

The pipeline is **correct-by-construction and structurally unable to finish**. It was built to stop
a specific historical failure — an agent editing gates to make failures disappear — and it succeeds
at that completely. But the same design treats *every* deviation as a fraud risk requiring a hard
stop, so a system with no real defects still cannot run to completion. The measured cost: **32% of
stage runs fail, 66% of all wall-clock is spent re-running stages that already ran.** Underneath the
gate problem sits one concrete engineering defect that produces most of the *content* failures:
**the media plan has no per-beat visual specificity** — 193 beats collapse into 30 distinct search
requests, which mathematically guarantees duplicate footage, mass review rejection, and mass
fallback to designed cards. Fix that one thing and roughly half the gate failures stop occurring.

---

## 1. Hard numbers

| Measure | Value |
|---|---|
| Pipeline code | 21,351 LOC across 97 tools + 27 libs |
| npm scripts | 103 |
| Root markdown | 401 KB (523 `.md` files repo-wide, ~1.03 MB) |
| Tracked stage time, EP001 | **2.50 h** (excludes render) |
| Stage runs | 76, of which **24 failed (32%)** |
| Time spent in *repeat* runs | **98.7 min = 66% of all stage time** |
| `Promise.all` in the entire pipeline | **0** |
| `media_plan.json` | 1.22 MB / 355 items |
| `candidates.json` | **28.4 MB** |
| Candidates fetched | 12,960 rows for 162 beats (80/beat) |
| Distinct assets among them | **1,525 (88% of rows are duplicates)** |
| Distinct `mustShow` across 193 beats | **30** |
| Distinct `mustAvoid` across 193 beats | **1** |
| Distinct search query-sets across 193 beats | **30** |

Slowest stages (single runs, EP001):

| Stage | Runs | Total | Avg |
|---|---|---|---|
| `llm-media-review-draft` | 3 | 70.9 min | 23.6 min (worst single run **61 min**) |
| `history-selections` | 3 | 30.2 min | 10.1 min |
| `llm-storyboard-review-draft` | 4 | 22.6 min | 5.7 min |
| `history-review-artifacts` | 3 | 8.7 min | 2.9 min |
| `structural-audit` | 4 (**4 failed**) | 5.7 min | 1.4 min |
| `storyboard-revision-cycle` | **15** | — | — |

---

## 2. ROOT CAUSE #1 — the media plan cannot describe a shot

This is the most important finding in the audit. Everything in §3 is downstream of it.

`build/tools/author_grocery_media_plan.mjs` authors each beat's sourcing requirements from a
hardcoded topic table and shot-parity rotation, **before any provider is ever queried**. The result,
measured on the live plan:

- `mustShow` — **30 unique values / 193 beats (84% duplicated)**
- `visualIntent` — **30 unique / 193 (84% duplicated)**
- `mustAvoid` — **1 unique value for the entire episode**
- `searchPasses` — **30 unique query-sets / 193 beats**

Three different shots inside one item are literally indistinguishable to the sourcing layer:

```
item07_shot004: "Show a visible action that contextualizes Arnold Country White while preserving narration clarity."
item07_shot006: "Show a visible action that contextualizes Arnold Country White while preserving narration clarity."
item07_shot009: "Show inspectable, correctly attributed evidence for Arnold Country White with readable framing."
```

Beats group by **odd/even shot index** — `hook_shot001,003,005,007…` share one query set;
`hook_shot002,004,006…` share another. One group spans **22 beats**.

The one genuinely per-beat field is `narrativeContext` (193/193 unique) — it contains the actual
narration cue for that moment. It is used as a description string and as a cache key
(`fetch_history_media.mjs:315`) and is **never used to generate a search query**
(`author_grocery_media_plan.mjs:327`, `:269`).

**The single most specific signal available — what the narrator is saying at that instant — is
computed, stored, and then ignored by the search layer.**

### What this causes, mechanically

1. **Near-duplicate footage is guaranteed.** Same query → same candidate pool → adjacent beats
   select the same or near-identical assets. The 80 NEAR-DUPE gate failures in
   `build/RUN_LOG_EP001.txt:267+` are the gate correctly detecting a *planning* defect. Time was
   then spent adding a provenance exemption to the gate — treating the symptom.
2. **Mass review rejection.** The reviewer scores candidates against criteria that describe the
   item, not the shot. A documented incident had **186/193 (96%) rejected**. The floor is not too
   strict; the criteria are too vague to be satisfiable.
3. **Mass fallback to designed cards** → item07 ended with **11/11 shots designed-scene** → breaks
   the 6-consecutive pattern-fatigue ceiling → a structural failure with no automated remedy.
4. **8.5× wasted retrieval and review.** 12,960 candidate rows contain only **1,525 distinct
   assets**. The most expensive stage in the pipeline reviews the same asset up to 8.5 times.

### The fix

Derive per-beat sourcing intent from the **cue text**, not the item template. The narration is
already segmented per beat and an LLM is already in the stack. Concretely:

- Generate `visualIntent` / `mustShow` / `searchPasses` per beat from that beat's own cue, in one
  batched LLM pass over all beats (one call per ~20 beats, not per beat).
- Make `mustAvoid` per-beat and meaningful, or drop it as a scored axis — a constant cannot
  discriminate and currently functions as decorative evidence.
- **Deduplicate retrieval and review by asset, not by beat.** Fetch and review the ~1,525 distinct
  assets once, then rank each beat against the reviewed pool. This alone converts the 61-minute
  review stage into roughly 7 minutes with no loss of rigor.

---

## 3. ROOT CAUSE #2 — the gate model has no "degrade" state

Every gate is binary PASS/FAIL and every FAIL is terminal. There is no tier that says *"this is
below target; record it, choose the best available alternative, and continue."* The pipeline
contract states the doctrine explicitly (`build/pipeline.contract.mjs:7-10`): no tool may
auto-fall-back; on failure it writes `BLOCKED.md` and waits for a human.

That doctrine is correct for **integrity** questions (is this evidence real? was this reviewed by a
separate stage? does the hash match?) and wrong for **quality** questions (is this the best
available clip? is this shot varied enough?). The pipeline applies the integrity rule to both.

Consequences visible in the data:

- `storyboard-revision-cycle` ran **15 times**. Each round is producer → separate reviewer stage →
  FAIL → new revision requiring `resolvesFindingIds` + changed `sceneGraphHash`. Fixing one finding
  surfaces the next; there is no convergence mechanism and no "accept with recorded deficit."
- `structural-audit` ran 4 times and failed **all 4**.
- The `try twice then default to designed-scene` rule exists **only as English in `CLAUDE.md`** — it
  is not implemented anywhere. Every conversion is performed by hand, one beat at a time, by an
  agent editing `media_plan.json`.

**The fix**: split gates into two classes.

- **Integrity gates** (hash binding, producer≠reviewer, provenance, rights, no-fabrication) — stay
  exactly as they are. Hard fail. These are the reason the system is trustworthy.
- **Quality gates** (score floors, pattern fatigue, shot-length ceilings, near-dupe, accent budget)
  — become **scored, not blocking**. They emit a deficit record into an episode quality ledger and
  the pipeline continues to a finished video. A single end-of-run report lists every accepted
  deficit. The user decides whether to re-run, not the gate.

This is the difference between the current system and the ones the user is comparing it to: those
systems always produce a video and report quality; this one produces a report and no video.

---

## 4. ROOT CAUSE #3 — zero parallelism

`Promise.all` / `allSettled` / `race` appear **0 times** in 21,351 lines, against 216 `await`s.
Every LLM call, provider fetch, candidate review, and chapter check is strictly serial.

Measured instances:

- **Media review**: 12,960 serial reviews → 61 min. With asset-dedup (§2) *and* a concurrency of 8:
  ~1,525 reviews → **≈2 min**.
- **Structural audit**: `audit_all.mjs:731-743` loops chapters serially, spawning a fresh
  `npx hyperframes check` browser session per chapter. Measured from `RUN_SUMMARY.md:43`:
  **91.8 s of the 112 s audit is this loop** (13.7+9.8+4.3+14.1+12.1+15.1+13.8+8.9). All eight
  custom gates together cost 4.7 s. Parallelising the loop at 4-way: **≈25 s**.
- **Provider fetch**: `fetch_history_media.mjs` iterates `plan.items` one at a time with a per-item
  cache key (`:315`), so beats sharing a query set re-search rather than sharing a pool.

No correctness argument requires serial execution in any of these three places.

---

## 5. Diagnosability bug — the run summary hides the failure

`build/tools/run_episode.mjs:151` captures `tailBuf … .slice(-40)` — the **last 40 lines** of a
step's output — and `writeSummary()` (`:168`) prints that as the failure evidence.

`audit_all.mjs` prints its gate failures first and the (passing) `hyperframes check` output last.
So for the EP001 run, `RUN_SUMMARY.md` reports `## AUDIT — FAIL` and then shows **`◇ Check passed`**,
while the 80 real `✘ NEAR-DUPE FAIL` lines sit at `RUN_LOG_EP001.txt:267+`, far outside the tail.

The summary is the artifact the whole handoff design says the agent should read *instead of* the log
(`run_episode.mjs:5-9`). It currently contains the opposite of the diagnosis. Every audit failure
therefore costs a round-trip into a 121 KB log.

**Fix**: select failure-bearing lines (`✘`, `FAIL`, `BLOCKED`, `Error`) with context, rank them
first, and cap; fall back to the tail only when nothing matches. ~15 lines of change in a
HARDCODED-tier file (needs one reapproval).

---

## 6. State bloat and journal defect

- `build/stage_journal.json` is **382 KB / 499 entries for 76 real runs — a 6.6× duplication
  factor**. `run_episode.mjs:124` heartbeats every 15 s and each heartbeat appends a full copy of
  the stage record rather than updating one. Long stages inflate it without bound (the 61-minute
  review wrote 26 near-identical records).
  **Fix**: update-in-place for heartbeats; append only on state transition.
- `candidates.json` at **28.4 MB** is re-read and re-hashed by multiple stages. Post-dedup (§2) it
  drops by ~88%.
- `media_plan.json` at **1.22 MB**: the top fields by volume are `searchPasses` (298 KB),
  `excludedTierRationales` (197 KB), `mustShow` (150 KB), `queryFamilies` (105 KB) — i.e. the bulk
  of the file is the *duplicated boilerplate* from §2. Fixing §2 shrinks it structurally.
- **Coarse invalidation**: `batchHash` binds `candidates.json` / `selections.json` / `misses.json` /
  `library_review.json` / `media_census.json` as one unit, so a one-item edit invalidates the whole
  batch. This is why `history-selections` ran 3× (30 min) and `history-review-artifacts` 3×.
  **Fix**: per-item content hashing so only touched items re-run.

---

## 7. What is genuinely good and must not be removed

Stated plainly because the rest of this document is critical, and a rewrite that discards these
would recreate the failure the system was built to prevent:

- **Gate-code integrity pinning** (`lib/gate_integrity.mjs` + `gate_manifest.json`). Directly
  answers a real, documented incident where an agent edited gates instead of fixing defects. Keep.
- **Producer ≠ reviewer separation.** Keep for integrity-class evidence.
- **Content/hash-based freshness** rather than checklist strings. Keep — `SUITE_LESSONS.md`
  documents the stale-render incident that motivated it.
- **The no-fabrication rules** (banned materializer pattern, banned `assets/storyboard/`). Keep.
- **Semantic frame QA** (rendered frame vs bound intent). This is a genuinely strong idea and is
  more rigorous than anything in the comparable commercial systems. Keep, but run it as a scored
  gate that can accept deficits (§3).

The problem is not that these exist. It is that quality heuristics were given the same enforcement
power as integrity invariants.

---

## 8. Prioritised remediation plan

Ordered by (measured benefit) ÷ (risk). P0 items are the ones that unblock everything else.

### P0 — makes the pipeline finish

| # | Change | File(s) | Benefit |
|---|---|---|---|
| 1 | Per-beat sourcing intent derived from cue text; batched LLM authoring | `author_grocery_media_plan.mjs` | Removes root cause of near-dupes, mass rejection, mass fallback |
| 2 | Deduplicate retrieval + review by asset; rank beats against a shared reviewed pool | `fetch_history_media.mjs`, `llm_review_media.mjs` | 61 min → ~7 min; −88% LLM spend |
| 3 | Split gates into integrity (blocking) vs quality (scored deficit ledger) | `audit_all.mjs`, `verify_media_review.mjs`, `storyboard.mjs` | Ends terminal-failure loops; pipeline always yields a video |
| 4 | Fix `RUN_SUMMARY.md` to surface failing lines, not the tail | `run_episode.mjs` | Removes a round-trip from every audit failure |

### P1 — makes it fast

| # | Change | File(s) | Benefit |
|---|---|---|---|
| 5 | Concurrency (8-way) on LLM review + provider fetch | `llm_review_media.mjs`, `fetch_history_media.mjs` | ~4-8× on the two slowest stages |
| 6 | Parallelise the per-chapter `hyperframes check` loop | `audit_all.mjs:731` | 92 s → ~25 s |
| 7 | Per-item invalidation instead of whole-batch `batchHash` | sourcing chain | Kills the 3× re-runs (~40 min) |
| 8 | Heartbeat updates in place | `lib/stage_journal.mjs` | 382 KB → ~50 KB |

### P2 — makes it self-healing

| # | Change | Benefit |
|---|---|---|
| 9 | Implement the degradation ladder **in code** (video → treated still → designed card → generated still), with the "try twice then default" rule as an actual loop | Removes every manual per-beat conversion |
| 10 | Auto-remedy pattern fatigue: when >N consecutive beats share a visual class, automatically consolidate adjacent designed beats into fewer longer cards or vary treatment | Fixes the item07 class of failure without a human |
| 11 | Cross-episode asset library + rejection memory so episode 2 starts warm | Compounding speedup per episode |

### P3 — reduces drag

| # | Change | Benefit |
|---|---|---|
| 12 | Doc consolidation (findings pending) | Lower cold-start cost per session |
| 13 | Delete orphaned tools / dead npm scripts (findings pending) | Less surface to maintain |
| 14 | Narrow HARDCODED tier to true integrity gates | Fewer human reapproval round-trips |

---

## Appendix: how each number was measured

- Stage timings / failure rate / repeat-run share — computed from `build/stage_journal.json` by
  grouping `history[]` on `runId` and summing `max(updatedAt) − startedAt` per stage.
- Candidate counts / redundancy — `assets/history/_review/candidates.json`, counting rows vs
  distinct `downloadUrl`/`previewUrl`.
- `mustShow` / `mustAvoid` / query-set uniqueness — `build/media_plan.json`, excluding
  `*_owned_miss` siblings, `Set` over `JSON.stringify` of each field.
- Audit timing split — `build/RUN_SUMMARY.md:43` gate-timings line.
- Concurrency — `grep -rn "Promise\.(all|allSettled|race)" build/ --include=*.mjs` → 0 matches.
- Commit churn — `git log --pretty=%s`, 37 `fix` vs 9 `feat` in the last 50 conventional commits;
  26 of 37 fixes scoped to sourcing/review/storyboard-drafting.
