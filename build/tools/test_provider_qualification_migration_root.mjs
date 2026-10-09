import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {computeEngineTreeHash} from "./lib/engine_tree.mjs";
import {commitQualificationMigrationRoot,planQualificationMigrationRoot,validateMigrationRootAuthorization,verifyQualificationMigrationRoot} from "./lib/provider_qualification_migration_root.mjs";
import {readQualificationLineage,readQualificationPredecessor,makeQualificationSuccessor} from "./lib/provider_qualification_release.mjs";

const digest=value=>crypto.createHash("sha256").update(value).digest("hex");
let episodeNo=0;
const episode=()=>assertFixtureEpisode(`EP9${String(episodeNo++).padStart(2,"0")}`,"exercise migration-root fixtures");
function run(root,args,options={}){return execFileSync("git",args,{cwd:root,encoding:options.encoding??"utf8",input:options.input,env:process.env,shell:false,windowsHide:true,maxBuffer:16*1024*1024});}
function withGitTemp(root,fn){const names=["TEMP","TMP","TMPDIR"],old=Object.fromEntries(names.map(name=>[name,process.env[name]])),dir=path.join(root,".tmp","t");fs.mkdirSync(dir,{recursive:true});for(const name of names)process.env[name]=dir;try{return fn();}finally{for(const name of names)if(old[name]===undefined)delete process.env[name];else process.env[name]=old[name];}}
function fixture(ep=episode(),projection=Buffer.from('{"generation":0}\n')){
  const base=path.join(process.cwd(),".tmp","t");fs.mkdirSync(base,{recursive:true});const parent=fs.mkdtempSync(path.join(base,"migration-root-")),engineRoot=path.join(parent,"engine"),targetRoot=path.join(parent,"channels","migration-fixture");fs.mkdirSync(engineRoot,{recursive:true});fs.mkdirSync(path.join(targetRoot,"build"),{recursive:true});
  run(engineRoot,["init","--quiet"]);run(engineRoot,["config","core.longpaths","true"]);run(engineRoot,["config","user.name","Fixture"]);run(engineRoot,["config","user.email","fixture@example.invalid"]);
  fs.mkdirSync(path.join(engineRoot,"build/config"),{recursive:true});fs.copyFileSync(path.join(process.cwd(),"build/config/engine_tree_policy.json"),path.join(engineRoot,"build/config/engine_tree_policy.json"));
  fs.mkdirSync(path.join(engineRoot,"build/audit"),{recursive:true});fs.writeFileSync(path.join(engineRoot,"build/audit/provider_qualification_release.json"),projection);
  run(engineRoot,["add","--all"]);run(engineRoot,["commit","--quiet","-m","synthetic release source"]);
  const engineTreeHash=computeEngineTreeHash(engineRoot).hash,projectionDigest=digest(projection),releaseTag=`engine-release-${engineTreeHash}-${projectionDigest}`;
  run(engineRoot,["tag","-a",releaseTag,"-m",`engineTreeHash=${engineTreeHash}\nqualificationProjectionDigest=${projectionDigest}`]);
  const slug="migration-fixture",engine=fs.realpathSync(engineRoot),target=fs.realpathSync(targetRoot);
  run(targetRoot,["init","--quiet"]);run(targetRoot,["config","core.longpaths","true"]);run(targetRoot,["config","user.name","Fixture"]);run(targetRoot,["config","user.email","fixture@example.invalid"]);
  fs.writeFileSync(path.join(targetRoot,"build/channel_project.json"),JSON.stringify({schemaVersion:1,slug,engineRoot:engine}));
  fs.mkdirSync(path.join(parent,"channels"),{recursive:true});fs.writeFileSync(path.join(parent,"channels/registry.json"),JSON.stringify({schemaVersion:1,engine:{root:engine},channels:{[slug]:{slug,root:target,engineRoot:engine,branch:"channel/migration-fixture"}}}));
  fs.mkdirSync(path.join(targetRoot,"build/runtime"),{recursive:true});const legacy=Buffer.from('{"legacy":"observed-only"}\n');fs.writeFileSync(path.join(targetRoot,"build/runtime/engine_release_adoption.json"),legacy);
  run(targetRoot,["add","build/channel_project.json"]);run(targetRoot,["commit","--quiet","-m","synthetic channel identity"]);
  run(targetRoot,["tag","-a",`engine-release-${digest(Buffer.from("legacy-single-digest"))}`,"-m","legacy single-digest release tag"]);
  run(targetRoot,["fetch","--no-tags",engineRoot,`refs/tags/${releaseTag}:refs/tags/${releaseTag}`]);
  assert.notEqual(fs.realpathSync(path.join(targetRoot,".git")),fs.realpathSync(path.join(engineRoot,".git")));
  const plan=planQualificationMigrationRoot({engineRoot,targetRoot,targetSlug:slug,targetEpisode:ep,releaseTag,engineTreeHash,projectionDigest});
  return {parent,engineRoot,targetRoot,slug,ep,engineTreeHash,projectionDigest,releaseTag,legacy,plan};
}
function authorization(plan){const m=plan.manifest,statement=`I approve migration root ${m.manifestDigest} for ${m.target.slug} ${m.target.episodeId}, projection ${m.projectionDigest}, engine ${m.engineTreeHash}, release ${m.releaseTag}.`,recordPath=path.join(plan.targetRoot,"build/runtime/authorizations",`migration-root-${m.manifestDigest}.json`),record={schemaVersion:1,verbatimUserStatement:statement,statementSha256:digest(Buffer.from(statement)),sourceMessageId:"synthetic:captured-user-message",approvedAt:"2026-10-08T10:00:00.000Z",target:m.target,manifestDigest:m.manifestDigest,projectionDigest:m.projectionDigest,releaseTag:m.releaseTag,engineTreeHash:m.engineTreeHash};fs.mkdirSync(path.dirname(recordPath),{recursive:true});fs.writeFileSync(recordPath,`${JSON.stringify(record,null,2)}\n`);return {recordPath};}
function commit(f,auth=authorization(f.plan),faultAfterPhase=null){return commitQualificationMigrationRoot({plan:f.plan,authorization:auth,faultAfterPhase});}
function snapshot(){const h=value=>digest(Buffer.from(value));return {schemaVersion:2,sourceKind:"W287",target:null,generation:0,predecessor:{generation:null,digest:null,adoptionDigest:null},inventoryHash:h("i"),sourceHashes:{registry:h("r"),contracts:h("c"),docs:h("d"),receipts:h("x")},policyHash:h("p"),validatorEngineTreeHash:h("e"),issuedAt:"2026-10-08T10:00:00.000Z",rows:[]};}

