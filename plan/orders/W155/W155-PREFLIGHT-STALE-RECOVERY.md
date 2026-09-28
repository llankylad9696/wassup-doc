# Work order W155-PREFLIGHT-STALE-RECOVERY — an expired/stale S08 provider preflight must trigger an automatic S08 re-run, never a non-retryable S12 failure

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W155`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full authority to make the engine "work better, faster, more reliably and more predictably across episodes, channels and projects" and to remove bloat. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin gates. Live Video 1 (legacy flow, at S14+) must not be disturbed: prove legacy identities/artifacts unchanged where you touch stage code.


URGENT: live Video 1 waits on this.

## Evidence
Video 1 S12 (history:candidates -> build/tools/fetch_history_media.mjs --candidates, ~line 587) exits 1: "media provider preflight is expired, incomplete, stale, or lacks collective coverage for the current episode/plan/providers" (preflight.registrySha256 / contractsSha256 / provider fields no longer match after today's engine releases, or TTL expired). The supervisor records failed-nonretryable "nonretryable | history:candidates exit: exit 1", so Video 1 is stuck. This recurs after any release that touches the provider registry/contracts, and whenever the preflight TTL lapses during a long episode.

## Task (class fix)
1. fetch_history_media.mjs emits a typed classification (e.g. `provider-preflight-stale`, with which binding failed) instead of a bare throw; register it in build/config/failure_policy.json (W141's emitted-classification guard must pass) with a recovery that re-runs S08 (media-provider-preflight) and then resumes the failed stage — through the supervisor's normal stage path, bounded (e.g. once per fingerprint), no human needed.
2. The resolver/supervisor treats a stale S08 artifact as S08 not current for any consumer stage (S12, S14, S15, ...), so it is re-run proactively before consumers start, rather than consumers failing.
3. Recover the current Video 1 state: a failed-nonretryable S12 whose failure is this classification (or the legacy message) becomes claimable and re-runs S08 then S12 without manual steps. Provide the supported command if one is required.
4. Tests: stale registry hash -> S08 re-run then S12; TTL expiry mid-episode; genuine preflight FAIL (provider down) still blocks with its own classification.

## Acceptance
Focused tests; node --check; `npm.cmd run test:affected -- --base HEAD`; failure policy, architecture, rule registry, execution blueprint, undefined-identifier scan.

## Final message (<150 words)
Change, tests, what Video 1 does after adoption (and any command).
