// P-stage entry files must not use top-level await: libraries import helpers from them (p_stage_gates <- p03/p08/p09/p11,
// p_delivery_adapters <- p12/p13), so a pending entry evaluation deadlocks the next dynamic import of those libraries
// and the stage dies with exit 13 (EP001 P03, 2026-10-11). The fixture below reproduces the mechanism.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const tools = path.dirname(fileURLToPath(import.meta.url));
for (const name of fs.readdirSync(tools).filter(f => /^p(0\d|1[0-3])_[a-z_]+\.mjs$/.test(f))) {
  const source = fs.readFileSync(path.join(tools, name), "utf8");
  assert.doesNotMatch(source, /^[^\n/]*\bawait main\(/m, `${name} must start main() without top-level await`);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "p-entry-tla-"));
try {
  const write = (file, body) => fs.writeFileSync(path.join(dir, file), body);
  write("gates.mjs", `import {helper} from "./entry.mjs";\nexport const check = () => helper();\n`);
  write("services.mjs", `import {check} from "./gates.mjs";\nexport const ready = () => check();\n`);
  const entry = start => `import {pathToFileURL} from "node:url";\nimport path from "node:path";\nexport const helper = () => "ok";\n` +
    `async function main(){const s=await import("./services.mjs");return s.ready()==="ok"?0:1;}\n` +
    `if(import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)${start}\n`;
  write("entry.mjs", entry("process.exitCode=await main();"));
  assert.equal(spawnSync(process.execPath, [path.join(dir, "entry.mjs")]).status, 13, "top-level await on main deadlocks the cyclic dynamic import");
  write("entry.mjs", entry("main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});"));
  assert.equal(spawnSync(process.execPath, [path.join(dir, "entry.mjs")]).status, 0, "starting main without top-level await completes");
  console.log("test_p_stage_entry_no_tla: PASS");
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}
