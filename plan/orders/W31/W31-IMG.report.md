Implemented W31-IMG.

- Added approved model/route policy with ordered selection: Agent.Space → Codex subscription.
- Added availability checks, 30-minute typed failure health TTL, and failure recording for auth/quota/5xx/timeout.
- Enabled `codex-in-house` with `gpt-image-2`; AI33 and Pollinations remain disabled.
- Added residual fallback with one hop and route-bound packet hash changes.
- Wired Codex generation metadata and thumbnail route selection.
- Existing prompt/registration/generator policy calls now accept both approved routes and reject disabled routes.

Changed files include the route policy, image profile, residual runner, thumbnail package, Codex/Agent.Space generators, and named tests.

Results:

- `test_w23_i_integration.mjs` — PASS
- `test_codex_image_route.mjs` — PASS
- `test_w22c_providers.mjs` — PASS
- `test_retention_thumbnail.mjs` — PASS
- Syntax/JSON validation and `git diff --check` — PASS
- `test_architecture_regressions.mjs` — blocked before W31 assertions by unrelated concurrent drift: `channel:init=node build/tools/channel_init.mjs` is not atomic-stage wrapped.

No network calls, paid generation, renders, installs, production-state commands, or git writes were performed.

Runtime limitation: Codex fallback requires the Codex CLI plus `~/.codex/auth.json` for the ChatGPT login. Generated images still require normal registration and independent review.