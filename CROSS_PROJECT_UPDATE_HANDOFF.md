# Cross-Project Update Handoff

## 2026-07-16 — verified TQP/Wassup Doc architecture pause

TQP and Wassup Doc now share the durable schema-v3 provider/review/census model, context-first
query families, pending-provider activation semantics, deterministic stage capabilities,
mode-first gate enforcement, shell-safe process execution, no-loop/callback rules, generated-last
evidence, content-hash render provenance, independent semantic frame QA, user-orchestrator-only
final assembly, and two-phase accepted-final no-archive reset. Wassup Doc adapts these contracts to
long-form documentary production, adaptive score, historical sources, and persistent disclosed
AI reconstruction.

### 2026-07-16 evidence-first documentary/provider hardening

- Wassup Doc uses `documentary-evidence-first`: subject, named entity, date/era, location,
  primary-source artifact, archival audiovisual, and contextual-substitute searches.
- NARA is live-validated and required. Its adapter sends the documented JSON and x-api-key
  headers, filters for online digital objects/material type, resolves nested record media, tracks
  the 10,000-call monthly ceiling, preserves attribution, and fails closed on restrictions.
- Provider documentation is executable evidence in `build/config/provider_docs_audit.json` and
  is hash-bound to media preflight/census. Europeana now uses `X-Api-Key`, not deprecated URL keys.
- Codex uses connected imagegen; Claude uses AI33. Direct/bare OpenAI API generation is refused.
  Native 4K is optional; clarity, artifact, readability, provenance, and 1080p usability are gates.

Static/adversarial verification passes in both projects. No EP021 final is claimed; the user asked
to pause before continuing that video. Resume from the newest checkpoint at the top of
`PIPELINE_STATE.md`, never from an older EP021 block or stale render checklist.

## 2026-07-15 — Wassup Doc documentary project

A new documentary-first project is staged at `C:\Users\munya\Desktop\TQP hyper\Wassup Doc` because the current Codex sandbox cannot create a sibling Desktop directory. Any Claude/Codex session continuing that project must start with its `AGENTS.md`, then read `HANDOFF.md` and the ordered project documents. The scaffold has its own gates and must not change or re-pin TQP gates.

It includes historical API routing, visual candidate/strip review, rights/provenance, Claude-owned sourced scripts and metadata, locked AI33 ElevenLabs v3 narration, Suno/SFX generation, Codex-connected or AI33 generated-image reconstruction with a production-visibility floor, persistent `Recreated with AI` disclosure, project-local production/directing skills, and machine-enforced skill invocation. No episode/mode/voice is set and no production completion is claimed. Exact setup steps are in `Wassup Doc\HANDOFF.md`.

Use this at the end of any episode when a bug, gate change, tool change, or production lesson
may affect `Wassup Doc`. TQP is canonical; shared changes are synchronised rather than manually
re-created. Webber and Herzchild are retired from sync scope.

## Paste into Claude or Codex

```text
Read C:\Users\munya\Desktop\TQP hyper\CROSS_PROJECT_UPDATE_HANDOFF.md and the latest entries in TQP hyper\PIPELINE_STATE.md, LESSONS.md, and SUITE_LESSONS.md. Treat this as a cross-project hardening handoff.

Inspect the completed episode's changes. For every confirmed bug fix, new audit/gate, shared tool, production-standard change, or deferred architecture decision:
1. Verify it in the canonical TQP project first with a focused test.
2. Log the root cause and durable fix via `npm run state -- log "..." --level fix --suite`.
3. Update PRODUCTION_MASTER.md and SYSTEM_ARCHITECTURE.md when the standard or enforcement boundary changed.
4. Run `npm run sync`, then preflight every sibling project. Do not copy changes by hand.
5. If a change is channel-specific, document why it is not shared and leave it local.
6. If hardware or permissions prevent implementation, add an exact migration item to MIGRATION_ROADMAP.md; do not claim it is enforced today.

Do not ship or start another episode until all applicable shared enforcement is synchronised and verified. Report the exact files changed, tests run, and any deferred items.
```

## Non-negotiable boundaries

- A shared gate must fail closed when its required provenance or manifest is missing.
- Warnings may remain non-blocking only when the master explicitly names the warning class and
  documents why it is visually safe; all other viewer-visible defects become hard failures.
- Local render/concat remains user-run through `run_episode.mjs` in every agent mode.
- `MIGRATION_ROADMAP.md` is the source of truth for capabilities that current hardware cannot
  run. A planned capability is never described as a live safeguard.
# 2026-07-14 — storyboard delivery is asset-only (mandatory suite sync)

**Issue caught by final-render review:** EP021's generic storyboard scheduler converted planning
metadata into polished full-frame cards (for example “COLD OPEN”, “WHY IT BELONGS”, “GUIDANCE”,
“ACTION”, “PLAN”, “TAKEAWAY”). The card sequence satisfied timing/coverage and looked intentional,
but it did not deliver the actual visuals promised in the storyboard.

**Required port:**

1. At storyboard `final`/lock, require `media.file` for every beat and every timed segment.
   `query`/`rationale` is a plan only; actual b-roll, source capture, chart/diagram export,
   image, cutout, logo, or SVG must exist first.
2. Remove all generic metadata-card schedulers. Emit only the declared asset(s), with a maximum
   10-second hold and enough distinct declared assets to cover each release window.
3. In the all-up render audit, hard-fail any generated `sbseg`/`introseg` metadata-card output.
   This must stay independent of lock and generator validation.
4. Do not add a “designed explanation” waiver. Full-screen cards remain valid when deliberately
   selected as a source capture, chart, diagram, document treatment, or CTA; generate/author the
   actual card as a local asset, then reference that asset in the storyboard. A generic card that
   merely says what a planned visual would have done is forbidden.
# 2026-07-16 contextual sourcing and generated-image gate hardening

- Every API rung now requires three ordered passes across every enabled capable provider:
  literal subject, visible action, and truthful contextual substitute. Each pass carries at
  least two concrete queries. Placeholder query families and generic item IDs hard-fail.
- A documented miss can descend only after the complete provider/pass matrix succeeds and the
  independent review records explicit contextual-exhaustion evidence. Generated media cannot
  unlock from a weak or placeholder search.
- Codex uses its connected image generator directly; no separate OpenAI API key is required.
  Native 4K is no longer required. Generated images must meet 1600x900 landscape or 900x1600
  portrait and independently pass clarity, artifact, text-readability, and 1080p-usability QA.
- `stage_runner.mjs` remains the mandatory wrapper. START, 15-second heartbeat, terminal result,
  actor, command, evidence hashes, and next action are recorded in `build/stage_journal.json` and
  `build/STAGE_STATUS.md`, making Claude/Codex handoff safe at any stage boundary or interruption.
- Canonical sync scope is TQP -> Wassup Doc only; Webber and Herzchild remain excluded and each
  project's `.env` remains local.
