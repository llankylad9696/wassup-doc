Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W383.astra.md

Implement order W383 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W383.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W383/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W383-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
NEW tests you write use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id;
never rewrite identities in existing tests.
STRICT SCOPE: change ONLY the files listed on the schematic Files: lines; any other changed file fails verification.
Do not change test expectations, fixtures, pinned hashes, assertions, package scripts, routes or docs unless the
schematic names that exact change. Do not tidy or "improve" anything else. Follow the instructions literally.

## Original order (context)
# W383 — channel-consumable provider qualification boundary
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

Director-side `node --test build/tools/legacy/test_engine_release_train.mjs` exposed two stale synthetic expectations and four production implementation bugs within the original allowlist; integration then showed `channel_sync.mjs` is an additional required release consumer. In `build/tools/legacy/test_engine_release_train.mjs`, the generated verifier emits `PASS fixture-${mode}`, but the strict parser accepts only actual `.mjs` test rows; change that output to `PASS build/tools/test_fixture.mjs 1ms`. The existing release-tag regex expects one digest, while W383 requires two; change it to `/^git tag -a engine-release-[0-9a-f]{64}-[0-9a-f]{64} -m/`. Keep the forged-suite assertion requiring the critical/suite output-digest refusal. In `build/tools/protected_validation_evidence.mjs`, preserve the entire Git tag annotation message after the first header/body separator when checking both metadata lines; resolve the peeled tag commit and use its SHA for all five `git show` reads to avoid Windows' path-length limit. The local `git()` helper currently trims stdout; add opt-in raw stdout while preserving trim-by-default, and use raw output only when hashing the exact tagged `provider_qualification_policy.json` blob. In `build/tools/engine_release.mjs`, previous-release discovery has the same two problems: `annotatedTagInfo` truncates the annotation after the first message paragraph, and evidence lookup uses the long dual-digest tag ref as a pathspec. Preserve the complete tag message and use the already-resolved 40-character peeled commit SHA for that lookup. Keep exact policy-hash, inventory, content and ancestry checks and do not weaken stress gating.

Astra has added `build/tools/channel_sync.mjs` to the allowlist because it still accepts only single-digest names and tree-only evidence. Update it to accept and verify only the canonical full dual-digest annotated tag and matching `build/releases/<tree>.<projection>.json`, read through the peeled 40-character commit SHA. Parse the entire annotation body; require exactly one valid matching binding for each digest. Reject legacy single-digest tags and tree-only legacy evidence without fallback. Preserve `--unreleased` as explicitly requested only. Bare-tree input may resolve only one fully verified dual-digest release; reject missing/ambiguous results. Extend the existing legacy release-train integration assertions to cover these routes and maintain channel-state preservation. Keep all existing protected and synchronization gates intact.

## Exact Windows path fix from director acceptance

The unique bare-tree acceptance now resolves and fully verifies the canonical dual-digest tag, but channel synchronization then fails on Windows with `git show refs/tags/<dual-digest-tag>:build/config/engine_tree_policy.json` (`Filename too long`). The annotated tag is valid; the long tag ref is still being passed as a tree-content ref after verification. In `build/tools/channel_sync.mjs`, keep `release.tag` and the full annotated tag ref for annotation/type/identity/provenance verification, but set `sourceRef` for every released result to its already-validated peeled `release.commit` SHA: explicit tag result uses `taggedRelease(...).commit`; bare-tree discovery uses `candidate.commit`. Pass that peeled SHA to `quiesceRuntimeState`, ancestry merge, and `overlayEngineRelease` so all tree/policy/runtime reads and checkout use the short commit ref. Keep unreleased mode on its existing explicitly selected branch ref. Do not change evidence or qualification checks. Rerun the exact named W383 acceptance commands; unique bare-tree and explicit tag integration must pass without Windows path-length errors, while channel-owned state preservation and legacy rejection remain covered.

The director rerun now passes the unique bare-tree lookup and proceeds to the later explicit-tag assertion, but fails at test line 467 because it still expects `synced-overlay`. The same test invokes bare-tree sync first, which correctly applies the release; the following explicit-tag call must therefore be `up-to-date`. In `build/tools/legacy/test_engine_release_train.mjs`, parse the bare-tree report and assert `synced-overlay` plus positive `runtimeStateUntracked` there. Change the later explicit-tag report expectation to `up-to-date`, and point the existing positive runtime-untrack assertion at the bare-tree report. Keep the channel-owned state and runtime preservation assertions after both calls. Do not change production behavior or weaken assertions.

