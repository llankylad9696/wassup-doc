# W751c implementation report

## Status

**Partial; not ready for release.** The requested commands pass, and the fixture emitted eight GPU contact sheets. The normal P10/P11 production path does not consume the new emission, two registry transition sheets are nearly blank, and `warm-grain` has no functional registry component in the checked-in source.

## Changes

- `build/tools/lib/generic_catalog_emission.mjs` now validates and copies registry files from `build/runtime/catalog-cache/<name>@<itemHash>/`, applies bound slots and channel brand tokens, emits block sub-composition markup or component markup/CSS/JS/timeline hooks, and verifies emitted cache hashes and chapter identity.
- `build/tools/p10_lock_compile.mjs` exports `compileP10CatalogGenericTreatment`, which exercises materialization and `verifyGenericCatalogChapter` against a chapter fixture. **This helper is not called from `produceP10`.** Current chapter HTML is emitted by `build/tools/lib/p_render_adapters.mjs`, outside this order's file allowlist, and does not consume these emissions.
- `build/treatments/catalog_adopted.mjs` adds a registry-source fragment compiler for the 17 requested IDs. Existing default renderer and validation paths remain in place; fact-bearing rendering code was not edited. The new test confirms those IDs select the native helper and fact-bearing IDs return `null` from it, but does not snapshot their old emitted bytes.
- `build/tools/render_catalog_adopted_fixture.mjs --only ...` now renders the legacy and native fixture compositions through the GPU wrapper and copies the before/after JPG contact sheets into the order's `proto/` directory.

## Acceptance commands

- `node build/tools/test_w751c_registry_native_emission.mjs` — PASS (block and component fixture verification; 17 configured source paths; 29 fact-bearing IDs stay on the legacy renderer path).
- `node build/tools/test_catalog_adopted_treatments.mjs` — PASS (46 registry/scene contracts).
- `node build/tools/render_catalog_adopted_fixture.mjs --only cut-the-curve,light-sweep-pass,grain-overlay,push-in` — PASS (`RENDERED`, four treatments, before/after GPU contact sheets).

Visual inspection found `cut-the-curve-after.jpg` and `light-sweep-pass-after.jpg` nearly blank; `grain-overlay-after.jpg` is very subtle, and `push-in-after.jpg` shows its registry text. The render command succeeding does not qualify these outputs as visually acceptable.

## Source and integration blockers

- `compositions/components/warm-grain.html` is a small catalog-adoption placeholder, not a functional registry component. Its adopted-config entry names a temporary example path; no functional pinned source is present in this checkout.
- The adopted-config source paths for `rack-focus` and `camera-dolly-zoom` are `compositions/rack-focus.html` and `compositions/camera-dolly-zoom.html`, rather than `compositions/components/<id>.html`.
- `build/config/hyperframes_registry_hashes.json` has no item source hashes for these entries. The native helper records the current file hash but cannot prove it matches immutable item bytes at pin `0.8.67`.
- P10 production output is a locked graph and chapter-input set; P11 assembles the chapter in `build/tools/lib/p_render_adapters.mjs`. That P11 integration file is not allowlisted here. The current P10 helper only proves fixture materialization, not production composition, CSP isolation, or merged script/timeline playback.

## Shared-file entries for collection

Do not apply these in this lane. Add the following at collection:

`build/tools/lib/gate_file_tiers.mjs` — add to `GATE_FILES_AUTO`:

```js
"build/tools/test_w751c_registry_native_emission.mjs",
```

`build/config/affected_tests.json` — add/merge these rows:

```json
[
  {"path":"build/tools/lib/generic_catalog_emission.mjs","tests":["build/tools/test_hyperframes_catalog.mjs","build/tools/test_w751c_registry_native_emission.mjs"]},
  {"path":"build/tools/p10_lock_compile.mjs","tests":["build/tools/test_w751c_registry_native_emission.mjs"]},
  {"path":"build/treatments/catalog_adopted.mjs","tests":["build/tools/test_catalog_adopted_treatments.mjs","build/tools/test_w751c_registry_native_emission.mjs"]},
  {"path":"build/tools/test_w751c_registry_native_emission.mjs","tests":["build/tools/test_w751c_registry_native_emission.mjs"]}
]
```

`build/config/rule_registry.json` — no new rule entry proposed. `package.json` — no script entry proposed; the order uses direct `node` commands.

## Execution metadata

- Order/model requested: W751c, `gpt-6-luna`, xhigh (per common order).
- Returned model, request/response IDs, and exact token usage: unavailable through this execution surface.
- Authority: bounded W751c work order; no authority expansion or production run.
- Start HEAD: `980c4854c2daf2f2733dba98bd56478ea6aa5a3e`.
- Next permitted action: issue a follow-up order that allowlists the P11 chapter assembler and the canonical source/hash repair for `warm-grain`, then add visual/runtime checks for the transition components.

## Contact-sheet SHA-256

```text
cut-the-curve-before.jpg  935739b96dae9cdb004eb35043321b4e127483765fd6148efc0f73541bfd4bcd
cut-the-curve-after.jpg   2972937a2d409979cc791507061eded300a3f91681a8634461c995c68279c4e2
light-sweep-pass-before.jpg 9d97e36bf1a05cc1475d276f3afc7868372c903fdac1fed426e0415468fc5fb1
light-sweep-pass-after.jpg  0bbaaee559550f6c81d95e88ee3c0339bb2d7923aca8e132380df86ef9ee71f9
grain-overlay-before.jpg  afb88b90389e3738f43edaca52472a498e5331a3de3340447f078a7440d3f5e6
grain-overlay-after.jpg   33ba4a6c050c6865310fc802ae321c1b8adce8ccd329db690b869c702ba96104
push-in-before.jpg        a4a540542eb760077cb5a744cbe64cfb6f1d6f400a19a3d75c1e7d1e457e1b8d
push-in-after.jpg         e0d4f69eead4e4a726fb8df155bcb6a69168823576b2d9acf83610275dae8dd9
```
