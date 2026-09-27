# Build-1 status - 2026-09-16

## Authority and execution

GPT Astra is the sole Build-1 architecture/orchestration authority. Consequential Astra calls
use reasoning effort max; bounded Astra calls use xhigh. Local execution is Codex through
codex-router using gpt-5.6-luna at xhigh; multi-agent v2 permits up to six concurrent workers.
The packet and this status are durable state, not a replacement for live reconciliation.

## Overnight progress

- Reader qualification reproduced a Windows check/open race that can escape to
  OUTSIDE-RACE-CANARY (b1-reader-qualification-87dee829.json, SHA-256
  06F1592DEE5A0CA4BBF628BEE56A1DC317FF43711832490AA6D3D15460C80787).
- Caller analysis found no safe Node/native rooted-reader backend on this machine.
- The isolated fail-closed worker committed a2f5886af3445e67327438c1712b40262d34174a on
  codex/reader-failclosed-20260916; the focused refusal test and syntax checks passed.
  Three unchanged S15 suites deliberately fail with ERR_ROOTED_READER_UNSUPPORTED on
  Windows; this is a safety hold, not production readiness.
- EP002 command discovery found the documented paths: node build/tools/autopilot_s15_resume.mjs
  --dry-run (preflight), --once (bounded recovery), and --watch (repeat preflight).
  No standalone lease-reconcile CLI exists. job.json and owner.json lease identities
  disagree and both recorded PIDs are absent, so no mutation was run.
- The unchanged exact-head baseline passed nine deterministic suites before the fail-closed patch.

## Compaction diagnosis and fix

Luna compaction is context-window/prompt pressure, evidenced by a fresh probe consuming 26,786
input tokens and shortening skill descriptions. Repository code cannot disable compaction or
recover uncheckpointed chat. The fix is durable recovery: .codex/control-packet.json now
records current_revision_sha=87dee829348caeba036f39ee9c0bf0a74b6956ea, continuity version 2,
mandatory packet/live-head equality, worker start/close checkpoint fields, and explicit limits.
AGENTS.md and CONTINUE_HERE.md require the reload/reconcile handshake after every compaction,
restart, handoff or lane reassignment. A fresh local Luna session read the packet and returned the
exact next action, proving fresh-session recovery; automatic mid-session resumption is not claimed.

## Wall-clock diagnosis and fastest route

Astra found the main waste is serial time spent rediscovering known holds and waiting on unresolved
safety/ownership decisions, not insufficient fan-out or model effort. Stop repeated probes and
unchanged retries. Review the fail-closed patch once, rerun its focused test plus the nine-suite
baseline, then make one explicit reader/backend decision. Separately reconcile the EP002 lease via
the documented recovery preflight only after exact identity/preconditions are verified. Keep S15 and
reader-dependent execution held until those checks pass. There is not enough timestamp evidence to
claim a defensible finite completion ETA yet.

## Current boundary

Build-1 is not production-proven. Current exact state is branch codex/astra, HEAD
87dee829348caeba036f39ee9c0bf0a74b6956ea, dirty count 867. The next bounded action is recorded
in .codex/control-packet.json; reload it before any new work and never infer progress from chat.

## Current Astra order (2026-09-16)

Astra response `resp_02e2e14de0e32117016aaa5f55c5f08190a279dcfa2fa680e4` issued the next bounded
order: develop a handle-anchored Windows rooted-reader backend from isolated candidate `cf54ec9f`,
with three independent Luna-xhigh lanes (implementation, adversarial security review, and
deterministic/provenance/EP002 audit). Native-reader success plus junction/reparse, root-escape,
TOCTOU and handle-lifetime evidence are required before any promotion decision. Canonical
`codex/astra` and all EP002 execution flags remain held; fail-closed unsupported behavior remains
the safe default. The order is recorded as `B1-87dee829-004-READER-BACKEND` in the control packet.

## EP002 dry-run side-effect incident

