# W561B Existing saved pages must stay hits under the new identity; keep stored inputs small

Kind: complex

START FROM: the W561 worktree as it stands (uncommitted W561 changes in .worktrees/W561 - continue them, do not restart).
HISTORY: (read, do not redo) W561 report (plan/orders/W561/W561.report.md): fetch identity now excludes the normalizer;
providerAdapterFingerprint no longer hashes candidateNormalizerFingerprint; pageIdentity gained `normalizer`; wireRequestKey
dropped normalizerHash; transportRequest now uses frontier.wireKeys. Director review (2026-10-14): those changes alter the key
of EVERY existing page checkpoint and page-cache file, so the live EP001 run (and every in-flight run on any channel) would
miss all 15,016 saved pages and refetch them - the exact failure W561 exists to prevent. Also the stored inputs grew a
simulated payload 299 MB -> 618 MB.

Do:
1. Legacy compatibility: when the new fetch/page identity misses, compute the PRE-W561 identities exactly as the previous code
   did (adapter fingerprint including candidateNormalizerFingerprint, pageIdentity without `normalizer`, wireRequestKey with
   normalizerHash, transportRequest from query.resolvedRequest.requestKey) and reuse that checkpoint / page-cache file when it
   exists and its normalizer fingerprint equals the current one (its normalized candidates are then exactly current). Record
   projectionReuse reason "legacy-identity". If the legacy page's normalizer differs, it is a miss as before (no inputs).
   Keep the legacy derivation in one clearly named function with a removal note (retire when no pre-W561 pages remain).
2. Prove it on real data, read-only: take >=20 real EP001 page checkpoints from the live channel
   (../channels/titanic-works/build/runtime/...) and the current engine; show the new code resolves each to a hit
   (legacy-identity) with zero provider calls. Commit a minimal sanitized fixture of 2 such pages for the unit test.
3. Size: store normalizerInputs gzip-compressed (or only the fields the normalizer reads - prove which with a test that a
   field-stripped input normalizes identically) so the page store does not double. Report bytes before/after on the same
   5,834-page sample.
Ownership: same files as W561 + test_page_renormalize.mjs + fixtures under build/tools/fixtures/pages/. No network. Do NOT run a
ship. Do NOT write to the live channel.
Acceptance (run all, report each): node --check; test_page_renormalize.mjs (incl. legacy hit, legacy normalizer-mismatch miss,
compressed/stripped input round trip); test_page_resume; all test_p04_*; test_architecture_regressions.mjs; test_rule_registry.mjs;
the live read-only legacy-hit proof numbers; size numbers.
