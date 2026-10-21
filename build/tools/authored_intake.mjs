#!/usr/bin/env node
// Authored job intake before P00 (W703). Usage: npm run intake:authored -- --job <production/jobs/<jobId>>
import path from "node:path";
import {verifyGateIntegrityForMode} from "./lib/gate_integrity.mjs";
import {flagValue} from "./lib/files.mjs";
import {runAuthoredIntake} from "./lib/authored_intake.mjs";

verifyGateIntegrityForMode("authored_intake.mjs");
const root = process.cwd(), job = flagValue(process.argv.slice(2), "--job");
if (!job) { console.error("usage: npm run intake:authored -- --job <job directory relative to the channel root>"); process.exit(2); }
try {
  const result = runAuthoredIntake({root, jobDir: path.resolve(root, job)});
  console.log(`AUTHORED_INTAKE ${JSON.stringify(result)}`);
} catch (error) {
  console.error(`AUTHORED_INTAKE FAILED: ${error.message}`);
  process.exit(1);
}
