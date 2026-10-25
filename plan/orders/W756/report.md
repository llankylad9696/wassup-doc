# W756 report

## Status

The allowed Sketchfab search and transfer implementation is in place. W756 is **not fully accepted**: the P04 client cannot dispatch without a shared source-query declaration, and live qualification stopped at local preflight. I did not widen the worktree file allowlist or bypass either gate.

## Authority and execution

- Order: W756, user authority dated 2026-10-25; Opus director.
- Requested route: `gpt-6-luna`, xhigh.
- Returned model/effort, request/response IDs, and token usage: unavailable from this session surface.
- Protocol: Codex session in the named W756 worktree. No separate lane transport receipt was exposed.
- No commit was made.

## Implemented

- Added the Sketchfab model client and map entry in `build/tools/lib/provider_clients.mjs`.
- Added `build/tools/lib/providers/sketchfab_media.mjs` for downloadable search, licensed candidate filtering, relevance/likes ordering, thumbnail selection at or below 1280 pixels, technical limits, typed authentication/rate errors, and bounded archive extraction. The transfer helper keeps temporary archive URLs out of its result, validates glTF 2.0, prefers GLB, retains glTF dependencies, and hashes the extracted model bundle.
- Added only the Sketchfab row to `build/config/provider_registry.json`, `build/config/provider_contracts.json`, and `build/config/provider_rate_limits.json`.
- Added the recorded-exchange test `build/tools/test_w756_sketchfab_media.mjs`. Its search/rights/error and synthetic GLB/glTF transfer assertions run before the blocked P04 client assertion.

## Qualification result

The environment loader reported `SKETCHFAB_API_TOKEN` absent. The W287 command was run as ordered:

```text
node build/tools/provider_probe.mjs --live --provider sketchfab
sketchfab    FAIL    CAPABILITY_UNAVAILABLE
```

The provider docs audit has no Sketchfab entry, so the existing probe rejected the route before network access. It wrote a live FAIL receipt and identity. `validateQualificationReceipt` rejects that FAIL receipt because its required rights and technical evidence path arrays are empty. This does not qualify Sketchfab and does not prove an archive download. No provider request or media transfer was made.

Receipt SHA-256: `439e6074b18e6f369f7dcf2c3cbd4e2d9453e92eff57981330040f3ddf1c0142`

Identity SHA-256: `c42ade50956cfbd51691d031ae01ce9893b96f4696edca94c3fdbefe5f70d6b2`

The required live GLB proof also exceeds the current W287 probe bounds: its validator caps Sketchfab at three requests and 256 KiB per response, while two searches, Download API metadata, and the archive transfer require a larger bounded transfer allowance.

## Tests and checks

`git diff --check`, syntax checks for the Sketchfab module/client/test, and current Sketchfab provider-contract validation passed. The secret scan found no token value in changed artifacts; the credential was absent.

Of the 26 existing tests importing `provider_clients.mjs`, 24 passed:

`test_archival_sources.mjs`, `test_channel_portability.mjs`, `test_lexical_relevance.mjs`, `test_p04_frontier.mjs`, `test_page_renormalize.mjs`, `test_pexels_page_cursor.mjs`, `test_pixabay_video_preview.mjs`, `test_provider_cache_maintenance.mjs`, `test_provider_contract_schema.mjs`, `test_provider_contracts.mjs`, `test_provider_module_initialization.mjs`, `test_provider_page_reuse.mjs`, `test_provider_probe_receipt.mjs`, `test_provider_protected_context.mjs`, `test_w360_provider_probe_adapters.mjs`, `test_w365_provider_requests.mjs`, `test_w365_provider_transfers.mjs`, `test_w461_licensing_easing.mjs`, `test_w495_p04_sourcing.mjs`, `test_w529_p04_speed.mjs`, `test_w534_provider_yield.mjs`, `test_w536_provider_native.mjs`, `test_w725_p05_unjudged_pairs.mjs`, and `test_youtube_qualification_probe.mjs`.

The two existing failures were:

