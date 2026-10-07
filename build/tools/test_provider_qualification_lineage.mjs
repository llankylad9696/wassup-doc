import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {acceptedQualificationIdentity,acceptedQualificationIdentityDigest,canonicalQualificationBytes, qualificationDomainDigest, readQualificationLineage, resolveQualificationTarget} from "./lib/provider_qualification_release.mjs";

const fixtureEpisode=`EP${9}00`;
assertFixtureEpisode(fixtureEpisode,"exercise qualification lineage fixtures");
const target={slug:"lineage-fixture",episodeId:fixtureEpisode};
const digest=value=>crypto.createHash("sha256").update(value).digest("hex");
function anchorFixture(root,ledgerBytes){
  const relative=`research/channel/provider-qualification/${fixtureEpisode}/lineage.jsonl`,ledger=path.join(root,relative),anchorRef=`refs/wassup-doc/provider-qualification/${target.slug}/${target.episodeId}`;
  fs.mkdirSync(path.dirname(ledger),{recursive:true});fs.writeFileSync(ledger,ledgerBytes);
  const anchor={schemaVersion:1,target,sequence:0,entryDigest:digest("fixture-entry"),acceptedIdentityDigest:digest("fixture-identity"),ledgerByteLength:ledgerBytes.length,ledgerSha256:digest(ledgerBytes)},anchorBytes=Buffer.concat([Buffer.from("wassup-doc:provider-qualification-anchor:v1\n"),canonicalQualificationBytes(anchor),Buffer.from("\n")]);
  const oid=execFileSync("git",["hash-object","-w","--stdin"],{cwd:root,input:anchorBytes,encoding:"utf8",shell:false,windowsHide:true}).trim(),format=execFileSync("git",["rev-parse","--show-object-format"],{cwd:root,encoding:"utf8",shell:false,windowsHide:true}).trim(),zero="0".repeat(format==="sha256"?64:40);
  execFileSync("git",["update-ref",anchorRef,oid,zero],{cwd:root,shell:false,windowsHide:true});
}

test("qualification canonical encoding is key-order stable and domain separated",()=>{
  const left={z:[1,"x"],a:{y:true,b:"é"}},right={a:{b:"é",y:true},z:[1,"x"]};
  assert.deepEqual(canonicalQualificationBytes(left),canonicalQualificationBytes(right));
  assert.equal(crypto.createHash("sha256").update(canonicalQualificationBytes(left)).digest("hex"),crypto.createHash("sha256").update(canonicalQualificationBytes(right)).digest("hex"));
  assert.notEqual(qualificationDomainDigest("domain-one",left),qualificationDomainDigest("domain-two",right));
  assert.throws(()=>canonicalQualificationBytes({unsafe:Number.MAX_SAFE_INTEGER+1}),/unsafe number/);
  assert.throws(()=>canonicalQualificationBytes({unsupported:undefined}),/unsupported/);
});

test("accepted identity excludes cache metadata and binds target, parent, release and projection",()=>{
  const h=value=>crypto.createHash("sha256").update(String(value)).digest("hex"),binding={target,generation:1,projectionDigest:h("projection"),inventoryHash:h("inventory"),policyHash:h("policy"),validatorEngineTreeHash:h("validator"),predecessor:{generation:0,digest:h("parent-projection"),adoptionDigest:h("parent-identity")}},release={sourceCommit:"a".repeat(40),engineTreeHash:h("engine"),releaseIdentityHash:h("release"),adoptedAt:"before",path:"one"};
  const identity=acceptedQualificationIdentity({binding,releaseEvidence:release}),same=acceptedQualificationIdentity({binding:{...binding},releaseEvidence:{...release,adoptedAt:"after",path:"two"}});
  assert.equal(acceptedQualificationIdentityDigest(identity),acceptedQualificationIdentityDigest(same));
  for(const changed of [
    {...binding,target:{...target,slug:"other-channel"}},
    {...binding,predecessor:{...binding.predecessor,digest:h("other-parent")}},
    {...binding,projectionDigest:h("other-projection")},
  ])assert.notEqual(acceptedQualificationIdentityDigest(identity),acceptedQualificationIdentityDigest(acceptedQualificationIdentity({binding:changed,releaseEvidence:release})));
  assert.notEqual(acceptedQualificationIdentityDigest(identity),acceptedQualificationIdentityDigest(acceptedQualificationIdentity({binding,releaseEvidence:{...release,releaseIdentityHash:h("other-release")}})));
});

