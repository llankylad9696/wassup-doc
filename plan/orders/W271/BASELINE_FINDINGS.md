# W271 treatment baseline (render_treatment_fixture.mjs, 2026-10-02, 1287 s)
- Harness covers only 13 module-backed treatments (42 beats). The 49 catalog_adopted treatments
  (build/treatments/catalog_adopted.mjs) are NOT in the harness: W277 must add them.
- Pixel checks: all passed.
- Semantic review (gemma-4-31b-it, task semantic-frame-review):
  PASS: map-locator, map-route, map-choropleth, globe-corridor, tracked-annotation, still-motion, atmosphere.
  BLOCKED (review infrastructure, not visual verdicts): callout, chart, diagram (truncated-completion: max_tokens);
  stat-callout, comparison, object-3d (Gemma 500 Internal on several keys).
- Review fixes needed: semantic-frame-review maxTokens (1500) truncates; 5xx must retry on another key/model tier
  before BLOCKED. Owner: W299 scheduler. Evidence: plan/orders/W271/baseline_summary.json.
