# W629 - Reliable treatment visual QA: deterministic HyperFrames check gate + pinned, calibrated S27 reviewer (F22)

Authority: user 2026-10-16 (verbatim): "doesn't hyperframes have a media review way aswell that is reliable i am not sure but i felt i
saw that natively i stand to be corrected but yes also do your suggestions like i said everything in this build should be approached
how a top professional would". Director: Opus (design below is decided; implement it, do not redesign).
Kind: complex
START FROM: HEAD (after b647c82, handoff UPDATE 371). Read build/tools/CLAUDE.md, build/config/CLAUDE.md, handoff UPDATE 370-371, and
node_modules/hyperframes/dist/skills/hyperframes-cli/references/lint-validate-inspect.md (the `check` contract) first.
HISTORY: (read, do not redo) 2026-10-16 the S27 semantic review flipped on identical frames (FAIL, FAIL, PASS) and 8 catalog
treatments flipped PASS->FAIL between 10-11 and today with byte-identical frames. Director trace: (a) llm_routing.json
`semantic-frame-review` has a fallback chain (gemini-3.5-flash-lite -> 3.1-flash-lite -> gemma-4-31b -> gemma-4-26b) so the judging
model silently changes with quota (10-11 gemma-4-26b, today flash-lite); (b) the vote cache identity is the contact-sheet JPEG bytes,
which differ on every re-render, so reruns are fresh random votes; (c) one 1440x310 contact sheet = ~480 px per frame; thinking off;
one holistic verdict; 2/3 majority admits coin flips; (d) `hyperframes check` (deterministic layout/motion/contrast gate, already used at
P11 via p11_render_chapters.mjs) is never run on treatment qualification fixtures.
Acceptance: every numbered line in the ## Acceptance section below, all run, results pasted in the report.

