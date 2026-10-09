Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W447.astra.md

Implement order W447 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W447.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W447/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W447-READY-TO-SHIP: yes|no`.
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
# W447 order - read-only live production board (director, 2026-10-09)

Why: the operator has no single view of a P00-P13 run. State is spread over receipts, run artifacts, the stage journal,
attempt results, the spend ledger and render outputs, and is read today through CLI status tools and raw JSON. The user
approved (2026-10-09) a read-only live production board modelled on OpenMontage "Backlot"
(plan/research/EXTERNAL_REPOS_20261009.md section B item 7). OpenMontage is AGPLv3: ideas only, no code is copied; the
design below is our own.

Director decision: a local Node server (node:http + fs.watch, Server-Sent Events, bound to 127.0.0.1 only) and a static
single-page UI (plain HTML/CSS/JS, no build step, no new dependencies). Every value shown is derived only from files the
pipeline already writes, read through the existing library readers (readPArtifact, resolvePRecovery,
listPipelineStageResults/currentPipelineResult, readStageJournal, jobDirectoryForEpisode, loadExecutionMap,
isChannelProject, shot_units). The board never writes a file, never mutates run state, and never calls a provider or a
model. It works in the engine checkout and in a channel project (build/channel_project.json) and shows partial runs,
stale receipts and missing/purged artifacts visibly instead of crashing. Approve/deny actions are a later order
(Follow-up F1).

Screens: episode library; per-episode board with a P00-P13 stage rail (status, durations, attempts); script as a
screenplay page (P01 + P03 timing); shot filmstrip (P03 shots -> P07/P08 allocation rows with chosen asset + treatment;
rejected/not-chosen candidates with P05 check reasons); provider decisions and spend; renders (chapter + final mp4 via
range requests); QA findings; replay scrubber reconstructed from stage-journal and receipt timestamps; issues list.

Scope and exact design: plan/orders/W270/SCHEMATICS/W447.astra.md (written by the Claude architect on HEAD b4899db).
The Files: list is disjoint from W446 (P02/P07/P09/P10/P11/P12 stage code): W447 edits no stage producer, no stage
library and no schema. Luna makes no design decisions; every route, JSON shape, status rule, UI region, CSS token,
event name, message and test comes from the schematic.
