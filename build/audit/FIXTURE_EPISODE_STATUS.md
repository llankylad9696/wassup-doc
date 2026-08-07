# Synthetic fixture episode — status and the next decision

Written 2026-08-07. Companion to `AUTONOMY_REMEDIATION_BASELINE.md`.

## Why this exists

`npm run gen` cannot be used as a Phase 2 verification step. The accepted-episode reset deletes
every input `gen` needs (`data.mjs`, `snap_report.json`, `storyboard/final.json`,
`storyboard_compiled.json`, `media_geometry.json`, `history_manifest.json`, `media_plan.json`, the
transcript). Making it succeed means producing an episode end to end — paid transcription, paid
provider quota, paid model review, hours of wall clock. That cost is why the lower half of this
pipeline was only ever exercised by shipping an episode.

The fixture replaces the *paid* stages' outputs with generated ones and lets every local stage run
for real.

## What works now

`npm run fixture -- --spec build/fixtures/countdown_three.json [--force]` produces, for `EP900`:

| artifact | note |
|---|---|
| `videos/EP900/build/transcript/audio.json` | word-level, AssemblyAI-shaped |
| `scripts/EP900/beats.json` | generated from the same narration, so it cannot disagree |
| `assets/fixtures/EP900_audio.mp3` | real mp3 at the true duration |
| `assets/fixtures/EP900/*.{png,mp4}` | 7 assets, real dimensions, includes portrait |
| `.../history_manifest.json`, `.../media_review_ledger.json` | stamped synthetic |
| `build/fixtures/EP900_manifest.json` | index + the fixture's *intended* timings |

Stages verified against it, running for real:

- `media:plan:author` → 26 allocations, 52 rungs, 59.392s
- `media:plan` (validator) → PASS, exact coverage
- `test:blueprint` → PASS

## What it deliberately does NOT generate

No `snap_report`, storyboard, `data.mjs` or media geometry. Those are the artifacts under test.
Generating them would make the fixture assert its own conclusion.

## The safety design, and why it is shaped this way

`build/tools/lib/fixture_episode.mjs` (HARDCODED) is a guard, not a helper. The generator fabricates
media-review verdicts and rights evidence — what every provenance gate trusts. Unscoped it would be
a forgery tool.

1. Reserved episode range (the 900 series), refused elsewhere. Checked at every entry point.
2. Every artifact carries `SYNTHETIC_MARKER`.
3. `assertNotSyntheticInRealEpisode()` lets gates reject synthetic evidence in a real episode.

Range and marker are independent, so one mistake cannot defeat both. Licences record
`synthetic-fixture-no-rights`, never a real licence string: claiming CC0 would put a false claim
into the record.

**`media_review_ledger.json` is never written by the fixture.** It is a 13.8 MB durable
cross-episode record and is *not* in `reset_episode.mjs`'s clear list. Only episode-scoped
artifacts are in scope.

## Why a provider adapter instead of fabricated artifacts

`media_census` enforces the two-key chain: `candidates.json` (producerRunId) →
`review_attestation.json` (a *different* reviewerRunId) → cross-binding hashes. Writing those files
directly would have meant committing a working recipe for forging independent-review provenance.

Instead `fixture-local` feeds the real producer. `fetch_history_media` already accepts absolute
local paths in `downloadUrl` (library-reuse candidates use them), so the download path needed no
change. `verify_media_review.mjs` is **unmodified** and its checks apply to the fixture exactly as
to a real episode.

That choice caught a defect the fabrication route would have hidden: `verify_media_review` refuses
a batch where >90% of selections share a semantic score, as evidence of an inert rubric. The
hand-fabricated ledger gave all seven assets `semantic: 9` and would have been refused.

## THE OPEN DECISION — read this first when resuming

`npm run history:candidates` currently stops at:

    Error: current full media provider preflight stamp is required

Two facts shape the fix:

1. `preflight_media_sources.mjs:104` probes only providers with `enabled && required`.
   `fixture-local` is `required: false`, so it is never probed — but the stamp is still mandatory,
   and producing one live-probes the *real* providers (network + keys).
2. `build/media_plan.json` routes by **tier** (`owned-library`, `open-media-api`), not by provider
   id. `fixture-local`'s tier is `fixture`, so it would never be selected anyway.

**The trap to avoid:** giving `fixture-local` a real tier (e.g. `open-media-api`) makes it eligible
in *real* episodes, where its reserved-range guard throws. That converts a fixture safety check
into a hard crash in production runs. Do not do this.

**Recommended shape:** make provider selection fixture-aware in exactly one place — when
`isFixtureEpisode(episode)`, the candidate producer draws from `fixture-local` only, and preflight's
required set is the fixture provider alone. Both scoped on the HARDCODED `isFixtureEpisode`, so a
real episode's behaviour is provably unchanged. Preflight's purpose ("prove every provider you are
about to use works right now") is still honoured: probing the local adapter genuinely verifies the
only provider the run will use.

This needs care rather than speed — it touches the gate that decides whether sourcing may begin.

## Traps already hit, recorded so they are not re-hit

- **Provider search cache masked a fix.** `searchProvider` caches by (provider, query, options) with
  a TTL and knows nothing about regeneration. The missing-`subject` ranking defect looked unfixed
  after being fixed, because every probe answered from cache. The generator now clears its own
  `fixture-local-*` cache entries on regeneration.
- **A manifest without `subject` collapses ranking to alphabetical**, handing every beat the same
  candidate list — which is precisely the inert-review condition the verifier refuses.
- **Registering a provider requires a contract and a docs-audit entry.** Both gates fired; both are
  now written.
- **Declaring an episode with no media plan turns `test:blueprint` red.** That is the check
  correctly reporting reset state, not a defect.
