# W459 qualify the production Luna (Codex CLI) route — EP001 critical path (director, 2026-10-10)

Kind: architecture

EP001 P01 is blocked: every production Luna task (p01-context-extract, p05/p06-relevance, p07/p08/p09/p12-independent-
review) runs on provider codex-subscription / gpt-6-luna through W423 bounded-response admission, and
build/tools/lib/codex_admission_catalogue.mjs has QUALIFIED_CODEX_CLI_PROFILES = [] ("No installed launcher/profile
has version-bound evidence for measurement and reservation"), so inspectCodexProfile always fails
INPUT_MEASUREMENT_UNQUALIFIED. Also CODEX_MODEL_CATALOGUE.validUntil is 2026-10-12 (expires in 2 days).
Director already fixed launcher resolution (codex 0.156.1 npm-alias layout + channel toolchain link): commit on main.

You are the architect AND implementer for this order (Astra). Use official docs only (fetch them; cite URLs):
1. Refresh CODEX_MODEL_CATALOGUE from the official OpenAI model docs (context window, max output for gpt-6-luna/
   astra/sol) with a new observedAt/validUntil per the catalogue's own validation rules.
2. Design and implement the offline input-measurement profile for the installed Codex CLI 0.156.1 (win32-x64):
   measurement.kind "offline-cli", exact tokenizer per official docs for the gpt-6 family (or a documented
   conservative upper bound if exact is not published; state which), implementationHash, coverage
   "complete-model-request" including the CLI's own system/tool prompt overhead (measure it).
3. Qualification: a script that runs N (<=6) small live Luna calls through the real bounded route on codex account A,
   compares measured input tokens to provider-reported usage, and only then records a QUALIFIED profile row
   (model, platform, version, launcherHash, profileHash) - wired into QUALIFIED_CODEX_CLI_PROFILES via a committed
   qualification record (like build/qualification/gemini_actual_media_v1.json), not a hand-edited constant.
   Respect the zero-charge proof (subscription login only, API-key vars stripped).
4. Prove end to end: the P01 Luna call admission (inspectCodexProfile + measurePreparedRequest) passes in the channel
   root C:/Users/munya/Desktop/TQP hyper/channels/titanic-works (read-only there).
Files: build/tools/lib/codex_admission_catalogue.mjs, build/tools/lib/codex_native_request.mjs,
build/tools/lib/codex_text_client.mjs, build/tools/lib/codex_cli_qualification.mjs, a new
build/tools/qualify_codex_cli.mjs, build/qualification/codex_cli_v1.json (+ evidence dir), focused tests; register
new files in build/tools/lib/gate_integrity.mjs.
Acceptance: node build/tools/test_codex_native_request.mjs ; node build/tools/test_codex_text_client.mjs ;
node build/tools/test_codex_admission_catalogue.mjs ; node build/tools/test_codex_cli_qualification.mjs ;
node build/tools/test_architecture_regressions.mjs ; plus your new tests. Report the live qualification table.
