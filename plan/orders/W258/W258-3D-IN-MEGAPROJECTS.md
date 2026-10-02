# Work order W258-3D-IN-MEGAPROJECTS: Video 1's media plan has no 3D slots; find where 3D assets belong and how to get them in

Worker: gpt-6-luna. Work ONLY in `.worktrees/W258` (fresh at HEAD). ORDER = W258. Network allowed for Poly Haven / NASA 3D catalogue browsing.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W256, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## User (2026-10-02, verbatim)
"also you mean there is no like 3D dam elements from poly haven that may be useful etc why is it already written off as not needed?"

## Context
Channel: Titanic Works (engineering megaprojects); Video 1 is Hoover Dam + Lake Mead, now at S12 (media search). The S09 media plan (read-only: `../channels/titanic-works/build/media_plan.json`) has zero `model3d` slots, so Poly Haven / NASA 3D are never searched. Visual fill priority rule: real footage > real still + motion > catalogue chart/map/3D > generated; no repetitive cards.

## Tasks
1. Find why S09 planned no 3D: planner rules, content-class mapping, channel profile/format DNA, or a missing treatment. Cite the code/config.
2. Browse Poly Haven and NASA 3D Resources for assets that would genuinely help this video (e.g. concrete/rock/terrain textures and HDRIs for reconstructions, construction equipment, turbines/generators, canyon terrain, cross-section builds), with licences.
3. Propose where 3D fits Video 1 without re-running S09-S12: e.g. S17 treatment ladder (3D reconstruction/cross-section treatments for beats that real footage cannot show: penstocks, diversion tunnels, concrete cooling pipes) and the HyperFrames/treatment catalogue. Identify which beats.
4. Propose (and implement behind tests if small) a planner change so future engineering episodes plan 3D slots where they add value, routed to Poly Haven / NASA 3D, without displacing real footage.
5. Report: cause, asset shortlist with links/licences, beat-by-beat proposal for Video 1, planner change.

## Rules
- Never write the live channel, `.worktrees/ENG-rel`, or another lane worktree. No commits. No media downloads beyond small previews needed to judge fit (no local media library).
- Acceptance: focused tests if code changed, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`.
- End with exactly `W258-READY-TO-SHIP: yes` or `W258-READY-TO-SHIP: no`.
