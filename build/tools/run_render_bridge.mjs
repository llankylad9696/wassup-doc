#!/usr/bin/env node
// Canonical deterministic bridge: compiled lock -> measured media -> render_input -> data.mjs -> legacy verification.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { episodeFrom } from "./lib/stage_journal.mjs";

verifyGateIntegrity("run-render-bridge");
const ROOT = process.cwd();
const episode = episodeFrom(ROOT, process.argv.slice(2).find(value => /^EP\d+$/i.test(value)));
if (!episode) throw new Error("render bridge requires a resolved episode");
const aggregate = process.argv.includes("--aggregate");
const commands = [
  ...(aggregate ? [["build/tools/storyboard.mjs", "lock"], ["build/tools/compile_storyboard.mjs"]] : []),
  ["build/tools/measure_media_geometry.mjs", episode], ["build/tools/author_render_input.mjs", "--episode", episode], ["build/tools/serialize_data_module.mjs"], ["build/tools/compile_storyboard.mjs", "--verify"], ["build/tools/snap_timestamps.mjs", episode]
];
for (const [tool, ...args] of commands) {
  const result = spawnSync(process.execPath, [path.join(ROOT, tool), ...args], { cwd: ROOT, stdio: "inherit", env: process.env });
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log(`${aggregate ? "storyboard aggregate bridge" : "render bridge"}: ${episode} complete`);
