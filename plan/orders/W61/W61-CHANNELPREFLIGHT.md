# Work order W61-CHANNELPREFLIGHT — production preflight passes in a channel project (Titanic Works Video 1 is blocked on it)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W61-CHANNELPREFLIGHT" in .codex/control-packet.json; standing user amendment + Video 1 amendment). Local-only except skill installs from their documented sources if genuinely required (read-only package fetch, no uploads). No paid calls, no git commits (the director commits), do not edit the control packet, NEVER print or copy secret values (names only), never copy .env into a channel.

## Evidence
Video 1 autopilot (channel C:\Users\munya\Desktop\TQP hyper\channels\titanic-works, a git worktree of this repo on branch channel/titanic-works) passes intake and mode, then `npm run preflight` fails 21 checks. Log: .tmp/tw_preflight1.log (lines ~140-170). Failures:
1. `.env` missing and 17 `<KEY> resolvable` checks: build/tools/preflight.mjs reads `path.join(ROOT, ".env")` directly, but channel projects intentionally have no .env — build/channel_project.json carries `envFile` (engine .env) with `envPolicy: "read-through-no-copy"`, resolved by build/tools/lib/env.mjs `resolveEnvFile/loadEnv`. Every consumer (preflight, providers, tts, llm clients, maintenance…) must resolve through lib/env.mjs; sweep the tree for direct `.env` reads and fix them all.
2. `startup maintenance self-heal — HyperFrames skills remained stale/missing after update` and `animate-text skill installed — run: npx skills add pixel-point/animate-text`: find where skills are expected (shared/Codex/Claude runtimes), why the engine repo passes and a channel worktree does not (untracked skill dirs not present in worktrees?), and make channel projects resolve the engine's installed skills (read-through like .env, or channel_init/channel_sync provisioning) without duplicating secrets or large trees. The fix must also hold for new channels created by channel_init.
3. `full media provider suite reachable — claude-local: missing provider_contracts entry; agent-space: missing provider_contracts entry`: add correct contracts (these are reasoning/image routes, not media search — decide whether the media-suite check should include them at all, per the provider registry) so the check is truthful.
4. Anything else preflight flags once 1–3 are fixed.

## Proof
Run preflight against a channel-shaped copy: .worktrees/TW-val4 is a clean checkout of the channel (detached; has a hard-linked .env you should IGNORE for this test — temporarily test with it renamed is NOT allowed; instead create a throwaway channel via channel_init in os.tmpdir() or a new worktree under .worktrees/ and prove preflight credential/skill checks pass through the pointer). Then `--critical`, `--all`, `--stress --rounds 2` in the engine and in TW-val4 (copy your changed files over, run, restore it clean: `git -C .worktrees/TW-val4 checkout -- .`). Register new files in gate_integrity; add a regression test that a channel project with only the pointer passes the credential checks.

## Final message (<250 words)
Per failure: cause, fix; consumers switched to lib/env.mjs; suite counts; protected files changed.
