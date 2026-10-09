import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const hash=text=>crypto.createHash("sha256").update(text,"utf8").digest("hex");
const fail=message=>{throw Object.assign(new Error(message),{code:"MIGRATION_AUTHORIZATION_INVALID"});};

export function recordMigrationRootAuthorization({verbatimUserStatement,approvedAt,plan,sourceMessageId,output}={}){
  const manifest=plan?.manifest;if(!manifest||typeof sourceMessageId!=="string"||!sourceMessageId.trim())fail("authorization requires a captured message identifier");
  if(typeof verbatimUserStatement!=="string"||!verbatimUserStatement.trim()||!Number.isFinite(Date.parse(approvedAt))||typeof output!=="string")fail("authorization inputs are incomplete");
  if(![manifest.manifestDigest,manifest.projectionDigest,manifest.engineTreeHash,manifest.releaseTag,manifest.target.slug,manifest.target.episodeId].every(value=>verbatimUserStatement.includes(value))||/Everything that needs to be approved for full channels and episodes going forward is appproved/i.test(verbatimUserStatement))fail("statement does not specifically approve this exact migration root");
  const targetRoot=path.resolve(plan.targetRoot),allowed=path.resolve(targetRoot,"build/runtime/authorizations"),file=path.resolve(output),relative=path.relative(allowed,file);
  if(!relative||relative.startsWith(`..${path.sep}`)||relative===".."||path.isAbsolute(relative))fail("authorization output must be beneath target build/runtime/authorizations");
  for(let current=allowed;current!==targetRoot&&current.startsWith(targetRoot);current=path.dirname(current)){if(fs.existsSync(current)&&fs.lstatSync(current).isSymbolicLink())fail("authorization path may not traverse a symbolic link");}
  if(fs.existsSync(file))fail("authorization record already exists");
  const record={schemaVersion:1,verbatimUserStatement,statementSha256:hash(verbatimUserStatement),sourceMessageId,approvedAt:new Date(approvedAt).toISOString(),target:manifest.target,manifestDigest:manifest.manifestDigest,projectionDigest:manifest.projectionDigest,releaseTag:manifest.releaseTag,engineTreeHash:manifest.engineTreeHash};
  fs.mkdirSync(path.dirname(file),{recursive:true});const fd=fs.openSync(file,"wx");try{fs.writeFileSync(fd,`${JSON.stringify(record,null,2)}\n`);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}return file;
}
