**W87 is ready for director review**, with remaining S17 parser and rename fixes explicitly deferred in the report.

1. **Runtime writes:** Moved provider-watch and maintenance observations/recommendations into runtime paths; expanded classification. Inventory: 49 owner outputs and 67 execution-map evidence paths. No tracked generated output was left unclassified. Regression passed.
2. **Duplicate parsers:** Reused shared ASR text and director-structure helpers. S06, transcript and job-revision regressions passed.
3. **Job folders:** Added manifest-based directory resolution for descriptive legacy folders. Job-revision, intake, work-order, cursor and supervisor tests passed.
4. **Empty CLI values:** Added shared parsing to active tools. Some S17 image and ambience/SFX parsers remain; see recommendations.
5. **Rename locks:** Added shared retry for transient Windows rename errors. Fault-injection tests passed. Some S17 direct renames remain.
6. **Network timeouts/retries:** Added bounded deadlines/retry to transcription, archival requests, maintenance bodies and media-toolchain downloads. Focused regressions passed; no provider egress was run.

**Validation:** `node --check` passed for 135 changed/new `.mjs` files. All 15 focused regression files passed. Full `test:affected` found zero gate findings across 469 mappings, then timed out in the engine release-train fixture.

The report is [W87-BLOCKERHUNT.report.md](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W87/plan/orders/W87/W87-BLOCKERHUNT.report.md). It lists all 71 changed HARDCODED paths. No gate was re-pinned. I did not edit the control packet; its revision remains different from worktree HEAD.

`git diff --stat`: 135 files changed, 1,601 insertions, 616 deletions.