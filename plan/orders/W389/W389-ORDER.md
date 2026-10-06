Kind: design
Worker: gpt-6-astra

## Bounded decision: release input lifecycle

W383 is implementing Astra W388's exact transport: tag exact minimal projection beside release evidence so channel overlay installs it, then adoption checks exact bytes. Director acceptance found one next-state conflict: after the first fixture release force-adds `build/audit/provider_qualification_release.json`, `engine_release.mjs` correctly requires a clean committed tree. Before the second release, the new valid qualification snapshot replaces that tracked projection, so `runEngineRelease()` blocks on `M build/audit/provider_qualification_release.json` before validation (test_engine_release_train.mjs:440).

Decide the smallest safe lifecycle that supports changing director-authorized W287 snapshots between releases while retaining fail-closed clean-tree protection, exact artifact tagging, and no raw receipts. Consider whether ship_release should commit a validated projection-only predecessor update before engine validation, or whether engine_release may treat only this exact generated/validated release artifact as an explicit candidate input while every other dirty path still blocks. Do not invent a status-bypass, conceal a dirty file, relax W287 qualification, mutate tags, or publish raw receipts.

Return compact JSON: exact decision; exact Luna Files and behavior; named acceptance for first release, valid same-engine successor, invalid/tampered candidate, unrelated dirty-file refusal, tag byte binding, channel overlay/adoption; stop condition. No file changes, code traversal beyond the supplied facts, providers, secrets, release, adoption, or episode mutation.
