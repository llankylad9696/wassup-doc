import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {computeEngineTreeHash} from "./engine_tree.mjs";
import {canonicalQualificationBytes,exactDigest,qualificationDomainDigest,resolveQualificationLineageLocation,resolveQualificationTarget} from "./provider_qualification_release.mjs";

const DOMAIN="wassup-doc:provider-qualification-migration-root:v1";
const ANCHOR_PREFIX=Buffer.from("wassup-doc:provider-qualification-anchor:v1\n");
const CACHE_RELATIVE="build/runtime/provider_qualification_migration_root.json";
const fail=(code,message)=>Object.assign(new Error(message),{code});
const hash=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
const git=(root,args,options={})=>execFileSync("git",args,{cwd:root,encoding:options.encoding??"utf8",input:options.input,shell:false,windowsHide:true,maxBuffer:32*1024*1024});
const gitTry=(root,args)=>{try{return git(root,args).trim();}catch{return null;}};
const targetEqual=(a,b)=>a?.slug===b?.slug&&a?.episodeId===b?.episodeId;
function writeAll(fd,bytes){let offset=0;while(offset<bytes.length)offset+=fs.writeSync(fd,bytes,offset,bytes.length-offset);}
const coreOf=manifest=>Object.fromEntries(["kind","schemaVersion","target","releaseTag","sourceCommit","engineTreeHash","projectionDigest","registryIdentityDigest","generation","qualifiedProviders","observedLegacyEvidence","refName","ledgerPath"].map(key=>[key,manifest[key]]));
const computeManifestDigest=manifest=>qualificationDomainDigest(DOMAIN,coreOf(manifest));

function verifyNamedRelease(engineRoot,releaseTag,engineTreeHash,projectionDigest){
  if(!/^engine-release-[0-9a-f]{64}-[0-9a-f]{64}$/.test(releaseTag||""))throw fail("MIGRATION_RELEASE_INVALID","release tag name is invalid");
  const tagOid=git(engineRoot,["rev-parse","--verify",`refs/tags/${releaseTag}`]).trim();
  if(git(engineRoot,["cat-file","-t",tagOid]).trim()!=="tag")throw fail("MIGRATION_RELEASE_INVALID","release tag is not annotated");
  const sourceCommit=git(engineRoot,["rev-parse","--verify",`${releaseTag}^{commit}`]).trim();
  const annotation=git(engineRoot,["for-each-ref","--format=%(contents)",`refs/tags/${releaseTag}`]);
  const treeRows=[...annotation.matchAll(/(?:^|\n)engineTreeHash=([0-9a-f]{64})(?=\r?\n|$)/g)].map(row=>row[1]);
  const projectionRows=[...annotation.matchAll(/(?:^|\n)qualificationProjectionDigest=([0-9a-f]{64})(?=\r?\n|$)/g)].map(row=>row[1]);
  const [,tagTree,tagProjection]=releaseTag.match(/^engine-release-([0-9a-f]{64})-([0-9a-f]{64})$/)||[];
  if(treeRows.length!==1||projectionRows.length!==1||treeRows[0]!==tagTree||projectionRows[0]!==tagProjection||tagTree!==engineTreeHash||tagProjection!==projectionDigest)throw fail("MIGRATION_RELEASE_INVALID","annotated release tag does not authenticate the requested tree and projection");
  const blob=git(engineRoot,["rev-parse","--verify",`${sourceCommit}:build/audit/provider_qualification_release.json`]).trim();
  if(git(engineRoot,["cat-file","-t",blob]).trim()!=="blob")throw fail("MIGRATION_RELEASE_INVALID","tagged qualification projection is not a blob");
  const bytes=Buffer.from(git(engineRoot,["cat-file","blob",blob],{encoding:null}));
  if(exactDigest(bytes)!==projectionDigest)throw fail("MIGRATION_RELEASE_INVALID","tagged projection digest differs from requested digest");
  if(computeEngineTreeHash(engineRoot,sourceCommit).hash!==engineTreeHash)throw fail("MIGRATION_RELEASE_INVALID","tagged release does not match the authenticated engine tree hash");
  return {sourceCommit};
}

