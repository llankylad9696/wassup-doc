#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {runResiduals} from "./build/tools/run_generated_residuals.mjs";

const root = process.cwd();
const args = process.argv.slice(2);
const value = name => { const i = args.indexOf(name); return i >= 0 ? String(args[i + 1] || "") : ""; };
const episode = value("--episode").toUpperCase();
const plan = path.resolve(root, value("--plan") || "build/generated_residual_plan.json");
const attestation = path.resolve(root, value("--attestation") || "assets/history/_review/terminal_miss_attestation.json");
if (!/^EP\d{3,}$/.test(episode) || !fs.existsSync(plan) || !fs.existsSync(attestation)) throw new Error("Usage: image:generate:residuals -- --episode EPxxx --plan <plan> --attestation <attestation>");
console.log(`Generated residual branch: ${runResiduals({episode, planFile: plan, attestationFile: attestation})} residual(s)`);
