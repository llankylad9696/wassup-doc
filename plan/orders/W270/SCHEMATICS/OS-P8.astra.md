# OS-P8 — W415 offline migration-root proof and guarded writer
max_output_tokens: 12000; reserve at least 4200 for the final plain-Markdown lane report (the dispatch header controls report format).

Files:
build/tools/lib/provider_qualification_release.mjs
build/tools/lib/gate_integrity.mjs
build/tools/production_mode.mjs
build/tools/lib/provider_qualification_migration_root.mjs
plan/tools/plan_qualification_migration_root.mjs
plan/tools/record_qualification_migration_authorization.mjs
build/tools/test_provider_qualification_release.mjs
build/tools/test_provider_qualification_lineage.mjs
build/tools/test_provider_qualification_migration_root.mjs
build/tools/test_production_mode_migration_root.mjs
plan/tools/test_qualification_migration_cli.mjs

Sequence: after P7. Objective: generation-zero migration root with zero qualified providers, independent offline proof and read-only plan output.
Base: the then-current integrated main HEAD after P7, obtained by the director through a fresh isolated lane.sh worktree; the old W383 detached branch and dirty candidate are historical inputs only. Do not checkout, reset or write either tree. The director creates plan/orders/<lane-id>/<lane-id>-ORDER.md with Kind: implementation and Design pointing at this schematic, then dispatches plan/tools/lane.sh <order> <report> <log> gpt-6-luna 0; the lane stops after offline proof.
Forbidden: real ../channels/titanic-works writes, legacy cache/tag changes, release/gate pin edits, provider calls, invented authorization, force/default-genesis switch, shared Git common-dir test clone.
Preserve: W383 lineage ledger and anchor CAS, accepted qualification identity type separate from root, legacy mutable adoption cache as observed bytes only, no production qualification from root.
Exact exports in new library: planQualificationMigrationRoot({engineRoot,targetRoot,targetSlug,targetEpisode,releaseTag,engineTreeHash,projectionDigest,registryIdentityDigest}); validateMigrationRootAuthorization({record,manifestDigest,target}); commitQualificationMigrationRoot({plan,authorization,expectedAnchorOid,faultAfterPhase}); verifyQualificationMigrationRoot({root,target,manifestDigest}). Plan returns closed MigrationRootV1 with kind="migration-root", schemaVersion=1, target {slug,episodeId}, releaseTag, sourceCommit, engineTreeHash, projectionDigest, registryIdentityDigest, generation=0, qualifiedProviders=[], observedLegacyEvidence[] {path,sha256,bytes}, refName, anchorBlobSha256, ledgerPath, writeSet[], manifestDigest. Hash canonical bytes domain-separated. Existing accepted identity remains generation >=1; the root never grants a route.
Register all new P1-P8 evidence-policy modules, schemas and regression tests exactly once in the correct gate integrity tier, without re-pinning or lowering protection.
Authorization record has exact verbatim user text plus SHA-256 content hash, target slug/episode, manifestDigest, projectionDigest, releaseTag and engineTreeHash; refuse missing/other target/digest, even under standing generic episode authorization. No hand-edited record accepted; canonical authority-record writer only. Plan mode is pure read-only and prints exact proposed manifest, digest, ref, anchor blob bytes digest, ledger path and complete write set; no file, ref, lock or cache writes.
Export main(argv,deps) from plan_qualification_migration_root.mjs with only plan --engine-root <root> --target-root <root> --target-slug <slug> --episode <episode> --release-tag <tag> --output -; it prints the manifest JSON and makes no writes. Export recordMigrationRootAuthorization({verbatimUserStatement,approvedAt,plan,sourceMessageId,output}) from record_qualification_migration_authorization.mjs; allow only an actual captured user message and an output beneath target build/runtime/authorizations, store quote/hash/target/digests, refuse generic standing statement. The implementation lane tests this with synthetic user text only; it never records real authorization.
Writer checks named authenticated release/tag and target registry identity, verifies legacy bytes unchanged, creates ledger with fsync, CASes anchor ref, then writes cache; fault injection covers before ledger fsync, after ledger before ref, after ref before cache. Exact replay adds no row; different second root refuses. production_mode adoption commits lineage first, then manifest and success log; generation-one successor uses existing makeQualificationSuccessor and commitQualificationAcceptance. Real Titanic path is read-only in lane and test guards assert no opened write descriptor there.
Offline proof test builds independent Git repository in repository-contained short .tmp/t (git init + fetch refs/tags, no alternates/common dir), shapes old single-digest tags and legacy cache, verifies plan no-write, wrong authorization refusal, first root, replay, different root refusal, all three interruption recoveries, generation-one adoption and unchanged legacy bytes, zero qualified providers. Use process-only TEMP/TMP/TMPDIR under .tmp/t for nested-Git tests, restore afterward; never set global TEMP for suite.
Tests in test_provider_qualification_migration_root.mjs: "plan mode leaves files and refs byte-identical", "wrong target or digest refuses", "root creation and exact replay", "different second root refuses", "all three interruption phases recover", "generation-one successor preserves zero-root provider state", "real Titanic path is never opened for write". Tests in test_qualification_migration_cli.mjs: "plan CLI prints exact manifest and write set with no mutations", "record writer rejects a generic or altered statement", "record writer binds verbatim synthetic user message".
Stop after offline acceptance. Director later runs real target read-only plan, shows digest to user, obtains separate target-specific approval, then issues a new exact write order. No real-target mutation in this package.
Acceptance:
node --test build/tools/test_provider_qualification_release.mjs
node --test build/tools/test_provider_qualification_lineage.mjs
node --test build/tools/test_provider_qualification_migration_root.mjs
node --test build/tools/test_production_mode_migration_root.mjs
node --test build/tools/test_engine_release_train.mjs
node --test plan/tools/test_qualification_migration_cli.mjs
