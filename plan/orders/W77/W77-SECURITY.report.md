Implemented W77 on `codex/astra`; no commit or control-packet edit. [W77 report](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/plan/orders/W77/W77-SECURITY.report.md>) has the detailed changes and protected-file list.

1. **Fixed:** Adoption replays the protected critical suite and checks its output digest. **Trust:** the approved protected suite and checkout are authoritative; the unsigned tag and release JSON are not proof. Test: `test_engine_release_train`.
2. **Fixed:** Repair workers use a network-disabled temp worktree; diffs are scope-checked and protected changes require director review. Test: `test_failure_policy`.
3. **Fixed:** Generic retries and circuit probes have enforced finite ceilings. Tests: `test_failure_policy`, `test_autopilot_supervisor`.
4. **Mitigated:** Version/hash checks precede registry execution; install scripts and external render egress are blocked. The empty item-pin manifest fails closed until items are pinned. Test: `test_hyperframes_catalog`.
5. **Fixed:** Factual slots bind to reviewed claims and census assets; decorative slots cannot carry claims. Test: `test_hyperframes_catalog`.
6. **Fixed:** Runtime sync uses exclusive ownership and rejects junction paths. Test: `test_engine_release_train`.
7. **Fixed:** Gitlinks enter engine identity; script bytes preserve line endings. Test: `test_engine_release_train`.
8. **Fixed:** Verifier rights/quality classifications are preserved; untyped failures stay non-retryable. Tests: `test_failure_policy`, `test_autopilot_supervisor`.
9. **Fixed:** JSON-shaped secrets are redacted. Test: `test_failure_policy`.
10. **Fixed:** Catalog choices emit verified final render assets. Test: `test_hyperframes_catalog`.
11. **Fixed:** Circuit reopening uses dependency fingerprints, not timestamps. Tests: `test_failure_policy`, `test_autopilot_supervisor`.

**Verification:** affected set 57/57; `test:engine` 71/71. No gate re-pin or commit; the director owns those steps.

**Protected changes:** `.gitattributes`; the listed `build/config`, `build/schemas`, `build/tools`, `build/tools/lib`, and `build/tools/test` files; `plan/tools/dispatch_auto_repair.mjs`; `plan/tools/lane.sh`. Exact paths are in the report.

Automatic review rejected recursive cleanup of a partial snapshot under `%TEMP%` as blocked by policy; it remains at `C:\Users\munya\AppData\Local\Temp\w77-affected-snapshot-574066120aed48799c6ba309563f1c49` (about 4.4 GB).