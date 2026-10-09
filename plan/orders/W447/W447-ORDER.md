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