test("plan mode leaves files and refs byte-identical",()=>withGitTemp(process.cwd(),()=>{
  const f=fixture(),before=run(f.targetRoot,["for-each-ref","--format=%(refname)"],{encoding:"utf8"}).toString();
  const ledger=path.join(f.targetRoot,f.plan.manifest.ledgerPath),cache=path.join(f.targetRoot,"build/runtime/provider_qualification_migration_root.json");
  const ledgerBefore=fs.existsSync(ledger)?fs.readFileSync(ledger):null,cacheBefore=fs.existsSync(cache)?fs.readFileSync(cache):null;
  const again=planQualificationMigrationRoot({engineRoot:f.engineRoot,targetRoot:f.targetRoot,targetSlug:f.slug,targetEpisode:f.ep,releaseTag:f.releaseTag,engineTreeHash:f.engineTreeHash,projectionDigest:f.projectionDigest});
  assert.deepEqual(again.manifest,f.plan.manifest);assert.equal(run(f.targetRoot,["for-each-ref","--format=%(refname)"],{encoding:"utf8"}).toString(),before);assert.equal(fs.existsSync(ledger),Boolean(ledgerBefore));assert.equal(fs.existsSync(cache),Boolean(cacheBefore));fs.rmSync(f.parent,{recursive:true,force:true});
}));

test("wrong target or digest refuses",()=>{
  return withGitTemp(process.cwd(),()=>{const f=fixture();authorization(f.plan);const record=JSON.parse(fs.readFileSync(path.join(f.targetRoot,"build/runtime/authorizations",`migration-root-${f.plan.manifest.manifestDigest}.json`),"utf8"));
  assert.throws(()=>validateMigrationRootAuthorization({record:{...record,target:{...record.target,slug:"other"}},manifestDigest:f.plan.manifest.manifestDigest,target:f.plan.manifest.target}),error=>error.code==="MIGRATION_AUTHORIZATION_INVALID");
  assert.throws(()=>validateMigrationRootAuthorization({record,manifestDigest:digest(Buffer.from("wrong")),target:f.plan.manifest.target}),error=>error.code==="MIGRATION_AUTHORIZATION_INVALID");fs.rmSync(f.parent,{recursive:true,force:true});});
});

