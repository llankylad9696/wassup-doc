export function requireActingAgent(env = process.env, { allowUser = true } = {}) {
  const raw = env.PRODUCTION_AGENT;
  if (typeof raw !== "string" || !raw.trim()) throw new Error("PRODUCTION_AGENT must identify the real acting user or agent; no channel-specific default is allowed");
  const agent = raw.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._:+-]{0,79}$/.test(agent)) throw new Error("PRODUCTION_AGENT contains an invalid identity");
  if (!allowUser && agent === "user") throw new Error("an agent must never present itself as user");
  if (["unknown", "default", "unset"].includes(agent)) throw new Error("PRODUCTION_AGENT must be a concrete acting identity");
  return agent;
}