Lane C discovered that `node build/tools/autopilot_s15_resume.mjs --dry-run` changed the canonical
EP002 job/lease files despite the intended read-only scope. The resulting job/owner hashes and
absent PID are preserved as evidence in the control packet. Astra decision `resp_070f221d...`
blocks every further EP002 resume/reclaim/dry-run command and forbids hand-restoring state. Only
immutable-copy inspection may continue until Astra authorizes a reviewed reconciliation procedure.

## Latest Astra gate

Astra decision B1-87dee829-002 (response resp_09a02cce8de4d8dd016aaa57489a248190a6c1c31f3b7cead,
xhigh, 1,954 reasoning tokens) approves only a clean isolated candidate from the exact base with
the fail-closed worker commit cherry-picked. The dirty canonical checkout must remain untouched.
The candidate must prove the five typed refusals, focused and syntax tests, and regression results;
the three deliberate Windows S15 failures must remain disclosed. EP002 dry-run, once and watch are
all held until exact-head nonmutation and lease identity preconditions are proven.

A max-effort review attempt consumed its 7,000-token output ceiling without a final message and
was explicitly discarded as a decision. The bounded follow-up used xhigh and returned the gate
above; this is a measured reason not to repeat an unbounded max call for routine reviews.

The isolated candidate review completed: exact base plus only commit a2f5886af3445e67327438c1712b40262d34174a
produced candidate cf54ec9fbfb903defae858ef24f345af774553f8. The focused refusal test, six syntax
checks and all nine deterministic baseline suites passed. The S15 recovery suite fails deliberately
with ERR_ROOTED_READER_UNSUPPORTED on Windows; activation/current-batch/provider-free checks pass.
Canonical codex/astra remains untouched, and an audited Windows rooted-reader backend is still the
only path to reader-dependent execution.

Astra then accepted that candidate for an isolated release artifact only (decision B1-87dee829-003,
max effort). The committed tree is archived at
build/runtime/maintenance/qualification/b1-failclosed-candidate-cf54ec9f.zip
(SHA-256 FB8F439FDB95E40DDBA12480E6FFBFD72A038C2FE3646D47C57D1F19F70BB1CF) with the companion
checkpoint SHA-256 ED2AD07E61C788EC98FD269B9992BBACAFCA5E47D9EAB08786475E7BB72B0CC0. Canonical
integration and all EP002 execution flags remain held.

## Latest bounded work and compaction continuity (2026-09-16)

The compaction fix is working as designed: `.codex/control-packet.json` parses, its
`current_revision_sha` equals live HEAD `87dee829348caeba036f39ee9c0bf0a74b6956ea`, continuity
version is 2, Astra remains the authority, and the selected local worker is Luna-xhigh. This is
durable recovery rather than a claim that host compaction can be disabled; a fresh session must
reload the packet and mandatory startup files before it acts. The earlier fresh-session probe
returned the exact recorded hold/next action, so context is no longer dependent on conversational
memory alone.

Astra's latest bounded decision (`resp_0843140e6c0750fa016aaa6a0d99548197b42768493c8cc5c0`,
xhigh) authorized three parallel isolated lanes, with no promotion yet:

- Lane G assembles rooted-reader commit `ec8669ed3b249b896d3df934920a364f0fa38b3e` followed by
  hygiene commit `afa2d0769b52731d5c53179dcded31a550cd5471` from `cf54ec9`, restores locked
  dependencies and runs dependency-complete qualification.
- Lane H repairs the dry-run active-orphan `undefined` result into a typed
  waiting/repair-required outcome and reruns the complete no-mutation matrix.
- Lane I compares S18 `COMPLETED_STALE` and `COMPLETED_VALID` on unchanged baseline and candidate
  provenance, without forcing a classification or weakening a gate.

Lane A's rooted-reader candidate passed focused refusal, scoped acquisition, 30-stage blueprint and
syntax checks; broader tests were blocked only by missing `undici` in that isolated worktree. Lane F's
mapped-fixture hygiene candidate passed default/projected blueprint, refusal, source-query,
propagation-offline and free-first checks. Independent review of the separate dry-run candidate
passed the immutability/no-mutator matrix but found an active orphan directory with no `job.json`
returns `undefined`; this is now an explicit repair order, not a hidden loop.