## Design (implement exactly)
1. Deterministic gate first (new build/tools/lib/treatment_check_gate.mjs). For each fixture treatment composition, run the pinned
   HyperFrames CLI (same isolated binary resolution as p11_render_chapters.mjs; spawnSync, shell:false)
   `check <dir> --json --samples 9 --at-transitions --snapshots` and parse the envelope {ok, lint, runtime, layout, motion, contrast}.
   Generate a `*.motion.json` sidecar per treatment from its registry family (motion treatments: keepsMoving over the treatment root;
   overlays/labels: appearsBy + staysInFrame; transitions: before(outgoing, incoming)). Plus project probes evaluated on the same seek
   grid in the fixture page (reuse the fixture's existing headless browser; no new browser stack): exactly one visible disclosure
   label when the params carry a disclosure; every visible text >= the house minimum (32 px at 1080p) except elements the treatment
   marks decorative; numeric text formatted to the target value's precision for count-up/number-wheel families; a highlight/marker box
   whose bbox overlaps its bound text bbox by >= 80% for marker families. Any `check` error or probe failure = deterministic FAIL with
   selector, bbox, sample time and the snapshot path. The semantic reviewer never overrides a deterministic FAIL.
2. Reviewer pinned (build/config/llm_routing.json `semantic-frame-review`): exactly one model, gemini-3.5-flash-lite, thinking high,
   `allowModelFallback: false`, `fallbackModels: []`. A vote answered by any other model is INVALID (typed route-model-mismatch); when the
   pinned model is unavailable the review is typed review-unavailable and BLOCKS (never a silent substitute, never a PASS).
3. Cache identity = render input identity, not JPEG bytes: sha256 of {treatment renderer source hash, canonical params, fixture
   payload, HyperFrames version, engine tree hash of the treatment files, sample times, QA profile hash, prompt hash, pinned model}. Same
   identity -> reuse the stored verdict (W450 validate-once). Keep the contact sheet sha as evidence only.
4. Reviewer request (Google recommended format, as P05 W602/W608): system instruction = the QA profile prompt; per sample one text
   label ("10% of the move") then that frame as its own full-resolution PNG (media_resolution HIGH), not a strip; instruction after the
   media; responseJsonSchema with one entry per profile check: {checkId, observation (what is visible, required), pass: boolean}, then
   verdict PASS only if every check passes. Deterministic findings from step 1 are passed as context text.
5. Decision rule: 3 votes. 3/3 PASS -> PASS; 3/3 FAIL -> FAIL; any split -> one tiebreak by gemini-3.8-flash (reserved complex model)
   with the same request; if the tiebreak agrees with the majority -> that verdict; otherwise UNSURE -> the treatment is NOT qualified and
   is listed for director adjudication (never passes on a split).
6. Calibration gate (new build/tools/calibrate_treatment_reviewer.mjs + build/fixtures/treatment_qa_calibration/): an adjudicated set
   of contact-sheet frames + labels.json (director verdicts; the director supplies labels, see below). Run the reviewer K=3 times over the
   set; metrics: false accepts = 0 (hard), false rejects <= 10%, self-agreement (same verdict all K) >= 95%. Writes a calibration receipt
   bound to {model, prompt hash, request format version, set hash}. publish_treatment_qualification.mjs refuses to publish S27 results
   whose reviewer fingerprint has no passing receipt. A routing/prompt change invalidates the receipt (must re-calibrate).
   Seed set: copy (small JPEG/PNG only) the 46 sheets from C:\Users\munya\AppData\Local\Temp\w69-catalog-fixture-7QuwFm\contact-sheets\
   with labels from plan/orders/W629/labels_seed.json (director writes it; if absent when you reach this step, build the tool + test with
   a 4-item synthetic set and report that the real set awaits labels).
7. Rule registry rows: treatment-deterministic-check-gate, s27-reviewer-pinned-no-fallback, s27-cache-by-render-identity,
   s27-split-votes-never-pass, s27-reviewer-calibrated (each with its test assertion).

## Files you own
new build/tools/lib/treatment_check_gate.mjs, build/tools/lib/treatment_qa_review.mjs, build/config/llm_routing.json
(`semantic-frame-review` entry only, plus a `semantic-frame-review-tiebreak` entry), build/tools/lib/llm_client.mjs ONLY if the
per-part image/media_resolution request needs it, new build/tools/calibrate_treatment_reviewer.mjs, build/fixtures/treatment_qa_calibration/,
build/tools/publish_treatment_qualification.mjs (receipt check only), their tests (new test_treatment_check_gate.mjs,
test_treatment_qa_review*.mjs, test_calibrate_treatment_reviewer.mjs), rule_registry.json (the rows above), lib/gate_file_tiers.mjs +
build/config/affected_tests.json for new files.
Do NOT edit: build/tools/render_catalog_adopted_fixture.mjs, render_treatment_fixture.mjs, build/treatments/* (W625 is changing them;
the director wires the gate into both fixtures after W625 is collected - expose one function `runTreatmentQaGate({fixtureDir,
treatments, ...})` they can call and document it in the report).

## Acceptance
1. node --check every changed file; new/changed tests PASS alone (no network in tests: fake the CLI envelope and the LLM adapter).
2. Live, once: run treatment_check_gate on two fixture compositions (the W625 worktree's catalog fixture project if it exists, else a
   minimal composition you build under os.tmpdir()) and paste the check JSON summary; one known-bad composition (duplicate disclosure
   label, a frozen timeline) must FAIL deterministically with selector + time.
3. Live, once: 3 reviewer votes on one contact sheet with the new request; paste votes, model, tokens; confirm a second run with the
   same render identity is a cache hit with no new call.
4. test_rule_registry, test_architecture_regressions PASS; `npm run test:affected -- --base HEAD` summary in the report.
5. Report plan/orders/W629/report.md: what changed per file, results, the exact function signature for fixture wiring, open questions.
Commit nothing; the director collects.
