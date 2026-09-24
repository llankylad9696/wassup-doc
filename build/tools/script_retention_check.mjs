#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { checkRetention } from "./lib/retention_check.mjs";

const args = process.argv.slice(2), value = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : ""; };
const input = value("--input") || args.find(arg => !arg.startsWith("--"));
if (!input) throw new Error("usage: node build/tools/script_retention_check.mjs --input scripts/EP###/script.md [--out report.json] [--chapters chapters.json] [--channel channel-name | --learned-profile profile.json]");
const root = process.cwd(), text = fs.readFileSync(path.resolve(root, input), "utf8");
let chapters = [];
if (value("--chapters")) chapters = JSON.parse(fs.readFileSync(path.resolve(root, value("--chapters")), "utf8"));
const channel = String(value("--channel") || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const learnedPath = value("--learned-profile") || (channel ? path.join("build", "channels", channel, "retention_learned.json") : "");
const learnedFile = learnedPath ? path.resolve(root, learnedPath) : "";
if (learnedFile && learnedFile !== root && !learnedFile.startsWith(`${root}${path.sep}`)) throw new Error("learned retention profile path escapes project root");
const learnedProfile = learnedFile && fs.existsSync(learnedFile) ? JSON.parse(fs.readFileSync(learnedFile, "utf8")) : null;
const report = checkRetention({ text, chapters, learnedProfile, expectedChannel: channel || null, root, policyFile: value("--policy") || "build/config/retention_policy.json" });
report.learnedProfilePath = learnedFile ? path.relative(root, learnedFile).replaceAll("\\", "/") : null;
const output = value("--out");
if (output) { const target = path.resolve(root, output); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`); }
console.log(JSON.stringify(report, null, 2));
