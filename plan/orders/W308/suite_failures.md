# Full-suite failures on merged main (2026-10-03 03:10), 29 of 312

## test_all_treatment_qualification.mjs
```
AssertionError [ERR_ASSERTION]: index must bind to the current registry definition
+ actual - expected
  actual: '4932a1f515ce8000fa45f931a396a4dc8be020628a9f1d1bfcb661e06128a0fc',
  expected: '69f515f4973108577ee618390d51b5ae78e20e7e74deaed5e46ea0a738605f70',
```

## test_archival_sources.mjs
```
  if (contract.routeState !== "QUALIFIED") throw new ContractError("CAPABILITY_UNAVAILABLE", `provider ${contract.providerId} is ineligible`, {providerId: contract.providerId, reasons: contract.ineligibleReasons});
ContractError: provider wikimedia is ineligible
      'provider documentation does not declare a maximum query character count'
```

## test_audio_timeline.mjs
```
  if(errors.length)throw new Error(`SFX PLAN FAIL:\n- ${errors.join("\n- ")}`);return {episode,cues:generated.length,...(cues.length!==generated.length?{totalCues:cues.length}:{}),durationSec:duration,maxGeneratedCues:limit};
Error: SFX PLAN FAIL:
```

## test_catalog_adopted_qualification.mjs
```
AssertionError [ERR_ASSERTION]: coverage ledger must bind the current treatment registry
+ actual - expected
  actual: '0b41016b2eb4916a340e5fb0288a8094846308e6127e8c8712c0f12c62f099d2',
  expected: '69f515f4973108577ee618390d51b5ae78e20e7e74deaed5e46ea0a738605f70',
```

## test_capability_registry.mjs
```
AssertionError [ERR_ASSERTION]: chart
+ actual - expected
  actual: [ 'numeric-series' ],
  expected: null,
```

## test_capability_profile_validation.mjs
```
  const error = new Error(code + " at " + path + ": " + message);
Error: SCHEMA_MISMATCH at $.treatments[4].requiredDataKinds: qualified treatment requires declared data kinds
```

## test_channel_neutral_engine_invariants.mjs
```
    throw new Error(`${property} failed in ${name}: ${result.error?.message || result.stderr || result.stdout || result.status}`);
Error: source rights and provenance must remain explicit and restrictive failed in test_archival_sources.mjs: file:///C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/main-baseline/build/tools/lib/provider_contracts.mjs:151
  if (contract.routeState !== "QUALIFIED") throw new ContractError("CAPABILITY_UNAVAILABLE", `provider ${contract.providerId} is ineligible`, {providerId: contract.providerId, reasons: contract.ineligibleReasons});
ContractError: provider wikimedia is ineligible
      'provider documentation does not declare a maximum query character count'
```

## test_comments_learn.mjs
```
  if (!validation.valid) throw new Error("retention timing requires valid NarrationAlignmentV1; " + validation.errors.join("; "));
Error: retention timing requires valid NarrationAlignmentV1; missing artifact field: artifactType; missing artifact field: schemaVersion; missing artifact field: audio; missing artifact field: chapters; missing artifact field: provenance; artifactType mismatch; schemaVersion mismatch; audio must be 
```

## test_episode_flow.mjs
```
  FAIL fixture transcript yields word-level timings
  FAIL segment-only timing is refused instead of guessed
       The input did not match the regular expression /word-level/. Input:
'Error: timing source must resolve to videos/EP###/build/transcript under a project root: C:\\Users\\munya\\AppData\\Local\\Temp\\episode-flow-2hqa0D\\segment_only.json'
  ok   silence segments are demonstrably not editorial sections
  if (!match) throw new Error(`timing source must resolve to videos/EP###/build/transcript under a project root: ${transcriptPath}`);
```

## test_entity_manifest_drift.mjs
```
✖ entity cue drift is measured from the previous spoken beat, not accumulated estimates (13.2381ms)
✖ entity cue drift is measured from the previous spoken beat, not accumulated estimates (13.2381ms)
  Error: NarrationAlignmentV1 is missing for EP900
```

## test_gemini_embedding.mjs
```
  catch (error) { throw new QuotaUnknownError("Gemini quota configuration is unavailable", {causeCode: error.code || null}); }
GeminiAdmissionError [QuotaUnknownError]: Gemini quota configuration is unavailable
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
AssertionError [ERR_ASSERTION]: Gemini quota configuration is unavailable Gemini quota configuration is unavailable
  actual: false,
  expected: true,