function observeLegacyBytes(targetRoot){
  const relative="build/runtime/engine_release_adoption.json",file=path.join(targetRoot,relative);
  if(!fs.existsSync(file))return [];
  const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink())throw fail("MIGRATION_LEGACY_INVALID","legacy adoption cache is not a regular file");
  const bytes=fs.readFileSync(file);return [{path:relative,sha256:exactDigest(bytes),bytes:bytes.length}];
}

export function planQualificationMigrationRoot({engineRoot,targetRoot,targetSlug,targetEpisode,releaseTag,engineTreeHash,projectionDigest,registryIdentityDigest:requestedRegistryIdentityDigest}={}){
  const engine=fs.realpathSync.native(path.resolve(engineRoot)),targetPath=fs.realpathSync.native(path.resolve(targetRoot));
  if(!hash(engineTreeHash)||!hash(projectionDigest))throw fail("MIGRATION_INPUT_INVALID","engine tree and projection digests must be SHA-256 values");
  const resolved=resolveQualificationTarget({engineRoot:engine,targetRoot:targetPath,targetSlug,targetEpisode});
  const existing=resolveQualificationLineageLocation({root:targetPath,target:resolved.target});
  if(existing.episodeId!==null&&existing.episodeId!==resolved.target.episodeId)throw fail("MIGRATION_ROOT_CONFLICT",`channel ${resolved.target.slug} already has a qualification lineage rooted at ${existing.episodeId}; later episodes inherit it without a new migration root`);
  if(requestedRegistryIdentityDigest!==undefined&&requestedRegistryIdentityDigest!==resolved.registryIdentityDigest)throw fail("MIGRATION_TARGET_INVALID","target registry identity digest changed");
  const {sourceCommit}=verifyNamedRelease(engine,releaseTag,engineTreeHash,projectionDigest),target=resolved.target;
  const refName=`refs/wassup-doc/provider-qualification/${target.slug}/${target.episodeId}`,ledgerPath=`research/channel/provider-qualification/${target.episodeId}/lineage.jsonl`;
  const legacy=observeLegacyBytes(targetPath);
  const core={kind:"migration-root",schemaVersion:1,target,releaseTag,sourceCommit,engineTreeHash,projectionDigest,registryIdentityDigest:resolved.registryIdentityDigest,generation:0,qualifiedProviders:[],observedLegacyEvidence:legacy,refName,ledgerPath};
  // The digest binds identity inputs; anchorBlobSha256 and writeSet are derived from that digest.
  const digest=computeManifestDigest(core);
  const rowBody={schemaVersion:1,sequence:0,target,generation:0,kind:"MigrationRootV1",manifest:core,manifestDigest:digest,previousEntryDigest:null};
  const row={...rowBody,entryDigest:qualificationDomainDigest("wassup-doc:provider-qualification-ledger-entry:v1",rowBody)};
  const ledger=Buffer.concat([canonicalQualificationBytes(row),Buffer.from("\n")]);
  const anchor={schemaVersion:1,target,sequence:0,entryDigest:row.entryDigest,acceptedIdentityDigest:digest,ledgerByteLength:ledger.length,ledgerSha256:exactDigest(ledger)};
  const anchorBytes=Buffer.concat([ANCHOR_PREFIX,canonicalQualificationBytes(anchor),Buffer.from("\n")]);
  const writeSet=[ledgerPath,refName,CACHE_RELATIVE];
  const manifest={...core,anchorBlobSha256:exactDigest(anchorBytes),writeSet,manifestDigest:digest};
  return Object.freeze({manifest:Object.freeze(manifest),manifestBytes:canonicalQualificationBytes(manifest),ledgerBytes:ledger,anchorBytes,expectedAnchorOid:null,engineRoot:engine,targetRoot:targetPath});
}

