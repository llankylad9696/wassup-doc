# W568 Claude calls use only the logged-in desktop account (session bridge), with image attachments and the Haiku cheap band

Kind: implementation

START FROM: current HEAD (7dcee62 or later: DECISIONS W567-W569, bed0b23 W564 merge).
HISTORY: (read, do not redo) W531 (claude_session_bridge.mjs: CLI-first, bridge only after a CLI usage limit),
build/tools/lib/claude_local_client.mjs (callClaudeLocal, callClaudeLocalOnce, CLAUDE_LEAN_ARGS, cli_cooldown.json),
build/tools/lib/claude_session_bridge.mjs (completeViaBridge, bridgeRequestId, pendingBridgeRequests, submitBridgeResponse,
registerBridge), plan/tools/claude_bridge.mjs (register|pending|submit|submit-answers|watch), callers:
lib/llm_client.mjs, lib/p_editorial_options.mjs (bridge:false opt-out), lib/p_model_json.mjs, lib/agent_space_client.mjs,
lib/maintenance_catalogs.mjs, author_placement_advisory.mjs, channel_doctor.mjs, refresh_capabilities.mjs; tests
test_claude_session_bridge.mjs, test_w22c_providers.mjs, test_architecture_regressions.mjs. DECISIONS row W568 (user verbatim:
"anywhere that there is claude cli use it should change to local claude account not cli anymore whatever master account is
logged in is the claude quota it should use") and the W567 row ("lets make sure it stays within that cheaper band").
Memory rule "Haiku cheap band": every Haiku request < 100k input tokens.

Do:
1. callClaudeLocal never spawns the Claude CLI. Every call files a bridge request (completeViaBridge) answered by the
   logged-in desktop session. Remove the CLI-first attempt, the CLI cooldown file logic and the `bridge:false` opt-out
   semantics (a caller that wanted its own fallback now receives the typed unavailability error; keep its declared fallback,
   e.g. p_editorial_options Sol, working on that error). No live registration or no answer within the wait => throw a typed
   error {code:"claude-desktop-unavailable", retryable:true, retryAfterMs, bridgeRequestId} that stages treat as DEFERRED
   (check how stage runners classify claude-usage-limit today and give the new code the same deferral class). Remove the
   now-dead CLI spawn helpers only if no other module imports them (channel_doctor/refresh_capabilities may probe the CLI:
   switch those probes to bridge registration status).
2. Image attachments: completeViaBridge and callClaudeLocal accept imageAttachments:[{path, sha256, width, height}] where
   path is inside the channel root (refuse otherwise, refuse a link, verify sha256 of the bytes before filing). The request id
   and requestHash include the attachment hashes. claude_bridge.mjs prompt files list each image path so the answering agent
   can Read it, and `pending` output includes model, imageCount and estimatedInputTokens per request.
3. Cheap band: a shared estimator estimateClaudeInputTokens({systemText,userText,imageAttachments}) (text: ceil(chars/3.5);
   image: ceil(width*height/750) capped at 1600 per image) and a ceiling read from build/config/llm_routing.json (new key
   claudeDesktop.maxInputTokensPerRequest = 90000; haiku model id claude-haiku-5-5). A request whose estimate exceeds the
   ceiling is refused before filing with {code:"output-budget-rejected"} (callers split). Record estimatedInputTokens in the
   request file.
4. claude_bridge.mjs: new command `pending-groups --max-requests N` that groups pending requests by model into batches for
   the director (JSON: [{model, requests:[{root,requestId,promptFile,answerFile}]}]), so one answering agent can take
   several requests. Keep existing commands.
5. Rule registry row "claude-desktop-account-only" (enforcing test: a new test_claude_desktop_only.mjs that fails if any
   non-test build/tools or plan/tools module spawns the claude CLI or calls the removed CLI path) and row "haiku-cheap-band"
   (enforcing test asserts the ceiling refusal).
Ownership: claude_local_client.mjs, claude_session_bridge.mjs, plan/tools/claude_bridge.mjs, llm_routing.json (one key),
the listed callers only where the removed CLI path forces a change, rule_registry.json rows, gate_integrity.mjs registration
of the new test, affected_tests.json mapping if needed (keep CRLF line endings of that file), tests (update
test_claude_session_bridge.mjs, test_w22c_providers.mjs; new test_claude_desktop_only.mjs). No network, no real Claude call,
do NOT run a ship, do NOT write to the live channel.
Acceptance (run all, report each): node --check every changed file; test_claude_session_bridge.mjs; test_w22c_providers.mjs;
test_claude_desktop_only.mjs; test_rule_registry.mjs; test_architecture_regressions.mjs; `npm run test:affected -- --base HEAD`
summary (say if git EPERM blocks it).
Report: every former CLI call site and what it does now; the new error code's stage classification; estimator formula.
