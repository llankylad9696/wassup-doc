# Phase-2 operator / channel architecture — adoption-gated plan

Status: **backend contracts implemented, UI/canary activation still gated**. The durable-state
projector, guarded command adapter, ProfilePack bootstrap contract and channel performance-learning
contract now exist. This document does not claim that a browser UI exists, that a real new-channel
canary has passed, or that the engine is production-proven.

## Activation boundary

`AFTER_AUTONOMY_V1.md` explicitly defers UI work until autonomous completion, cross-context
portability, fixture/chaos qualification, and real canaries for two contexts. The executable
production-promotion gate adds the machine boundary for the real-canary part:

```text
npm run proof:production
```

Until that gate returns `PRODUCTION_PROVEN_ELIGIBLE`, the correct runtime posture remains **no HTTP
server, no second database, no second orchestration framework, and no UI-owned production state**.
Synthetic Build-1 qualification can exercise the contracts but can never satisfy this activation
boundary.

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
| production eligibility | `production/completed/*/job.json.state.productionProof` + `npm run proof:production` | show `NOT_YET_PROVEN` until the executable gate passes |
| final delivery | S26-S30 evidence and completion bindings | read existing delivery truth; no UI-only “done” toggle |

## Implemented backend boundary

`build/tools/lib/operator_control.mjs` is the canonical read-model/command backend. Its snapshot is
derived from existing job, lease, cursor, journal, channel and production-promotion authorities; it
does not persist a second state model. Mutating commands require a matching optimistic snapshot
hash, an eligible real production-promotion gate, exactly one unfinished canonical job, and then
delegate to an existing package route. The adapter never edits job/cursor/gate/proof JSON itself.

`build/tools/lib/profile_pack.mjs` validates a portable ProfilePack against the shared channel schema
and creative resolver, then initializes only the per-workspace channel profile/intelligence files.
It refuses active-workspace hot swaps and writes a hash-bound provenance receipt whose truth boundary
explicitly says that initialization is not a real S0-S30 canary. `profilepack:canary` is the separate
proof evaluator: it becomes eligible only when a completed real production-proof job embeds the same
channel name, channel-profile hash, and channel-intelligence hash as the ProfilePack receipt.

`build/tools/lib/channel_performance_learning.mjs` ingests only hash-bound normalized JSON YouTube
analytics exports whose identity and metric values exactly match the typed observation and whose
`channelId` matches the active ProfilePack. It keeps one channel-owned durable ledger, reduces the
latest observation per video under the existing 10k-impressions-or-7-days / >=3-video sample rule,
reports CTR, raw AVD, APV and early-retention evidence, and emits an advisory future-decision context.
It never mutates the creative contract automatically.

## Minimal Phase-2 shape after activation

1. **Pure read-model module first.** Build one deterministic projector that accepts a workspace root
   and returns a versioned JSON snapshot. It reads the authorities above and performs no writes,
   network calls, provider calls, or recovery actions. CLI and HTTP surfaces must call the same
   projector rather than duplicate pipeline logic.
2. **Thin local API second.** Only after the projector has regressions against real completed and
   interrupted canaries, expose it through a loopback-bound HTTP process. The server owns no
   database. Mutating endpoints map to existing control-plane commands and retain their leases,
   validation, delegation and atomic-publish semantics.
3. **UI last.** The browser renders the versioned snapshot and submits typed commands. A UI status,
   spinner or cached row never becomes production evidence.

The first read-model should cover: workspace identity; active/inbox/completed jobs; episode/channel;
current S0/S01-S30 boundary; terminal/deferred/blocking reason; lease owner/heartbeat; bounded retry
counters; provider/cost summary; warnings; S30 completion bindings; production-promotion status; and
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

## Why no backend server/database is added in Build-1

The backend contract is intentionally file/CLI-level so it can be regression-tested before UI
activation without adding another authority. A later loopback HTTP/browser surface must call these
same modules. Adding a database, channel registry or second orchestration namespace would still
duplicate authority without measured need and remains forbidden.
