# W572 report: P03 visual plan, stable cache keys and parallel beats

Done in the director session at the user's request (2026-10-14: "Do this task here").

## Findings
1. **Cascade cache misses (fixed).** The v1 per-beat cache identity included `previousState`, which was the previous beat's
   model answer (subject, place and era wording). Model wording is not deterministic: on the live EP001 rerun, "modern day"
   became "modern". So once any beat in a chapter was asked again, every later beat in that chapter missed its cache. The
   same chain forced each chapter to be planned one beat at a time; chapter 3 has 15 beats in sequence.
2. **Era 2027 vs 2026 (no defect).** The script says "twenty twenty six". The 10-13 cache entry carried 2027 from an
   earlier script-package derivation. This was a real input change, not one caused by the clock.

## Change (build/tools/lib/p03_visual_plan.mjs)
- `visual-plan-v2` / `visual-replan-v2`: each request carries `previousBeat`, built from deterministic inputs only: the
  prior beat's purpose, its last shot's narration (last 400 characters), and its places, eras and entities. The carry-forward
  instruction now names previousBeat.
- All beats are planned concurrently through one bounded pool (default 16), not one sequential chain per chapter.
- One-time v1 adoption: the v1 chain is recomputed from cache reads only, using the byte-identical v1 system text. Each beat
  whose v1 plan is cached keeps it under its v2 identity. The adoption is recorded in that cache entry
  (`adoptedFrom: visual-plan-v1`) and counted (`adoptedLegacy`). The walk never calls the model and stops at the first v1 miss.
- The result carries `cached` / `adoptedLegacy` / `modelCalls`, and one line is logged per run:
  `P03_VISUAL_PLAN beats= cached= adoptedLegacy= modelCalls= failedBeats=`.

## Verification
- New test `build/tools/test_p03_visual_plan_identity.mjs`, registered in gate_integrity, covers:
  - all 3 beats of one chapter in flight together;
  - no previousState in any payload;
  - previousBeat contents;
  - a changed beat 1 answer re-asks only beat 1;
  - v1 adoption of 3 beats with zero model calls, recorded and reused as normal hits;
  - a broken v1 chain adopts only the prefix.
- Existing `test_w512_fallback_ladder.mjs` (re-plan path) and `test_p03_visual_plan_capacity.mjs` pass.
- **Live-cache check** (read-only, on a scratch copy of EP001 `visual_plans`, with the real requirements and alignment and a
  client that refuses any call): `beats=50 adoptedLegacy=50 modelCalls=0 failed=0`, with 463/463 shot plans identical to
  live P03. Shipping v2 therefore costs no Opus calls for EP001.
- Rule registry row `p03-visual-plan-deterministic-identity` and the DECISIONS row (W572).
