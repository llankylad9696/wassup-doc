# W521 Production Codex accounts: one registry, any number of accounts (A/B/C...), skip-and-fallback instead of parking

Kind: complex

START FROM: current HEAD. Incident 2026-10-12 16:35: EP001 P01 parked "current account-bound zero-charge billing evidence is unavailable".
The user had logged account B out to replace it. Causes (director-verified):
- build/tools/lib/codex_text_client.mjs selectCodexAccounts: hardcoded ids ["codex-a","codex-b"] and homes .codex/.codex-b; validHome accepts a home
  with a `sessions` dir but NO auth.json (B after logout); rotation `n%2`; with no .tmp/codex_homes in the channel both accounts are used, and
  when the file exists an account is used only if listed (A must be listed explicitly, unlike plan/tools/lane.sh where the default home is implicit).
- build/tools/lib/p_luna_routes.mjs:103 `if(bounded)rows.splice(1)`: bounded Luna calls try ONLY the first rotated account; a pre-dispatch
  BILLING_EVIDENCE_UNAVAILABLE on it parks the stage although account A was healthy.
- Two-account literals also in lib/codex_subscription_evidence.mjs (ACCOUNT_HOMES), lib/codex_bounded_response.mjs:53, lib/p_luna_routes.mjs:50,
  build/config/llm_routing.json (productionLunaTransport.accounts, boundedWorkerRoute.routes), cooldown marker naming in codex_text_client.
The user is adding account C (~/.codex-c) and wants Sol/Luna work shared across A/B/C (lanes already rotate N accounts via plan/tools/lane.sh +
.tmp/codex_homes).

Design (director decision):
1. One registry: build/config/llm_routing.json `codexAccounts: [{id:"codex-a",home:".codex"},{id:"codex-b",home:".codex-b"},{id:"codex-c",home:".codex-c"}]`
   (home relative to the OS home dir). Every module above derives ids, homes and cooldown-marker names from it (one helper in a new
   lib/codex_accounts.mjs). productionLunaTransport.accounts and boundedWorkerRoute list the ids from the registry. No other literal survives
   (add a guard test that greps for "codex-b" outside the registry/helper/tests).
2. An account is usable only when its auth.json exists and shows a ChatGPT subscription login (same check as observeSubscriptionBillingEvidence;
   reuse it) and it is not on cooldown. A `sessions` dir alone is not a login.
3. .tmp/codex_homes semantics match lane.sh: the default home (codex-a) is implicit; listed paths add accounts; absent file = every registry
   account whose login is valid.
4. Rotation: round-robin over the usable accounts (n % usable.length), still behind the existing lock.
5. Bounded calls: keep one dispatched attempt per request, but a PRE-dispatch failure (BILLING_EVIDENCE_UNAVAILABLE, AUTH_UNAVAILABLE, model not
   offered) on one account moves to the next usable account before any dispatch; only when none is usable does the stage park (PAUSE_CHECKPOINT).
   A post-dispatch failure keeps today's behaviour.
6. Receipts/validators accept any registry id (validateLunaReceipt, bounded response checks).
Ownership: the files named above, new lib/codex_accounts.mjs, build/config/llm_routing.json, lib/gate_integrity.mjs, tests. Report which are
HARDCODED gate files.
Tests: logged-out account (sessions dir, no auth.json) is skipped; three accounts rotate; bounded pre-dispatch billing failure on the first
account falls through to the next and succeeds; all unusable -> PAUSE_CHECKPOINT; cooldown marker per account; receipts with codex-c validate;
guard test for stray account literals.
Acceptance (run all, report each): node --check on changed files; your tests; node build/tools/test_p_luna_routes*.mjs (all matching),
test_codex_text_client*.mjs, test_codex_subscription_evidence*.mjs, test_codex_bounded_response*.mjs (all matching that exist),
test_production_model_routes.mjs, test_production_routing.mjs, test_architecture_regressions.mjs, test_rule_registry.mjs.
Report header lists exact files changed. Commit naming W521 (if the sandbox blocks git, leave the diff and say so).
