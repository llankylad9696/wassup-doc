# W383 implementation amendment — projection-bound repair recognition
Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W383.astra.md
max_output_tokens: 4500
final_response_reserve_tokens: 1600

Implement only the final four sections titled `Astra correction: consume projection-bound releases for repair recognition (2026-10-06)`, `Astra fixture correction: satisfy authenticated reader preconditions (2026-10-06)`, `Astra fixture correction: preserve qualification input bytes in isolated repositories (2026-10-06)`, and `Astra correction: compare qualification target by exact fields, not JSON key order (2026-10-06)` in the design file. This is an exact implementation order, not a diagnosis task. Do not infer additional fixes, alter design decisions, widen scope, run any FIX/repair round, or change any other file. Use the existing W383 draft in this worktree as-is.

Files:
build/tools/lib/automatic_repair.mjs
build/tools/legacy/test_engine_release_train.mjs
build/tools/lib/provider_qualification_release.mjs
build/tools/test_provider_qualification_release.mjs

Exact changes: follow every bullet in all four Astra sections and the ten ordered projection-bound cases specified below. The production helper must select release evidence through `readAdoptedProviderQualification({root})`, bind it to the computed tree and accepted projection digest, preserve all current release/protected/ancestry checks, return `evidence.releaseFile`, and retain fail-closed null behavior. No tree-only fallback, directory scan, mutable adoption-JSON trust, qualification renewal, provider eligibility change, gate change, or production/channel mutation. The test corrects only its synthetic qualification inputs/current-episode context, retains the existing positive assertion, and adds the two reader-precondition negatives plus all ten projection-bound cases with per-mutation byte/ref restoration; no test mutations may be committed.

Before the test assertions, make these exact fixture corrections in the same allowed test file:

1. In `seedEngineRepo`, copy `build/config/provider_docs_audit.json` byte-for-byte from `repoRoot` alongside the existing qualification-policy copy, before initial fixture commit and release generation. Keep the existing isolated registry/contracts and all qualification rows absent.
2. In `runRelease`, immediately before constructing the qualification snapshot, read raw buffers from the fixture root for `build/config/provider_registry.json`, `build/config/provider_contracts.json`, `build/config/provider_docs_audit.json`, and `build/config/provider_qualification_policy.json`. Parse registry/contracts from those buffers and retain `inventoryBindings(registry, contracts)`. Build `receiptByteHashes = inventory.map(({providerId}) => ({providerId, hash: null})).sort((a,b) => a.providerId.localeCompare(b.providerId))`. Set the snapshot's `sourceHashes.registry`, `.contracts`, and `.docs` to SHA-256 of the matching raw buffers; set `.receipts` to SHA-256 of `Buffer.from(JSON.stringify(receiptByteHashes))`; set `policyHash` to SHA-256 of `policyBytes`. Preserve the existing inventory hash, generation/predecessor logic and absent rows. Do not add qualified rows, receipts, `docsHash`, live PASS or positive eligibility. Derive all values before protected evidence and tag creation; never mutate authenticated artifacts afterward.
3. In channel setup, after channel initialization/customization and before the first `adoptedEngineRelease(channelRoot)` assertion, use the existing helper to write `build/production_mode.json` as `JSON.stringify({episode: fixtureEpisode}, null, 2) + "\n"`. Keep it untracked; it exists only to provide the canonical reader's current-episode context.
4. Immediately after the existing positive recognition assertion, before the ten-case matrix, add two tests. First save raw production-mode bytes, remove only that file, assert strict null, restore exact bytes in `finally`, then call `assertRecognized()`. Next save raw docs-audit bytes, append one ASCII space, assert strict null, restore exact bytes in `finally`, then call `assertRecognized()`.

Keep the repair consumer unchanged. Apart from the exact target comparison in steps 7–8 below, keep the canonical qualification reader unchanged; the fixture setup and two reader-precondition negatives are in addition to all ten ordered matrix cases below.

5. Preserve exact raw qualification-input bytes in the two isolated synthetic repositories without changing tracked/global attributes. Define `qualificationInputPaths` as the exact four paths listed in the final Astra section. Add `preserveQualificationFixtureBytes(root)` that resolves `path.resolve(root, git(root, "rev-parse", "--git-path", "info/attributes"))`, creates its parent, preserves existing bytes with a separating LF when needed, and appends the exact four `/build/config/... -text` lines from that section. Call it in `seedEngineRepo` immediately after `git init` plus local Git config and before the first add/commit. Call it in channel setup immediately after independent channel `git init` plus local Git config and before checkout of `first.tagName`. Retain `core.autocrlf=true` for both repositories.
6. Immediately after first channel checkout, resolve `first.tagName^{commit}` and assert raw bytes for all four paths equal `gitBytes(engineRoot, "show", `${firstCommit}:${relative}`)`. Repeat after final sync using `fourthCommit`; also assert the installed projection's registry/contracts/docs/policy hashes equal `digest()` of the channel's corresponding raw buffers. Assert both repositories' `git config --get core.autocrlf` stays `true`. Keep every existing test and authority check.

7. In `build/tools/lib/provider_qualification_release.mjs`, in `validateProviderQualificationSnapshot`, replace only the current target comparison with:
   ```js
   if (
     target &&
     (
       !exactKeys(snapshot.target, ["slug", "episodeId"]) ||
       !exactKeys(target, ["slug", "episodeId"]) ||
       snapshot.target.slug !== target.slug ||
       snapshot.target.episodeId !== target.episodeId
     )
   ) errors.push("snapshot target does not match channel");
   ```
   Preserve preceding snapshot shape, target type, episode-format and canonical-slug validation. Do not normalize/coerce values, ignore extra fields, or alter projection bytes/digests.
8. In `build/tools/test_provider_qualification_release.mjs`, immediately after the existing complete-negative-inventory positive test, add `snapshot target identity ignores key order and rejects differing values or fields`. Use `base()`, `target` and `fixture`. Assert `{episodeId: fixture, slug: target.slug}` has reversed key order and validates when passed as expected target; assigning it to a fresh snapshot must also validate against `target`. For both expected-target and snapshot-target cases, each as a fresh fixture, assert validation fails and includes `snapshot target does not match channel` for changed slug `other-synthetic-channel`, changed episode `EP901`, extra `unexpected` key, and missing `episodeId`. Do not mutate shared fixtures or change existing assertions.

The existing release-train positive consumer assertion is end-to-end coverage through canonical lineage parsing. No target mismatch may be accepted by field comparison; do not change any gate, qualification, provider, release, lineage, or channel state.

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
