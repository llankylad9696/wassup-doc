import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {once} from "node:events";
import {loadP05DemandConfig,createP05Limiter,p05HostKey} from "./lib/p05_demand.mjs";
import {download} from "./lib/http.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const config=loadP05DemandConfig(process.cwd());
const upload={directUrl:"https://upload.wikimedia.org/wikipedia/commons/a/file.jpg"};
const thumb={sourceUrl:"https://thumb.wikimedia.org/wikipedia/commons/thumb/a/file.jpg"};
assert.equal(p05HostKey(upload,config),"wikimedia-media");
assert.equal(p05HostKey(thumb,config),"wikimedia-media");
assert.equal(p05HostKey({directUrl:"https://example.org/file.jpg"},config),"example.org");

let active=0,peak=0,release;
const gate=new Promise(resolve=>{release=resolve;});
const limiter=createP05Limiter({...config,modelRouteConcurrency:{...config.modelRouteConcurrency,"media-triage-visual":4}},{mode:"materialize"});
const limited=Promise.all(Array.from({length:6},(_,index)=>limiter(index%2?thumb:upload,async()=>{active++;peak=Math.max(peak,active);await gate;active--;})));
await new Promise(resolve=>setTimeout(resolve,20));
assert.equal(peak,2,"upload and thumb hosts share the two-download limit");
release();await limited;

const body=Buffer.alloc(3*1024*1024);
for(let index=0;index<body.length;index++)body[index]=index%251;
const server=http.createServer((_request,response)=>{response.writeHead(200,{"content-type":"image/png","content-length":body.length});response.end(body);});
server.listen(0,"127.0.0.1");await once(server,"listening");
const address=server.address(),url=`http://127.0.0.1:${address.port}/media.png`;
const directory=fs.mkdtempSync(path.join(os.tmpdir(),"wikimedia-policy-"));
try{
  const pacedPath=path.join(directory,"paced.png"),pacedStart=Date.now();
  await download(url,pacedPath,{expectedKind:"image",bandwidth:{key:"wikimedia-media-test-8mbps",maxMbps:8,windowMs:1000}});
  const pacedMs=Date.now()-pacedStart;
  assert.ok(pacedMs>=2000,`8 Mbps limiter should take at least two seconds for 3 MB, got ${pacedMs} ms`);
  assert.deepEqual(fs.readFileSync(pacedPath),body,"bandwidth pacing preserves downloaded bytes");

  const freePath=path.join(directory,"unpaced.png"),freeStart=Date.now();
  await download(url,freePath,{expectedKind:"image"});
  const freeMs=Date.now()-freeStart;
  assert.ok(freeMs<2000,`download without a bandwidth option should not wait for policy windows, got ${freeMs} ms`);
  assert.deepEqual(fs.readFileSync(freePath),body,"unpaced download preserves bytes");
}finally{
  await new Promise(resolve=>server.close(resolve));
  removeTempDirSafe(directory);
}

const invalid=makeTestTempDir("wikimedia-policy-config-");
try{
  fs.mkdirSync(path.join(invalid,"build/config"),{recursive:true});
  fs.writeFileSync(path.join(invalid,"build/config/p05_demand.json"),JSON.stringify({...config,downloadHostGroups:{...config.downloadHostGroups,missing:["upload.wikimedia.org"]},downloadHostConcurrency:{...config.downloadHostConcurrency}}));
  assert.throws(()=>loadP05DemandConfig(invalid),/malformed/,"every host group must have a configured concurrency entry");
}finally{removeTempDirSafe(invalid);}

console.log("Wikimedia media policy tests passed");
