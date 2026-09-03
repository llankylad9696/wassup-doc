#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {ReadableStream} from "node:stream/web";
import {ensureYtDlp,inspectYtDlp,resolveYtDlpForPreflight,ytDlpSpec} from "./lib/media_toolchain.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"media-toolchain-"));
try{
  const bytes=Buffer.from("fixture yt-dlp executable\n"),sha256=crypto.createHash("sha256").update(bytes).digest("hex");
  fs.mkdirSync(path.join(root,"build","config"),{recursive:true});
  fs.writeFileSync(path.join(root,"build","config","media_toolchain.json"),JSON.stringify({schemaVersion:1,ytDlp:{version:"fixture",releaseBaseUrl:"https://example.invalid/release",downloadTimeoutMs:1000,maxBytes:1024,artifacts:{"win32-x64":{file:"yt-dlp.exe",sha256}}}}));
  const spawn=()=>({status:0,stdout:"fixture\n",stderr:""});
  const fetchImpl=async()=>({ok:true,status:200,headers:{get:()=>String(bytes.length)},body:new ReadableStream({start(controller){controller.enqueue(bytes);controller.close();}})});
  const spec=ytDlpSpec(root,{platform:"win32",arch:"x64"});
  assert.equal(spec.sha256,sha256,"platform lock selects the exact pinned checksum");
  const externalExecutable=path.join(os.tmpdir(),"media-toolchain-external","yt-dlp.exe");
  assert.equal(ytDlpSpec(root,{platform:"win32",arch:"x64",executablePath:externalExecutable}).executable,path.resolve(externalExecutable),"parent provisioning may target an explicit absolute path outside the repository");
  assert.throws(()=>ytDlpSpec(root,{platform:"win32",arch:"x64",executablePath:"relative/yt-dlp.exe"}),/must be absolute/,"external executable overrides must never be relative");
  assert.equal(inspectYtDlp(root,{platform:"win32",arch:"x64",spawn}).reason,"missing","missing tool is explicit");
  let qualificationFetchCalls=0;
  const localOnlyMissing=await resolveYtDlpForPreflight(root,{allowProvisioning:false,platform:"win32",arch:"x64",spawn,fetchImpl:async()=>{qualificationFetchCalls++;throw new Error("qualification preflight must not fetch")}});
  assert.equal(localOnlyMissing.ok,false,"missing pinned yt-dlp fails closed in qualification preflight");
  assert.equal(localOnlyMissing.reason,"missing");
  assert.equal(localOnlyMissing.provisioned,false);
  assert.equal(localOnlyMissing.provisioningAllowed,false);
  assert.equal(qualificationFetchCalls,0,"qualification preflight performs zero yt-dlp download attempts");
  const installed=await resolveYtDlpForPreflight(root,{allowProvisioning:true,platform:"win32",arch:"x64",spawn,fetchImpl});
  assert.equal(installed.provisioned,true,"ordinary production preflight still provisions a missing pinned tool once");
  assert.equal(installed.sha256,sha256,"provisioned bytes match the protected lock");
  let calls=0;
  const reused=await ensureYtDlp(root,{platform:"win32",arch:"x64",spawn,fetchImpl:async()=>{calls++;throw new Error("must not fetch");}});
  assert.equal(reused.provisioned,false,"valid pinned tool is reused");
  assert.equal(calls,0,"valid pinned tool performs zero network requests");
  fs.writeFileSync(spec.executable,"tampered");
  await assert.rejects(()=>ensureYtDlp(root,{platform:"win32",arch:"x64",spawn,fetchImpl:async()=>({ok:true,status:200,headers:{get:()=>"5"},body:new ReadableStream({start(controller){controller.enqueue(Buffer.from("wrong"));controller.close();}})})}),/checksum mismatch/,"untrusted replacement bytes fail closed");
  assert.equal(fs.readFileSync(spec.executable,"utf8"),"tampered","failed replacement preserves the previously observed bytes for diagnosis");
  assert.throws(()=>ytDlpSpec(root,{platform:"plan9",arch:"mips"}),/no pinned artifact/,"unsupported platforms fail explicitly");
  console.log("test_media_toolchain: PASS");
}finally{fs.rmSync(root,{recursive:true,force:true});}
