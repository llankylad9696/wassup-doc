#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";
import {buildCandidates, parseSlate} from "./lib/topic_candidates.mjs";
import {readResearchResults} from "./lib/topic_select.mjs";
import {runLlmTask} from "./lib/llm_client.mjs";
import {requestJson} from "./lib/http.mjs";
import {redactSecretText} from "./lib/secret_redaction.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function parseArgs(argv) {
  const values = {};
  let noProbe = false;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--no-probe") { noProbe = true; continue; }
    if (!["--episode", "--research", "--slate", "--produced"].includes(flag)) throw new Error(`unknown argument ${flag}`);
    const value = argv[++index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    if (values[flag]) throw new Error(`${flag} may be supplied only once`);
    values[flag] = value;
  }
  if (!/^EP\d{3}$/.test(values["--episode"] || "") || !values["--research"] || !values["--slate"]) {
    throw new Error("usage: node build/tools/topic_candidates.mjs --episode EP### --research d1,d2 --slate <slate.md> [--produced f.json] [--no-probe]");
  }
  return {values, noProbe};
}

function insideRoot(value, label) {
  const absolute = path.resolve(ROOT, value), relative = path.relative(ROOT, absolute);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error(`${label} must stay inside the worktree`);
  return absolute;
}

function producedTitles(file) {
  if (!file) return [];
  const value = JSON.parse(fs.readFileSync(insideRoot(file, "produced titles"), "utf8").replace(/^\uFEFF/, ""));
  const rows = Array.isArray(value) ? value : Array.isArray(value?.produced) ? value.produced : Array.isArray(value?.titles) ? value.titles : null;
  if (!rows) throw new Error("produced file must be an array or contain a produced or titles array");
  return rows.map(row => typeof row === "string" ? row : row?.title).filter(title => typeof title === "string" && title.trim());
}

function spawnProbe({termsFile, outDir}) {
  const script = path.join(ROOT, "build/tools/archive_pull_probe.mjs");
  const result = spawnSync(process.execPath, [script, "--terms", termsFile, "--out", outDir], {
    cwd: ROOT,
    encoding: "utf8",
    shell: false,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) throw Object.assign(new Error("archive pull probe failed"), {exitCode: Number.isInteger(result.status) ? result.status : 1});
  return result;
}

function readJson(file, label) {
  try { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
  catch (error) { throw new Error(`${label} is unreadable or invalid JSON: ${error.message}`); }
}

function printCandidates(candidates) {
  const headers = ["id", "slate", "title", "subject", "keywords", "pull"];
  const rows = candidates.map(row => [row.id, row.slateRank ?? "—", row.title, row.subject,
    row.keywords.join(", ") || "—", row.pull]);
  const widths = headers.map((header, index) => Math.max(header.length, ...rows.map(row => String(row[index]).length)));
  const line = row => row.map((cell, index) => String(cell).padEnd(widths[index])).join(" | ");
  process.stdout.write(`${line(headers)}\n${widths.map(width => "-".repeat(width)).join("-+-")}\n`);
  for (const row of rows) process.stdout.write(`${line(row)}\n`);
}

export async function runTopicCandidatesCli(argv = process.argv.slice(2), root = ROOT) {
  if (path.resolve(root) !== ROOT) throw new Error("topic candidates CLI root must be the checkout containing this tool");
  const {values, noProbe} = parseArgs(argv);
  const episode = values["--episode"];
  const researchDirs = values["--research"].split(",").map(value => value.trim()).filter(Boolean);
  if (!researchDirs.length) throw new Error("--research requires one or more directories");
  for (const directory of researchDirs) {
    const absolute = insideRoot(directory, "research directory");
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isDirectory()) throw new Error(`research directory is missing: ${directory}`);
  }
  const slateFile = insideRoot(values["--slate"], "slate file");
  const slate = parseSlate(fs.readFileSync(slateFile, "utf8"));
  const research = readResearchResults(researchDirs);
  const routing = readJson(path.join(ROOT, "build/config/llm_routing.json"), "LLM routing");
  const supervisor = readJson(path.join(ROOT, "production/SUPERVISOR_POLICY.json"), "supervisor policy");
  const route = routing.tasks?.["topic-candidates"];
  const maxCalls = supervisor.creativeAuthor?.maxCallsPerEpisode?.["topic-candidates"];
  if (!route || !Number.isInteger(maxCalls) || maxCalls < 1) throw new Error("topic-candidates route or call ceiling is missing");
  const callModel = async (task, {system, user}) => {
    if (task !== "topic-candidates") throw new Error("topic candidates requested an unexpected model task");
    const response = await runLlmTask(ROOT, task, {
      systemText: system,
      userText: user,
      jsonMode: true,
      episode,
      // Output capacity is the provider/model capability (llm_routing providerOutputLimits / geminiModelLimits), never the
      // task's own maxTokens: passing it here left no room for the 35% headroom and rejected every call (EP001 A02 2026-10-21).
      creativeCallBudget: {taskName: task, maxCalls},
    });
    if (!response || response.fallback || typeof response.text !== "string" || !response.text.trim()) {
      throw new Error(`topic-candidates task failed on its configured route (${response?.errorClass || "no completion"})`);
    }
    return response.text;
  };
  const fetchJson = (url, options) => requestJson(url, options, 30_000);
  const candidates = await buildCandidates({
    episode,
    research,
    slate,
    produced: producedTitles(values["--produced"]),
    callModel,
    fetchJson,
    probe: noProbe ? null : spawnProbe,
    root: ROOT,
  });
  printCandidates(candidates);
  return candidates;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  runTopicCandidatesCli().catch(error => {
    process.stderr.write(`${redactSecretText(error?.message || "topic candidate generation failed", {root: ROOT}).replace(/[\r\n]+/g, " ").slice(0, 1000)}\n`);
    process.exitCode = Number.isInteger(error?.exitCode) ? error.exitCode : 1;
  });
}
