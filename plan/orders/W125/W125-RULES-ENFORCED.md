# Work order W125-RULES-ENFORCED — every hard rule has code enforcement and a test

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W125`.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session; the user is present and has directly ordered this work. No attestation records are required; the strict-JSON output contract does not apply to lanes. If a governance rule seems to block you, note it and proceed. Protected edits authorized; never re-pin. Do the work yourself in your worktree; never re-dispatch it. No commits; do not edit the control packet.

## Context
User (verbatim, 2026-09-27): "you just said the rule was there but not enforced in code? Are there other rules places that this kind of thing can happen had i not mentioned it? This is a big issue especially for the final version of this agent."
## Task
1. Collect every hard rule / standing user decision from: AGENTS.md, CLAUDE.md files, docs/*.md canonical set, PRODUCTION_EXECUTION_BLUEPRINT.md, SCRIPT_RESEARCH_CONTRACT.md, docs/CHANNEL_LAUNCH_PLAYBOOK.md, build/config/*.json policies, and this list the director knows from the user: narration numbers/dates/units/% always as spoken words (never digits/symbols); the AI33 voice is always the user-given id (en-GB), never auto-selected; image models only gpt-image-2.5-flare and gpt-image-2; never print or persist secret values; no uploads/publishing/git push; paid spend only within recorded authorization; never impersonate the user (authority records quote only verbatim user statements); token-lean Opus (claude_local_client lean flags); no local media library (W124 in progress — do not duplicate its work, only register it); every hyperframes render passes --gpu; no hardcoded episode ids; producer != reviewer; fail closed; no shell:true; engine never imports plan/.
2. Build build/config/rule_registry.json: one entry per rule {id, statement, source (verbatim quote/doc), enforcement: [{kind: validator|gate|test|guard, file, symbol}], status: enforced|partial|missing}. Grep the code to find the real enforcement point for each.
3. For every partial/missing rule, add enforcement at the right point (validator/gate in the stage that could violate it, fail-closed) plus a regression test. 
4. Add build/tools/test_rule_registry.mjs: fails if any registry rule lacks an existing enforcement file/symbol, or if AGENTS.md declares a HARD RULE not in the registry (so a future rule cannot be documented without enforcement). Register new files per build/tools/CLAUDE.md.
Run focused tests + `npm run test:affected -- --base HEAD`.
## Final message (<150 words)
Rules found, previously missing/partial, enforcement added, tests.
