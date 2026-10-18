# W649 report

## Acceptance

- Model files: **PASS** — all five Hugging Face files are present under `build/runtime/tools/models/siglip-base-patch16-224/`; byte sizes and SHA-256 hashes are recorded in `build/config/local_vision_models.json`. CV environment imports (`tokenizers`, `numpy`, `onnxruntime`, `cv2`): **PASS**.
- `node build/tools/test_siglip_scorer.mjs` — **PASS**: `test_siglip_scorer: PASS (job JSON, typed errors, shell false, hash readiness)`
- Real scoring call, one labelled substitute frame with a matching beat query and unrelated office portrait query — **PASS**: `{"cos":[[-0.049113333225250244,-0.06273865699768066]]}`. The beat query scored higher.
- `node plan/tools/siglip_benchmark.mjs` — **PASS**: `SIGLIP BENCHMARK PASS: {"pairs":80,"positives":8,"rejects":72,"rocAuc":0.6510416666666666,...}`. Full per-pair scores and percentile counts are in `benchmark.json`.
- `node build/tools/test_rule_registry.mjs` — **PASS**: `test_rule_registry: PASS (302 rules; 15 AGENTS HARD RULE declarations; all config files tiered)`
- `node build/tools/test_architecture_regressions.mjs` — **PASS**: `TQP ARCHITECTURE REGRESSION PASS: P00-P13 map/package/gate bijection, supervisor-owned startup and recovery, typed receipt validation, and no selectable legacy stage routes verified.`
- `git diff --check` — **PASS** (exit code zero).

## Benchmark summary

- Pairs: **80**; positives (IDEAL/SUBSTITUTE): **8**; REJECT: **72**; ROC AUC: **0.6510416667**.
- Percentile thresholds (percentile: cosine threshold / true accepts kept / false accepts caught):
  - 5: −0.057152 / 7 / 3; 10: −0.051616 / 6 / 6; 15: −0.043566 / 6 / 10; 20: −0.037203 / 6 / 14; 25: −0.033252 / 6 / 17.
  - 30: −0.025042 / 6 / 22; 35: −0.022300 / 6 / 26; 40: −0.018312 / 6 / 30; 45: −0.014993 / 6 / 34; 50: −0.012891 / 6 / 38.
  - 55: −0.010194 / 6 / 42; 60: −0.005949 / 5 / 45; 65: −0.003466 / 5 / 48; 70: −0.002713 / 5 / 52; 75: 0.004538 / 5 / 57.
  - 80: 0.006371 / 5 / 61; 85: 0.017511 / 2 / 62; 90: 0.032179 / 2 / 66; 95: 0.034551 / 2 / 70.

Scores are shadow evidence and do not alter production decisions.

## Changed paths

- `build/config/local_vision_models.json`
- `build/tools/siglip_score.py`
- `build/tools/lib/siglip_scorer.mjs`
- `build/tools/test_siglip_scorer.mjs`
- `build/tools/lib/gate_file_tiers.mjs`
- `build/config/rule_registry.json`
- `plan/tools/siglip_benchmark.mjs`
- `plan/orders/W649/benchmark.json`
- `plan/orders/W649/report.md`

## `git diff --stat`

```text
 build/config/rule_registry.json     | 43 +++++++++++++++++++++++++++++++++++++
 build/tools/lib/gate_file_tiers.mjs |  2 ++
 2 files changed, 45 insertions(+)
```

## Director review (Opus, 2026-10-18)
- Defect fixed: text padding was batch-longest (pad "<pad>"); SigLIP is trained with fixed 64-token max_length padding (pad "</s>" id 1).
  Image resize now bicubic (preprocessor resample 3). Benchmark rerun: ROC AUC 0.651 -> 0.740; at the 15th percentile cutoff all
  8 true accepts are kept and 12 of 72 rejects are caught. Sanity: "a photo of a dam" 0.079 vs "a photo of a cat" -0.016.
- Verdict: SigLIP base is a free pre-filter candidate (drops clear mismatches before LLM review), not an accept judge. Stays shadow.
- Test now asserts no production file imports siglip_scorer (shadow only) and the fixed 64-token padding.
