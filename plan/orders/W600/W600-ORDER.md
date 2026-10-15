# W600 P05 at full speed: direct Haiku calls on the logged-in account, full batches, parallel; bridge only as fallback

Kind: complex

START FROM: current HEAD (01f498c or later; the decisions row "P05 judge calls go direct ... (W600)" is on HEAD).
HISTORY: (read, do not redo)
- plan/ONE_SHOT_BUILD/DECISIONS.md rows W567 (Haiku is the P05 judge; cheap band <100k input tokens per request), W568 (Claude
  calls on the logged-in master account), W600 (this order: direct route + bridge fallback; user verbatim quote there).
- Measured 2026-10-15 12:52-13:09 on EP001 P05: 33 bridge requests, 49 candidates (1.5 per request though
  build/config/p05_demand.json maxCandidatesPerJudgeCall=6 and maxWaveOptionsPerRequirement=6 after W588), median answer wait
  192 s. EP001 has 463 requirements and 4163 candidates; ~23% of judged candidates are usable, so a full P05 needs ~2000 judged
  candidates. Target after this order: a full EP001 P05 judging pass in <= 15 min wall clock.
- Removed lean CLI client to restore and adapt: `git show 0b24928^:build/tools/lib/claude_local_client.mjs` (CLAUDE_LEAN_ARGS:
  --tools "" --strict-mcp-config --setting-sources "" --system-prompt ...; claude.cmd resolution; usage-limit parsing; ~2.6k token
  per-call overhead, commit 6276471). `claude auth status` prints JSON {loggedIn, authMethod, email, ...}.
- Current P05 transport: build/tools/lib/p05_claude_judge.mjs createP05ClaudeBatchJudge -> callClaudeLocal
  (build/tools/lib/claude_local_client.mjs) -> completeViaBridge (lib/claude_session_bridge.mjs). Batching:
  createP05RelevanceCoordinator in build/tools/lib/p05_demand.mjs (dispatch/complete per requirement wave).

Do:
1. Direct transport (build/tools/lib/claude_local_client.mjs): callClaudeLocal tries a lean headless `claude -p` call first
   (model id for claude-haiku-5-5 / claude-opus-5-5 as the CLI expects it; `--output-format json`; images passed INLINE as base64
   image content blocks via `--input-format stream-json`, never as file paths the model must Read with tools). Before the first
   call per process (cached ~5 min), require `claude auth status` loggedIn=true with authMethod claude.ai and record the email in
   the receipt (no fixed account: whichever account is logged in is correct). On claude-usage-limit / not logged in / CLI missing /
   timeout, fall back to completeViaBridge for that call (typed reason recorded), and remember a usage limit until its stated
   reset so later calls go straight to the bridge. Receipts keep provider "claude-desktop" semantics expected by
   p05_claude_judge/route-drift checks (W578), plus transport: "direct"|"bridge".
2. Batching (build/tools/lib/p05_demand.mjs coordinator, p05_claude_judge.mjs request builder): every judge request carries up to
   maxCandidatesPerJudgeCall candidates. Find why requests carried 1.5 (dispatch on release/complete before the wave is full,
   cached-judgement rows, per-requirement groups) and fix it; when one requirement has fewer open candidates, pack several
   requirements' candidates into one request (each candidate carries its own beat; the answer schema returns one verdict per
   candidate) while staying inside the cheap band (assertP05CheapBand). The judgement cache key (sheet + shot) is unchanged.
3. Parallelism: configured concurrent direct calls (p05_demand.json, start 6, max 12) through the existing judge limiter; bridge
   fallback stays serialized as today.
4. Measure: a fixture run with an injected fake `claude` executable (records argv/stdin, returns canned JSON) proving: lean args,
   inline images, account check, fallback on usage-limit, batch fill >= 5 of 6 on a realistic queue, parallel calls. Then ONE live
   call (network is on in lanes; this uses the real logged-in account, ~3k tokens): judge 6 existing EP001 sheets copied into the
   worktree as a fixture (read-only copy from the channel checks_cache/judge_sheets; do not write to the channel) and report
   wall clock + tokens; compare with the bridge median 192 s.
Ownership: build/tools/lib/claude_local_client.mjs, build/tools/lib/p05_claude_judge.mjs, build/tools/lib/p05_demand.mjs,
build/config/p05_demand.json, build/config/llm_routing.json (only if the route table needs the direct transport), their tests
(test_p05_claude_judge.mjs, test_p05_demand.mjs, test_p05_batch_relevance.mjs, test_claude_session_bridge.mjs, any
test_claude_local*.mjs), lib/gate_file_tiers.mjs + build/config/affected_tests.json for a new test file (keep CRLF),
rule_registry.json row "p05-judge-direct-first-bridge-fallback". Do NOT touch p05_checks.mjs or lib/p05_pair.mjs (lane W592 owns
them; W592 moves pair production into lib/p05_pair.mjs - keep your edits independent of that split). No ship, do not touch the
live channel except the read-only sheet copy.
Acceptance (run all, report each with its PASS/FAIL line): node --check every changed file; test_p05_claude_judge.mjs;
test_p05_demand.mjs; test_p05_batch_relevance.mjs; test_claude_session_bridge.mjs; test_w578_p05_judge_route.mjs;
test_perf_invariants.mjs; test_rule_registry.mjs; test_architecture_regressions.mjs; `npm run test:affected -- --base HEAD`
(summary line); the live 6-sheet call (wall clock, tokens, transport=direct, account email).
Report: why batches were 1.5, the fix, measured per-call latency, projected full-EP001 P05 wall clock.
