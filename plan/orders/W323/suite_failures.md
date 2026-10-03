# Full-suite failures after the P00-P13 cutover (2026-10-03 10:00), 38 of 320

## engine/tests/test_history_sourcing_invalidation.mjs
```
AssertionError [ERR_ASSERTION]: invalid input must not move evidence
  actual: false,
  expected: true,
```

## engine/tests/test_s15_review_resume.mjs
```
    assert.equal(reopened.stage, "S15");
TypeError: Cannot read properties of null (reading 'stage')
```

## test_all_treatment_qualification.mjs
```
AssertionError [ERR_ASSERTION]: index must bind to the current registry definition
+ actual - expected
  actual: 'c3c8be683e2d2ee91a6801044e16fd362a7c68e91bc6cd0a78336753e1ef9083',
  expected: '8af7d09c12cfd69800f8d14f298d9c4a852a91f13a6ded107aef617a871b644b',
```

## test_catalog_adopted_qualification.mjs
```
AssertionError [ERR_ASSERTION]: coverage ledger must bind the current treatment registry
+ actual - expected
  actual: 'c3c8be683e2d2ee91a6801044e16fd362a7c68e91bc6cd0a78336753e1ef9083',
  expected: '4ea4d9b53bb45e67d6c070e69f5eab6193611ab64d73546da7f9680b71d64ac9',
```

## test_channel_doctor.mjs
```
AssertionError [ERR_ASSERTION]: doctor reports every canonical execution step
  actual: 14,
  expected: 30,
```

## test_common_error.mjs
```
AssertionError [ERR_ASSERTION]: SCHEMA_MISMATCH must be accepted with its approved mapping
+ actual - expected
+   '(root): unexpected property "stageId"',
+   '(root): unexpected property "unitId"',
+   '(root): unexpected property "providerId"',
```

## test_current_production_docs.mjs
```
AssertionError [ERR_ASSERTION]: stage IDs must be described as atomic steps grouped by phases
  actual: '# Production execution blueprint\n' +
    '`production/EXECUTION_MAP.json` is the machine authority for the fourteen production stages, prerequisites, package routes, evidence paths, gates, recovery units, and supervisor ownership. The map is schema v4 (`p00-p13-v1`). The persistent supervisor is the only production dispatcher: `npm.cmd
    '| P02 | narration-word-alignment | P01 | Validates retained transcript/audio and produces current word alignment; phoneme alignment is not used. |\n' +
    'P00 freezes the approved profile, policies, route eligibility, and retained episode inputs into the current run. P01 adapts existing script/evidence and P02 validates the retained transcript/audio into word alignment. Neither stage regenerates narration. Legacy S-stage records may be read only 
```

## test_engine_gate.mjs
```
AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
  actual: null,
  expected: 'S03',
```

## test_expectation_provenance.mjs
```
AssertionError [ERR_ASSERTION]: S08 parser contract must come from the executable map workflow
  actual: undefined,
  expected: true,
