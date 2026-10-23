# W707 - Review-stage architecture assessment (Opus, 2026-10-23)

Input: user asked whether an outside proposal (embedding pre-filter -> Gemini Flash-Lite -> Haiku escalation, scene
detection, structured beat-level judging, calibration, rights as its own gate) would help our review stages, deciding as a
top professional would. Every row below was checked against HEAD code and the live EP001 P05 run, not against docs.

Live evidence base (EP001 P05, 2026-10-23): 2,003 cached judgements (gemini-3.5-flash-lite 1,412 rows, claude-haiku-5-5 698
rows); grades IDEAL 199 / SUBSTITUTE 173 / GENERIC 173 / REJECT 1,458 (73% of all vision calls end in REJECT).
Labelled pair set built from run check units: 1,887 pairs over 369 requirements.

## Proposal item by item

| # | Proposal | Our system today (HEAD) | Verdict |
|---|---|---|---|
| 1 | Split the script into visual requirements | P03: 379 typed requirements per beat (idealShot, mustShow, mustAvoid, era, place, visualRole, protectedContext) | HAVE |
| 2 | Search many sources | P04: 19 providers after the UPDATE 544 planner fix; pages saved and reused (frontier store) | HAVE |
| 3 | Cheap metadata filter before the VLM | W610 metadata bands (strong before weak), W620 breadth-first waves, W609 metadata corroboration tie-break | HAVE |
| 4 | Visual embeddings shortlist (SigLIP / Gemini Embedding 2) | SigLIP base installed, shadow only (W649: AUC 0.740 on 80 Opus-labelled pairs). gemini_embedding.mjs is text-only ranking, not used in P stages | MEASURED BELOW |
| 5 | Scene detection + keyframes + timestamps | W510 p05_moment_index: one ffmpeg scene-cut pass, one keyframe per scene, cached by content hash; best moments become P10 source offsets | HAVE (PySceneDetect adds nothing over ffmpeg scdet here) |
| 6 | Judge against the specific narration beat, structured output | Beat-level sheet judge: grade IDEAL/SUBSTITUTE/GENERIC/REJECT, flags (wrong-place, wrong-subject, must-avoid, ai-or-fabricated, watermark...), per-term protected-context verdicts | HAVE |
| 7 | Do not trust self-reported confidence; calibrate on a human-reviewed set | No human-reviewed gold set for P05. W649's 80 pairs were Opus-labelled. Gemini->Haiku disagreement not yet measured (receipt firstPass.reason recorded since 39927e88c) | GAP |
| 8 | Historical accuracy needs strict factual matching | DEFECT FOUND (below) | GAP - fix |
| 9 | Rights as a separate approval gate | rights_licenses + rights reprojection; fallback rights ordered last; IA licenseurl/rights filtered (Prelinger correctly excluded); Pixabay content-license tagged; only selected candidates are downloaded | HAVE |
| 10 | Reusable cross-video footage library | Conflicts with the no-local-media-library rule (DECISIONS "Storage"). Small per-keyframe vectors keyed by source content hash could persist without media | AFTER EP001, vectors only |
| 11 | Gemini agentic video understanding for long films | Moment index already covers long videos deterministically and cached | NO |
| 12 | Dollar price table | Not our cost model: Gemini runs on free keys, Haiku on the desktop account bridge. Our real costs are wall clock, Gemini RPD and bridge call count | NOT APPLICABLE |

## Finding A (accuracy defect): exact dates are certified from pixels

- Of 408 exact-day era terms (e.g. "November 14, 1932", "June 6, 1933") on accepted candidates, 140 are marked SATISFIED
  with purely visual evidence, e.g. "June 6, 1933 :: historical photograph from the 1930s construction period".
  A frame cannot show a calendar date; only the archive record can.
- Root cause: candidate_normalizer projects no record date or caption (the candidate keeps only provenance.rawRecordHash),
  so the judge never sees the catalogue date; it is told to judge only what is visible and still marks the date SATISFIED.
- Consequence: P06 recovery (p_inventory_recovery eligibleSources) admits a structured requirement only when every
  protected-context term is SATISFIED, so the over-claim directly admits media. On screen this can put a different blast or
  a different year against a narrated dated event: the documentary failure a professional editor never ships.
