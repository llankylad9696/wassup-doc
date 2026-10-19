# W656 report

## Steps

1. Updated `reuseRecordedProtectedCriticalSuite` to pass miss details through `onMiss`: test path for unavailable or unbound results, first missing manifest input, changed input path and recorded/current digests, and bounded unreadable-input error text. `verifyProtectedCriticalSuite` now captures the detail and appends it to the replay log while keeping reason codes unchanged.
2. Updated the two changed-input test cases to capture the detail and assert that `detail.input` is a nonempty string and `detail.recorded !== detail.current`.

## Acceptance

| Command | Exit code | Last line |
| --- | ---: | --- |
| `node --check build/tools/protected_validation_evidence.mjs` | 0 | *(no output)* |
| `node --check build/tools/test_adopt_replay_reuse.mjs` | 0 | *(no output)* |
| `node build/tools/test_adopt_replay_reuse.mjs` | 0 | `ℹ duration_ms 194.8191` |
| `node build/tools/test_protected_validation_evidence.mjs` | skipped | File absent |

