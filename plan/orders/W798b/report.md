# W798b report

## Changes

- Components now share `registryComponentMarkup` in fixture mounting and P10 chapter materialization. Each pasted component is written to `compositions/<instance>.html` inside a `<template>` with a sized `#root`, component styles and scripts, and a paused timeline registered under the scene composition ID. The component timeline integration comment is applied there. The root chapter contains the timed scene host only. P10 records and verifies the generated scene path and content hash.
- Block fixture hosts now match the captured `hyperframes add --json` host, including its dimensions and duration, without extra clip or variable attributes. Fixture rendering keeps the project and host at native dimensions; the previous 640-pixel resize and root transform are removed.
- Qualification reads hash-bound docs-route evidence. A nondeterministic official block route adds a typed `item-nondeterministic` failure, so local fixture determinism cannot turn that item into PASS.
- Captured snippets, `check --json` summaries, snapshot hashes, and fixture parity measurements are in `build/tools/fixtures/w798/docs_route/`. Temporary snapshot and project media were removed.

## Docs-route proof

Both reference projects used HyperFrames `0.8.200`, `hyperframes init --non-interactive --resolution landscape`, the unmodified snippet from `hyperframes add <name> --no-clipboard --json`, and `hyperframes check --json`. Both checks returned `ok: true`, `browserSkipped: false`, and zero layout, runtime, motion, and craft errors. Each has one lint warning, `studio_missing_editable_id`, because the official snippet has no `id`. HyperFrames could not write its user-cache history (`EPERM`); this did not affect the check result.

Captured snippets:

```html
<div data-composition-id="carousel-circle-5" data-composition-src="compositions/carousel-circle-5.html" data-duration="6" data-width="1920" data-height="1080"></div>
<div data-composition-id="carousel-orbit-2" data-composition-src="compositions/carousel-orbit-2.html" data-duration="6" data-width="1920" data-height="1080"></div>
```

The official [block wiring guide](https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes-registry/references/wiring-blocks.md) documents this `data-composition-src` host pattern. The captured CLI route follows the [HyperFrames CLI reference](https://hyperframes.heygen.com/packages/cli).

`carousel-circle-5` produced different hashes at `1.98`, `3.96`, and `5.4` seconds between the two docs-route snapshot runs; `0.3` seconds matched. Its evidence records `deterministic: false`. `carousel-orbit-2` matched at all four times and records `deterministic: true`.

For frame parity, I also took fixture-route snapshots through `writeCatalogMountProject` at the same four times. The docs-route PNGs include a static 18-pixel top band; after cropping that band, orbit matches the fixture pixel-for-pixel at all four timestamps. Circle is visually aligned and measures 83.13–95.95 dB PSNR against the first docs run, with fewer than 0.04% of channel bytes differing. Its docs route still fails F5 at three timestamps, so the item remains failed closed. Per-frame PNG hashes and crop measurements are recorded in each `fixture-parity.json`.

## Live five-item proof

Command:

```text
node build/tools/qualify_catalog_items.mjs --only blur-out-up,carousel-circle-5,carousel-orbit-2,aurora-drift,caption-highlight
```

The run completed with `pass=0 fail=1 unreviewed=4 skipped=0`. All five fixture checks passed with `hyperframesCheck.errors: []`, local F5 passed, and all rendered samples were `1920x1080`. The circle remains FAIL because its official docs route is nondeterministic; it is not reported as PASS.

| Item | Status | Typed cause | Remaining item-check findings |
|---|---|---|---|
| `blur-out-up` | UNREVIEWED | none | `hyperframesCheck.errors: []`; F5 PASS |
| `carousel-circle-5` | FAIL | `item-nondeterministic` | `hyperframesCheck.errors: []`; local F5 PASS; docs route differs at `1.98`, `3.96`, and `5.4` seconds |
| `carousel-orbit-2` | UNREVIEWED | none | `hyperframesCheck.errors: []`; F5 PASS; docs route deterministic |
| `aurora-drift` | UNREVIEWED | none | `hyperframesCheck.errors: []`; F5 PASS |
| `caption-highlight` | UNREVIEWED | none | `hyperframesCheck.errors: []`; F5 PASS |

The four UNREVIEWED statuses have this remaining review reason verbatim: `the pinned reviewer gemini-3.5-flash-lite did not answer all 3 votes (credential-required); no substitute model is allowed`. It is independent of the item checks. The docs-route warning on each block is verbatim: `<div data-composition-id="carousel-circle-5"> has no id, so Studio cannot use a stable edit target for its timeline and canvas controls.` The orbit warning is the same message with `carousel-orbit-2`.

The live contact sheets are `build/qualification/catalog_items/contact_sheets/carousel-circle-5.jpg` and `build/qualification/catalog_items/contact_sheets/carousel-orbit-2.jpg`; both show the native full-frame composition.

## Tests

All requested checks passed:

- `node build/tools/test_w798_fixture_scaffold.mjs`
- `node build/tools/test_w791_catalog_conformance.mjs`
- `node build/tools/test_w771_catalog_harness.mjs`
- `node build/tools/test_w751c_registry_native_emission.mjs`
- `node build/tools/test_p07_p11_pipeline.mjs`
- `node build/tools/test_w796_render_contract.mjs`
- `node build/tools/test_upstream_conformance.mjs`
- `node build/tools/test_rule_registry.mjs`
- `node build/tools/test_architecture_regressions.mjs`

## Worktree state

No commit was made. `build/config/hyperframes_catalog_index.json` is restored byte-for-byte from `HEAD`. The five live qualification records and contact sheets remain uncommitted as ordered. The already-dirty paths `build/config/affected_tests.json`, `build/tools/lib/gate_file_tiers.mjs`, and `build/qualification/catalog_items/intake.json` were present at start and remain uncommitted; the required live qualification may have refreshed `intake.json`. `git checkout -- build/config/hyperframes_catalog_index.json` could not create `.git/worktrees/W798/index.lock` because the shared `.git` directory is read-only in this lane; the worktree file was restored with the bytes returned by `git show HEAD:<path>`, and `git diff --` confirms no index-file difference.
