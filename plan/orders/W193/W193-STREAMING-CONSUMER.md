# Work order W193-STREAMING-CONSUMER — wire production streaming S12→S15 and align the designed-share warning with the domain bands

Worker: gpt-6-luna. Work ONLY in `.worktrees/W193` (fresh at current HEAD incl. W190). ORDER = W193. No provider calls. Never write the live channel (Video 1 is running live on this engine).

## Evidence (plan/orders/W190/W190.report.md)
1. Pool slices are sealed, and the timing simulation shows overlap, early stop and zero post-publication idle. But the production S13/S14/S15 consumer still waits for the complete S12 batch, so the observed handoff of about 10 minutes plus the full serial sourcing time remain on the live wall clock.
2. The shadow census flagged catalog treatments at 30.2% against a "30% warning target". That target is the older W169 designed cap. The engineering-megaprojects strategy band for maps/diagrams/documents/motion graphics is 35-50% (domain_strategies.json recommendedMixBandsPct). The two must agree: per-domain bands win, and the generic cap stays the default only where a domain sets nothing.
3. Shadow fidelity: loadSourcingMixBands returned null in the shadow (build/intelligence/channel_profile.json not resolved from the shadow root). The shadow copier must carry it, so the shadow reports configured bands like live does.

## Tasks
1. Wire the real supervisor/stage path so S13 indexing, S14 materialisation and S15 review consume sealed S12 slices as they land: resumable, deterministic final assignment, the repeat guard, and no change in results versus batch mode (test equality on fixtures). Keep a config switch (default on) and a fallback to batch mode.
2. Make the designed-share warning use the active domain band; tests.
3. Fix the shadow copier for channel_profile.json; tests.
4. Upgrade-safety: Video 1 is mid-run on the previous engine. Adoption of this release must not restart or invalidate completed S09+ work of the live job unless the inputs truly changed. Prove it with supervisor_probe on a copy.

## Authorization and rules
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Never re-pin gates by hand; never weaken checks; never hand-edit job/cursor/evidence. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Tests must pass after the director commits.

## Acceptance
Focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint`, defect ledger row. End with exactly `W193-READY-TO-SHIP: yes` or `W193-READY-TO-SHIP: no`.

## Status from W191 (read plan/orders/W191/W191.report.md)
Tasks 2 (domain-band warning) and 3 (shadow profile copy) are DONE and committed (a3d2adb). Do ONLY task 1 (production S12->S15 slice consumption with switch, fallback, repeat guard, batch-equivalence proof) and task 4 (upgrade safety for the live Video 1 job). A parallel lane W192 is fixing hardening tests; keep your changes to the S12-S15 consumer/supervisor flow.
