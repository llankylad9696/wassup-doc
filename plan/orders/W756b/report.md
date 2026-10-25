# W756b report

## Status

The offline Sketchfab search, qualification, extraction, and typed transfer fixtures pass. The P04 search route is declared and the Sketchfab provider probe can prove a bounded GLB/glTF fetch from recorded fixtures.

W756b is **not fully end-to-end accepted**. The repository's P08 materialization boundary still rejects `model3d` before it can produce an accepted P materialization: `p_production_media_services.mjs` excludes it from its media-kind allowlist, `p05_pair_checks.mjs` excludes it from P-source materialization, and `build/schemas/PCandidateMaterializationV1.schema.json` has no `model3d` media kind. The latter two files were outside this order's file list. I left those gates unchanged. A follow-up exact-path order is needed to admit a typed model artifact through P08 and confirm its use by the object-3d render treatment.

## Authority and execution

- Order: W756b, user authority dated 2026-10-25; Opus director.
- Requested route: `gpt-6-luna`, xhigh. Returned model/effort, request/response IDs, and token usage are unavailable from this session surface.
- Protocol: Codex implementation session in the named W756 worktree; no separate lane transport receipt was exposed.
- No commit was made. No live provider requests were made; the probe acceptance is fixture-backed. Live W287 qualification remains the director's step in the main checkout.
- The pre-existing W287 receipt and identity files and `plan/orders/W756/report.md` were present in the starting status and left untouched.

## Implemented

- Added a keyword-only Sketchfab source-query contract. It binds the model media type, `downloadable=true`, and the complete CC0, CC BY, and CC BY-SA filter set. P04 query identity also binds the face-count and archive-size limits.
- Kept only downloadable CC0, CC BY, and CC BY-SA candidates. Non-downloadable, non-CC, oversized, over-face-limit, and incomplete records receive typed rejection codes.
- Added the Sketchfab docs-audit row, token authentication through the existing environment loader, and a live qualification path that performs six license-filtered searches, one download-info request, and one bounded archive request. Sketchfab has a per-provider allowance of eight requests and fifty million response bytes; the global default response bound remains unchanged. Archive bytes are streamed with a hard cap and the API token is not forwarded to S3.
- Registered the typed Sketchfab model materializer in the P production media service path. It validates extracted GLB/glTF files and dependencies, preserves archive and bundle checksums, and carries license, author, attribution, and model URL in the transfer evidence. Model bytes bypass the durable episode media CAS.
- Extended `test_w756_sketchfab_media.mjs` with offline recorded fixtures for query dispatch, license exclusions, bounded extraction, typed transfer metadata, and the complete qualification transcript.

## Verification

Passed:

- `node build/tools/test_w756_sketchfab_media.mjs`
- `node build/tools/test_source_query_contract.mjs`
- `node build/tools/test_provider_contracts.mjs`
- `node build/tools/test_provider_probe_receipt.mjs`
- `node build/tools/test_w753d_keyed_adapters.mjs`
- Syntax checks for all changed JavaScript modules and the W756 test, JSON parsing for all four provider configs, and `git diff --check`.

The 26-test inherited provider-client regression list produced 25 passes and one unrelated failure:

| Result | Test |
|---|---|
| PASS | `test_archival_sources.mjs` |
| PASS | `test_channel_portability.mjs` |
| PASS | `test_lexical_relevance.mjs` |
| PASS | `test_p04_frontier.mjs` |
| PASS | `test_page_renormalize.mjs` |
| PASS | `test_pexels_page_cursor.mjs` |
| PASS | `test_pixabay_video_preview.mjs` |
| PASS | `test_provider_cache_maintenance.mjs` |
| PASS | `test_provider_contract_schema.mjs` |
| PASS | `test_provider_contracts.mjs` |
| PASS | `test_provider_module_initialization.mjs` |
| PASS | `test_provider_page_reuse.mjs` |
| PASS | `test_provider_probe_receipt.mjs` |
| PASS | `test_provider_protected_context.mjs` |
| PASS | `test_source_query_contract.mjs` |
| PASS | `test_w360_provider_probe_adapters.mjs` |
| PASS | `test_w365_provider_requests.mjs` |
| PASS | `test_w365_provider_transfers.mjs` |
| PASS | `test_w461_licensing_easing.mjs` |
| PASS | `test_w495_p04_sourcing.mjs` |
| PASS | `test_w529_p04_speed.mjs` |
| PASS | `test_w534_provider_yield.mjs` |
| PASS | `test_w536_provider_native.mjs` |
| PASS | `test_w725_p05_unjudged_pairs.mjs` |
| PASS | `test_youtube_qualification_probe.mjs` |
| FAIL | `test_architecture_regressions.mjs` — the base checkout is missing `build/config/supervisor_side_lane.json`, which its gate-manifest check requires. This file is outside W756b's allowed paths. |