Lane H has now repaired that orphan path in isolated commit `6c084368065e291939233d1fccda7526eae71b78`
(checkpoint SHA `2705C6BB6506FBE43908D3EA2D0B574FF48A11287A4A133F416EB22E277650A4`). The active
orphan returns typed `repair-required` with a missing-job reason, inbox orphans remain typed
`waiting-intake`, and the reported matrix passes. Astra is holding acceptance until those changes
are verified on the combined A->F tree with lineage/digest checks; no candidate has been promoted.

Lane I's S18 audit is complete and pre-existing. On both an unchanged baseline and the A->F assembled
tree, a hash-bound synthetic valid fixture classified `COMPLETED_VALID`, while replacing its selected
asset hash classified `COMPLETED_STALE`. Live EP002 is correctly stale because there is no current
media-census producing-stage completion. Astra therefore forbids forced `VALID` or state repair and
has narrowed the next action to A->F combined validation plus independent security review.

That A->F validation exposed one concrete integration defect: three S15 continuation suites fail
closed because the rooted-reader `assertInside` path resolver uses process CWD instead of the supplied
normalized root for relative inputs. Astra response `resp_00d527910b973983016aaa6e12574481908fd6ece4aeba2bc9`
authorized only a minimal isolated resolution fix plus focused CWD-substitution/escape regressions.
The fix is active in the assembled worktree; canonical `codex/astra`, EP002, gates and package/lock
files remain untouched.

The supplied-root fix candidate is now clean at full HEAD
`69c1d1dfd50c7caa1878be07f9f606b57090df75` (tree
`afd9592d0441934502e042d977c6eaedeeb090ed`). All 13 bounded tests pass, including S15 continuation,
stale-successor rebind, recovery-resume, exact review execution and the merged rooted-reader suite;
the unchanged baseline's `COMPLETED_STALE` mismatch remains separate. Astra has held promotion pending
an independent adversarial review of this exact A->F candidate; that review is now running in a
separate read-only lane.

Astra's current wall-clock assessment (`resp_089efac2817774af016aaa71b6b49081939091bac8fff40c16`)
is that the build is technically converging but not yet schedule-qualified. The main measured rework
clusters are reader-race/fail-closed remediation, compaction-continuity correction, and the hidden
dry-run side-effect incident. Parallel lanes are reducing serialization, but a defensible ETA requires
the combined candidate, measured qualification runtimes, security findings, and any remediation scope.

The independent A->F security review then passed the core containment/race/fd matrix but found three
downstream pathname-reopen risks: HIGH lambda download/provenance writes, MEDIUM manifest hashing
reopen, and MEDIUM staged-HTML reread, plus reject-only Windows namespace hardening. Astra has
authorized three isolated remediation lanes for those findings. Promotion is still held; no EP002 or
canonical mutation is authorized.

Lane J completed the manifest-hash remediation and Astra conditionally accepted it for the final
combined review. Lane L completed reject-only drive-relative/ADS namespace hardening and Astra also
conditionally accepted it for that combined review. At the time of the initial record, Lane K was the
remaining implementation lane addressing high-risk lambda rooted writes and staged-HTML reread; all
three remediation lanes have since completed and were composed by Lane M. No remediation candidate is
promoted until Astra completes the exact final review.

All three implementation lanes are now complete. Astra has authorized Lane M to compose J/K/L in a
fresh isolated worktree from `69c1d1d` and run the expanded Windows namespace/containment/J/K race,
fd-lifetime, and no-fallback matrix. This combined candidate is the current critical path; no
canonical or EP002 execution is permitted until Astra reviews its exact final evidence.

## Wall-clock accounting

