import fs from "node:fs";
import {loadEnv} from "./lib/env.mjs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {pullArchive, summarizePull} from "./lib/archive_pull.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function insideRoot(root, target, label) {
  const resolved = path.resolve(target);
  const relative = path.relative(root, resolved);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error(`${label} must stay inside the worktree`);
  return resolved;
}

function parseArgs(args) {
  const values = {};
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (!["--terms", "--out", "--providers"].includes(flag)) throw new Error(`unknown argument ${flag}`);
    const value = args[++index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    if (values[flag]) throw new Error(`${flag} may be supplied only once`);
    values[flag] = value;
  }
  if (!values["--terms"] || !values["--out"]) throw new Error("usage: node build/tools/archive_pull_probe.mjs --terms <json file> --out <dir> [--providers a,b]");
  return values;
}

function redact(message) {
  let value = String(message || "archive pull probe failed");
  for (const secret of Object.values(process.env).filter(item => typeof item === "string" && item.length >= 4).sort((a, b) => b.length - a.length)) value = value.split(secret).join("[redacted]");
  return value.replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [redacted]").replace(/([?&](?:api[_-]?key|access[_-]?token|token|key)=)[^&\s]+/gi, "$1[redacted]").slice(0, 1000);
}

export async function runArchivePullProbe(args = process.argv.slice(2), root = ROOT) {
  const flags = parseArgs(args);
  const base = path.resolve(root);
  const termsFile = insideRoot(base, path.isAbsolute(flags["--terms"]) ? flags["--terms"] : path.join(base, flags["--terms"]), "terms file");
  const outDir = insideRoot(base, path.isAbsolute(flags["--out"]) ? flags["--out"] : path.join(base, flags["--out"]), "output directory");
  let policy = JSON.parse(fs.readFileSync(path.join(base, "build/config/archive_pull_policy.json"), "utf8"));
  const input = JSON.parse(fs.readFileSync(termsFile, "utf8"));
  const terms = Array.isArray(input) ? input : input?.terms;
  if (!Array.isArray(terms)) throw new TypeError("terms file must contain an array or an object with a terms array");
  if (flags["--providers"]) {
    const selected = [...new Set(flags["--providers"].split(",").map(value => value.trim()).filter(Boolean))];
    const unknown = selected.filter(providerId => !policy.providers.includes(providerId));
    if (!selected.length || unknown.length) throw new TypeError(`providers must be listed in archive_pull_policy.json${unknown.length ? `; unknown: ${unknown.join(",")}` : ""}`);
    policy = {...policy, providers: policy.providers.filter(providerId => selected.includes(providerId))};
  }
  fs.mkdirSync(outDir, {recursive: true});
  const pull = await pullArchive({root: base, terms, policy, env: {...loadEnv(base), ...process.env}, rawDir: path.join(outDir, "raw")});
  const archiveFile = path.join(outDir, "archive_pull.json");
  fs.writeFileSync(archiveFile, `${JSON.stringify(pull, null, 2)}\n`, "utf8");
  const summary = summarizePull(pull);
  console.table(Object.entries(summary.providers).map(([providerId, row]) => ({provider: providerId, items: row.items, video: row.video, errors: row.errors})));
  return {archiveFile, summary};
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  runArchivePullProbe().catch(error => {
    console.error(redact(error?.message || error));
    process.exitCode = 1;
  });
}
