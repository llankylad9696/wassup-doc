import fs from "node:fs";

const file = "build/tools/lib/autopilot_supervisor.mjs";
let source = fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const deadStartMarker = "            // The terminal bridge is supervisor-owned and one-shot.";
const endMarker = "          }\n          const message = `review-quality widening budget exhausted";
const first = source.indexOf(deadStartMarker);
if (first < 0) {
  console.log("dead terminal duplicate already removed");
  process.exit(0);
}
if (source.indexOf(deadStartMarker, first + deadStartMarker.length) >= 0)
  throw new Error("expected exactly one dead terminal duplicate marker");
const end = source.indexOf(endMarker, first);
if (end < 0) throw new Error("terminal duplicate end marker not found");
const prefix = source.slice(0, first);
const suffix = source.slice(end);
if (!/return this\.runTerminalReviewQualityRecovery\([^;]+\);\s*$/.test(prefix.slice(-500)))
  throw new Error("dead terminal block is no longer immediately after the canonical helper return");
source = prefix + suffix;
fs.writeFileSync(file, source);
console.log(`removed ${end - first} bytes of unreachable duplicate terminal-review recovery code`);
