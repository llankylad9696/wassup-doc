# W484 batch the git reads of provider-qualification lineage verification (first call per process ~100 s)

Kind: complex

START FROM: HEAD (4df0b9f or later). 7343ef7 added in-process memos: validateReleaseEvidence (provider_qualification_
release.mjs) and verifyAnnotatedReleaseEvidence (protected_validation_evidence.mjs) are cached by (tag object, HEAD);
computeEngineTreeHash is cached by object id. Repeat calls are now 7 s; the FIRST call per process is still ~100 s in
the 10-row EP001 channel (each lineage row: ~15 separate `git` spawns + two ls-tree tree hashes; Windows spawns are
~100-500 ms each under load). Every P-stage process (P04, P05, P06, P08, supervisor) pays the first call.

Facts: build/tools/lib/git_batch.mjs already provides readGitObjects(root, specs) / readGitObjectSizes over one
`git cat-file --batch` process (used by channel_sync, engine_release, protected_validation_evidence since W478).
The per-row reads are: rev-parse <tag>^{commit}, cat-file -t <tag>, for-each-ref contents of the tag, rev-parse
<commit>:<path> x2, cat-file -t x2, show <commit>:<evidencePath>, cat-file blob <projection>; and in
verifyAnnotatedReleaseEvidence: cat-file -t/tag, rev-parse ^{commit}, show <rev>:<policy files> x4, ls-tree,
show <rev>:<evidence>, show <rev>:<projection>, cat-file -e, merge-base --is-ancestor x2, plus computeEngineTreeHash
for tag commit and source commit.

Do:
1. Replace the per-row object reads in validateReleaseEvidenceUncached and verifyAnnotatedReleaseEvidenceUncached with
   batched reads (one cat-file --batch / --batch-check process per call, or one shared batch for all lineage rows in
   readQualificationLineage). Keep EVERY check and error message/code identical: same objects, same comparisons, same
   failure on missing/wrong-type objects. merge-base --is-ancestor may stay a spawn (2 per row) or use
   `git merge-base --independent`/rev-list if exactly equivalent.
2. Tests: extend the existing provider-qualification tests (test_provider_qualification_release.mjs or a new
   build/tools/test_w484_lineage_batch.mjs registered AUTO in build/tools/lib/gate_integrity.mjs) asserting that a
   tampered tag annotation, a non-blob evidence path, a moved tag and a non-ancestor tag are still refused with the
   same codes, and that a valid lineage verifies.

Files: build/tools/lib/provider_qualification_release.mjs, build/tools/protected_validation_evidence.mjs,
build/tools/lib/git_batch.mjs (only if a helper is missing), the test(s) above, gate_integrity.mjs (registration only).

Acceptance (lanes get spawnSync EPERM for git: say so; the director runs git-backed tests on the host):
- node --check on every changed file
- node build/tools/test_architecture_regressions.mjs
- the tests you changed/added (report which could not run in the lane)

Report: the batching design, the spawn count per row before/after, and anything not verifiable in the lane.
