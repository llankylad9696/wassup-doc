Built isolated, offline-testable map, diagram, and 3D preview catalog adapters with deterministic IDs, normalized provenance and rights, and typed unavailable/defer results. Failures expose no partial candidates; unrelated S12 harvests remain independent. The 3D model URL stays metadata-only; S12 carries its image preview.

Files: [shared adapter](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W104D/build/tools/lib/pool_catalog_adapter.mjs>), adapters under `build/tools/media_adapters/{maps,diagrams,three_d}/`, offline fixtures under `build/tools/tests/fixtures/pool_catalog/`, and [acceptance test](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W104D/engine/tests/pool_catalog_adapters.test.mjs>). Registered gate files, affected tests, and the new rule.

Legacy proof: the fixture test confirms default dispatch preserves batch/item hashes, semantic identity, and artifact bytes; `pool_harvest` and shadow tests confirm journal bindings and fingerprints.

All requested checks passed: affected suite, architecture, rule registry, execution blueprint, syntax checks, and diff check. The pre-existing modified control packet was left untouched. No commit made.