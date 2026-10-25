#!/usr/bin/env node
import {scanEngineSources} from "./lib/undefined_identifiers.mjs";

const {filesChecked, findings} = scanEngineSources(process.cwd());
if (filesChecked === 0) throw new Error("undefined-identifier scan found no engine source files");
console.log(`undefined-identifier scan: ${filesChecked} engine source files checked`);
for (const finding of findings) {
  console.error(`${finding.filename}:${finding.line}:${finding.column}: ${finding.kind} ${finding.name}${finding.message ? ` (${finding.message})` : ""}`);
}
if (findings.length) {
  console.error(`undefined-identifier scan: FAIL (${findings.length} finding${findings.length === 1 ? "" : "s"})`);
  process.exitCode = 1;
} else {
  console.log("undefined-identifier scan: PASS");
}