test("old single-digest release tags cannot name a migration release",()=>withGitTemp(process.cwd(),()=>{
  const f=fixture(),oldTag=`engine-release-${digest(Buffer.from("legacy-single-digest"))}`;
  assert.throws(()=>planQualificationMigrationRoot({engineRoot:f.engineRoot,targetRoot:f.targetRoot,targetSlug:f.slug,targetEpisode:f.ep,releaseTag:oldTag,engineTreeHash:f.engineTreeHash,projectionDigest:f.projectionDigest}),error=>error.code==="MIGRATION_RELEASE_INVALID");fs.rmSync(f.parent,{recursive:true,force:true});
}));

test("root creation and exact replay",()=>withGitTemp(process.cwd(),()=>{
  const f=fixture();const created=commit(f);assert.equal(created.replay,false);const replay=commit(f);assert.equal(replay.replay,true);
  const verified=verifyQualificationMigrationRoot({root:f.targetRoot,target:f.plan.manifest.target,manifestDigest:f.plan.manifest.manifestDigest});assert.equal(verified.manifest.qualifiedProviders.length,0);assert.deepEqual(fs.readFileSync(path.join(f.targetRoot,"build/runtime/engine_release_adoption.json")),f.legacy);
  assert.equal(readQualificationLineage({root:f.targetRoot,target:f.plan.manifest.target}).tail.kind,"MigrationRootV1");fs.rmSync(f.parent,{recursive:true,force:true});
}));

test("different second root refuses",()=>withGitTemp(process.cwd(),()=>{
  const f=fixture();commit(f);const changed=Buffer.from('{"generation":1}\n');fs.writeFileSync(path.join(f.engineRoot,"build/audit/provider_qualification_release.json"),changed);run(f.engineRoot,["add","--all"]);run(f.engineRoot,["commit","--quiet","-m","different synthetic release"]);
  const tree=computeEngineTreeHash(f.engineRoot).hash,projectionDigest=digest(changed),releaseTag=`engine-release-${tree}-${projectionDigest}`;run(f.engineRoot,["tag","-a",releaseTag,"-m",`engineTreeHash=${tree}\nqualificationProjectionDigest=${projectionDigest}`]);
  const other=planQualificationMigrationRoot({engineRoot:f.engineRoot,targetRoot:f.targetRoot,targetSlug:f.slug,targetEpisode:f.ep,releaseTag,engineTreeHash:tree,projectionDigest});
  assert.throws(()=>commitQualificationMigrationRoot({plan:other,authorization:authorization(other)}),error=>error.code==="MIGRATION_ROOT_CONFLICT");
  fs.rmSync(f.parent,{recursive:true,force:true});
}));

test("all three interruption phases recover",()=>withGitTemp(process.cwd(),()=>{
  for(const phase of ["before-ledger-fsync","after-ledger-before-ref","after-ref-before-cache"]){const f=fixture();assert.throws(()=>commit(f,authorization(f.plan),phase),error=>error.code==="MIGRATION_INJECTED_FAILURE");const recovered=commit(f);assert.equal(recovered.recovered,true);assert.equal(recovered.replay,phase==="after-ref-before-cache");assert.equal(verifyQualificationMigrationRoot({root:f.targetRoot,target:f.plan.manifest.target,manifestDigest:f.plan.manifest.manifestDigest}).manifest.generation,0);fs.rmSync(f.parent,{recursive:true,force:true});}
}));

test("generation-one successor preserves zero-root provider state",()=>withGitTemp(process.cwd(),()=>{
  const f=fixture();commit(f);const predecessor=readQualificationPredecessor({root:f.targetRoot,target:f.plan.manifest.target}),candidate=snapshot();candidate.target=f.plan.manifest.target;
  const successor=makeQualificationSuccessor({snapshot:candidate,predecessor,target:f.plan.manifest.target});
  assert.equal(successor.generation,1);assert.equal(successor.predecessor.digest,f.plan.manifest.manifestDigest);assert.deepEqual(successor.rows,[]);assert.equal(readQualificationLineage({root:f.targetRoot,target:f.plan.manifest.target}).tail.manifest.qualifiedProviders.length,0);fs.rmSync(f.parent,{recursive:true,force:true});
}));

test("real Titanic path is never opened for write",()=>{
  const source=fs.readFileSync(new URL("./lib/provider_qualification_migration_root.mjs",import.meta.url),"utf8");
  assert.doesNotMatch(source,/titanic-works/i);assert.match(source,/function verifyLegacyUnchanged/);assert.match(source,/path\.join\(targetRoot,item\.path\)/);
});