export function validateMigrationRootAuthorization({record,manifestDigest:digest,target}={}){
  const fields=["schemaVersion","verbatimUserStatement","statementSha256","sourceMessageId","approvedAt","target","manifestDigest","projectionDigest","releaseTag","engineTreeHash"];
  if(!record||Object.keys(record).sort().join("\0")!==fields.sort().join("\0")||record.schemaVersion!==1||typeof record.verbatimUserStatement!=="string"||!record.verbatimUserStatement.trim()||typeof record.sourceMessageId!=="string"||!record.sourceMessageId.trim()||!hash(record.statementSha256)||!targetEqual(record.target,target)||record.manifestDigest!==digest||!hash(digest)||!hash(record.projectionDigest)||!hash(record.engineTreeHash)||typeof record.releaseTag!=="string"||!Number.isFinite(Date.parse(record.approvedAt)))throw fail("MIGRATION_AUTHORIZATION_INVALID","migration authorization is malformed or bound to another plan");
  const statement=record.verbatimUserStatement;
  if(exactDigest(Buffer.from(statement,"utf8"))!==record.statementSha256||!statement.includes(digest)||!statement.includes(target.slug)||!statement.includes(target.episodeId)||!statement.includes(record.projectionDigest)||!statement.includes(record.engineTreeHash)||!statement.includes(record.releaseTag)||/Everything that needs to be approved for full channels and episodes going forward is appproved/i.test(statement))throw fail("MIGRATION_AUTHORIZATION_INVALID","authorization must be an exact target-specific approval of this manifest");
  return true;
}

function readAuthorization(record,plan){
  const file=path.resolve(record?.recordPath||""),allowed=path.resolve(plan.targetRoot,"build/runtime/authorizations"),relative=path.relative(allowed,file);
  if(!record||Object.keys(record).sort().join("\0")!=="recordPath"||!relative||relative===".."||relative.startsWith(`..${path.sep}`)||path.isAbsolute(relative))throw fail("MIGRATION_AUTHORIZATION_INVALID","only a canonical target authorization record may authorize migration");
  for(let current=allowed;current!==plan.targetRoot&&current.startsWith(plan.targetRoot);current=path.dirname(current))if(fs.existsSync(current)&&fs.lstatSync(current).isSymbolicLink())throw fail("MIGRATION_AUTHORIZATION_INVALID","authorization path traverses a symbolic link");
  let parsed,bytes;try{const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink())throw new Error("not a regular file");bytes=fs.readFileSync(file);parsed=JSON.parse(bytes.toString("utf8"));}catch{throw fail("MIGRATION_AUTHORIZATION_INVALID","migration authorization record is unreadable");}
  if(!bytes.equals(Buffer.from(`${JSON.stringify(parsed,null,2)}\n`)))throw fail("MIGRATION_AUTHORIZATION_INVALID","migration authorization record is not canonical writer output");
  validateMigrationRootAuthorization({record:parsed,manifestDigest:plan.manifest.manifestDigest,target:plan.manifest.target});
  for(const key of ["projectionDigest","engineTreeHash","releaseTag"])if(parsed[key]!==plan.manifest[key])throw fail("MIGRATION_AUTHORIZATION_INVALID","migration authorization does not bind the complete manifest identity");
}

