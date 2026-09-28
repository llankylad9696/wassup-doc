Implemented the shared S09 minimum checks, hash and task/route metadata, 25-beat authoring chunks, and one targeted repair. The supervisor now restores completed S09 authors and reruns the media-plan producer before retrying bind.

**Video 1 retry:** reuse the existing artifact; expect **zero full-plan calls and one creative repair call** for the two thin beats, then local producer and bind steps.

`test_creative_routing`, `test_autopilot_supervisor`, `test_stage_input_fingerprint`, `test_s09_terminal_recovery`, and the media-planning engine test passed. The serial affected-test run passed all 26 tests. Parallel affected-test reruns hit the unrelated W82 timing assertion; W82 passed alone and in the serial run. `git diff --check` passed.

No commit made. The control packet was already modified at entry and remains untouched.