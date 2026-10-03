import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {renameWithRetry} from "./files.mjs";

function sameHash(left,right){
  if(!/^[a-f0-9]{64}$/i.test(left)||!/^[a-f0-9]{64}$/i.test(right))return false;
  return crypto.timingSafeEqual(Buffer.from(left,"hex"),Buffer.from(right,"hex"));
}

// Mechanical assembly has one hash-only, stage-bound entrypoint. Each exact guarded tool may
// consume its authorization once; a readable workspace file never contains the bearer secret.
// The grant file's read-validate-write was not atomic (fixed 2026-08-06). run:episode invokes
// guarded tools in parallel; two of them could each read a grant whose usedTools contained neither
// script, both pass the !usedTools.includes(scriptName) check, and each rename its own copy over
// the file. The last rename wins, so the other tool's usage is erased from the grant and that tool
// can be invoked a SECOND time inside the same stage -- silently voiding the one-use-per-token
// guarantee this whole module exists to provide. An mkdir-based exclusive lock (the same primitive
// lib/gate_integrity.mjs uses for its manifest) serializes the section; mkdir is atomic on both
// POSIX and NTFS. Failing to take the lock is a refusal, never a fall-through to the unlocked path.
function withGrantLock(grantFile, fn) {
  const lockDir=`${grantFile}.lock`;
  fs.mkdirSync(path.dirname(lockDir),{recursive:true});
  const deadline=Date.now()+15000;
  const owner={pid:process.pid,acquiredAt:new Date().toISOString(),lockId:crypto.randomUUID()};
  for(;;){
    try{
      fs.mkdirSync(lockDir);
      try{ fs.writeFileSync(path.join(lockDir,"owner.json"),`${JSON.stringify(owner)}\n`,{flag:"wx"}); }
      catch(error){fs.rmSync(lockDir,{recursive:true,force:true});throw error;}
      break;
    }
    catch(error){
      if(error.code!=="EEXIST")throw error;
      if(Date.now()>deadline)throw new Error("handoff_authorization.json.lock held past 15s -- possible stuck lock, refusing to consume a handoff grant");
    }
  }
  try{ return fn(); }
  finally{
    try{
      const ownerFile=path.join(lockDir,"owner.json"),current=JSON.parse(fs.readFileSync(ownerFile,"utf8"));
      if(current.pid===owner.pid&&current.lockId===owner.lockId){fs.unlinkSync(ownerFile);fs.rmdirSync(lockDir);}
    }catch{ /* preserve a lock whose ownership cannot be proven */ }
  }
}

export function requireHandoffOrDeclare(scriptName) {
  const root=process.cwd(),grantFile=path.join(root,"build","handoff_authorization.json"),token=String(process.env.HYPERFRAMES_HANDOFF_TOKEN||"");
  // Everything from here to the rename runs under the lock. process.exit() skips finally blocks, so
  // the refusal path below returns out of the locked section first and exits after it is released.
  const granted=consumeAssemblyHandoff({scriptName,grantFile,token,env:process.env});
  if(granted)return granted;
  console.error(
    `\n${"".padEnd(70,"#")}\n`+
    `# BLOCKED: ${scriptName} invoked outside the exact token-bound run:episode session.\n#\n`+
    `# Use the complete mandatory wrapper:\n#     npm.cmd run run:episode -- EPXXX\n#\n`+
    `# Static markers, copied run IDs, plaintext grants, reused tools, and direct calls fail closed.\n`+
    `${"".padEnd(70,"#")}\n`,
  );
  process.exit(1);
}

export function consumeAssemblyHandoff({scriptName,grantFile,token,env=process.env}={}) {
  return withGrantLock(grantFile,()=>consumeGrant(scriptName,grantFile,token,env));
}

// Returns the consumed grant, or null when this invocation is not authorized. Must only be called
// with the grant lock held: it reads the grant, decides, and rewrites usedTools as one unit.
function consumeGrant(scriptName, grantFile, token, env) {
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
    grant?.stageRunId===String(env.STAGE_RUN_ID||"")&&
    grant?.parentRunId===String(env.PARENT_STAGE_RUN_ID||"")&&
    grant?.orchestratorSha256===String(env.HYPERFRAMES_ORCHESTRATOR_SHA256||"")&&
    Date.now()<=Number(grant?.expiresAtMs||0)&&
    env.HYPERFRAMES_RUN_EPISODE==="1";
  if(valid){
    grant.usedTools=[...usedTools,scriptName];
    const temp=`${grantFile}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(temp,`${JSON.stringify(grant,null,2)}\n`,{flag:"wx"});
    renameWithRetry(temp,grantFile,{removeSourceOnFailure:true});
    return grant;
  }
  return null;
}