- Fix (professional standard: the record dates the image, the pixels only check consistency):
  1. Project the record date (and caption) from the saved raw provider record into a separate, hash-bound record-evidence
     field (fieldStates VALUE/UNKNOWN), not into the candidate identity, so the 2,003 cached visual verdicts stay reusable.
  2. Deterministic era gate after the judge: record date outside the beat era -> not IDEAL/SUBSTITUTE for an era-bound beat
     (GENERIC only where the beat allows illustrative use; otherwise REJECT); record date unknown -> exact-date terms are
     UNKNOWN at best (visual evidence may say "consistent with the era", never SATISFIED).
  3. Judge prompt: record date shown as catalogue evidence for era only (not place, keeping the current rule that a caption
     is not evidence of place).
  4. Test: a candidate with visual "1930s" evidence and no record date cannot satisfy "June 6, 1933"; one dated 1936 cannot
     be IDEAL for a 1932 beat.

## Finding B (measured): embedding pre-filter

Benchmark (plan/orders/W707/siglip_bench, reproducible): 691 real EP001 pairs (all 241 accepts + 450 random rejects from
1,887 labelled pairs), local SigLIP base, triptych sheets split into panels, beat idealShot as the query.

| Measure | max over panels | mean over panels |
|---|---|---|
| ROC AUC, IDEAL+SUBSTITUTE vs rest (global) | 0.592 | 0.621 |
| ROC AUC within a requirement (score centred per requirement) | 0.529 | 0.570 |
| Rejects safely dropped while keeping 100% of accepts | 0-1.1% | 0-1.8% |
| Rejects dropped while keeping 95% of accepts | 4.9-8.7% (loses 7-9 good shots) | 6-15.6% (loses 7-10) |
| Judgements to the first accept per requirement (random -> SigLIP order) | 2.12 -> 1.97 | 2.12 -> 1.91 |

Verdict: NO production pre-filter. Within one requirement the embedding barely separates good from bad, because our rejects
are mostly the right kind of subject in the wrong place or era (a different dam, modern footage for a 1932 beat) - exactly
what embeddings cannot see, as the proposal itself concedes. Dropping a meaningful share of rejects would lose real accepts,
and the ordering gain (~0.2 judgements per requirement) is below the cost of a new stage. The metadata bands already give the
cheap first filter. Kept as a reusable benchmark: a stronger embedder (SigLIP2-large, Gemini Embedding 2) is re-tested on
this same set after EP001 before anyone proposes it again.

## Finding C (efficiency): the real bridge load is Gemini answers that do not parse

- UPDATE 547 was wrong on one premise: Haiku no longer confirms Gemini accepts (P05_CONFIRM_GRADES is empty since W607; the
  W566C set showed Haiku confirmation cost 2 correct accepts to catch 1). Haiku judges only what Gemini left UNKNOWN.
- Every one of the 733 Haiku rows is "haiku-after-gemini-unknown"; where the reason is recorded, 253 of 265 are "P05 judge
  answer is not JSON". A live replay of failing pairs (single and a 5-candidate batch) parsed cleanly, so the failure is
  intermittent, not prompt-shaped.
- Fix (scc-break, next ship): a whole unparseable Gemini answer is re-asked twice, 2 s apart, before Haiku; the receipt keeps
  finish reason and length (geminiFallbackDetail) so the next occurrence names its cause. Gemini is free; each avoided
  bridge request saves a Haiku subagent call. Test: test_p05_claude_judge.mjs.
- Batching the remaining Haiku calls across requirements (6 per call) stays a follow-up once the residual volume is measured.

## Decision and order (next ship, after P05 completes)

1. Gemini malformed-answer re-ask (Finding C), committed.
2. Record-date era gate (Finding A).
3. No embedding stage (Finding B); benchmark kept.
4. Calibration: a 150-pair stratified gold set (all grades, all providers) blind-labelled, user spot-checks 30; measure
   false-accept rate per grade and provider and Gemini->Haiku overturn rate; thresholds set from it, not from model scores.
