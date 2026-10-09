# W450 validate-once revalidation + per-channel lineage + non-blocking optional providers (director, 2026-10-09)

User decisions 2026-10-09 (plan/ONE_SHOT_BUILD/DECISIONS.md rows Lineage, Revalidation, Provider availability,
Ship probes). Goal: cut wall clock; nothing already validated is re-run inside an episode unless its inputs changed or a
use-time failure points at it.

1. Lineage once per channel: the W425/W449 migration root is per channel; later episodes of the same channel inherit it
   with no new approval (no new manifest, no exit-10 stop). Episode-level generations continue from the channel root.
2. Qualification validity: replace the 4 h receipt window with identity-bound reuse (engine tree, registry/contracts/
   docs digests, credentials fingerprint - never the secret itself) + 7-day hard ceiling. Same for adopted
   qualification read by stages during a long or stalled episode.
3. Preflight / preship / provider probes: a passing result is recorded with its identity and reused across stalls and
   resumes; re-run only when identity changes, the 7-day ceiling passes, or a step fails (then re-check only the
   failing provider/check to diagnose). Inventory every clock-based or per-attempt re-verification in ship_release.sh,
   ship_preflight, preship, autopilot/supervisor resume and stage startup; list each with file:line and whether it is
   removed, identity-bound, or kept (with reason).
4. Non-essential provider unavailable = degrade routing (never remove; record the degrade) not block. Define
   "essential" from the capability registry (no capable alternative for the stage/beat need), not a hand list.
5. Ship supervisor probe: a fresh-lineage state (migration root only) counts as ready, not "would stay idle" (exit 8);
   no blanket SHIP_ALLOW_IDLE.
Dependency: designed on top of W449 (plan/orders/W270/SCHEMATICS/W449.astra.md); dispatch only after W449 merges.
Scope: see plan/orders/W270/SCHEMATICS/W450.astra.md.
Scope (architect 2026-10-09): split into W450A (plan/orders/W270/SCHEMATICS/W450A.astra.md: per-channel lineage resolution, identity-bound validity helpers + policy v3, preship reuse record, engine-owned probe, W449 runbook/ship ledger follow-up) dispatched first, then W450B (plan/orders/W270/SCHEMATICS/W450B.astra.md: probe receipt identity sidecars, v4 exporter, readers, qualification-derived P04 preflight, P04 non-essential degrade, rule registry) after W450A merges; Files: lists are disjoint.
