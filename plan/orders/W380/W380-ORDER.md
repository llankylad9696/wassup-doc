# W380 P media coverage and resume adapter
Kind: implementation
Worker: gpt-6-luna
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
