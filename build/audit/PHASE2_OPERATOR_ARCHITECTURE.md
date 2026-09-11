# Phase-2 operator / channel architecture — adoption-gated plan

Status: **backend contracts and loopback operator UI implemented/tested; deterministic browser
acceptance and Grocery Verdict EP002 real proof remain separate gates**. The durable-state projector, guarded command adapter, browser projection,
ProfilePack bootstrap contract and channel performance-learning contract now exist. This document
does not claim that the UI has been used/adopted on a real run or that Grocery Verdict EP002 has
completed on the exact protected engine.

## Activation boundary

The 2026-09-03 user override supersedes the older two-real-context activation language. Generic
cross-context portability and fixture/chaos qualification remain mandatory through EP901-EP905 and
mechanism regressions, but Grocery Verdict EP002 is the only real production lane. The executable
whole-goal gate exposes that machine boundary through its `real-ep002-s0-s30` row:

```text
npm run goal:status
```

The user now requires the operator surface itself before whole-goal completion. Therefore a
loopback-only HTTP/browser projection may run before EP002 completion, but **mutating actions remain
disabled by `operator_control` until Grocery Verdict EP002 has valid prospective S0-S30 proof on the
exact current protected engine**. The UI still has no
database, no second orchestration framework and no UI-owned production state. Synthetic Build-1
qualification or UI unit tests can exercise the contracts but can never satisfy production proof.

## Durable authorities the future UI must reuse

The UI is a projection/command surface over existing state, not a new source of truth:

| Concern | Existing durable authority | UI rule |
|---|---|---|
| inbox / active / completed jobs | `production/inbox`, `production/jobs`, `production/completed` | project status is derived from canonical job records |
| current boundary and recovery | `build/episode_cursor.json`, `build/stage_journal.json`, `build/STAGE_STATUS.md` | read-only projection; never invent stage state |
| supervisor ownership | `.supervisor-lease/owner.json`, `production/SUPERVISOR_POLICY.json` | show owner/lease health; do not bypass lease fencing |
| provider/cost/defer state | canonical provider ledgers plus `job.state.providerCostQuota`, `deferredWorker`, warnings | display existing observations; never mint quota |
| channel intelligence | `build/intelligence/channel_profile.json` + resolved S07 creative contract | profile editor must validate the existing schema/registries |
| domain/style/presenter routing | `domain_strategies.json`, style-profile registry/files, presenter-mode policy | present registered choices; no pipeline forks |
| final real-production eligibility | Grocery Verdict `production/completed/*/job.json.state.productionProof` + `npm run goal:status` row `real-ep002-s0-s30` | show `NOT_YET_PROVEN` until EP002 matches the exact protected engine |
| final delivery | S26-S30 evidence and completion bindings | read existing delivery truth; no UI-only “done” toggle |

## Implemented backend boundary

`build/tools/lib/operator_control.mjs` is the canonical read-model/command backend. Its snapshot is
derived from existing job, lease, cursor, journal, channel and exact-engine Grocery Verdict EP002 proof authorities; it
does not persist a second state model. Mutating commands require a matching optimistic snapshot
hash, eligible Grocery Verdict EP002 exact-engine proof, exactly one unfinished canonical job, and then
delegate to an existing package route. The adapter never edits job/cursor/gate/proof JSON itself.

`build/tools/lib/operator_ui.mjs` is the thin loopback browser/control surface. It binds only to
loopback, serves a no-store canonical projection, shows all jobs plus whole-goal blockers/firstUnmet,
ProfilePack canary state and performance-learning state, and forwards `run-once` / `refresh-cursor`
requests unchanged to the existing guarded operator command API with the visible optimistic snapshot
hash. It does not write job, cursor, gate, proof or delivery state directly.

`build/tools/lib/operator_ui_adoption.mjs` owns a separate hash-bound acceptance receipt. A manual
page acknowledgement is deliberately insufficient. `npm run operator:ui:accept` launches the
already-installed HyperFrames chrome-headless-shell through `puppeteer-core`, renders canonical
Goal/ProfilePack/Performance/Jobs/Blockers state from `/api/state`, clicks Refresh, then activates the
page adoption control and observes the receipt through `/api/adopt`. The receipt binds the browser
executable hash plus exact committed UI/control bytes/current HEAD and always records
`productionProven:false`; unit/contract tests cannot turn it into production proof.

`build/tools/lib/profile_pack.mjs` validates a portable ProfilePack against the shared channel schema
and creative resolver, then initializes only the per-workspace channel profile/intelligence files.
It refuses active-workspace hot swaps. A pristine checkout may replace only the exact clean tracked
baseline channel files when there is no inbox/job/completion/reservation history; arbitrary dirty or
used channel state still fails closed. Channel profile bytes are runtime context rather than gate
code: intake, ProfilePack provenance and prospective production proof bind them exactly. The
initializer writes a hash-bound provenance receipt whose truth boundary explicitly says that
initialization is not a real S0-S30 canary. `profilepack:canary` is the separate proof evaluator: it
becomes eligible only when a completed real production-proof job embeds the same channel name,
channel-profile hash, and channel-intelligence hash as the ProfilePack receipt. `profilepack:accept`
can still write a generic mechanism/canary receipt when such a qualifying job is bound to current
HEAD, but **Build-1 final acceptance no longer requires a new real channel or this receipt**.

