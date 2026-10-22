import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {performance} from "node:perf_hooks";
import {acceptedQualificationIdentity,acceptedQualificationIdentityDigest,canonicalQualificationBytes,exactDigest,qualificationBinding,qualificationDomainDigest,snapshotBytes} from "./lib/provider_qualification_release.mjs";
import {createW705dAdoptedProviderChannelFixture} from "./fixtures/w705d/adopted_provider_channel.mjs";
import {readQualificationLineage} from "./lib/provider_qualification_release.mjs";
import {createProtectedValidationEvidence,sha256} from "./protected_validation_evidence.mjs";

function git(root,args,input){
  const result=spawnSync("git",args,{cwd:root,input,encoding:"utf8",windowsHide:true,shell:false,maxBuffer:32*1024*1024});
  assert.equal(result.error,undefined,result.error?.message);
  assert.equal(result.status,0,`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}
function extendLineage(fixture,first,last){
  const root=fixture.channelRoot,target=fixture.target,ledger=path.join(root,"research/channel/provider-qualification",target.episodeId,"lineage.jsonl"),ref=`refs/wassup-doc/provider-qualification/${target.slug}/${target.episodeId}`;
  let bytes=fs.readFileSync(ledger),previous=JSON.parse(bytes.toString("utf8").trim().split("\n").at(-1)),oldAnchor=git(root,["rev-parse",ref]);
  for(let generation=first;generation<last;generation++){
    const predecessor={generation:generation-1,digest:previous.acceptedIdentity.projectionDigest,adoptionDigest:previous.acceptedIdentityDigest};
    const snapshot={...fixture.snapshot,generation,predecessor},projection=snapshotBytes(snapshot),binding=qualificationBinding(snapshot,projection),tree=fixture.release.engineTreeHash;
    const tag=`engine-release-${tree}-${binding.projectionDigest}`,releaseFile=`build/releases/${tree}.${binding.projectionDigest}.json`;
    const base=createProtectedValidationEvidence({sourceCommit:fixture.release.sourceCommit,engineTreeHash:tree,protectedFiles:{},suites:fixture.release.suites,stressRequired:false,changedPaths:[],qualificationProjectionBytes:projection,qualificationBinding:binding,generatedAt:fixture.release.generatedAt});
    const release={...base,releaseRecordVersion:1,engineFileCount:fixture.release.engineFileCount,branch:fixture.release.branch,tagName:tag,tagCommand:`git tag -a ${tag}`,releaseIdentityHash:sha256({engineTreeHash:tree,projectionDigest:binding.projectionDigest}),releaseFile};
    const projectionFile=path.join(root,"build/audit/provider_qualification_release.json"),releasePath=path.join(root,releaseFile);
    fs.mkdirSync(path.dirname(releasePath),{recursive:true});fs.writeFileSync(projectionFile,projection);fs.writeFileSync(releasePath,`${JSON.stringify(release)}\n`);
    git(root,["add","-f","--","build/audit/provider_qualification_release.json",releaseFile]);
    git(root,["commit","--quiet","-m",`fixture qualification generation ${generation}`]);
    git(root,["tag","-a",tag,"-m",`engineTreeHash=${tree}`,"-m",`qualificationProjectionDigest=${binding.projectionDigest}`]);
    const identity=acceptedQualificationIdentity({binding,releaseEvidence:release});
    const body={schemaVersion:1,sequence:generation,target,generation,acceptedIdentity:identity,acceptedIdentityDigest:acceptedQualificationIdentityDigest(identity),previousEntryDigest:previous.entryDigest,releaseEvidence:{releaseIdentityHash:release.releaseIdentityHash,tag,peeledCommit:git(root,["rev-parse","HEAD"]),evidencePath:releaseFile,projectionPath:"build/audit/provider_qualification_release.json"}};
    previous={...body,entryDigest:qualificationDomainDigest("wassup-doc:provider-qualification-ledger-entry:v1",body)};
    bytes=Buffer.concat([bytes,canonicalQualificationBytes(previous),Buffer.from("\n")]);
  }
  fs.writeFileSync(ledger,bytes);
  const anchor={schemaVersion:1,target,sequence:last-1,entryDigest:previous.entryDigest,acceptedIdentityDigest:previous.acceptedIdentityDigest,ledgerByteLength:bytes.length,ledgerSha256:exactDigest(bytes)};
  const anchorBytes=Buffer.concat([Buffer.from("wassup-doc:provider-qualification-anchor:v1\n"),canonicalQualificationBytes(anchor),Buffer.from("\n")]);
  const oid=git(root,["hash-object","-w","--stdin"],anchorBytes);
  git(root,["update-ref",ref,oid,oldAnchor]);
}

// 1/5/12 releases: each fixture release is a real commit + annotated tag (150 took 606 s alone; 30 replayed the old full read in
// 221 s under preship pool load and timed out ship 132). Twelve already separates the tail-only warm read from the full read.
test("qualification lineage warm reads stay near constant cost at one, five and twelve releases",{timeout:300000},()=>{
  const fixture=createW705dAdoptedProviderChannelFixture();
  try{
    let count=1;
    for(const next of [1,5,12]){
      if(next>count)extendLineage(fixture,count,next);
      const read=cache=>readQualificationLineage({root:fixture.channelRoot,target:fixture.target,cache});
      const beforeStart=performance.now();assert.equal(read("bypass").rows.length,next);const beforeMs=performance.now()-beforeStart;
      assert.equal(read("use").rows.length,next);
      const afterStart=performance.now();assert.equal(read("use").rows.length,next);const afterMs=performance.now()-afterStart;
      console.log(`W593 readQualificationLineage rows=${next} before=${beforeMs.toFixed(1)}ms after=${afterMs.toFixed(1)}ms`);
      if(next>=5)assert.ok(afterMs*2<beforeMs,`a warm read of ${next} releases re-verifies only the tail (${afterMs.toFixed(1)}ms vs full ${beforeMs.toFixed(1)}ms)`);
      count=next;
    }
  }finally{fixture.cleanup();}
});

test("qualification lineage records only a verified anchored prefix and rejects stale cache state",{timeout:180000},()=>{
  const fixture=createW705dAdoptedProviderChannelFixture();
  try{
    const {channelRoot:root,target}=fixture;
    const cacheFile=path.join(root,"build/runtime/qualification_lineage_verified",`${target.slug}-${target.episodeId}.json`);
    const read=()=>readQualificationLineage({root,target});
    const start=performance.now(),first=read(),firstMs=performance.now()-start;
    assert.equal(first.rows.length,1);
    assert(fs.existsSync(cacheFile),"successful full verification writes a runtime prefix record");
    const record=JSON.parse(fs.readFileSync(cacheFile,"utf8"));
    assert.equal(record.ledgerByteLength,first.anchor.ledgerByteLength);
    assert.equal(record.ledgerSha256,first.anchor.ledgerSha256);
    assert.equal(record.sequence,first.tail.sequence);
    assert.equal(record.entryDigest,first.tail.entryDigest);
    const warmStart=performance.now(),warm=read(),warmMs=performance.now()-warmStart;
    assert.equal(warm.tail.entryDigest,first.tail.entryDigest);
    console.log(`W593 one-row readQualificationLineage first=${firstMs.toFixed(1)}ms repeat=${warmMs.toFixed(1)}ms`);

    for(const changed of [
      {...record,version:record.version+1},
      {...record,ledgerSha256:"0".repeat(64)},
      {...record,ledgerByteLength:record.ledgerByteLength-1},
      {...record,verifierDigest:"0".repeat(64)},
      {...record,entryDigest:"0".repeat(64)},
      {...record,releaseRefsSha256:"0".repeat(64)},
      {...record,verifiedHead:"0".repeat(record.verifiedHead.length)},
    ]){
      fs.writeFileSync(cacheFile,JSON.stringify(changed));
      assert.equal(read().tail.entryDigest,first.tail.entryDigest,"stale record falls back to full verification");
      assert.deepEqual(JSON.parse(fs.readFileSync(cacheFile,"utf8")),record,"full verification repairs the record");
    }
    fs.writeFileSync(cacheFile,"{broken");
    assert.equal(read().tail.entryDigest,first.tail.entryDigest,"corrupt record falls back to full verification");
    fs.rmSync(cacheFile);
    assert.equal(read().tail.entryDigest,first.tail.entryDigest,"missing record falls back to full verification");
    assert(fs.existsSync(cacheFile));

    const ledger=path.join(root,"research/channel/provider-qualification",target.episodeId,"lineage.jsonl");
    const original=fs.readFileSync(ledger);
    fs.writeFileSync(ledger,Buffer.concat([original.subarray(0,-2),Buffer.from("x\n")]));
    assert.throws(read,error=>error.code==="QUALIFICATION_LINEAGE_CORRUPT","anchored prefix changes fail even when cache exists");
    fs.writeFileSync(ledger,original);

    const tag=first.tail.releaseEvidence.tag;
    const deleted=spawnSync("git",["update-ref","-d",`refs/tags/${tag}`],{cwd:root,windowsHide:true,shell:false});
    assert.equal(deleted.status,0,deleted.stderr?.toString());
    assert.throws(read,"the tail release must be verified on every read, even after a cache hit");
  }finally{fixture.cleanup();}
});
