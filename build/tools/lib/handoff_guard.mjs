import fs from "node:fs";
import path from "node:path";

// Mechanical assembly has one token-bound entrypoint. A static environment marker is not proof:
// run_episode.mjs creates a short-lived grant, passes its random token to children, then deletes it.
export function requireHandoffOrDeclare(scriptName) {
  const root=process.cwd(),grantFile=path.join(root,"build","handoff_authorization.json"),token=process.env.HYPERFRAMES_HANDOFF_TOKEN || "";
  let grant=null;try{grant=JSON.parse(fs.readFileSync(grantFile,"utf8"));}catch{}
  const valid=token&&grant?.token===token&&grant?.purpose==="complete-episode-assembly"&&Date.now()<=Number(grant?.expiresAtMs||0)&&process.env.HYPERFRAMES_RUN_EPISODE==="1";
  if(valid)return grant;
  console.error(`\n${"".padEnd(70,"#")}\n# BLOCKED: ${scriptName} invoked outside the token-bound run_episode.mjs session.\n#\n# Use the complete mandatory wrapper:\n#     node build/tools/run_episode.mjs EPXXX\n#\n# A static environment marker, diagnostic reason, or direct invocation cannot authorize this.\n${"".padEnd(70,"#")}\n`);
  process.exit(1);
}