`build/tools/lib/channel_performance_learning.mjs` ingests only versioned hash-bound normalizations
whose submitted metric values are re-derived from retained raw first-party YouTube Analytics/Reporting
responses or Studio exports. Every observation keeps the workspace-local ProfilePack `channelId` and a
separate OAuth-owned YouTube `UC...` platform identity, proven offline from a hash-bound retained
`channels.list(mine=true)` response; OAuth tokens and client secrets are never embedded in evidence.
It keeps one channel-owned durable ledger, reduces the latest observation per video under the existing
10k-impressions-or-7-days / >=3-video sample rule, reports CTR, raw AVD, APV and early-retention evidence,
and emits an advisory future-decision context. It never mutates the creative contract automatically.
`performance:accept:status` / `performance:accept` add the real-input whole-goal boundary: normalized
imports must remain under `production/analytics/imports/`, retained raw/ownership bytes under
`production/analytics/imports/raw/`, all must remain untracked/hash-valid, the cohort must share one
owned UC identity, and at least three mature videos must have measured Browse CTR and average view
duration. The deterministic verifier re-runs raw-source derivation, ownership binding, reduction and
advisory decision consumption without a live network; unit fixtures, normalized-only JSON, or a
self-authored PASS receipt cannot satisfy the live whole-goal row. For the Build-1 terminal row, that
accepted ProfilePack/channel identity must be **Grocery Verdict**; another real channel does not count.

## Implemented Phase-2 UI shape

1. **Pure read-model module.** One deterministic projector accepts a workspace root
   and returns a versioned JSON snapshot. It reads the authorities above and performs no writes,
   network calls, provider calls, or recovery actions. CLI and HTTP surfaces must call the same
   projector rather than duplicate pipeline logic.
2. **Thin local API.** The loopback-bound HTTP process owns no database. Mutating endpoints map to
   existing control-plane commands and retain their leases, validation, promotion gate and atomic
   publish semantics.
3. **Browser UI.** The browser renders the versioned snapshot and submits typed commands. A UI status,
   spinner or cached row never becomes production evidence.

The first read-model should cover: workspace identity; active/inbox/completed jobs; episode/channel;
current S0/S01-S30 boundary; terminal/deferred/blocking reason; lease owner/heartbeat; bounded retry
counters; provider/cost summary; warnings; S30 completion bindings; Grocery Verdict EP002 exact-engine
real-acceptance status; and
the active channel-intelligence identity/hash. That is sufficient for an operator without creating a
shadow state machine.

## Channel-management boundary

V1 currently treats `build/intelligence/channel_profile.json` as **per-project permanent channel
intelligence that survives episode reset**. Therefore the minimal safe Phase-2 model is one channel
context per workspace root. A multi-workspace UI may list several project roots and their channel
profiles, but it must not hot-swap the singleton active profile underneath an active job.

If real operation later proves that one workspace must run multiple channels concurrently, that is a
measured new requirement. At that point add an immutable profile identity/reference to intake and
job manifests, migrate consumers through the existing resolved-context layer, and prove concurrency
before introducing a profile registry. Do **not** pre-build `production/channels`, a profile database,
or a second orchestration namespace merely to make a future UI convenient.

The prospective production proof already records an episode's intake/channel-intelligence context
hash. That gives Phase 2 a stable read-only context identity without widening current production
authority.

## Mutating command acceptance criteria

No mutating UI command is justified before the activation boundary. When activated, each command
must satisfy all of the following:

- job submission uses the existing atomic inbox-publication contract; partial directories are not
  visible work;
- pause/resume/stop operations use supervisor-owned semantics and never delete another owner's
  lease;
- profile edits are forbidden while the affected workspace has active production unless a future
  versioned-profile migration explicitly makes that safe;
- no endpoint edits `job.json`, cursor, stage journal, gate manifest, delivery evidence, or proof
  evidence directly;
- gate re-approval and delegated engineering authority remain their existing protected flows;
- destructive reset/final acceptance remains user-authorized maintenance, not a dashboard shortcut;
- every command has a deterministic regression proving restart/idempotency and no false completion.

## Why this still is not a second control plane

The loopback HTTP/browser surface calls the same projector and guarded command modules; it stores no
shadow job model and owns no lifecycle transition. Its only write outside existing command authority
is the explicit non-production adoption receipt under the existing whole-goal acceptance namespace.
Adding a database, channel registry or second orchestration namespace would still duplicate authority
without measured need and remains forbidden.