```

## test_failure_policy.mjs
```
AssertionError [ERR_ASSERTION]: every runtime classification emitter is inventoried; exclusions are documented consumers/diagnostic enums
+ actual - expected
  actual: [
  expected: [
```

## test_gemini_live_client.mjs
```
SyntaxError: "undefined" is not valid JSON
```

## test_language_portability.mjs
```
AssertionError [ERR_ASSERTION]: S05 must route the active channel/profile language into transcription rather than hardcoding English
  actual: false,
  expected: true,
```

## test_maintenance_daily.mjs
```
assert(enginePackage.scripts["media:preflight:s08"].includes("preflight_media_sources.mjs"), "S08 package route must name its provider preflight producer");
TypeError: Cannot read properties of undefined (reading 'includes')
```

## test_media_preflight_freshness.mjs
```
AssertionError [ERR_ASSERTION]: the canonical map validates S08 freshness
+ actual - expected
  actual: undefined,
  expected: 'media-provider-preflight-current-v1',
```

## test_creative_routing.mjs
```
  assert.equal(s21.outerSupervisor.workflow.find(step => step.id === "submit-storyboard-revision").kind, "deterministic-validator", "cycle submission conflicts return through the bounded Opus author repair route");
TypeError: Cannot read properties of undefined (reading 'outerSupervisor')
```

## test_opencode_bridge_sidecar.mjs
```
AssertionError [ERR_ASSERTION]: failed bridge launch is infrastructure, not provenance drift
+ actual - expected
- 'engine-not-ready'
  actual: 'routing-policy-violation',
  expected: 'engine-not-ready',
```

## test_llm_cost.mjs
```
  ok   an unknown model is unpriced, not free
  ok   deprecated providers are not routable
  ok   cachedTokens exceeding promptTokens cannot produce a negative cost
  ok   quota lock permission errors fail as infrastructure, not unknown provider errors
  ok   identity follows the bytes, not the path -- mutated content is a different question
```

## engine/tests/test_pipeline_e2e_fixture.mjs
```
  AssertionError [ERR_ASSERTION]: every current S08-S30 boundary must be exercised by the real producer-to-consumer fixture chain declared in EXECUTION_MAP
  + actual - expected
    actual: [],
    expected: [Array],
```

## test_resume_anytime_w156.mjs
```
TypeError: Cannot set properties of undefined (setting 'requires')
```

## test_s06_authoring.mjs
```
TypeError: Cannot read properties of undefined (reading 'persistentSupervisor')
```

## test_s14_batch_integrity.mjs
```
  assert(packageJson.scripts["history:repair-batch-integrity"].includes("build/tools/stage_runner.mjs") && packageJson.scripts["history:repair-batch-integrity"].includes("--repair-batch-integrity"), "the recovery tool is available only through its npm stage-runner route");
TypeError: Cannot read properties of undefined (reading 'includes')
```

## test_engine_release_train.mjs
```
AssertionError [ERR_ASSERTION]: 
STAGE CONTEXT FAIL (pinGateManifest): the active wrapper capability, heartbeat, or direct-parent binding is invalid. Use the exact documented npm command; copied run IDs, static environment markers, direct tool calls, and replayed capabilities are refused.
  actual: 1,
  expected: 0,
```

## test_semantic_frame_cache_entrypoint.mjs
```
AssertionError [ERR_ASSERTION]: protected wrapper must hash-bind the exact legacy extraction/verifier core
+ actual - expected
  actual: 'abeb774324ffc919619a20f136c325a3ac36d857',
  expected: '3502bed647753781173264da9c4a3a6a73674012',
```

## test_shared_rename_retry.mjs
```
AssertionError [ERR_ASSERTION]: lib/delivery_integrity.mjs routes file JSON reads through the shared BOM-tolerant reader
  actual: '// Pure, filesystem-rooted integrity checks shared by S26-S30 and their synthetic tests.\n' +
    '  if(typeof relative!=="string" || path.isAbsolute(relative) || relative.includes("..")) throw new Error(`unsafe evidence path: ${relative}`);\n' +
    'export const requireFile = (root, relative) => { if(!fs.existsSync(fullPath(root,relative))) throw new Error(`missing required evidence: ${relative}`); };\n' +
    'export function assertBinding(root, value, label) {\n' +
```

## test_sot_voice_isolation.mjs
```
AssertionError [ERR_ASSERTION]: isolated CV Python environment must be installed
  actual: false,
  expected: true,
```

## test_startup_reconcile.mjs
```
AssertionError [ERR_ASSERTION]: first deterministic startup failure is recorded
+ actual - expected
+ 'engine-not-ready'
  actual: 'engine-not-ready',
  expected: 'repair-required',
```

## test_staleness_reconciliation.mjs
```
AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
+ actual - expected
  actual: undefined,
  expected: 'stale-reconciliation-provider-budget',
```

## test_supervisor_probe_candidate.mjs
```
  AssertionError [ERR_ASSERTION]: the existing pool-first plan does not trigger the one-time S09-S30 route revision
  + actual - expected
    actual: undefined,
    expected: true,
```

## test_subject_tracking.mjs
```
  if (!asset?.sha256 || asset.sha256 !== params.trackingResult.sourceMediaHash) throw new Error("tracked-annotation: selected media hash must match TrackingResultV1.sourceMediaHash");
Error: tracked-annotation: selected media hash must match TrackingResultV1.sourceMediaHash
```

## test_treatment_qualification.mjs
```
    throw new Error("treatment fixture summary identity or evidence is incomplete or stale");
Error: treatment fixture summary identity or evidence is incomplete or stale
```

## test_treatment_fixture_render.mjs
```
    const error = new Error(`HyperFrames fixture render failed (${classification}, exit=${result.status}):\n${diagnostic || result.error?.message || "no diagnostic"}`);
Error: HyperFrames fixture render failed (OOM, exit=143):
[Browser:WARN] GSAP target .tr-comparison[data-beat="fixture-comparison-before-after"] .comparison-card[data-index="0"] .comparison-image not found. https://greensock.com
[Browser:WARN] GSAP target  not found. https://greensock.com
[Browser:WARN] GSAP target .tr-comparison[data-beat="fixture-comparison-before-after"] .comparison-card[data-index="1"] .comparison-image not found. https://greensock.com
```

## test_undefined_identifiers.mjs
```

```

## test_w29_vis.mjs
```
AssertionError [ERR_ASSERTION]: real Real-ESRGAN 256->1024 run completes
+ actual - expected
  actual: 'unavailable',
  expected: 'enhanced',
```

## test_w23_cv.mjs
```
AssertionError [ERR_ASSERTION]: C:\Users\munya\Desktop\TQP hyper\Wassup Doc\.worktrees\main-baseline\build\runtime\venv-cv\Scripts\python.exe failed: spawnSync C:\Users\munya\Desktop\TQP hyper\Wassup Doc\.worktrees\main-baseline\build\runtime\venv-cv\Scripts\python.exe ENOENT
  actual: null,
  expected: 0,
```

## test_w260_integration.mjs
```
AssertionError [ERR_ASSERTION]: The input did not match the regular expression /^[0-9a-f]{40}$/. Input:
  actual: '',
  expected: /^[0-9a-f]{40}$/,
```

## test_wassupdoc_autonomous.mjs
```
AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
+ actual - expected
  actual: [],
  expected: [ 'P3', 'P4', 'P5', 'P6' ],
```

## test_work_orders.mjs
```
TypeError: Cannot read properties of undefined (reading 'persistentSupervisor')
```

## test_w82_leases.mjs
```
TypeError [ERR_INVALID_ARG_TYPE]: The "path" argument must be of type string. Received an instance of Object
```