```

## test_llm_cost.mjs
```
  ok   an unknown model is unpriced, not free
  ok   deprecated providers are not routable
  ok   cachedTokens exceeding promptTokens cannot produce a negative cost
  ok   quota lock permission errors fail as infrastructure, not unknown provider errors
  ok   identity follows the bytes, not the path -- mutated content is a different question
  FAIL runModelTask preserves typed completion failures and blocks an unchanged retry
```

## test_object_3d.mjs
```
  if (!cameraParams.valid) throw new RangeError(`invalid camera parameters: ${cameraParams.errors.join("; ")}`);
RangeError: invalid camera parameters: callouts variant requires a non-empty callouts array
```

## test_p00_capability_snapshot.mjs
```
  const error = new Error(code + " at " + path + ": " + message);
Error: SCHEMA_MISMATCH at $.treatments[0].requiredDataKinds: qualified treatment requires declared data kinds
```

## test_reuse_identity.mjs
```
AssertionError [ERR_ASSERTION]: build/tools/lib/checkpoint_store.mjs adds a reusable-result constructor; register and bind it through the shared helper
+ actual - expected
  actual: 'build/tools/lib/checkpoint_store.mjs',
  expected: 'build/tools/lib/media_pool_adapter.mjs',
```

## test_treatment_fixture_render.mjs
```
  if (!checked.valid) throw new Error(`treatment ${treatment.id} beat ${beatId}: invalid params: ${checked.errors.join("; ")}`);
Error: treatment stat-callout beat fixture-stat-callout-lower-third: invalid params: lower-third variant requires entityId; lower-third variant requires aligned startWordId/endWordId; lower-third variant requires at least 1000ms of readable word duration
```

## test_s06_authoring.mjs
```
AssertionError [ERR_ASSERTION]: research:evidence fixture route: node:internal/modules/esm/resolve:271
Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'C:\Users\munya\AppData\Local\Temp\s06-video1-authoring-vP6FIy\build\tools\lib\streaming_json.mjs' imported from C:\Users\munya\AppData\Local\Temp\s06-video1-authoring-vP6FIy\build\tools\lib\files.mjs
  actual: 1,
  expected: 0,
```

## test_s15_route_provenance.mjs
```
AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
  actual: false,
  expected: true,
```

## test_schema_check.mjs
```
  ok   an unimplemented keyword is REFUSED, not ignored
  ok   annotation keywords do not trip the unknown-keyword check
  ok   bounds, length, pattern, minItems and enum all assert
  ok   const, date-time, minProperties and uniqueItems assertions are enforced
  ok   local references resolve and retain the referenced assertions
  ok   assertValid throws with every error listed
```

## test_sot_voice_isolation.mjs
```
AssertionError [ERR_ASSERTION]: isolated CV Python environment must be installed
  actual: false,
  expected: true,
```

## test_spoken_text.mjs
```
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`cannot bind missing S06 authoring file ${relative}`);
Error: cannot bind missing S06 authoring file videos/EP999/build/transcript/narration_alignment.v1.json
```

## test_subject_tracking.mjs
```
  if (!asset?.sha256 || asset.sha256 !== params.trackingResult.sourceMediaHash) throw new Error("tracked-annotation: selected media hash must match TrackingResultV1.sourceMediaHash");
Error: tracked-annotation: selected media hash must match TrackingResultV1.sourceMediaHash
```

## test_treatment_carrythrough.mjs
```
      if (paramErrors.length) throw new EvidenceError("evidence_malformed", paramErrors);
EvidenceError: evidence_malformed: chart.treatmentParams.claimId is required; chart.treatmentParams.locale is required; chart.treatmentParams.numberFormat is required; chart.treatmentParams.durationSec is required; chart.treatmentParams.easing is required; chart.treatmentParams.missingDataPolicy is 
```

## test_w29_vis.mjs
```
AssertionError [ERR_ASSERTION]: real Real-ESRGAN 256->1024 run completes
+ actual - expected
  actual: 'unavailable',
  expected: 'enhanced',
```

## test_w27_sound_design.mjs
```
  if (!validation.valid) throw new Error("SFX timing requires NarrationAlignmentV1: " + validation.errors.join("; "));
Error: SFX timing requires NarrationAlignmentV1: unknown artifact field: segments; missing artifact field: artifactType; missing artifact field: schemaVersion; missing artifact field: audio; missing artifact field: words; missing artifact field: chapters; missing artifact field: provenance; artifact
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