The measured waste was primarily serial rediscovery and unresolved safety/ownership ambiguity, not
insufficient agent capacity: (1) repeated probes revisited the same reader race and S18 hold; (2) the
documented `--dry-run` path hid mutations before its guard, creating a new EP002 incident and forcing
a safety pause; (3) isolated worktrees without pinned dependencies caused avoidable blocked reruns;
and (4) stale conversational context made post-compaction work repeat discovery. The current plan
reduces wall time by checkpointing exact state, keeping canonical single-writer holds, and running
assembly, dry-run repair, and S18 provenance analysis concurrently. A defensible finite completion ETA
is still unavailable until these lanes produce dependency-complete evidence and Astra issues the next
promotion decision.

## Latest continuation (Astra decision)

Lane M completed the isolated J/K/L composition from reviewed candidate `69c1d1d`. The exact candidate
is `c4cd819abdd54e88f72f2ff7dad89cb0a4d38bbd` (tree `48166c7e69a65af99e34a1e9e4e992a4791b832b`) with
checkpoint SHA `B970AD48CC874CA39F5F9FB8B9A988463234158D11B08ABBDAA96031143694E2`. Locked dependencies
were restored without drift, and 31 focused/expanded security and regression tests passed. No canonical,
EP002, gate, provider or network writes occurred. The only remaining validation gap is that actual
Windows file-symlink creation was not separately exercised; junction/reparse and race tests did pass.

Astra decision `ASTRA-M-c4cd819abdd5-01` holds promotion for one bounded symlink-creation regression and
focused-suite rerun. This is a validation gap, not a demonstrated defect. A fresh local Luna-xhigh lane
is now assigned only that test from the exact candidate. Canonical `codex/astra` remains frozen at
`87dee829348caeba036f39ee9c0bf0a74b6956ea`; EP002 remains held and no production readiness claim is made.

The bounded symlink lane then attempted both in-root and outside-target file symlink cases. The current
Windows host returned `EPERM`; the test records a typed `unsupported` result with the exact OS reason and
assertions, while the rooted-reader, Lambda, architecture, syntax/diff and offline-install checks passed.
Astra final decision `ASTRA-B1-JKL-MN-HOLD-001` keeps promotion on hold: this proves fail-closed handling
and a genuine attempt, but not the successful symlink path. The smallest remaining order is to run the
pinned M candidate and N test unchanged on a Windows runner that permits file-symlink creation. Until
that capability exists, no canonical mutation or EP002 execution is authorized.

## Astra continuity and overnight report

Astra reviewed the packet and concluded that the current records show normal continuation rather than
replay: packet v2 equals the live canonical HEAD, the unresolved HOLD is retained, and every completed
lane has an exact checkpoint. The earlier effort-level warning was a catalog limitation—`/v1/models`
does not enumerate effort support—not a loss of route capability. Direct probes accepted `high`,
`xhigh` and `max` and rejected `ultra`; this turn's Astra response was `gpt-6-astra` at `xhigh` with
telemetry. Local execution remains Luna xhigh.

The wall-clock record is qualitative, not fabricated: time was lost to serial rediscovery of the reader
race/S18 boundary, the hidden dry-run mutation incident, dependency-missing reruns in isolated worktrees,
and post-compaction rediscovery. The packet/checkpoint contract plus isolated A/F/H/I/J/K/L/M/N lanes now
reduce those costs. Astra has intentionally withheld a total ETA because the remaining symlink-capable
runner and final review have not happened. Current production readiness and EP002 S30 proof remain
unestablished.

Lane O completed one bounded read-only Windows capability audit (Developer Mode/elevation and a disposable
symlink probe) and identified the minimum runner condition for the pinned M+N test. It changed no
registry, permissions, source, runtime state or providers; M+N will only be rerun on a capable runner.

Lane O's read-only audit found the environment cause: one disposable `fs.symlink` probe returned
`EPERM`/`-4048`; the process is Medium Mandatory, not an administrator, has no
`SeCreateSymbolicLinkPrivilege`, and the Developer Mode registry value is absent. `SymlinkEvaluation`
settings do not grant creation. The minimum requirement is an elevated Administrator process with that
privilege or Windows Developer Mode followed by a fresh session. No safe project-side change can provide
this capability, so the pinned M+N test remains held rather than retried.
