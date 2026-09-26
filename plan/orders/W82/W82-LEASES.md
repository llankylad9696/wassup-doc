# Work order W82-LEASES — capability leases for startup/preflight/provider probes + exact episode arbitration (W79 time-wasters #1, #3, #5)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh. Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W82-LEASES" in .codex/control-packet.json; architectural permission record .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). Local-only: no network, no paid calls, no git commits (director commits), do not edit the control packet, do not run the pipeline on real episodes. Tests fixture-only in os.tmpdir(). Concurrent: W81 (S06 structure binding + Video 1 voice) — don't edit S06 authoring files.

## Relaunch note (2026-09-26 02:40)
An engine build delegation is now ACTIVE for EP001 with protected-engineering-repair, protected-validation and protected-gate-repin (build/runtime/build_delegation.json), under the Video 1 and architecture amendments. The packet next_action authorizes every dispatched work order. A previous W82 attempt left partial lease and episode-arbitration helpers in the working tree — continue from them (review, complete, test), do not discard them.

## Continuation note 2 (2026-09-26 03:35)
The previous W82 session did most of the work (lease + arbitration changes and a restart-timing test are in the working tree) before its session was dropped. Review what is there, finish, run the tests, write the report. The Codex subscription is exhausted until Oct 1 — you are on Agent.Space; keep the session focused (avoid dumping large diffs).

## Input
plan/orders/W79/W79-ARCHREVIEW.report.md (read the evidence for time-wasters 1, 3, 5).

## Task
1. **Capability lease:** startup maintenance, preflight and doctor results become a lease keyed by a dependency fingerprint (engine tree hash, channel config hashes, credential NAMES present, skill/tool versions, disk budget band) with a TTL from policy; a restart within the TTL and with an unchanged fingerprint reuses the lease instead of re-probing; any fingerprint change or TTL expiry re-probes. Fail closed on unreadable/mismatched leases.
2. **Provider lease:** S08/S12/S14 provider preflight/probes share one TTL lease per provider with typed defer (rate-limit/quota/transport) instead of re-probing each stage; respect W68/W77 circuit semantics.
3. **Exact episode arbitration:** every entry point (resume, autopilot claim, stage_runner episode resolution, lane startup checks) resolves the episode from one authority (active job/reservation/cursor) and refuses ambiguous or retired episodes (e.g. an engine checkout with no channel must report idle, never EP002); document it.
4. Measure: record before/after wall-clock for a restart in a fixture (startup to first stage) in the report. Tests for each item; register files; affected set. List protected files changed.

## Final message (<220 words)
Leases implemented, measured savings, arbitration rule, tests, protected files changed.
