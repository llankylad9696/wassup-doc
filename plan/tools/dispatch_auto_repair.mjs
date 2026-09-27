// Moved to build/tools/lib/auto_repair_dispatch.mjs: engine code must not import from plan/ (channels do not
// receive plan/, so a channel ran a stale copy and adoption failed, 2026-09-27). Kept as a re-export for callers.
export * from "../../build/tools/lib/auto_repair_dispatch.mjs";
