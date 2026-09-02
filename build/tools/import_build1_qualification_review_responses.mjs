#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { atomicWriteJson } from "./lib/atomic_output.mjs";
import { importBuild1QualificationFixtureReviewResponses } from "./lib/build1_qualification_fixture_media_review.mjs";

const ROOT = process.cwd();
const valueFor = flag => {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? String(process.argv[index + 1] || "") : "";
};
const episode = String(process.argv.find(arg => /^EP\d{3}$/i.test(arg)) || process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE || "").toUpperCase();
const worklistArg = valueFor("--worklist");
const responsesArg = valueFor("--responses");
if (!episode || !worklistArg || !responsesArg) throw new Error("qualification review import requires EP### plus --worklist <json> and --responses <json>");
const rootReal = fs.realpathSync(ROOT);
const insideRoot = (target, label) => {
  const actual = fs.realpathSync(target);
  const prefix = `${rootReal}${path.sep}`;
  if (actual !== rootReal && !actual.startsWith(prefix)) throw new Error(`qualification review import ${label} escapes the current workspace`);
  return actual;
};
const readLocalJson = (label, input) => {
  const file = path.resolve(ROOT, input);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`qualification review import ${label} must be an existing file inside the current workspace`);
  const actual = insideRoot(file, label);
  return JSON.parse(fs.readFileSync(actual, "utf8"));
};
const worklist = readLocalJson("worklist", worklistArg);
const reviewerResponses = readLocalJson("responses", responsesArg);
const {relativePath, document} = importBuild1QualificationFixtureReviewResponses({root: ROOT, env: process.env, episode, worklist, reviewerResponses});
const output = path.resolve(ROOT, ...relativePath.split("/"));
const parent = path.dirname(output);
if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) throw new Error("qualification review import scenario evidence directory is missing");
insideRoot(parent, "scenario evidence directory");
atomicWriteJson(output, document);
console.log(`BUILD1 QUALIFICATION REVIEW EVIDENCE IMPORTED: ${relativePath} (${document.entries.length} explicit independent response(s), 0 inferred/default verdicts, 0 provider/model calls)`);
