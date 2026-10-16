# W612 Rebuild the W358 P00-P03 real-data rehearsal fixture as committed data

Kind: mechanical

START FROM: HEAD after ship 137. Read build/tools/test_w358_p00_p03_real.mjs and the excludedTests row in build/config/affected_tests.json.
HISTORY: (read, do not redo) The test read a retained channel snapshot at .tmp/audit/titanic-works that was swept from .tmp
(ship 137 preship 2026-10-16 FAIL "retained audit input root is available"); it was excluded with a reason so the hotfix could ship.
The live channel cannot stand in: the test asserts the old snapshot's content (8 chapters, 50 beats, 2961 words) and the audio
policy reference pinned by that snapshot's approved profile.
Do: 1. Build the smallest committed fixture under build/tools/fixtures/w358_real/ holding exactly the declared retained inputs the
test copies (no media over 1 MB: narration audio is replaced by the test's existing transient staging or a hash-bound stub - keep
the binding assertions). 2. Point the test at it; keep every assertion. 3. Remove the excludedTests row.
Ownership: build/tools/test_w358_p00_p03_real.mjs, build/tools/fixtures/w358_real/**, build/config/affected_tests.json (that row),
lib/gate_file_tiers.mjs for new files. No live channel, no ship.
Acceptance: node --check; the test alone PASS; test_rule_registry; `npm run test:affected -- --base HEAD` summary.

DIRECTOR REVISION (2026-10-16 04:05, after the lane correctly refused to fabricate the swept W358 snapshot): the original snapshot is
gone for good. Rebuild the fixture from the CURRENT live channel's retained EP001 inputs at C:/Users/munya/Desktop/TQP hyper/channels/
titanic-works (read-only; copy only the files the test declares, no media over 1 MB - stage narration audio transiently as the test
already does, or bind it by hash). Re-measure the snapshot-specific counts (chapters, beats, words, profile id, audio policy ref) from
those copied inputs and update the assertions to the measured values with a comment naming the snapshot date; every assertion type
stays. Record the source commit/sha of each copied file in build/tools/fixtures/w358_real/SOURCE.json.
