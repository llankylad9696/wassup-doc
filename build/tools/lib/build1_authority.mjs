// Compatibility entry point. Build-1 authority validation has one canonical
// implementation so queue, supervisor, and worker bridges cannot drift.
export * from "./build1_sol_authority.mjs";
