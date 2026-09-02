#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {fixtureSourceDocumentDescriptors, materializeFixtureSourceDocuments} from "./lib/fixture_source_documents.mjs";
import {searchProvider} from "./lib/provider_clients.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"fixture-source-docs-"));
try {
  const episode=["EP","999"].join("");
  const anchorTokens=["anchoralpha","anchorbravo","anchorcharlie","anchordelta"];
  const lines=Array.from({length:4},(_,index)=>({
    id:`beat_${index+1}`,
    text:`Synthetic claim ${index+1} verifies only the qualification scenario and no external event.`,
    visualAnchors:[anchorTokens[index],`evidence marker ${index+1}`],
  }));
  const spec={id:"fixture-source-doc-test",title:"Fixture Source Document Test"};
  const descriptors=fixtureSourceDocumentDescriptors({episode,spec,lines});
  assert.equal(descriptors.length,4,"fixture document corpus must meet the ordinary comparative floor without weakening it");
  assert(descriptors.every(row=>row.mediaType==="document"&&row.license==="cc0"&&row.authority==="synthetic-fixture-scenario-only"));
  assert(descriptors.every((row,index)=>row.subject.includes(lines[index].text)&&row.sourceUrl.startsWith(`fixture://build1-qualification/${episode.toLowerCase()}/source-document/`)),"each document must be bound to its own scenario narration and reserved fixture provenance");
  assert.throws(()=>fixtureSourceDocumentDescriptors({episode:["EP","123"].join(""),spec,lines}),/reserved synthetic range/i,"real episodes must never materialize fixture source documents");

  const mediaDir=path.join(root,"assets","fixtures",episode);
  const assets=await materializeFixtureSourceDocuments({root,mediaDir,episode,spec,lines});
  assert.equal(assets.length,4);
  assert.equal(new Set(assets.map(row=>row.sha256)).size,4,"different source notes must materialize as different document bytes");
  for (const row of assets) {
    assert.equal(row.mediaType,"document");
    assert.equal(row.provenance.license,"cc0");
    assert.equal(row.provenance.authority,"synthetic-fixture-scenario-only");
    const file=path.join(root,row.file);
    assert(fs.existsSync(file)&&fs.statSync(file).size>0,"source document must be a real local artifact");
    const meta=await sharp(file).metadata();
    assert.equal(meta.width,1600); assert.equal(meta.height,1000); assert.equal(meta.format,"png");
  }
  const historyDir=path.join(root,"assets","fixtures",episode);
  fs.mkdirSync(path.join(root,"build","fixtures"),{recursive:true});
  fs.mkdirSync(path.join(root,"build"),{recursive:true});
  fs.writeFileSync(path.join(historyDir,"history_manifest.json"),JSON.stringify({assets:assets.map(row=>({
    id:row.id,file:row.file,mediaType:row.mediaType,source:row.provenance.provider,creator:row.provenance.creator,
    sourceUrl:row.provenance.sourceRecord,sourceId:row.provenance.sourceId,license:row.provenance.license,
    width:row.width,height:row.height,durationSec:null,subject:row.subject,
  }))}));
  fs.writeFileSync(path.join(root,"build","fixtures",`${episode}_manifest.json`),JSON.stringify({episode,mediaDir:`assets/fixtures/${episode}`}));
  fs.writeFileSync(path.join(root,"build","production_mode.json"),JSON.stringify({episode}));
  const priorCwd=process.cwd();
  try {
    process.chdir(root);
    const queried=await searchProvider("fixture-local","anchorbravo source document",{limit:4,mediaType:"document"});
    assert.equal(queried.candidates.length,4,"fixture-local document query must satisfy the unchanged four-way comparative floor");
    assert.equal(queried.candidates[0].providerId,descriptors[1].id,"scenario term overlap must rank the bound source note first");
    assert.equal(queried.candidates[0].mediaType,"document");
    assert.equal(queried.candidates[0].license,"cc0","fixture-local must preserve the explicit CC0 rights token for generated source notes");
  } finally { process.chdir(priorCwd); }
  console.log("test_fixture_source_documents: PASS (reserved-only scenario-bound document artifacts, distinct PNG bytes, CC0 fixture provenance)");
} finally {
  fs.rmSync(root,{recursive:true,force:true});
}
