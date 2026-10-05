Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W380.astra.md

Implement order W380 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W380.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W380/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W380-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
NEW tests you write use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id;
never rewrite identities in existing tests.
STRICT SCOPE: change ONLY the files listed on the schematic Files: lines; any other changed file fails verification.
Do not change test expectations, fixtures, pinned hashes, assertions, package scripts, routes or docs unless the
schematic names that exact change. Do not tidy or "improve" anything else. Follow the instructions literally.

## Original order (context)
# W380 P media coverage and resume adapter
max_output_tokens: 6500
final_response_reserve_tokens: 2275

Files:
build/tools/lib/p_media_observation_packets.mjs
build/tools/test_p_media_observation_packets.mjs

Implement directly, never redispatch. Exact contract: plan/orders/W270/SCHEMATICS/W380.astra.md. W379 implementation must be integrated first. Reuse its real observer, original S transport/key/admission/approvals and qualification validators; implement only the demonstrated long-packet coverage and saved-work seam. No provider calls, new qualifications for unchanged S behavior, .env edits, gate bypass, policy switch or source outside Files.

This bounded split is intentionally incomplete until W381 atomically wires P12 policy/schema/provenance/gates and W382 wires P05 only when frozen observationRequired. Those exact designs may proceed offline; do not wait for live qualification to design them. Runtime observer admission still requires genuine current evidence. Never claim W380 alone makes P12 or whole pipeline ready. Do not modify W379 concurrently or invent a substitute if its public interface is missing.

Acceptance:
node --test build/tools/test_p_media_observation_packets.mjs
node --test build/tools/test_gemini_actual_media_observer.mjs build/tools/test_gemini_actual_media_qualification.mjs

Run all named cases and applicable engine guards, TEMP/TMP/TMPDIR repo-contained .tmp/test-runtime. No live providers/tests. Return compact JSON with exact changed paths, checks, hashes, unresolved interfaces, actual model/effort/usage or unavailable. Director owns integration, commits and production.
