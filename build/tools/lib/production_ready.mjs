import path from "node:path";
import {spawnSync} from "node:child_process";

export function requireProductionReady(root = process.cwd(), scope = "full") {
  const args = [path.resolve(root,"build","tools","preflight_documentary.mjs")];
  if (scope === "providers") args.push("--providers-only");
  const result = spawnSync(process.execPath,args,{cwd:root,encoding:"utf8",env:process.env});
  if(result.stdout) process.stdout.write(result.stdout);
  if(result.stderr) process.stderr.write(result.stderr);
  if(result.status!==0) throw new Error(`Production preflight failed for ${scope} scope. No sourcing/generation fallback is allowed.`);
}
