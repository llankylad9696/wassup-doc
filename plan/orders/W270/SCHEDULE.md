## Wave 1 — start immediately
Start in parallel:
- **W272** baseline
- **W273** RunConfig/artifacts
- **W276** capability registry
- **W284** channel proposal
- **W286** provider contracts
- **W293** ScriptPackageV2
- **W294** word alignment adapter

## Wave 2 — after immediate prerequisites
Start:
- **W274** after W273
- **W275** after W273–W274
- **W277** after W276
- **W287** after W286
- **W288** after W286
- **W290** after W286
- **W295** after W293–W294
- **W285** after W284/W276, subject to user approval

## Wave 3 — qualification and execution infrastructure
Start:
- **W278–W282** in parallel after W277
- **W289** after W275/W286–W288
- **W291** after W290/W276/W287
- **W296** after W285/W293–W295

Keep the maximum at 10 by scheduling W278–W282 in two batches if needed.

## Wave 4 — all-treatment closure and sourcing
Start:
- **W283** after W278–W282
- **W297** after W287–W289/W296
- **W292** after W291
- **W298** after W292/W296/W297
- **W304** after W298/W281

## Wave 5 — compile and canary
Start:
- **W300** after W288/W292/W298/W304
- **W301** after W294/W297/W298
- **W302** after W298–W301

## Wave 6 — final integration
Start:
- **W303** after W283/W285/W300/W302

Director then runs the integration-only suites, in order:

1. Synthetic P00–P10 pipeline.
2. Provider pagination crash-resume.
3. Malformed rights/MIME/direct-URL tests.
4. No-fabricated-ID and tracking-failure tests.
5. 3D reachability and treatment qualification checks.
6. Hoover chapter canary from the retained post-voice boundary.
7. Full Hoover restart only if all mandatory gates pass.

Final timing source is **validated word-level `NarrationAlignmentV1`**. No phoneme aligner or phoneme gate is part of this build.
