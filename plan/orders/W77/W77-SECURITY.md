# Work order W77-SECURITY — fix the W73 Astra review findings (5 high, 6 medium)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh. Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W77-SECURITY" in .codex/control-packet.json; next_action lists W77; standing user amendment; user 2026-09-25 "just improve everything as we go along"). Local-only: no network, no paid calls, no git commits (the director commits), do not edit the control packet. Tests fixture-only in os.tmpdir(). Concurrent: W74 (fixture E2E in .worktrees/W32; may fix engine defects in the main tree) — keep diffs focused on the findings.

## Input
plan/orders/W73/W73-ASTRAREVIEW.report.md — read every finding's evidence, scenario and proposed fix.

## Task (in this priority order; each with a regression test that reproduces the scenario first)
1. **Release evidence authenticity (high):** a fabricated passing release JSON + an unsigned annotated tag must not be adoptable. Make adoption independently verifiable without trusting lane-writable files: e.g. `--adopt-release` re-runs the protected critical suite on the channel checkout (fast) and verifies the release JSON's suite-output digests against logs it re-derives, and/or the release record is bound to a director-held secret/HMAC key stored outside the repo (under the user profile, never printed) that lanes are not given. Choose, justify, implement; document the trust model.
2. **Auto-repair isolation (high):** dispatch_auto_repair / lane.sh repair workers get no network, write only inside an isolated worktree, and their diffs are independently inspected (changed paths within the repair scope, protected files flagged for director review) before anything reaches the main tree.
3. **Finite retry ceiling (high):** every retry path has a finite, enforced supervisor ceiling (generic failures included); probes cannot reopen past it.
4. **Catalog execution safety (high):** verify immutable content hashes (pinned registry versions + sha256) BEFORE any registry HTML/JS executes; render/compile with network egress blocked except explicitly cached fonts; no install-time scripts.
5. **Catalog slot evidence binding (high):** factual slots (source ids, chart values, images) must bind to reviewed evidence/claims and census assets; decorative-only items cannot carry factual claims.
6. Mediums: runtime-state sync exclusive ownership + junction-safe path resolution; engine-tree identity binds gitlinks and preserves format-sensitive bytes (no CRLF normalization hiding script changes); verifier exits keep their rights/quality classifications (never input-config retry); JSON-shaped secret redaction in repair diagnostics; generic catalog choices wired to and verified in final render emission (gen.mjs); provider circuits reopen only on real dependency-fingerprint change, not timestamps.
7. Register files in gate_integrity; run the affected set + test:engine; list protected files changed; state for each finding: fixed / mitigated (how) / deferred (why).

## Final message (<300 words)
Per finding: status + fix + test; trust model for releases; protected files changed.
