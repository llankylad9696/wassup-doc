#!/usr/bin/env node
// HyperFrames Lambda does not expose a GPU render option. The engine contract requires
// every HyperFrames render to use --gpu, so keep this legacy route closed until Lambda
// offers a GPU-capable renderer. Use render:ch or render:spot for approved GPU routes.
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";

verifyGateIntegrity("lambda_render.mjs");
console.error("HARD FAIL: HyperFrames Lambda has no --gpu option; no Lambda render was started. Use the GPU-enabled render:ch or render:spot route.");
process.exitCode = 78;
