import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {createOperatorServer} from "./operator_ui/server.mjs";
import {readOperatorSnapshot} from "./lib/operator_ui_snapshot.mjs";
// Real aggregator with a longer read deadline: the 5 s UI bound tripped under pooled preship load (ship 39).
const readSnapshot=(options={})=>readOperatorSnapshot({...options,limits:{deadlineMs:120000,...(options.limits||{})}});
import {validate as validateSchema} from "./lib/schema_check.mjs";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const fixturePath=path.join(repo,"build/tools/fixtures/operator_ui/source_records.fixture.json");
const sha=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");

async function inventory(root) {
  const records=[];
  async function visit(dir,relative="") {
    for(const entry of (await fs.readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))) {
      const filename=path.join(dir,entry.name),rel=relative?`${relative}/${entry.name}`:entry.name,stat=await fs.lstat(filename);
      assert.equal(stat.isSymbolicLink(),false,`fixture contains link: ${rel}`);
      if(stat.isDirectory()) await visit(filename,rel);
      else {assert.equal(stat.isFile(),true,`fixture contains a non-file: ${rel}`);records.push([rel,sha(await fs.readFile(filename))]);}
    }
  }
  await visit(root);return records;
}

async function withFixture(run) {
  const base=path.join(repo,".tmp","operator_ui-tests");
  await fs.mkdir(base,{recursive:true});
  const baseReal=await fs.realpath(base),root=await fs.mkdtemp(path.join(baseReal,"integration-")),rootReal=await fs.realpath(root);
  assert.equal(rootReal.startsWith(baseReal+path.sep),true,"test fixture must stay under its owned temp directory");
  let app;
  try {
    const bundle=JSON.parse(await fs.readFile(fixturePath,"utf8"));
    const bytes=Buffer.from(JSON.stringify(bundle.files,null,2)+"\n");
    assert.equal(sha(bytes),bundle.provenance.fixtureByteSha256,"fixture payload hash must match its provenance");
    for(const [relative,record] of Object.entries(bundle.files)) {
      const target=path.resolve(root,...relative.split("/"));
      assert.equal(target.startsWith(root+path.sep),true,"fixture path must remain contained");
      await fs.mkdir(path.dirname(target),{recursive:true});
      await fs.writeFile(target,JSON.stringify(record,null,2)+"\n",{flag:"wx"});
    }
    const project=path.join(root,"build","channel_project.json");
    if(!Object.hasOwn(bundle.files,"build/channel_project.json")) {
      await fs.mkdir(path.dirname(project),{recursive:true});
      await fs.writeFile(project,JSON.stringify({schemaVersion:1,slug:"fixture-channel",name:"Fixture Channel"},null,2)+"\n",{flag:"wx"});
    }
    const before=await inventory(root);
    app=await createOperatorServer({root,port:0,readSnapshot});
    await run(app,before,root);
  } finally {
    if(app) await app.close();
    const st=await fs.lstat(root);
    assert.equal(st.isSymbolicLink(),false,"refuse to clean a linked fixture root");
    assert.equal((await fs.realpath(root)).startsWith(baseReal+path.sep),true,"cleanup target must remain under the owned test root");
    await fs.rm(root,{recursive:true,force:false});
  }
}

test("real static dashboard and snapshot API integrate against isolated fixture without writes",async()=>withFixture(async(app,before,root)=>{
  const base=new URL(app.url);
  const [page,script,style,response]=await Promise.all([
    fetch(base),fetch(new URL("app.js",base)),fetch(new URL("style.css",base)),fetch(new URL("api/snapshot?episode=EP900&logs=0",base))
  ]);
  assert.equal(page.status,200);assert.match(page.headers.get("content-type"),/text\/html/);
  assert.equal(script.status,200);assert.match(script.headers.get("content-type"),/javascript/);
  assert.equal(style.status,200);assert.match(style.headers.get("content-type"),/text\/css/);
  assert.equal(response.status,200);assert.match(response.headers.get("content-type"),/application\/json/);
  const html=await page.text(),js=await script.text(),css=await style.text(),snapshot=await response.json();
  assert.match(html,/Read only/);assert.match(html,/data-stages/);assert.match(html,/Episode cost/);
  assert.match(js,/textContent/);assert.doesNotMatch(js,/innerHTML|insertAdjacentHTML|\.\.\/|https?:\/\//);
  assert.match(css,/@media\s*\(max-width:\s*800px\)/);
  assert.equal(snapshot.schemaVersion,"OperatorSnapshotV1");
  assert.equal(snapshot.channel.slug,"fixture-channel");assert.equal(snapshot.selection.episodeId,"EP900");
  assert.equal(snapshot.stages.length,14);assert.equal(snapshot.stages[2].status,"blocked");
  assert.ok(snapshot.stages[3].attempts.some(attempt=>attempt.runScope==="pre-run"));
  const schema=JSON.parse(await fs.readFile(path.join(repo,"build/schemas/OperatorSnapshotV1.schema.json"),"utf8"));
  assert.deepEqual(validateSchema(snapshot,schema),[]);
  const after=await inventory(root);assert.deepEqual(after,before,"server and aggregator reads must not add or change fixture inputs");
  const dtoText=JSON.stringify(snapshot);assert.doesNotMatch(dtoText,/C:\\private|Bearer secret-value|operator@example\.test/);
  assert.equal((await fetch(new URL("api/snapshot",base))).status,200,"empty selection remains a valid snapshot response");
}));

test("static browser source does not expose action controls or mutating API methods",async()=>{
  const html=await fs.readFile(path.join(repo,"build/tools/operator_ui/public/index.html"),"utf8");
  const js=await fs.readFile(path.join(repo,"build/tools/operator_ui/public/app.js"),"utf8");
  assert.doesNotMatch(html,/<button[^>]*>[^<]*(?:resume|retry|approve|publish|upload|release)/i);
  assert.doesNotMatch(js,/method\s*:\s*["'](?:POST|PUT|PATCH|DELETE)["']/i);
});
