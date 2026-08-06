# Autonomy Remediation — Phase 0 Baseline

Captured 2026-08-06. **No production code was modified to produce this document.**

These are the before-numbers for the Phase 8 release gate. Every figure here was measured this session, not copied from an earlier report. Where a source document asserted a number, this file records the measurement and whether it corroborates.

---

## 1. Repository state

| Item | Value |
|---|---|
| Branch commit | `1080280` — *fix(audit): match adjudicated claims by token overlap, not substring* |
| Preceding | `623fa1d` (cutsPerMinute evidence), `6c7b1cd` (9 findings cleared) |
| Worktree | Clean except untracked `ARCHITECTURE_AUDIT_CONTEXT.md`, `repo-files.txt` |
| Gate manifest | 187 pinned files — 132 HARDCODED, 55 AUTO |
| Node | v24.16.0 |

## 2. Test suites — all six pass

| Suite | Result |
|---|---|
| `test:architecture` | PASS — 187 gate files, 22 provider contracts, 18 adapters, mode-first, shell-safe execution, handoff guards, retired local transcription, model ceiling |
| `test:gates` | PASS — `findingCount: 0`; 132 hardcoded / 55 auto / 187 total |
| `test:sfx` | PASS — 2 approved cues, 2 roles across 5 profiles, hash-verified, approval survives reset |
| `test:providers` | PASS — 22 contracts, 18 executable search adapters |
| `test:blueprint` | PASS — 29 linked stages, no episode in flight, episode-neutral entry files |
| `test:grocery` | PASS — query hygiene, multi-term relevance |

Exit code 0 for all six.

**Coverage caveat.** These six protect the *governance* layer. The production layer — transcript cue resolution, structure planning, scene routing, media review, composition generation, rendering, resumability — has no automated coverage. There is no integration test and no end-to-end test. This is the gap Phase 2.5 opens against.

## 3. Episode workspace — fully idle

| Artifact | State |
|---|---|
| `build/data.mjs` | absent |
| `build/media_plan.json` | absent |
| `build/snap_report.json` | absent |
| `build/production_mode.json` | absent |
| `build/storyboard/final.json` | absent |
| `build/episode_cursor.json` | absent |
| `build/BLOCKED.md` | absent |
| `build/RUN_SUMMARY.md` | absent |
| `videos/EP001/` | absent (reset was clean) |
| `assets/TH_Converted.mp3` | **absent** |
| `assets/TH.mp4` | absent |

Stage journal: 7,065 bytes, `active: {}`, 6 history records, `lastCompleted: accepted-final-reset`.

**Test source material** is preserved outside the repo at `../WassupDoc-EP001-preserved/`: `TH_Converted.mp3` (13.4 MB), `chapter-audio/`, `scripts-EP001/`, `YOUTUBE_METADATA.md`. Restoring `TH_Converted.mp3` into `assets/` is the first step of the Phase 2 gate.

## 4. Media review ledger — the dedup baseline

`assets/history/media_review_ledger.json`, `schemaVersion: 1`, 13.2 MB.

| Metric | Value |
|---|---|
| Ledger records | **3,967** |
| Distinct `contentSha256` | **1,451** |
| Distinct `provider:providerId` | 1,472 |
| **Redundancy factor** | **2.73×** |
| Total `reuseCount` | 67,193 |
| Max single-asset reuse | 148 |

Records by provider: pexels 836, pixabay 721, youtube 684, logo-dev 356, nara 293, unsplash 291, wikimedia 216, smithsonian 199, dpla 154, loc 143, library 49, openverse 21, europeana 4.

**Corroboration.** `well.md` asserted "12,960 candidate rows but only 1,525 distinct assets." The distinct-asset figure is corroborated — 1,451 measured against 1,525 asserted. The 12,960 row count is not reproducible from this ledger, which holds 3,967 review records; 12,960 was likely raw candidate rows before review, a stage whose artifacts the reset cleared. Treat 1,451 as the reliable number.

**Correction to the remediation plan.** The ledger record already carries `contentSha256`, `signature`, `provider`, `providerId`, `reuseCount`, `episodeIds`, `firstRecordedAt`, `lastRecordedAt`. The ledger key is a *third* value, equal to neither the content hash nor the signature. So asset-level identity is **already partly built**, and Phase 5.2 is narrower than V3 §3.2 implies: the work is to make retrieval and review *key on* the content hash that is already recorded, not to invent asset identity from nothing. 2,516 of 3,967 records are repeat reviews of bytes already reviewed.

## 5. Sweep findings — the non-convergence baseline

Measured via `outstandingSummary()`:

| Metric | Value |
|---|---|
| Total outstanding | **217** |
| Files affected | **115** |
| Adjudications currently matching | 1 |
| Lapsed adjudications | 0 |
| deepseek current | 217 |
| opencode current | 0 |

