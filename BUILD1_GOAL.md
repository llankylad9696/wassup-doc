# Build-1 Goal

Build-1 is the isolated completion branch for the reusable Wassup Doc video agent.

## Current build checkpoint (2026-09-14)

- Canonical branch: `Build-1`; obtain the exact checked-out head with `git rev-parse HEAD`. The protected gate manifest is revalidated and re-pinned to the exact committed head before gated production work.
- Architecture and important-decision authority: Agent.Space `gpt-6-astra` (Astra), through `https://api.agent.space/v1`. Native/local Sol and legacy external Sol are not Build-1 authorities.
- Luna/Luna-xhigh lanes are bounded execution workers only. Independent preparation may run in isolated worktrees; canonical integration, protected validation/re-pin and release acceptance remain single-writer operations.
- The latest exact-head protected validation passes critical `61/61`, full `176/176` (one explicitly skipped live-provider case), and stress `85/85`; this is not a claim of a complete real episode.
- The exact EP002 script/audio pair is approved and hash-bound in the canonical intake artifacts. Its existing job remains fail-closed at S04 because its immutable proof spans an older engine revision (`sourceDrift=true`); no state surgery or ordinary retry is allowed.
- The completion gate is currently `INCOMPLETE`, first unmet `ep901-ep905-restart-fault-concurrency`; the five-context qualification campaign and real Grocery Verdict EP002 S01-S30 acceptance remain incomplete. Keep this goal active until the completion gate and production-readiness registry prove every required row.

## Objective

Qualify the repository's canonical intake/control-plane boundary plus S01 through S30 for autonomous, restart-safe, episode-neutral operation across episodes, projects, and channels. Preserve provider, gate, provenance, transmission, and production safety boundaries.

## Source boundary

- Historical base branch: `codex/overnight-p1-repairs`
- Historical base SHA: `08d30063933de1835b053b66d5a7d062602b3062`
- Current working branch/head are recorded above; historical base values must not be used as the current Build-1 head.
- Main is not a build target and must not be modified or merged automatically.
- The canonical execution map numbers production stages S01-S30. The requested S0 is tracked here as the persistent supervisor/intake/control-plane boundary, not invented as a duplicate mapped stage.

## Completion rule

Do not mark COMPLETE until the exact Build-1 head has retained historical qualification plus clean zero-GitHub-hosted-minute validation for every later source change; deterministic, stress, recovery, portability, repeatability, provider-degradation, media, and security evidence; no unresolved P0/P1 defects; and a reviewable unmerged integration package. Real-production claims remain distinct from fixture/CI contract claims. GitHub-hosted Actions are unavailable by owner policy; run #312 is retained evidence only and never authorizes another hosted run.
