# Work order W124-NO-LOCAL-MEDIA — enforce: no persistent large media on the device; fetch per episode, purge at episode close; only small assets persist

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W124`. Do the work yourself; never re-dispatch it. No commits; do not edit the control packet. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session; the user is present and has directly ordered this work. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin.
HARD RULE, user (verbatim, 2026-09-27): "I never want to keep media or a library of large media on my device we should fetch when it is needed and delete as soon as the episode is done to preserve space always as a hard rule only things that are allowed to stay in a library are small files like sfx etc".

## Task
1. Inventory every place the engine writes media bytes that outlive a stage: build/tools/media_library.mjs (MEDIA_DIR copyFileSync of applied media, registerMedia), media_library_census.mjs (S10 reads the binary index), fetch_history_media.mjs S16 apply/registration, generated assets, previews/strips, renders, build/config/disk_budget.json classes/lifetimes, S30 close (engine/stages/S30), stale-state sweeper.
2. Change the engine so that: (a) the media library persists only metadata + hashes + rights evidence + a re-fetch recipe (source URL/provider id), never bytes, EXCEPT a small-asset allow-list: audio SFX/stingers/ambience and other small files under a size cap (configure in build/config/disk_budget.json, e.g. <= 5 MB per file and a total cap; video and images never qualify unless explicitly small-asset class); (b) S10 owned-library inventories the user's declared owned roots and the metadata library, and re-fetches bytes into transient episode storage when needed; (c) every episode media byte (candidates, previews, strips, selected media, generated media, slices, intermediate renders) is purged at S30 close — only the delivered final video and small JSON evidence remain; (d) a crash/abandoned episode is purged by the stale-state sweeper once the job is terminal/closed.
3. Guard tests: a fixture episode run through apply -> close leaves no media bytes except allow-listed small assets and the final video; media_library refuses to persist a non-allow-listed binary; S10 works from metadata + re-fetch recipe (mock provider).
4. Update AGENTS.md (add a "HARD RULE: no local media library" paragraph next to the lean-Opus rule; keep every existing paragraph intact) and docs/DEFECT_LEDGER.md.
Run focused tests + `npm run test:affected -- --base HEAD` + the protected critical list.

## Final message (<150 words)
Writers changed, allow-list/caps, purge points, tests.
