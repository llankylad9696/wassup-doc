#!/usr/bin/env node
// Compatibility entrypoint retained so the active EP002 stage/gate lineage does not change.
// The implementation itself is channel-neutral and lives at prepare_episode.mjs.
await import("./prepare_episode.mjs");
