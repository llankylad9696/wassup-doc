# W449 qualification lineage bootstrap (director, 2026-10-09)

Problem (verified on HEAD after W425 merge b920c2d): the first ship cannot start.
- ship_release.sh:69 reads readQualificationPredecessor -> QUALIFICATION_LINEAGE_MIGRATION_REQUIRED.
- W425 planner (plan/tools/plan_qualification_migration_root.mjs) requires a dual-digest release tag
  engine-release-<engineTreeHash>-<qualificationProjectionDigest> (provider_qualification_migration_root.mjs:20);
  only legacy single-digest tags exist (latest engine-release-28e1a2b3...).
- A dual-digest release needs build/audit/provider_qualification_release.json (engine_release.mjs:349
  QUALIFICATION_CANDIDATE_PATH), which does not exist; export_provider_qualification.mjs:63 builds it as a successor of
  readQualificationPredecessor -> needs the lineage. Circular.
Required (architect to specify exactly, then Luna): a genesis path that is safe and explicit:
1. export a generation-0 projection with predecessor {null,null,null} and ZERO qualified providers (DECISIONS
   "Lineage": generation-zero root only with a target-specific user approval of the exact manifest) without a
   lineage - only via an explicit genesis flag that refuses when any lineage/anchor exists;
2. engine:release with that candidate -> dual-digest tag;
3. W425 plan (read-only) on ../channels/titanic-works -> manifest digest shown to the USER -> exact user approval
   recorded (record_qualification_migration_authorization.mjs) -> writer commits the migration root;
4. export generation-1 successor with the real qualified providers (incl. YouTube promoted afc96fb) -> engine:release
   -> ship_release.sh titanic-works EP001 (adopt-release performs the delegated re-pin).
Write it as a runbook script (plan/tools/bootstrap_qualification_lineage.sh) with dry-run, each step idempotent and
refusing on any existing lineage. Read ship_release.sh, engine_release.mjs, export_provider_qualification.mjs,
provider_qualification_release.mjs, provider_qualification_migration_root.mjs and their tests first.

Scope: see schematic plan/orders/W270/SCHEMATICS/W449.astra.md (architect, 2026-10-09). It also covers two gaps this order did not name: the normal export refuses after a migration root (export_provider_qualification.mjs:23 -> readAdoptedProviderQualification), and the migration-root ledger must be committed in the channel (research/** is channel-owned; ship_preflight refuses dirty channel-owned files).
