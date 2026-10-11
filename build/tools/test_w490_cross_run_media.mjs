import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {createProductionMediaServices} from "./lib/p_production_media_services.mjs";
import {contractHash,loadProviderContract} from "./lib/provider_contracts.mjs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const sha=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const episode=assertFixtureEpisode("EP"+"901");
function wav(sample=0){const bytes=Buffer.alloc(76);bytes.write("RIFF");bytes.writeUInt32LE(68,4);bytes.write("WAVEfmt ",8);bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);bytes.writeUInt32LE(16000,24);bytes.writeUInt32LE(32000,28);bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);bytes.write("data",36);bytes.writeUInt32LE(32,40);bytes.writeInt16LE(sample,44);return bytes;}

test("P05 and P09 materialization reuses verified source bytes across runs",async()=>{
  const root=makeTestTempDir("w490-cross-run-media-");
  try{
    fs.mkdirSync(path.join(root,"build/config"),{recursive:true});
    fs.copyFileSync(new URL("../config/provider_contracts.json",import.meta.url),path.join(root,"build/config/provider_contracts.json"));
    const providerId="fixture-local",currentContract=contractHash(loadProviderContract(root,providerId));
    let bytes=wav(),downloads=0;
    const candidate={candidateId:"candidate-one",providerId,providerItemId:"item-one",mediaType:"audio",directUrl:"https://example.test/item-one.wav",contentHash:null,rights:{status:"KNOWN",license:"cc0",statement:"Public domain fixture",evidenceUri:"https://example.test/rights"},provenance:{contractHash:currentContract}};
    const materialize=async(runId,source=candidate,stageId="P05")=>createProductionMediaServices({context:{root,episode,runId,stageId,services:{downloadProviderCandidate:async()=>{downloads++;return bytes;}}}}).materializeCandidate({candidate:source,rightsReceipt:source.rights,expectedMediaKind:"audio"});
    const first=await materialize("run-one");assert.equal(downloads,1);
    const second=await materialize("run-two",candidate,"P09");assert.equal(downloads,1,"the second run does not fetch the same provider item again");
    assert.equal(second.contentSha256,first.contentSha256);
    assert.notEqual(second.relativePath,first.relativePath,"each run retains its own transient copy");
    bytes=wav(100);
    const changed=await materialize("run-three",{...candidate,contentHash:sha(bytes)});
    assert.equal(downloads,2,"a new advertised content hash bypasses stale source bytes");
    assert.equal(changed.contentSha256,sha(bytes));
    await materialize("run-four",{...candidate,provenance:{contractHash:"f".repeat(64)}});
    assert.equal(downloads,3,"a changed provider contract invalidates the source index");
    await materialize("run-five",{...candidate,transferRecipe:{renditionPolicy:"different"}});
    assert.equal(downloads,4,"a changed transfer recipe invalidates the source index");
  }finally{removeTempDirSafe(root);}
});
