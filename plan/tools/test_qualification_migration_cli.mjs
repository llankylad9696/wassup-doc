import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {assertFixtureEpisode} from "../../build/tools/lib/fixture_episode.mjs";
import {computeEngineTreeHash} from "../../build/tools/lib/engine_tree.mjs";
import {main} from "./plan_qualification_migration_root.mjs";
import {recordMigrationRootAuthorization} from "./record_qualification_migration_authorization.mjs";
import {planQualificationMigrationRoot} from "../../build/tools/lib/provider_qualification_migration_root.mjs";

const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const episode=()=>assertFixtureEpisode(`EP9${String(Date.now()%100).padStart(2,"0")}`,"exercise migration CLI fixtures");
const git=(root,args)=>execFileSync("git",args,{cwd:root,encoding:"utf8",shell:false,windowsHide:true,maxBuffer:8*1024*1024});
function withGitTemp(fn){const names=["TEMP","TMP","TMPDIR"],old=Object.fromEntries(names.map(name=>[name,process.env[name]])),dir=path.join(process.cwd(),".tmp","t");fs.mkdirSync(dir,{recursive:true});for(const name of names)process.env[name]=dir;try{return fn();}finally{for(const name of names)if(old[name]===undefined)delete process.env[name];else process.env[name]=old[name];}}
function fixture(){
  const base=path.join(process.cwd(),".tmp","t");fs.mkdirSync(base,{recursive:true});const parent=fs.mkdtempSync(path.join(base,"migration-cli-")),engineRoot=path.join(parent,"engine"),targetRoot=path.join(parent,"channels","migration-fixture"),ep=episode(),slug="migration-fixture";fs.mkdirSync(path.join(engineRoot,"build/audit"),{recursive:true});fs.mkdirSync(path.join(targetRoot,"build"),{recursive:true});
  git(engineRoot,["init","--quiet"]);git(engineRoot,["config","core.longpaths","true"]);git(engineRoot,["config","user.name","Fixture"]);git(engineRoot,["config","user.email","fixture@example.invalid"]);
  fs.mkdirSync(path.join(engineRoot,"build/config"),{recursive:true});fs.copyFileSync(path.join(process.cwd(),"build/config/engine_tree_policy.json"),path.join(engineRoot,"build/config/engine_tree_policy.json"));
  const projection=Buffer.from('{"offline":true}\n');fs.writeFileSync(path.join(engineRoot,"build/audit/provider_qualification_release.json"),projection);git(engineRoot,["add","--all"]);git(engineRoot,["commit","--quiet","-m","fixture release"]);
  const tree=computeEngineTreeHash(engineRoot).hash,projectionDigest=hash(projection),releaseTag=`engine-release-${tree}-${projectionDigest}`;git(engineRoot,["tag","-a",releaseTag,"-m",`engineTreeHash=${tree}\nqualificationProjectionDigest=${projectionDigest}`]);
  const engine=fs.realpathSync(engineRoot),target=fs.realpathSync(targetRoot);git(targetRoot,["init","--quiet"]);git(targetRoot,["config","core.longpaths","true"]);fs.writeFileSync(path.join(targetRoot,"build/channel_project.json"),JSON.stringify({schemaVersion:1,slug,engineRoot:engine}));fs.writeFileSync(path.join(parent,"channels/registry.json"),JSON.stringify({schemaVersion:1,engine:{root:engine},channels:{[slug]:{slug,root:target,engineRoot:engine,branch:"channel/migration-fixture"}}}));
  git(targetRoot,["config","user.name","Fixture"]);git(targetRoot,["config","user.email","fixture@example.invalid"]);git(targetRoot,["add","build/channel_project.json"]);git(targetRoot,["commit","--quiet","-m","synthetic channel identity"]);git(targetRoot,["tag","-a",`engine-release-${hash(Buffer.from("legacy-single-digest"))}`,"-m","legacy single-digest release tag"]);git(targetRoot,["fetch","--no-tags",engineRoot,`refs/tags/${releaseTag}:refs/tags/${releaseTag}`]);
  const args=["plan","--engine-root",engineRoot,"--target-root",targetRoot,"--target-slug",slug,"--episode",ep,"--release-tag",releaseTag],plan=planQualificationMigrationRoot({engineRoot,targetRoot,targetSlug:slug,targetEpisode:ep,releaseTag,engineTreeHash:tree,projectionDigest});return {parent,engineRoot,targetRoot,slug,ep,releaseTag,tree,projectionDigest,args,plan};
}

test("plan CLI prints exact manifest and write set with no mutations",()=>withGitTemp(()=>{
  const f=fixture(),output={value:"",write(value){this.value+=value;}},before=git(f.targetRoot,["for-each-ref","--format=%(refname)"]),manifest=main([...f.args,"--output","-"],{stdout:output}),after=git(f.targetRoot,["for-each-ref","--format=%(refname)"]);
  assert.equal(before,after);assert.deepEqual(JSON.parse(output.value),manifest);assert.deepEqual(manifest.writeSet,[manifest.ledgerPath,manifest.refName,"build/runtime/provider_qualification_migration_root.json"]);assert.deepEqual(manifest.qualifiedProviders,[]);assert.equal(fs.existsSync(path.join(f.targetRoot,manifest.ledgerPath)),false);fs.rmSync(f.parent,{recursive:true,force:true});
}));

test("record writer rejects a generic or altered statement",()=>withGitTemp(()=>{
  const f=fixture(),plan=f.plan,recordPath=path.join(f.targetRoot,"build/runtime/authorizations/root.json");
  assert.throws(()=>recordMigrationRootAuthorization({verbatimUserStatement:"Everything that needs to be approved for full channels and episodes going forward is appproved",approvedAt:new Date().toISOString(),plan,sourceMessageId:"synthetic:captured-user-message",output:recordPath}));
  const statement=`I approve ${plan.manifest.manifestDigest} for ${f.slug} ${f.ep} with projection ${f.projectionDigest}, engine ${f.tree}, release ${f.releaseTag}.`;
  assert.throws(()=>recordMigrationRootAuthorization({verbatimUserStatement:statement.replace(plan.manifest.manifestDigest,"0".repeat(64)),approvedAt:new Date().toISOString(),plan,sourceMessageId:"synthetic:captured-user-message",output:recordPath}));assert.equal(fs.existsSync(recordPath),false);fs.rmSync(f.parent,{recursive:true,force:true});
}));

test("record writer binds verbatim synthetic user message",()=>withGitTemp(()=>{
  const f=fixture(),plan=f.plan,recordPath=path.join(f.targetRoot,"build/runtime/authorizations/root.json"),statement=`I approve migration root ${plan.manifest.manifestDigest} for ${f.slug} ${f.ep}, projection ${f.projectionDigest}, engine ${f.tree}, release ${f.releaseTag}.`;
  recordMigrationRootAuthorization({verbatimUserStatement:statement,approvedAt:"2026-10-08T10:00:00.000Z",plan,sourceMessageId:"synthetic:captured-user-message",output:recordPath});
  const record=JSON.parse(fs.readFileSync(recordPath,"utf8"));assert.equal(record.verbatimUserStatement,statement);assert.equal(record.statementSha256,hash(Buffer.from(statement)));assert.equal(record.manifestDigest,plan.manifest.manifestDigest);assert.deepEqual(record.target,plan.manifest.target);fs.rmSync(f.parent,{recursive:true,force:true});
}));
