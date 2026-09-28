Completed the offline S17–S22 dry run in W112 and fixed every defect it exposed.

- **S17:** Architecture validation missed the configured image adapter because its route slug differed from the filename. Added normalized route lookup.
- **S21:** A clean reviewed revision could not lock because the workflow never promoted it to `final.json`. Added hash-bound promotion and declared the artifact.
- **S22:** Fixed pacing initialization, native-scene compilation with zero media files, transcript path handling, cue timing and spelling, and empty-item handling for narrative scripts.

`test:affected -- --base HEAD` passed all 21 selected tests. The full offline workflow passed through S22; touched `.mjs` files passed `node --check`.

The [findings report](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W112/plan/orders/W112/W112-DRYRUN-P6P8.report.md>) has the stage-by-stage symptoms, causes, and regressions. The positive-residual S17 generation branch was skipped because the fixture had zero terminal misses; fixture standards do not certify production visual quality.