Severity split from the last full pass: 93 high, 81 medium, 43 low across 132 files reviewed.

**Non-convergence is measured, not inferred.** `build/tools/audit_content_dupe.mjs`, verified byte-identical across five review generations by three independent sha comparisons, produced:

| Review | Findings |
|---|---|
| 2026-08-05T11:02 | 2 |
| 2026-08-05T11:22 | 3 (no overlap with prior) |
| 2026-08-05T16:51 | 1 |
| 2026-08-05T21:36 | **0** |
| 2026-08-06T20:44 | 3 (different again) |

Same bytes, five different answers, one pass finding nothing. `outstanding_findings.mjs:2-3` makes both `--loop` paths refuse to sweep while findings remain; findings never reach zero; the loop cannot terminate. Only 1 of 10 written adjudications currently matches a live finding — the other 9 describe claims this generation did not re-raise, which is the same non-convergence seen from the suppression side.

## 6. Known-broken: the pipeline cannot currently produce a video

`build/gen.mjs:435` requires `videos/<EP>/build/transcript/TH_Converted.json` and **throws** when absent:

```
gen: mandatory transcript missing at <path> — captions and timing cannot be verified
```

`transcribe_aai.mjs` only ever writes `audio.json` — deliberately, per its own header at line 190. With `videos/EP001/` cleared, the next `npm run gen` will throw. Seven further consumers construct the same non-existent path; `gen.mjs` is the one that hard-throws rather than falling back.

Baseline verdict: **`npm run gen` is expected to fail.** Phase 2.1 fixes this and Phase 2's exit gate is a successful `gen` against TH.

## 7. Cost telemetry — partially built

Contrary to V3 §2.3, `lib/llm_client.mjs` already captures `promptTokens`, `completionTokens`, `cachedTokens`, `totalTokens` for both providers and computes `estimateCostUsd()` against `provider_capabilities.json` with a hardcoded fallback table.

Two real defects remain:
- `llm_client.mjs:379` — `if (!rates) return 0;` silently records zero cost for an unpriced model, contradicting the comment at `:355-357` which states the fallback exists specifically to avoid "silently recording a zero-cost entry."
- Every Gemini model is hardcoded at `$0` (free tier). True today; invisible if it changes.

Phase 2.3 is therefore a narrow correction plus ledger enrichment, not new infrastructure.

## 8. Documentation baseline

562 `.md` files repo-wide; ~250 are vendored skill packs under `.agents/skills/` and `.claude/skills/` and are out of scope. 30 at root.

| Metric | Value |
|---|---|
| Root docs classified ARCHIVE/DELETE | 8 (~105 KB) |
| Nonexistent tools cited across docs | 13 distinct `.mjs` filenames |
| Docs asserting a stale `action >= 8` floor | 2 (`CLAUDE.md:66`, `PRODUCTION_MASTER.md:390`) |
| Docs asserting a fixed human-stop count | 5, giving two different numbers (three vs two) |
| Packages listed under `## Adopted` with zero imports | 6+ (`TOOLING_DECISIONS.md:28-32`) |
| Proven-unreferenced junk bytes | ~17.6 MB |

Live-code truth for the action floor, for the record: `review.mjs:67` — `passesFloor = valid && semantic >= 8 && weighted >= 75`; `:75` — `passesTolerance = valid && semantic >= 5 && weighted >= 55`. `action` is a 20 % weighted dimension, skipped entirely for non-video. There is no `action` floor and no `audienceFit` floor.

## 9. Metrics not capturable at baseline

These require a live episode and will be captured on the first Phase 2 gate run against TH:

- stage timing / p50-p95 stage latency (no per-stage duration is currently recorded — see Phase 8)
- media-plan field uniqueness (asserted 193 beats → 30 distinct `mustShow`, 30 distinct query sets, 1 `mustAvoid`; not reproducible, `media_plan.json` was cleared by the reset)
- `RUN_SUMMARY.md` failure behaviour (file absent; the known weakness is that it reports the output tail rather than the ranked root cause)
- cost per finished minute, render time per finished minute, cache-hit rate
- candidate-row count prior to review

---

## Phase 8 comparison targets

| Metric | Baseline | Target |
|---|---|---|
| `npm run gen` succeeds | **No** | Yes |
| Review redundancy | 2.73× | ≤ 1.1× |
| Outstanding findings | 217 across 115 files | Bounded, recurrence-counted, terminating |
| Sweep terminates | **No** | Deterministic exit reason |
| Production-layer tests | 0 | Cue resolution, scene routing, review, render-plan, fixture episode |
| Unpriced LLM call recorded as | `$0` | `null` + `priced: false` |
| Root docs | 30, 13 dead tool references | Reconciled, generated where possible |
| Aspect ratios supported | 1 (1920×1080) | 2+ via `renderProfile` |
| Niches addable without shared-code edit | 0 | 1+ |
