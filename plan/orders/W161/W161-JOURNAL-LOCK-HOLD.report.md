Root cause: the ~4.44 MB journal lock covered episode-authority work, bulky revision fingerprints/redaction, status rendering, and evidence hashing. Completion exceeded 60 seconds and was recorded failed; rename/re-entrancy were not primary causes.

W161 moves slow work outside the lock, migrates revision data to validated per-episode sidecars, adds >2 s hold telemetry, re-entrant detection, exponential retries up to 180 seconds, and idempotent completion receipts. Runtime sync avoids owner deadlocks.

After adoption, parked Video 1 automatically reopens S14, reuses completed artifacts, and requires no manual step. S15 reported 245 gaps; live gap files contain 235 actionable gaps: 215 missing/unverifiable provider capacity, 10 missing qualified temporal lanes, and 10 exhausted/rejected candidate sets. Recovery is bounded: two widening passes, two low-yield passes, one incomplete-coverage cycle, and one repair attempt.

All requested checks passed.