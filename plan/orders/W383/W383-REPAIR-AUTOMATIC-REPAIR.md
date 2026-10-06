# W383 implementation amendment — projection-bound repair recognition
Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W383.astra.md
max_output_tokens: 4500
final_response_reserve_tokens: 1600

Implement only the final section titled `Astra correction: consume projection-bound releases for repair recognition (2026-10-06)` in the design file. This is an exact implementation order, not a diagnosis task. Do not infer additional fixes, alter design decisions, widen scope, run any FIX/repair round, or change any other file. Use the existing W383 draft in this worktree as-is.

Files:
build/tools/lib/automatic_repair.mjs
build/tools/legacy/test_engine_release_train.mjs

Exact changes: follow every bullet and all ten ordered fixture cases in that Astra section. The production helper must select release evidence through `readAdoptedProviderQualification({root})`, bind it to the computed tree and accepted projection digest, preserve all current release/protected/ancestry checks, return `evidence.releaseFile`, and retain fail-closed null behavior. No tree-only fallback, directory scan, mutable adoption-JSON trust, qualification renewal, provider eligibility change, gate change, or production/channel mutation. The test keeps the existing positive assertion and adds all specified positive/negative cases with per-mutation byte/ref restoration; no test mutations may be committed.

Implementation details for the ten new fixture cases:

Use existing `write`, `git`, `gitBytes`, `channelRoot`, `fixtureEpisode`, `fourth` and `engineAnchorOid` helpers/values. Define `selectedPath = fourth.releaseFile`, `projectionPath = "build/audit/provider_qualification_release.json"`, `gatePath = "build/gate_manifest.json"`, `ledgerPath = research/channel/provider-qualification/${fixtureEpisode}/lineage.jsonl`, `legacyPath = build/releases/${fourth.engineTreeHash}.json`, and `flipHash(value) => (value[0] === "0" ? "1" : "0") + value.slice(1)`. Define `assertRecognized()` to call `adoptedEngineRelease(channelRoot)` and assert `engineTreeHash`, `sourceCommit`, `tagName`, and `evidencePath` exactly equal `fourth.engineTreeHash`, `fourth.evidence.sourceCommit`, `fourth.tagName`, and `fourth.releaseFile`. Call it before mutations, after each restoration, and at the end. Save source files as raw Buffers; each mutation has its own `try/finally`, restoring exact bytes. Restore previous bytes for existing files; remove only the exact newly-created file otherwise. Never stage or commit test mutations.

Add these cases immediately after the existing positive line-820 assertion, in order:

1. Same-tree decoy: write `build/releases/<tree>.<flipHash(actualProjectionDigest)>.json` containing selected evidence with only `qualificationBinding.projectionDigest` changed to the alternate digest. Keep selected evidence intact, call `assertRecognized()`, restore/remove the decoy.
2. No legacy fallback: copy selected evidence bytes to `legacyPath`, remove only `selectedPath`, assert `adoptedEngineRelease(channelRoot) === null`, then restore selected and prior legacy bytes.
3. Projection tamper: append one ASCII space to original raw projection bytes, assert null, restore exact bytes.
4. Binding mismatch: change only selected evidence `qualificationBinding.projectionDigest` to `flipHash(originalDigest)`, write at original selected path, assert null, restore exact bytes. Do not recompute hashes.
5. Release identity mismatch: change only selected evidence `releaseIdentityHash` to `flipHash(originalHash)`, assert null, restore exact bytes.
6. Unverifiable tag: save `refs/tags/<fourth.tagName>` and its exact tag-object OID with `git rev-parse --verify`; delete only the channel repo ref with `git update-ref -d <tagRef> <savedOid>`; assert null. In `finally`, restore the same OID with `git update-ref <tagRef> <savedOid> <zeroOid>`, where zeroOid is forty or sixty-four zeroes according to `git rev-parse --show-object-format`, then assert restored OID equals savedOid. Never modify engineRoot's tag or create a replacement tag object.
7. Missing lineage: remove only `ledgerPath`, leave the anchor intact, assert null, restore exact ledger bytes.
8. Mismatched lineage: change only the final ledger row's `acceptedIdentity.projectionDigest` with `flipHash`; write rows with LF terminators while leaving entry hashes and anchor unchanged; assert null, restore exact bytes.
9. Engine-owned gate mismatch: require `fourth.evidence.protectedFiles["build/tools/lib/autopilot_supervisor.mjs"]` and prove the path is engine-owned. Change only that file's hash in `gatePath` using `flipHash`, assert null, restore exact manifest bytes.
10. Channel-owned difference: without mutation, prove `production/CHANNEL_PROFILE.md` is channel-owned and its manifest hash differs from `fourth.evidence.protectedFiles["production/CHANNEL_PROFILE.md"]`; call `assertRecognized()`.

After all cases, assert the engine qualification anchor still equals `engineAnchorOid` and call `assertRecognized()` again. No new test file, production initialization, qualification renewal, gate change, or channel-state change.

Acceptance:
node --test build/tools/legacy/test_engine_release_train.mjs
node --test build/tools/test_auto_repair_runner.mjs
node --test build/tools/test_provider_qualification_release.mjs
node --test build/tools/test_provider_qualification_lineage.mjs

Run only these named commands. If the Luna environment cannot execute child processes, report that limitation and stop; the director will run the same commands. Do not edit `.env`, call providers, change episode state, or commit.