function anchorRefOid(root,ref){return gitTry(root,["rev-parse","--verify",ref]);}
function verifyLegacyUnchanged(targetRoot,manifest){
  const legacyPath=path.join(targetRoot,"build/runtime/engine_release_adoption.json");
  if(!manifest.observedLegacyEvidence.some(item=>item.path==="build/runtime/engine_release_adoption.json")&&fs.existsSync(legacyPath))throw fail("MIGRATION_LEGACY_CHANGED","legacy adoption cache appeared since planning");
  for(const item of manifest.observedLegacyEvidence){const file=path.join(targetRoot,item.path),stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink())throw fail("MIGRATION_LEGACY_CHANGED","legacy adoption cache is no longer a regular file");const bytes=fs.readFileSync(file);if(bytes.length!==item.bytes||exactDigest(bytes)!==item.sha256)throw fail("MIGRATION_LEGACY_CHANGED","legacy adoption cache changed since planning");}
}
function assertNoSymlinkPath(root,relative,{file=false}={}){
  const segments=relative.split(/[\\/]/).filter(Boolean);let current=root;
  for(let i=0;i<segments.length;i++){current=path.join(current,segments[i]);if(!fs.existsSync(current))continue;const stat=fs.lstatSync(current);if(stat.isSymbolicLink())throw fail("MIGRATION_PATH_INVALID","migration write path traverses a symbolic link");if(i<segments.length-1&&!stat.isDirectory())throw fail("MIGRATION_PATH_INVALID","migration write parent is not a directory");if(i===segments.length-1&&file&&!stat.isFile())throw fail("MIGRATION_PATH_INVALID","migration target is not a regular file");}
}
function fsyncDirectory(directory){try{const fd=fs.openSync(directory,"r");try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}catch(error){if(process.platform!=="win32")throw error;}}
function writeCache(targetRoot,manifest){
  const file=path.join(targetRoot,CACHE_RELATIVE);fs.mkdirSync(path.dirname(file),{recursive:true});
  const data=Buffer.from(`${JSON.stringify({schemaVersion:1,manifestDigest:manifest.manifestDigest,refName:manifest.refName,anchorBlobSha256:manifest.anchorBlobSha256,ledgerPath:manifest.ledgerPath},null,2)}\n`),temp=`${file}.${process.pid}.tmp`;
  if(fs.existsSync(file)&&fs.readFileSync(file).equals(data))return;
  const fd=fs.openSync(temp,"wx");try{fs.writeSync(fd,data);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(temp,file);fsyncDirectory(path.dirname(file));
}

export function commitQualificationMigrationRoot({plan,authorization,expectedAnchorOid=null,faultAfterPhase=null}={}){
  if(!plan?.manifest||!Buffer.isBuffer(plan.ledgerBytes)||!Buffer.isBuffer(plan.anchorBytes))throw fail("MIGRATION_PLAN_INVALID","a complete planned migration root is required");
  const manifest=plan.manifest,targetRoot=path.resolve(plan.targetRoot||"");
  if(!targetRoot||!path.isAbsolute(targetRoot))throw fail("MIGRATION_INPUT_INVALID","planned target root is required");
  const refreshed=planQualificationMigrationRoot({engineRoot:plan.engineRoot,targetRoot,targetSlug:manifest.target?.slug,targetEpisode:manifest.target?.episodeId,releaseTag:manifest.releaseTag,engineTreeHash:manifest.engineTreeHash,projectionDigest:manifest.projectionDigest});
  if(!canonicalQualificationBytes(refreshed.manifest).equals(canonicalQualificationBytes(manifest))||!refreshed.ledgerBytes.equals(plan.ledgerBytes)||!refreshed.anchorBytes.equals(plan.anchorBytes))throw fail("MIGRATION_PLAN_INVALID","migration plan no longer matches current release, registry, or input bytes");
  readAuthorization(authorization,plan);verifyLegacyUnchanged(targetRoot,manifest);
  const repoTop=git(targetRoot,["rev-parse","--show-toplevel"]).trim();if(path.resolve(repoTop)!==targetRoot)throw fail("MIGRATION_TARGET_INVALID","target root must be the Git repository root");
  const ref=manifest.refName,priorOid=anchorRefOid(targetRoot,ref),ledger=path.join(targetRoot,manifest.ledgerPath),parent=path.dirname(ledger);
  assertNoSymlinkPath(targetRoot,manifest.ledgerPath,{file:true});assertNoSymlinkPath(targetRoot,CACHE_RELATIVE,{file:true});
  if(priorOid){
    const existing=fs.existsSync(ledger)?fs.readFileSync(ledger):Buffer.alloc(0);
    if(existing.equals(plan.ledgerBytes)&&priorOid===git(targetRoot,["hash-object","--stdin"],{input:plan.anchorBytes}).trim()){writeCache(targetRoot,manifest);return {manifestDigest:manifest.manifestDigest,anchorOid:priorOid,replay:true,recovered:true};}
    throw fail("MIGRATION_ROOT_CONFLICT","a different migration root already exists");
  }
  if(expectedAnchorOid!==null)throw fail("MIGRATION_ROOT_CONFLICT","expected anchor does not match the absent root");
  fs.mkdirSync(parent,{recursive:true});
  const resumedLedger=fs.existsSync(ledger);
  if(resumedLedger){const existing=fs.readFileSync(ledger);if(!plan.ledgerBytes.subarray(0,existing.length).equals(existing))throw fail("MIGRATION_ROOT_CONFLICT","an unrelated lineage ledger already exists");if(existing.length<plan.ledgerBytes.length){const fd=fs.openSync(ledger,"a");try{fs.writeSync(fd,plan.ledgerBytes.subarray(existing.length));}finally{fs.closeSync(fd);}}}
  else {const fd=fs.openSync(ledger,"wx");try{writeAll(fd,plan.ledgerBytes);if(faultAfterPhase==="before-ledger-fsync")throw fail("MIGRATION_INJECTED_FAILURE","interrupted before ledger fsync");fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fsyncDirectory(parent);}
  if(fs.existsSync(ledger)){const fd=fs.openSync(ledger,"r+");try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
  if(faultAfterPhase==="after-ledger-before-ref")throw fail("MIGRATION_INJECTED_FAILURE","interrupted after ledger and before anchor ref");
  const anchorOid=git(targetRoot,["hash-object","-w","--stdin"],{input:plan.anchorBytes}).trim(),format=git(targetRoot,["rev-parse","--show-object-format"]).trim(),zero="0".repeat(format==="sha256"?64:40);
  try{git(targetRoot,["update-ref",ref,anchorOid,expectedAnchorOid||zero]);}catch(error){throw fail("MIGRATION_ROOT_CONFLICT",`migration root anchor compare-and-swap failed: ${error.message}`);}
  if(faultAfterPhase==="after-ref-before-cache")throw fail("MIGRATION_INJECTED_FAILURE","interrupted after anchor ref and before cache");
  verifyLegacyUnchanged(targetRoot,manifest);writeCache(targetRoot,manifest);
  return {manifestDigest:manifest.manifestDigest,anchorOid,replay:false,recovered:resumedLedger};
}

export function verifyQualificationMigrationRoot({root,target,manifestDigest:digest}={}){
  const ledger=path.join(root,`research/channel/provider-qualification/${target?.episodeId}/lineage.jsonl`),ref=`refs/wassup-doc/provider-qualification/${target?.slug}/${target?.episodeId}`;
  const bytes=fs.readFileSync(ledger),rows=bytes.toString("utf8").split("\n");if(rows.length!==2||rows[1]!=="")throw fail("MIGRATION_ROOT_INVALID","expected exactly one generation-zero root row");
  let row;try{row=JSON.parse(rows[0]);}catch{throw fail("MIGRATION_ROOT_INVALID","migration root ledger row is malformed");}
  if(!canonicalQualificationBytes(row).equals(Buffer.from(rows[0]))||row.kind!=="MigrationRootV1"||row.manifestDigest!==digest||!targetEqual(row.target,target)||row.manifest.generation!==0||!Array.isArray(row.manifest.qualifiedProviders)||row.manifest.qualifiedProviders.length!==0||computeManifestDigest(row.manifest)!==digest||row.entryDigest!==qualificationDomainDigest("wassup-doc:provider-qualification-ledger-entry:v1",Object.fromEntries(Object.entries(row).filter(([key])=>key!=="entryDigest"))))throw fail("MIGRATION_ROOT_INVALID","migration root identity, row digest, or zero-provider invariant is invalid");
  const oid=git(root,["rev-parse","--verify",ref]).trim(),anchorBytes=Buffer.from(git(root,["cat-file","blob",oid],{encoding:null}));if(!anchorBytes.subarray(0,ANCHOR_PREFIX.length).equals(ANCHOR_PREFIX))throw fail("MIGRATION_ROOT_INVALID","migration root anchor blob is malformed");
  let anchor;try{anchor=JSON.parse(anchorBytes.subarray(ANCHOR_PREFIX.length,-1).toString("utf8"));}catch{throw fail("MIGRATION_ROOT_INVALID","migration root anchor JSON is malformed");}
  const expectedAnchor=Buffer.concat([ANCHOR_PREFIX,canonicalQualificationBytes(anchor),Buffer.from("\n")]);if(!anchorBytes.equals(expectedAnchor)||anchor.sequence!==0||!targetEqual(anchor.target,target)||anchor.entryDigest!==row.entryDigest||anchor.acceptedIdentityDigest!==digest||anchor.ledgerByteLength!==bytes.length||anchor.ledgerSha256!==exactDigest(bytes))throw fail("MIGRATION_ROOT_INVALID","migration root anchor does not bind ledger bytes");
  return {manifest:row.manifest,manifestDigest:digest,anchorOid:oid,ledgerBytes:bytes};
}
