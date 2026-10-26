#!/usr/bin/env node
// Compatibility entry point for director tooling. Evaluation and policy now live in the synced engine.
import path from "node:path";
import {pathToFileURL} from "node:url";
import {episodeFrom, followPulse, loadPulseConfig, pulseSnapshot} from "../../build/tools/lib/engine_pulse.mjs";
export * from "../../build/tools/lib/engine_pulse.mjs";

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const args = Object.fromEntries(process.argv.slice(2).map((arg, i, all) => arg.startsWith("--") ? [arg.slice(2), all[i + 1]] : null).filter(Boolean));
  let episode = null;
  if (!args.channel) { console.log("usage: stage_pulse.mjs --channel DIR [--episode ID] [--follow] [--interval-seconds 60] [--pulse-every 5]"); process.exit(2); }
  try { episode = episodeFrom(path.resolve(args.channel), args.episode || ""); }
  catch { console.log("usage: stage_pulse.mjs --channel DIR [--episode ID] [--follow] [--interval-seconds 60] [--pulse-every 5]"); process.exit(2); }
  if (process.argv.includes("--follow")) await followPulse({channel: args.channel, episode, intervalSeconds: Number(args["interval-seconds"] || 60), pulseEvery: Number(args["pulse-every"] || 5)});
  else { const snap = pulseSnapshot({channel: args.channel, episode}); console.log(`PULSE ${snap.line}`); for (const a of snap.alerts) console.log(`ALERT ${a.key} ${a.message}`); }
}
