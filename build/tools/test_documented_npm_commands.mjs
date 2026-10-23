import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

// Operator docs must only cite npm scripts that exist (W711 audit 2026-10-23: docs/CHANNELS.md cited channel:init/status/
// doctor/sync with no package scripts, so channel onboarding failed on its first documented command).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const scripts = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts || {};
const docs = ["AGENTS.md", "CLAUDE.md", "build/tools/CLAUDE.md", "build/config/CLAUDE.md",
  ...fs.readdirSync(path.join(root, "docs")).filter(name => name.endsWith(".md")).map(name => `docs/${name}`)];
const missing = [];
let cited = 0;
for (const doc of docs) {
  const file = path.join(root, doc);
  if (!fs.existsSync(file)) continue;
  for (const match of fs.readFileSync(file, "utf8").matchAll(/\bnpm(?:\.cmd)? run ([a-z][\w:.-]*[\w])/g)) {
    cited += 1;
    if (!Object.hasOwn(scripts, match[1])) missing.push(`${doc}: npm run ${match[1]}`);
  }
}
assert.ok(cited > 0, "no documented npm commands found; the scan is broken");
assert.deepEqual(missing, [], `documented npm commands without a package script:\n${missing.join("\n")}`);
console.log(`test_documented_npm_commands: PASS (${cited} citations)`);
