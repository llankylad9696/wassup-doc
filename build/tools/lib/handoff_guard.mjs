import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

function sameHash(left,right){
  if(!/^[a-f0-9]{64}$/i.test(left)||!/^[a-f0-9]{64}$/i.test(right))return false;
  return crypto.timingSafeEqual(Buffer.from(left,"hex"),Buffer.from(right,"hex"));
}

// Mechanical assembly has one hash-only, stage-bound entrypoint. Each exact guarded tool may
// consume its authorization once; a readable workspace file never contains the bearer secret.
export function requireHandoffOrDeclare(scriptName) {
  const root=process.cwd(),grantFile=path.join(root,"build","handoff_authorization.json"),token=String(process.env.HYPERFRAMES_HANDOFF_TOKEN||"");
  let grant=null;try{grant=JSON.parse(fs.readFileSync(grantFile,"utf8"));}catch{}
  const actual=token?crypto.createHash("sha256").update(token).digest("hex"):"";
  const allowedTools=Array.isArray(grant?.allowedTools)?grant.allowedTools:[];
  const usedToolsField=grant?.usedTools;
  const usedToolsMalformed=grant&&usedToolsField!==undefined&&!Array.isArray(usedToolsField);
  const usedTools=Array.isArray(usedToolsField)?usedToolsField:[];
  const valid=!usedToolsMalformed&&
    sameHash(actual,String(grant?.tokenHash||""))&&
    allowedTools.includes(scriptName)&&!usedTools.includes(scriptName)&&
    grant?.purpose==="complete-episode-assembly"&&
    grant?.stageRunId===String(process.env.STAGE_RUN_ID||"")&&
    grant?.parentRunId===String(process.env.PARENT_STAGE_RUN_ID||"")&&
    grant?.orchestratorSha256===String(process.env.HYPERFRAMES_ORCHESTRATOR_SHA256||"")&&
    Date.now()<=Number(grant?.expiresAtMs||0)&&
    process.env.HYPERFRAMES_RUN_EPISODE==="1";
  if(valid){
    grant.usedTools=[...usedTools,scriptName];
    const temp=`${grantFile}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(temp,`${JSON.stringify(grant,null,2)}\n`,{flag:"wx"});
    fs.renameSync(temp,grantFile);
    return grant;
  }
  console.error(
    `\n${"".padEnd(70,"#")}\n`+
    `# BLOCKED: ${scriptName} invoked outside the exact token-bound run:episode session.\n#\n`+
    `# Use the complete mandatory wrapper:\n#     npm.cmd run run:episode -- EPXXX\n#\n`+
    `# Static markers, copied run IDs, plaintext grants, reused tools, and direct calls fail closed.\n`+
    `${"".padEnd(70,"#")}\n`,
  );
  process.exit(1);
}
