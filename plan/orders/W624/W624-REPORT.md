# W624 downstream rehearsal report

Status: **STOP at P07, COVERAGE_BLOCK**. The fresh contained copy used the current EP001 P00-P03 chain. P04/P05 were labelled SYNTHETIC and committed with the production stage receipt writer. The real P06 producer and independent gate passed. The unchanged P03 plan has two essential signature requirements in one word-timed allocation unit whose permitted treatment sets do not intersect, so P07 cannot make a valid base selection. No live channel file, pointer, lease, bridge, provider state, release, or Git remote was written.

## Stage results

| Stage | Result | Wall clock | Evidence |
| --- | --- | ---: | --- |
| P00-P03 | Current source receipts reused as-is | Not run | Copied P03 receipt SHA-256 `2d4b43131102aa0b7d37417e3f8d92561c07c370984c45ea3c5960eb7959be89` |
| P04-P05 | SYNTHETIC seed, receipt gates PASS | Not separately timed | 431 generated owned still options, 35 required opportunities held without synthetic acceptance, 11 synthetic coordinates; P05 receipt SHA-256 `70e4ce9332275989ec6910e1a03457291d9e4243a75d1ecfefaabd7e4eedb8f0` |
| P06 | PASS | 94.777 s on passing attempt | 431 usable rows, 28 `LADDER_PENDING`, zero terminal gaps, gate PASS; receipt SHA-256 `bb75a043e74765b9844a4ba18c5c58f40c31fab52ca267718b2ca1b7c5c2fc95` |
| P07 | STOP `COVERAGE_BLOCK` | 4.225 s on final attempt | Beat `b_c0a8e6db2954` has no common qualified candidate/treatment pair for `opp-3dcc978b2943599b3eea693b`, `opp-5a0b2439ef97eaf14aebbb50`, and `opp-bbdbbce6585813a062ada755` |
| P08-P13 | Not reached | — | P07 has no completion receipt |

The contained copy and machine report are in `.tmp/w624-rehearsal/20261016T140957Z-5dc8a17c/`; `report.json` records the stop, and `offline-responses.json` is explicitly labelled `OfflineRehearsalResponsesV1` / `SYNTHETIC`. No P07 model response was dispatched on the final run: its candidate set is impossible before editorial selection. The network guard recorded zero network attempts.

## Implemented rule and defects

| Finding | Root cause and change | Focused verification |
| --- | --- | --- |
| Required gaps stopped before the ladder | P06 now classifies a required uncovered opportunity with a valid visual-plan rung as `LADDER_PENDING` after bounded recovery. The summary, matrix, gate, schemas and P06 recomputation carry that state. P07 emits an exact requirement and word-timed gap slot. P08 applies the same P05 checked ladder to required slots, with `COVERAGE_BLOCK` and rung rejection evidence on exhaustion. Literal claims cannot use generated visuals; the generated share stays at five percent. | `test_inventory_summary`, `test_p03_p06_pipeline`, `test_p07_base_allocation`, `test_w512_fallback_ladder`: required location-rung success, exhaustion, and literal-generation refusal. |
| P06 data coverage contradiction | A literal data opportunity with resolved P04 values and a qualified data-fed map or chart was absent from terminal gaps but still failed `qualifiedTreatmentCoverage`. The qualified-treatment check now counts that qualified data treatment, matching the existing data gate. | `test_inventory_summary` asserts a literal data map passes the whole inventory gate. The contained P06 gate then passed. |
| P06 exhausted checkpoint lost identity | On replay after two bounded blocked recovery rounds, the cached `LADDER_PENDING` result omitted `gapId`; the P06 result index rejected it as unbound. The result now retains the current opportunity ID. | `test_p03_p06_pipeline` asserts the exhausted result binds its gap ID. The contained retry passed P06. |
| P07 offered impossible choices | The allocator unioned candidate/treatment pairs across requirements sharing one shot, though validation requires one pair to qualify for all of them. It now filters to common pairs and raises a typed `COVERAGE_BLOCK` before editorial dispatch when none exists. Ranking fallback validation uses the same common set. | `test_p07_base_allocation` checks an impossible shared shot stops before the model call. The contained P07 failure now names the exact conflicting beat and opportunities. |

The P07 conflict remains a **plan/input blocker**, not an editorial response failure. The first two essential signature requirements on that unit allow `before-after-wipe` / `comparison` / `comparison-split` and `camera-rig-depth-stack` / `designed-scene` / `diagram` / `object-3d`, respectively. Their treatment intersection is empty even if a single media candidate were checked against both. Current P07/P10 contracts permit one base treatment per word-timed shot. A current P03 plan revision must put those requirements in compatible distinct shot spans or an explicitly supported overlay treatment, then P04-P07 must be regenerated against that revised identity. This lane did not alter current P03 evidence or the live channel.

DECISIONS-ready summary: **Required inventory gaps with a visual-plan rung flow from P06 through explicit P07 word-timed slots into P08's P05-checked fallback ladder; only an exhausted required ladder blocks coverage, while impossible same-shot treatment combinations block before editorial dispatch.**

## Validation and limits

`node --check` passed on every changed JavaScript file; every changed test passed alone. `test_rule_registry` passed with 249 rules, `test_architecture_regressions` passed, and the related `test_p04_p06_contract` and `test_offline_p00_p13_rehearsal` passed. `git diff --check` passed. `rule_registry.json`, the three changed schemas, and `affected_tests.json` are valid CRLF JSON. The full `test:affected` suite was not run, as ordered.

The synthetic seed cannot prove provider relevance, source rights, editorial quality, P08 real provider responses, P09 audio selection, P10 closure, P11 GPU rendering, P12 delivery QA, or P13 purge. No real chapter was rendered because P10 was not reached. The P02 alignment's shortest chapter is chapter 8 at 77.577 seconds; an actual GPU chapter time and projected full-episode render time are unavailable. No commit, ship, push, publication, or live-channel write was made.

Next permitted action: revise and validate the current P03 allocation plan so each essential requirement can be covered by a valid shot/treatment or supported overlay, then take a new contained snapshot and resume the P07-P13 rehearsal from current receipts.
