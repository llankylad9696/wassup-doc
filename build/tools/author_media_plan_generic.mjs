#!/usr/bin/env node
// Stable generic media-plan entrypoint. The implementation lives separately so active package and
// strategy routing stay stable while generic planning can evolve without inheriting Grocery-specific
// compatibility code or filenames.
await import("./author_media_plan_generic_impl.mjs");