The direct offline probe fixture returns PASS after the six searches, download-info response, and bounded GLB fetch. This is not a live qualification receipt and does not qualify the production route.

## Changed paths

- `build/config/provider_contracts.json`
- `build/config/provider_docs_audit.json`
- `build/config/provider_rate_limits.json`
- `build/config/provider_registry.json`
- `build/tools/lib/p_production_media_services.mjs`
- `build/tools/lib/p_provider_transfer.mjs`
- `build/tools/lib/provider_clients.mjs`
- `build/tools/lib/provider_contracts.mjs`
- `build/tools/lib/providers/sketchfab_media.mjs` (new)
- `build/tools/lib/source_query_contract.mjs`
- `build/tools/provider_probe.mjs`
- `build/tools/test_w756_sketchfab_media.mjs` (new)
- `plan/orders/W756b/report.md` (this report)

SHA-256 evidence for implementation and configuration artifacts:

| File | SHA-256 |
|---|---|
| `build/config/provider_contracts.json` | `38445ae275c9e23899aa167486b16461a0bc1b2e76fab3e9cc3fa2bf00bcc82f` |
| `build/config/provider_docs_audit.json` | `a9c99abf119989fd71df08a52bfc80e655c171eb79adec25fc4615dc9e634044` |
| `build/config/provider_rate_limits.json` | `dbaa33a4d8d956541bb4e5b0bd8cbf558b5d3bf8d7409f5d23f3ce6beb08c5df` |
| `build/config/provider_registry.json` | `2a169586f4cdb388eca9fa23697e4b37957e69d45ec19ed26e38f0eaa6309582` |
| `build/tools/lib/p_production_media_services.mjs` | `4a8a0556b6fa91a7277fc61a6cf6a744bd17b29bf9b7f8ee6f6d434d3081926f` |
| `build/tools/lib/p_provider_transfer.mjs` | `dc85ed467423b7d4c910f683fba80972558e76b76c1ec482b9e44fd6cfe92b43` |
| `build/tools/lib/provider_clients.mjs` | `4c6a929ad5cd6bef660fd51728d7d2d4d1b961ab55bdffc85809d440d10eb5f8` |
| `build/tools/lib/provider_contracts.mjs` | `a0c3852d445097f18c429981693dfe2621626cdfa8141acbcf43da807a27f0e0` |
| `build/tools/lib/providers/sketchfab_media.mjs` | `85d2dd9110fbe65728778a46afa41d5c1cd97be9f8f9f6e1038473c12c1abac9` |
| `build/tools/lib/source_query_contract.mjs` | `f9baecff867222f0f5c5f8fc58a06c22a376b20b70a05ab9e3a99e1afe488219` |
| `build/tools/provider_probe.mjs` | `c2c6efcb43146829f9b7ef0aa0fcc8a7f29febe11a0ef157cbd970701d7ae4bf` |
| `build/tools/test_w756_sketchfab_media.mjs` | `b85d37943c3fda0a410f22a2869354454e70618738d105631111207aa8f67de5` |

## Shared-file rows reported, not edited

| Shared file | Row for its owner to add or confirm |
|---|---|
| `build/tools/lib/gate_file_tiers.mjs` | Classify `build/tools/lib/providers/sketchfab_media.mjs` and `build/tools/test_w756_sketchfab_media.mjs`. |
| `build/config/affected_tests.json` | Map the Sketchfab module, provider configs, source-query contract, provider probe/client, and P transfer files to the new acceptance test and existing provider-client regressions above. |
| `build/config/rule_registry.json` | No new policy was introduced; confirm the existing credential redaction, rights, provider qualification, bounded transfer, temporary-media, and checksum rules cover Sketchfab. |
| `package.json` | No script row is needed; the acceptance command is the direct Node command above. |

## Blockers and next permitted action

The offline Sketchfab provider path is ready for the director's live W287 qualification. The production model materialization chain needs a separate exact-path order covering at least `build/tools/lib/p05_pair_checks.mjs` and `build/schemas/PCandidateMaterializationV1.schema.json`, plus the `model3d` media-kind guard in `build/tools/lib/p_production_media_services.mjs`. That order should include the P08 evidence contract and object-3d treatment input checks so the extracted model file and its credit reach the P10/P11 consumer.
