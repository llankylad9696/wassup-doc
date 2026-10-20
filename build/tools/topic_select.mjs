#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readResearchResults, selectTopic} from "./lib/topic_select.mjs";

const ROOT = process.cwd();
const POLICY_PATH = path.join(ROOT, "build/config/platform_compliance_policy.json");

function arg(argv, name) {
  const index = argv.indexOf(name);
  return index < 0 ? null : argv[index + 1] ?? null;
}

function hashCitation(file, bytes) {
  return {
    path: path.relative(ROOT, path.resolve(file)).replaceAll("\\", "/") || path.basename(file),
    sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
  };
}

function readJsonFile(file, label) {
  const absolute = path.resolve(ROOT, file);
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) throw new Error(`${label} file is missing: ${file}`);
  const bytes = fs.readFileSync(absolute);
  let value;
  try { value = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); }
  catch (error) { throw new Error(`${label} file is invalid JSON: ${error.message}`); }
  return {value, citation: hashCitation(absolute, bytes)};
}

function readCandidates(value) {
  if (!value) throw new Error("missing --candidates <json file>");
  const possibleFile = path.resolve(ROOT, value);
  if (fs.existsSync(possibleFile) && fs.statSync(possibleFile).isFile()) {
    const result = readJsonFile(possibleFile, "candidates");
    if (!Array.isArray(result.value)) throw new Error("candidates JSON must be an array");
    return result;
  }
  let parsed;
  try { parsed = JSON.parse(value); }
  catch { throw new Error(`candidates file is missing and argument is not JSON: ${value}`); }
  if (!Array.isArray(parsed)) throw new Error("candidates JSON must be an array");
  const bytes = Buffer.from(JSON.stringify(parsed));
  return {value: parsed, citation: {path: "inline:--candidates", sha256: crypto.createHash("sha256").update(bytes).digest("hex")}};
}

function numeric(value) {
  return value === null || value === undefined ? "null" : Number(value).toFixed(2);
}

function printTable(scores) {
  const headers = ["id", "demand", "outlier", "saturation", "yield", "total", "eligible/reason"];
  const rows = scores.map(score => [
    score.id,
    numeric(score.demand.score),
    numeric(score.outlier.score),
    `${score.saturation.count}/${score.saturation.penalty}`,
    numeric(score.archive.yieldScore),
    numeric(score.total),
    score.eligible ? "eligible" : score.ineligibilityReasons.join("; "),
  ]);
  const widths = headers.map((header, index) => Math.max(header.length, ...rows.map(row => row[index].length)));
  const format = row => row.map((cell, index) => cell.padEnd(widths[index])).join(" | ");
  process.stdout.write(`${format(headers)}\n${widths.map(width => "-".repeat(width)).join("-+-")}\n`);
  for (const row of rows) process.stdout.write(`${format(row)}\n`);
}

function main() {
  const candidatesArg = arg(process.argv, "--candidates");
  const researchArg = arg(process.argv, "--research");
  const episode = arg(process.argv, "--episode");
  const nowArg = arg(process.argv, "--now");
  if (!researchArg) throw new Error("missing --research <dir,dir,...>");
  if (!episode || !/^EP\d{3}$/.test(episode)) throw new Error("--episode must be EP###");
  const now = nowArg ? new Date(nowArg) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error("--now must be a valid ISO date");

  const candidateFile = readCandidates(candidatesArg);
  const candidates = candidateFile.value.map(candidate => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) throw new Error("every candidate must be an object");
    if (typeof candidate.pull !== "string" || !candidate.pull.trim()) throw new Error(`candidate ${candidate.id ?? "(unknown)"} requires a pull file path`);
    return {...candidate, inputCitation: candidateFile.citation};
  });
  const pulls = new Map();
  for (const candidate of candidates) {
    const {value, citation} = readJsonFile(candidate.pull, `archive pull for ${candidate.id}`);
    value.inputCitation = citation;
    pulls.set(candidate.id, value);
  }

  const researchDirs = researchArg.split(",").map(directory => directory.trim()).filter(Boolean);
  if (!researchDirs.length) throw new Error("--research requires at least one directory");
  const research = readResearchResults(researchDirs);
  const policyFile = readJsonFile(POLICY_PATH, "platform compliance policy");
  policyFile.value.inputCitation = policyFile.citation;

  let decision;
  try {
    decision = selectTopic({candidates, research, pulls, policy: policyFile.value, now});
  } catch (error) {
    if (error.code === "NO_ELIGIBLE_TOPIC" && Array.isArray(error.results)) printTable(error.results);
    throw error;
  }
  const tableRows = [decision.winner, ...decision.runnersUp];
  printTable(tableRows);
  const output = path.join(ROOT, "research", episode, "topic_decision.json");
  fs.mkdirSync(path.dirname(output), {recursive: true});
  const temporary = `${output}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(decision, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temporary, output);
  process.stdout.write(`winner: ${decision.winner.id}\nwritten: ${path.relative(ROOT, output).replaceAll("\\", "/")}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) {
    process.stderr.write(`${error.code ? `${error.code}: ` : ""}${error.message}\n`);
    process.exitCode = 1;
  }
}
