#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {buildShotBank} from "./lib/shot_bank.mjs";

const ROOT = process.cwd();
function parseArgs(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (!["--episode", "--pull"].includes(flag)) throw new Error(`unknown argument ${flag}`);
    const value = argv[++index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    if (values[flag]) throw new Error(`${flag} may be supplied only once`);
    values[flag] = value;
  }
  if (!/^EP\d{3}$/.test(values["--episode"] || "") || !values["--pull"]) throw new Error("usage: node build/tools/build_shot_bank.mjs --episode EP### --pull <archive_pull.json>[,...]");
  return values;
}

function main(argv = process.argv.slice(2)) {
  const flags = parseArgs(argv);
  const pulls = flags["--pull"].split(",").map(value => value.trim()).filter(Boolean).map(relative => {
    const file = path.resolve(ROOT, relative);
    const rel = path.relative(ROOT, file);
    if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error("pull files must stay inside the project root");
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`pull file is missing: ${relative}`);
    return {path: path.relative(ROOT, file).replaceAll("\\", "/"), doc: JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""))};
  });
  const bank = buildShotBank({episode: flags["--episode"], pulls});
  const output = path.join(ROOT, "research", flags["--episode"], "shot_bank.json");
  fs.mkdirSync(path.dirname(output), {recursive: true});
  const temporary = `${output}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(bank, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temporary, output);
  console.table(bank.items.map(({id, mediaType, title, year, providerId, matchedTerms}) => ({id, mediaType, title, year, providerId, matchedTerms: matchedTerms.length})));
  console.log(`Shot bank: ${path.relative(ROOT, output).replaceAll("\\", "/")} (${bank.items.length} items; excluded ${JSON.stringify(bank.excluded)})`);
  return bank;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try { main(); }
  catch (error) { console.error(String(error?.message || error).replace(/[\r\n]+/g, " ").slice(0, 1000)); process.exitCode = 1; }
}
