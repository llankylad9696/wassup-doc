# W383 — channel-consumable provider qualification boundary
Kind: architecture
Worker: gpt-6-astra
max_output_tokens: 3000
final_response_reserve_tokens: 1100

Decision only. Do not edit engine code, run tests/providers, read receipt contents, copy W287 receipts, or change a gate. Use the bounded factual packet below; no large-file traversal. Return strict compact JSON and an exact Luna implementation schematic with its own `Files:` and named `Acceptance:` blocks. If the constraints conflict, state the conflict and stop rather than weakening qualification.

## Decision required

Specify the smallest canonical boundary that lets P00/P04/P05 consume current provider qualification in the Titanic Works channel while preserving every W287 evidence check and the existing S-system live-preflight behavior. The channel must not depend on `plan/orders/W287/receipts`, and raw director receipts must not be copied into the channel. Preserve the fail-closed result when evidence is unavailable or stale. Do not remove providers, treat a test fixture as proof, or make `S08`'s weaker availability proof stand in for W287.

## Bounded evidence packet from Luna's read-only audit

- At baseline `e9dcbf185a7c642b06f644f3ece8eed27287d424`, S08's canonical runtime is `build/tools/preflight_media_sources.mjs`. Its `probeOne` path performs bounded per-provider auth/response-shape probes and capability-lease classification (`:230-256`, `:295-323`). It writes `build/media_preflight_pass.json` only on PASS, bound to episode, four-hour expiry, provider registry/contracts/docs hashes, essential IDs, live-probe rows, and dynamic coverage (`:324-366`). `build/tools/lib/media_preflight_freshness.mjs:8-54` validates that projection's freshness, hashes, coverage, and row shape. This is channel-local live availability/coverage evidence; it does not itself establish W287 qualification.
- Current P calls `qualifyProviderRoutes` from `adaptS08ProviderPreflight` (`build/tools/lib/p_media_adapters.mjs:32-43`). It reads registry/contracts/docs plus `context.root/plan/orders/W287/receipts` (`:46-63`), requires a qualified zero-cost contract, current docs/query-limit source hashes, and a contract-bound live PASS receipt. `adaptS12ProviderFrontier` uses that result and marks absent/stale evidence `qualification-evidence-stale` (`:73-94`).
- `build/tools/lib/provider_qualification_evidence.mjs:116-147` validates the W287 receipt's schema, provider/contract binding, transaction hashes, declared evidence paths, rights/technical proof, timestamp, and live PASS for non-fixture routes. W287's probe writer stores per-provider receipts under `plan/orders/W287/receipts` (`build/tools/provider_probe.mjs:387-398`). No receipt contents were inspected.
- Scratch candidate `59d0050b4204eedd07b7975ff324ec44d5225103` is clean; the hardening `--critical` suite passed 40/40, but `--all` remains 314/326 with twelve named failures. The P00 canary has not passed. No validation evidence or gate reapproval exists.
- The active EP001 user delegation grants protected engineering repair, protected validation, and protected gate-repin in its stated scope. Do not infer production readiness from that authority.

## Required response

Decide ownership, transport, storage, freshness/revocation, and hash-binding for the channel-consumable evidence. Reuse the S08 probe/cooldown/defer behavior where compatible, but retain all W287 qualification criteria. State how the design avoids director-only path reads and how the engine release/channel sync carries or derives only the minimum needed facts without publishing raw qualification receipts inside the adopted channel. Specify exact implementation files and acceptance tests. No implementation is authorized by this design order.

No `.env` edits, secret output, provider/API/network calls, episode-state mutation, gate re-pin, release/adoption, media transmission, or inference spend.


## Later user-authorized implementation addendum (2026-10-05)

The design-only restriction above was superseded by the user's later direct request to harden the engine and run EP001, followed by this exact authority approval: "W287 snapshot; 4-hour offline bound (Recommended)". The W386 Astra decision now supplies the complete implementation schematic at plan/orders/W386/W386.astra-report.md. Luna is authorized to implement only the Files allowlist and exact changes copied into plan/orders/W270/SCHEMATICS/W383.astra.md, via lane_build W383 codex. Run only its named Acceptance commands. No extra files, gate weakening, provider deletion, .env edits, provider calls, media transfer, or episode/release/adoption changes are authorized by this addendum. If W386's stated stop condition occurs, stop and report the exact missing owner/interface.

## Exact fixture output repair within the approved schematic

Director-side `node --test build/tools/legacy/test_engine_release_train.mjs` exposed two stale synthetic expectations and four production implementation bugs within the already-listed files. In `build/tools/legacy/test_engine_release_train.mjs`, the generated verifier emits `PASS fixture-${mode}`, but the strict parser accepts only actual `.mjs` test rows; change that output to `PASS build/tools/test_fixture.mjs 1ms`. The existing release-tag regex expects one digest, while W383 requires two; change it to `/^git tag -a engine-release-[0-9a-f]{64}-[0-9a-f]{64} -m/`. Keep the forged-suite assertion requiring the critical/suite output-digest refusal. In `build/tools/protected_validation_evidence.mjs`, preserve the entire Git tag annotation message after the first header/body separator when checking both metadata lines; resolve the peeled tag commit and use its SHA for all five `git show` reads to avoid Windows' path-length limit. The local `git()` helper currently trims stdout; add opt-in raw stdout while preserving trim-by-default, and use raw output only when hashing the exact tagged `provider_qualification_policy.json` blob. In `build/tools/engine_release.mjs`, previous-release discovery has the same two problems: `annotatedTagInfo` truncates the annotation after the first message paragraph, and evidence lookup uses the long dual-digest tag ref as a pathspec. Preserve the complete tag message and use the already-resolved 40-character peeled commit SHA for that lookup. Keep exact policy-hash, inventory, content and ancestry checks and do not weaken stress gating. Run the schematic's named acceptance command.