## W388 Astra projection-transport decision

Astra decision: `plan/tools/ship_release.sh` owns packaging; `channel_sync.mjs` keeps its existing tagged-tree overlay; `production_mode.mjs` keeps canonical adoption. Force-add `build/audit/provider_qualification_release.json` beside `build/releases/<tree>.<projection>.json` in the same release commit, then annotate that commit. Apply same packaging to the isolated release-train fixture. Only approved schema-validated projection crosses this boundary; its exact bytes must equal verified evidence payload and digest. Git presence alone is insufficient. Never copy, commit, or embed raw W287 receipts. Full decision and test cases are recorded in `plan/orders/W388/W388.astra-report.md`.

Exact Luna changes within the `Files:` allowlist: in `plan/tools/ship_release.sh`, validate projection bytes against generated protected evidence, force-add only the exact projection and release-evidence paths, include those paths in explicit commit pathspec, compare staged/committed Git blob bytes without trimming or JSON reserialization, verify before tag, and validate existing tags before reuse without moving/repairing them. In `build/tools/protected_validation_evidence.mjs`, require the projection path to be a regular tagged blob and compare raw bytes to the verified packaged projection/digest; missing or mismatch fails before overlay. In `build/tools/legacy/test_engine_release_train.mjs`, keep projection ignored in fixture and force-add it only alongside each release evidence file; prove exact-byte transport, refusal for missing/tampered tagged blobs, overlay/adoption, tamper refusal preserving adoption record, channel/runtime preservation, and no raw receipt sentinels in release/channel. In `plan/tools/test_ship_release.mjs`, test exact two-path packaging, verification before tag/sync, reuse verification and refusal before sync/adoption. Named acceptance adds `node --test plan/tools/test_ship_release.mjs`; all four paths are now explicitly listed in the W383 schematic.

## W388 tagged-projection test path fix

Director `node --test build/tools/legacy/test_engine_release_train.mjs` failed at line 369 because the test called `git show <long-dual-digest-tag>:build/audit/provider_qualification_release.json`. In the test, peel first with `git rev-parse <tag>^{commit}` and read `<peeledCommit>:<projectionPath>`; retain tag annotation/type/identity checks. This is a Windows path-length repair, not a release-check change.

## W389 Astra projection lifecycle decision

Astra decision: Treat only `build/audit/provider_qualification_release.json` as an explicit, validated release candidate input in `engine_release.mjs`; do not make a projection-only predecessor commit in `ship_release.sh`. Preserve a clean committed engine baseline and refuse every other dirty path. Validate this candidate through existing W287 authorization/qualification rules, freeze exact bytes and hash for the invocation, run normal release validation, recheck candidate/baseline/unrelated changes, commit the exact projection beside evidence, verify committed blob digest, then tag. Failed attempts leave candidate visible and untagged; never stash, hide, restore or regenerate it to satisfy cleanliness. See `plan/orders/W389/W389.astra-report.md` for complete acceptance and stop conditions.

Exact Luna scope: existing `build/tools/engine_release.mjs` and `build/tools/legacy/test_engine_release_train.mjs` only. Add tests for valid initial candidate, valid same-engine successor, invalid/stale/malformed/nonminimal candidate, candidate modified after validation, staged candidate refusal, unrelated staged/unstaged/untracked change refusal, exact tagged-byte binding, channel overlay/adoption, and preserved predecessor tag. Keep W287 gates, tree identity, raw-receipt privacy, and all other clean-tree checks intact.
## Director-confirmed W389 implementation failure

Direct `node --test build/tools/legacy/test_engine_release_train.mjs` after the last lane still fails at the valid same-engine successor (line 440): `engine_release.mjs` rejects `M build/audit/provider_qualification_release.json` at its initial `repositoryStatus` check before validating the candidate. W389 is not implemented by merely tightening `protected_validation_evidence.mjs`; make the exact candidate-only dirty-state validation specified in the W383 schematic, then add the successor/refusal cases to the existing legacy release-train test. Do not change `plan/tools/ship_release.sh` into a projection-only predecessor commit. `test_channel_projects.mjs` also fails only because this machine has less than its hard disk floor; do not modify that test, disk policy, or gate. Director will rerun it only after available space meets policy.