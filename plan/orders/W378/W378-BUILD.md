Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W378.astra.md

Implement order W378 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W378.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W378/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W378-READY-TO-SHIP: yes|no`.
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
Title: Aggregate independent local P00-P13 prerequisites before dispatch
max_output_tokens: 6500
final_response_reserve_tokens: 2275

Implement exact W378 schematic in assigned isolated worktree, only its Files. Already-dispatched receiving worker implements directly; NEVER redispatch or make architecture choices. W374 must be integrated. Read effective packet/current order summary only.

Checker is engine-owned and read-only: no engine imports from plan, no env/secret reads, network/provider/model calls, speculative media observation, gate bypass/repin, runtime writes, lease acquisition, retry resets, evictions, release/adoption, commit/push or main-state mutation. Collector reports all independent failures and treats unknown required local capability as blocked while distinguishing optional routes and future runtime proof. Current funded BluesMinds authorization allows later qualified prepaid use; do not equate nonzero price to prohibition or configuration to qualification. No funding-policy change in this order.

Run exact Acceptance with TEMP/TMP/TMPDIR within this worktree .tmp/test-runtime. Stop and report any missing named interface or supervisor fixture seam conflict; never create a runtime bypass to satisfy tests. Future media port must implement the exact capability inspector contract before it clears the genuine P12 blocker.

Mandatory review correction: apply the schematic's remaining-frontier rule before loading family inputs. P00 checks all future prerequisites; current validated P12 makes media/source/render services inapplicable at P13, permitting real purge/close. Stale P12 reactivates its prerequisites through existing recovery validation. Do not add a render reserve to finalization. Only the named helper in test_p_supervisor.mjs uses a synthetic fixture subclass; all enumerated other base constructors remain unchanged and their named regression commands must pass. No new implementation paths are authorized by this amendment.

Return strict compact JSON with actual model/effort/usage or unavailable, changedPaths, named tests, hashes, blockers, nextAction and W378-READY-TO-SHIP: yes|no. Reserve2275 tokens for final. Director owns integration and production decisions.

Recovery amendment: the schematic now additionally authorizes build/tools/test_stage_input_fingerprint.mjs solely for its first synthetic fixture's scoped Git discovery ceiling and explicit fallback-commit/environment-restoration assertions. This supersedes the earlier no-new-path sentence for that one test file only. Main and W378 share the same fingerprint implementation; repo-contained TEMP exposes parent Git HEAD and masks the fixture fallback. Preserve production real-HEAD precedence, existing inequality assertions and all readiness guards. Exact acceptance remains `node --test build/tools/test_stage_input_fingerprint.mjs` under repo-contained TEMP/TMP/TMPDIR, together with original W378 commands. Follow the schematic's precise helper contract; no global Git override or outside-repo cleanup.

Sol 6.1 bounded source decision (2026-10-05): authorize the exact retry identity helper/call-site correction in the W378 schematic. Unknown prior engine identity must not be interpreted as an adopted engine change; only the existing branch with validated `engineTreeChanged === true` sets `engineChangeConfirmed:true`. Keep all original assertions and the added helper boundary cases. No other production paths.

Sol 6.1 exact W378 corrections are specified in the committed schematic. Implement only those changes in its Files allowlist; retain test expectations and zero-call behavior for NOT_APPLICABLE checks. Do not commit from Luna lane.
