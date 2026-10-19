# W680 report

## Work completed

- Step 1: `searchInternetArchive` reads `p05_demand.json` once for video searches, filters rendition candidates, selects the smallest file meeting the first configured review height under the transfer cap, falls back to the largest under-cap file, and rejects items with no eligible rendition. The selected file supplies the candidate's URL and technical fields.
- Step 2: Preview frame URLs are selected evenly, encoded by path segment, and bounded to six HTTPS URLs in the archival adapter and candidate normalizer. The adapter and normalizer changes are present, but the candidate schema rejects the new metadata field; this step cannot pass its required normalization check within W680's allowed files.
- Step 3: Internet Archive native and default queries retain the leading `(<terms>)` group and add title, subject, or description field scope.
- Step 4: Added the offline fake-request test and registry row. The test reaches CandidateV2 normalization and currently fails because the schema does not declare `previewFrames`.

## Stop condition

`build/schemas/CandidateV2.schema.json:117` sets `transferRecipe.providerMetadata.additionalProperties` to `false`; its declared properties end at line 134 and do not include `previewFrames`. `normalizeCandidateV2` therefore throws `unexpected property "previewFrames"`. The schema is not in the W680 write set. Per the order, work stops here rather than changing the schema or inventing another storage path.

## Acceptance

- `node --check` on all changed `.mjs` files: **PASS**
- `node build/tools/test_w680_ia_renditions.mjs`: **FAIL** — CandidateV2 schema rejects `transferRecipe.providerMetadata.previewFrames`.
- `node build/tools/test_archival_sources.mjs`: **PASS**
- `node build/tools/test_p04_discovery_routing.mjs`: **PASS**
- `node build/tools/test_rule_registry.mjs`: **PASS**
- `node build/tools/test_architecture_regressions.mjs`: **PASS**
- `git diff --check`: **PASS**

The focused test must be rerun after the schema owner adds the bounded HTTPS `previewFrames` array to `CandidateV2.schema.json` and its associated schema versioning/gate evidence as authorized.