- `test_source_query_contract.mjs`: Sketchfab has no executable query contract in `build/tools/lib/source_query_contract.mjs`.
- `test_architecture_regressions.mjs`: the base checkout lacks `build/config/supervisor_side_lane.json`; this path is outside W756.

The W756 acceptance command, `node build/tools/test_w756_sketchfab_media.mjs`, fails at the P04 client call for the same missing source-query contract. The offline module and archive fixtures preceding that call completed.

## Changed paths

- `build/tools/lib/provider_clients.mjs`
- `build/tools/lib/providers/sketchfab_media.mjs` (new)
- `build/config/provider_registry.json`
- `build/config/provider_contracts.json`
- `build/config/provider_rate_limits.json`
- `build/tools/test_w756_sketchfab_media.mjs` (new)
- `plan/orders/W287/receipts/sketchfab.live.receipt.json` (W287 tool output; FAIL)
- `plan/orders/W287/receipts/sketchfab.live.identity.json` (W287 tool output)
- `plan/orders/W756/report.md` (this report)

SHA-256 for the implementation and configuration artifacts:

| File | SHA-256 |
|---|---|
| `build/tools/lib/provider_clients.mjs` | `621d38ca80238bf8e0c82451de2fe27a8cbf83ddef6a724fcc22ae0b52d45722` |
| `build/tools/lib/providers/sketchfab_media.mjs` | `abda08bdfcac4391f97a712920bdeaa394e63738bcb5b793af10b93ef2ddc66a` |
| `build/tools/test_w756_sketchfab_media.mjs` | `c0cdabdbfc9f153ad906669a10afd3dacce26df57b20f0d20f44e14a239ca207` |
| `build/config/provider_registry.json` | `2a169586f4cdb388eca9fa23697e4b37957e69d45ec19ed26e38f0eaa6309582` |
| `build/config/provider_contracts.json` | `910a3a2366173494150aeed592b516309e846adef1f0ba610b22fa709d0ee0f8` |
| `build/config/provider_rate_limits.json` | `dbaa33a4d8d956541bb4e5b0bd8cbf558b5d3bf8d7409f5d23f3ce6beb08c5df` |

## Shared-file rows reported, not edited

| Shared file | Row for its owner to add or confirm |
|---|---|
| `build/tools/lib/gate_file_tiers.mjs` | Classify `build/tools/lib/providers/sketchfab_media.mjs` and `build/tools/test_w756_sketchfab_media.mjs`. |
| `build/config/affected_tests.json` | Map the Sketchfab module and changed client/provider configs to `build/tools/test_w756_sketchfab_media.mjs`, retaining the existing provider-client tests listed above. |
| `build/config/rule_registry.json` | No new policy rule was added in this bounded order; confirm existing credential-redaction, rights, provider-qualification, and model-size rules cover this adapter. |
| `package.json` | No script row is needed; the acceptance command is the direct Node command above. |

## Blockers and next permitted action

The exact W756 file list excludes the following code/state owners required for end-to-end acceptance:

- `build/tools/lib/source_query_contract.mjs` needs a declared Sketchfab keyword-search contract. Without it, `searchProvider("sketchfab", ...)` fails before the new client runs.
- `build/config/provider_docs_audit.json` needs reviewed Sketchfab route evidence, and `build/tools/provider_probe.mjs` needs Sketchfab auth handling plus an end-to-end download qualification path. `build/tools/lib/provider_contracts.mjs` currently enforces the three-request/256-KiB W287 probe bounds.
- The production typed-transfer path in `build/tools/lib/p_provider_transfer.mjs` / `build/tools/lib/p_production_media_services.mjs` has no registered Sketchfab `model3d` materializer. The new module’s transfer helper is not currently called by that path.
- The environment loader must supply `SKETCHFAB_API_TOKEN` through its authorized credential source.

Next permitted action: issue a follow-up exact-path order for those owners and provide the credential through the existing environment loader. No source-query validator, qualification gate, or transfer gate was bypassed in W756.
