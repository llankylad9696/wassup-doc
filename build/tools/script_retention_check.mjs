#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { checkRetention } from "./lib/retention_check.mjs";

const args = process.argv.slice(2), value = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : ""; };
const input = value("--input") || args.find(arg => !arg.startsWith("--"));
if (!input) throw new Error("usage: node build/tools/script_retention_check.mjs --input scripts/EP###/script.md [--out report.json] [--chapters chapters.json]");
const root = process.cwd(), text = fs.readFileSync(path.resolve(root, input), "utf8");
let chapters = [];
if (value("--chapters")) chapters = JSON.parse(fs.readFileSync(path.resolve(root, value("--chapters")), "utf8"));
const report = checkRetention({ text, chapters, root, policyFile: value("--policy") || "build/config/retention_policy.json" });
const output = value("--out");
if (output) { const target = path.resolve(root, output); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`); }
console.log(JSON.stringify(report, null, 2));
