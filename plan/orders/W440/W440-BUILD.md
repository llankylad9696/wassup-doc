Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W440.astra.md

Implement order W440 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W440.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W440/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W440-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> (or config-policy-<name> for *_policy.json) rule in
build/config/rule_registry.json, exactly as the schematic section 4 spells out.
NEW tests you write use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id;
never rewrite identities in existing tests.
STRICT SCOPE: change ONLY the files listed on the schematic Files: lines; any other changed file fails verification.
Do not change test expectations, fixtures, pinned hashes, assertions, package scripts, routes or docs unless the
schematic names that exact change. Do not tidy or "improve" anything else. Follow the instructions literally.
The two new config files are byte-pinned (policy sha256 4790f172...edbe8; profileHash 2051f531...df43): write them
exactly; if a hash differs, STOP.

## Original order (context)
# W440 brief - P09 audio under the user-approved channel audio policy (director, 2026-10-08)

User approved plan/ONE_SHOT_BUILD/AUDIO_POLICY_PROPOSAL.md on 2026-10-08 with one change, verbatim:
"approve audio policy, freesound I only wanted us to use for any further sfx we may want/need nothing else. It should be fine to use for sfx only"
Approved values: policyId titanic-works-audio-v1, locale en, source classes suno-ai33-ambience (beds), owned-sfx-kit,
hyperframes-sfx, openverse-cc0-cc-by, freesound (SFX only); music silence reasons cold-open-impact,
archival-sound-priority, emotional-pause; SFX silence reasons narration-density, archival-sound-priority; one bed per
chapter; 6 SFX/min; gains narration 0, bed -22, SFX -12, ducking -10; maxIncrementalCostUsd 0.

Director-verified defects on HEAD: D1 p09 reads audioPolicy.allowedSilenceReasons on a {document,sha256} wrapper;
D2 silence rows and bed density keyed by exact episode ids; D3 sourceClasses never enforced (no way to say
"Freesound: SFX only"); D4 P04 types audio by provider-id regex (Freesound becomes "music"); D6 no policy file and
no profile wiring (ChannelProfileV2 lacks audioPolicyHash); D7 (architect) the P09 gate passes the policy in the wrong
shape. D5 (AI33/Suno beds + SFX discovery) is order W441, dispatched after W440 merges.

Sequencing: built on codex/astra after W434 (831a9f3). W437 also inserts into build/config/rule_registry.json; keep
every HEAD change and insert only at the anchors named in the schematic.
