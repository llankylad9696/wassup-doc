// Director-side mechanical step (lane_build): register every build/** production target named by a package script in the
// AUTO gate tier when a lane forgot it (recurring W305/W285/W309A failure "package production target is outside both
// integrity tiers"). Only adds missing build/ engine files; never removes or re-tiers anything. Files the lane registered
// as observational (GATE_FILES_OBSERVATIONAL) are excluded by design and are skipped (2026-10-09: W447 board_server.mjs
// was auto-tiered on top of its observational registration and failed its own test). Usage: node <this> <root>
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
const root = path.resolve(process.argv[2] || ".");
const gatePath = path.join(root, "build/tools/lib/gate_integrity.mjs");
const {GATE_FILES, GATE_FILES_OBSERVATIONAL = []} = await import(pathToFileURL(gatePath).href);
const tracked = new Set([...GATE_FILES, ...GATE_FILES_OBSERVATIONAL]);
const scripts = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts || {};
const missing = new Set();
for (const command of Object.values(scripts))
  for (const match of String(command).matchAll(/node\s+(build\/[\w./-]+\.mjs)/g))
    if (!tracked.has(match[1]) && fs.existsSync(path.join(root, match[1]))) missing.add(match[1]);
if (missing.size) {
  const anchor = "export const GATE_FILES_AUTO = [\n";
  const source = fs.readFileSync(gatePath, "utf8");
  if (!source.includes(anchor)) throw new Error("GATE_FILES_AUTO anchor not found");
  fs.writeFileSync(gatePath, source.replace(anchor, anchor + [...missing].map(file => `  "${file}",\n`).join("")));
}
console.log(`auto_tier_targets: added ${missing.size}${missing.size ? ": " + [...missing].join(", ") : ""}`);