test("missing anchored history refuses migration and a one-sided ledger is corruption",()=>{
  const tempBase=path.join(process.cwd(),".tmp");fs.mkdirSync(tempBase,{recursive:true});
  const root=fs.mkdtempSync(path.join(tempBase,"qualification-lineage-"));
  try{
    execFileSync("git",["init","--quiet"],{cwd:root,shell:false,windowsHide:true});
    assert.throws(()=>readQualificationLineage({root,target}),error=>error.code==="QUALIFICATION_LINEAGE_MIGRATION_REQUIRED");
    const ledger=path.join(root,"research/channel/provider-qualification",`${fixtureEpisode}`,"lineage.jsonl");
    fs.mkdirSync(path.dirname(ledger),{recursive:true});fs.writeFileSync(ledger,"{}\n");
    assert.throws(()=>readQualificationLineage({root,target}),error=>error.code==="QUALIFICATION_LINEAGE_CORRUPT");
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("deleted ledger and anchor remain corruption after channel history records initialization",()=>{
  const temp=path.join(process.cwd(),".tmp");fs.mkdirSync(temp,{recursive:true});
  const root=fs.mkdtempSync(path.join(temp,"qualification-deleted-history-"));
  try{
    execFileSync("git",["init","--quiet"],{cwd:root,shell:false,windowsHide:true});
    execFileSync("git",["config","user.name","Fixture"],{cwd:root,shell:false,windowsHide:true});
    execFileSync("git",["config","user.email","fixture@example.invalid"],{cwd:root,shell:false,windowsHide:true});
    anchorFixture(root,Buffer.from("{}\n"));
    const ledger=path.join(root,"research/channel/provider-qualification",`${fixtureEpisode}`,"lineage.jsonl");
    execFileSync("git",["add","--",path.relative(root,ledger)],{cwd:root,shell:false,windowsHide:true});
    execFileSync("git",["commit","--quiet","-m","record synthetic lineage initialization"],{cwd:root,shell:false,windowsHide:true});
    execFileSync("git",["update-ref","-d",`refs/wassup-doc/provider-qualification/${target.slug}/${target.episodeId}`],{cwd:root,shell:false,windowsHide:true});
    fs.rmSync(ledger,{force:true});
    assert.throws(()=>readQualificationLineage({root,target}),error=>error.code==="QUALIFICATION_LINEAGE_CORRUPT");
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("anchored prefix mutation and malformed rows fail closed",()=>{
  const temp=path.join(process.cwd(),".tmp");fs.mkdirSync(temp,{recursive:true});
  const root=fs.mkdtempSync(path.join(temp,"qualification-corrupt-"));
  try{
    execFileSync("git",["init","--quiet"],{cwd:root,shell:false,windowsHide:true});
    const malformed=Buffer.from('{"extra":true}\n');anchorFixture(root,malformed);
    assert.throws(()=>readQualificationLineage({root,target}),error=>error.code==="QUALIFICATION_LINEAGE_CORRUPT");
    const ledger=path.join(root,"research/channel/provider-qualification",`${fixtureEpisode}`,"lineage.jsonl");fs.writeFileSync(ledger,'{"extra":false}\n');
    assert.throws(()=>readQualificationLineage({root,target}),error=>error.code==="QUALIFICATION_LINEAGE_CORRUPT");
    fs.writeFileSync(ledger,Buffer.alloc(0));
    assert.throws(()=>readQualificationLineage({root,target}),error=>error.code==="QUALIFICATION_LINEAGE_CORRUPT","truncated anchored history is corruption");
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("lineage rows reject duplicate keys, whitespace variants, CRLF and blank rows",()=>{
  const temp=path.join(process.cwd(),".tmp");fs.mkdirSync(temp,{recursive:true});
  const invalid=[
    Buffer.from('{"schemaVersion":1,"schemaVersion":1}\n'),
    Buffer.from('{ "schemaVersion": 1 }\n'),
    Buffer.from('{"schemaVersion":1}\r\n'),
    Buffer.from('{"schemaVersion":1}\n\n'),
  ];
  for(const ledgerBytes of invalid){
    const root=fs.mkdtempSync(path.join(temp,"qualification-row-"));
    try{
      execFileSync("git",["init","--quiet"],{cwd:root,shell:false,windowsHide:true});
      anchorFixture(root,ledgerBytes);
      assert.throws(()=>readQualificationLineage({root,target}),error=>error.code==="QUALIFICATION_LINEAGE_CORRUPT");
    }finally{fs.rmSync(root,{recursive:true,force:true});}
  }
});

test("target resolution requires the exact registry, project, engine and episode identities",()=>{
  const parent=fs.mkdtempSync(path.join(process.cwd(),".tmp","qualification-target-")),engine=path.join(parent,"engine"),channel=path.join(parent,"channels","lineage-fixture");
  try{
    fs.mkdirSync(path.join(engine,"build"),{recursive:true});fs.mkdirSync(path.join(channel,"build"),{recursive:true});
    fs.writeFileSync(path.join(engine,"build","channel-registry-placeholder"),"");
    const engineRoot=fs.realpathSync(engine),channelRoot=fs.realpathSync(channel),registryRoot=path.join(parent,"channels");fs.mkdirSync(registryRoot,{recursive:true});
    fs.writeFileSync(path.join(channel,"build/channel_project.json"),JSON.stringify({schemaVersion:1,slug:"lineage-fixture",engineRoot}));
    fs.writeFileSync(path.join(registryRoot,"registry.json"),JSON.stringify({schemaVersion:1,engine:{root:engineRoot},channels:{"lineage-fixture":{slug:"lineage-fixture",root:channelRoot,engineRoot,branch:"channel/lineage-fixture"}}}));
    const result=resolveQualificationTarget({engineRoot,targetRoot:channelRoot,targetSlug:target.slug,targetEpisode:fixtureEpisode});
    assert.equal(result.root,channelRoot);assert.deepEqual(result.target,target);assert.match(result.registryIdentityDigest,/^[0-9a-f]{64}$/);
    assert.throws(()=>resolveQualificationTarget({engineRoot,targetRoot:engineRoot,targetSlug:target.slug,targetEpisode:fixtureEpisode}),/registered channel/);
    assert.throws(()=>resolveQualificationTarget({engineRoot,targetRoot:channelRoot,targetSlug:target.slug,targetEpisode:"EP1"}),error=>error.code==="QUALIFICATION_TARGET_INVALID");
  }finally{fs.rmSync(parent,{recursive:true,force:true});}
});
