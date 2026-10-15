import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import {EventEmitter} from "node:events";
import {PassThrough} from "node:stream";
import path from "node:path";
import {callClaudeLocal, CLAUDE_LEAN_ARGS, resultEnvelope, desktopClaudeCli} from "./lib/claude_local_client.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root=makeTestTempDir("claude-direct-");
try {
  const image=path.join(root,"sheet.jpg"),bytes=Buffer.from("fixture image bytes");fs.writeFileSync(image,bytes);
  const imageAttachments=[{path:image,sha256:crypto.createHash("sha256").update(bytes).digest("hex"),width:100,height:100}];
  const calls=[];let authCalls=0,active=0,peak=0,limited=false;
  const spawnImpl=(command,args,options)=>{
    const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin=new PassThrough();child.kill=()=>{};
    assert.equal(command,"fake-claude.exe");assert.equal(options.shell,false);
    assert(!Object.keys(options.env).some(key=>/^CLAUDE(CODE$|_CODE_SESSION|_PID)/.test(key)),"a pipeline started from a Claude session does not pass that session's identity to the judge child");
    assert.equal(options.env.CLAUDE_CONFIG_DIR,"fixture-config","the account config locator is kept");
    assert(!Object.keys(options.env).some(key=>["ANTHROPIC_API_KEY","ANTHROPIC_AUTH_TOKEN","ANTHROPIC_BASE_URL","CLAUDE_CODE_OAUTH_TOKEN"].includes(key.toUpperCase())),"the checked subscription cannot be overridden by API credentials");
    if(args[0]==="auth") {authCalls++;setImmediate(()=>{child.stdout.write(JSON.stringify({loggedIn:true,authMethod:"claude.ai",email:"fixture@example.test"}));child.emit("close",0);});}
    else {active++;peak=Math.max(peak,active);let stdin="";child.stdin.on("data",chunk=>{stdin+=chunk;});child.stdin.on("end",()=>setTimeout(()=>{
      calls.push({args,stdin});active--;
      if(limited){child.stderr.write("You've hit your weekly usage limit; resets Oct 16, 8pm (Africa/Harare)");child.emit("close",1);}
      else if(args.includes("claude-opus-5-5")){child.stdout.write(JSON.stringify({type:"result",result:'{"verdicts":[]}',modelUsage:{"claude-haiku-4-5":{}}}));child.emit("close",0);}
      else if(args.includes("truncate")){child.stdout.write(JSON.stringify({type:"result",is_error:true,api_error:"max_output_tokens",result:'gs":[]}'}));child.emit("close",0);}
      else {child.stdout.write(JSON.stringify({type:"system",subtype:"init"})+"\n"+JSON.stringify({type:"result",modelUsage:{"claude-haiku-5-5":{}},result:'{"verdicts":[]}',usage:{input_tokens:2,cache_creation_input_tokens:120,cache_read_input_tokens:30,output_tokens:12},session_id:"fixture-session"}));child.emit("close",0);}
    },20));}
    return child;
  };
  const options={root,command:"fake-claude.exe",spawnImpl,model:"claude-haiku-5-5",systemText:"judge",userText:"six candidates",imageAttachments,jsonMode:true,env:{...process.env,ANTHROPIC_API_KEY:"fixture-only",anthropic_base_url:"https://example.invalid",CLAUDECODE:"1",CLAUDE_CODE_SESSION_ID:"parent",CLAUDE_PID:"1",CLAUDE_CONFIG_DIR:"fixture-config"},effort:"low"};
  const answers=await Promise.all(Array.from({length:6},()=>callClaudeLocal(options)));
  assert.equal(authCalls,1,"auth status is shared across concurrent calls");
  assert.equal(peak,6,"direct calls run in parallel");
  assert(answers.every(row=>row.transport==="direct"&&row.accountEmail==="fixture@example.test"&&row.usage.promptTokens===152));
  const first=calls[0],flag=name=>first.args[first.args.indexOf(name)+1];
  assert.equal(flag("--input-format"),"stream-json");assert.equal(flag("--output-format"),"stream-json","stream-json input requires stream-json output (live CLI 2026-10-15)");
  assert(first.args.includes("--verbose"));assert.equal(flag("--effort"),"low","the judge's effort reaches the CLI");
  assert(answers.every(row=>row.modelUsed==="claude-haiku-5-5"),"the answering model is read from the result event");
  for(const arg of CLAUDE_LEAN_ARGS)assert(first.args.includes(arg),"lean argument is present");
  assert(!first.args.includes("--bare")&&!first.args.includes("--max-tokens"));
  const message=JSON.parse(first.stdin.trim());assert.equal(message.message.content[1].source.data,bytes.toString("base64"));
  assert.equal(message.message.content[1].source.media_type,"image/jpeg");
  const noLogin=await callClaudeLocal({...options,authStatus:async()=>({loggedIn:false,authMethod:"claude.ai"}),bridgeTransport:async()=>({text:'{"verdicts":[]}'})});
  assert.equal(noLogin.transport,"bridge");assert.equal(noLogin.fallbackReason,"claude-auth-required","a failed account check cannot use the cached identity");
  const hangingSpawn=()=>{const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin=new PassThrough();child.kill=()=>{};return child;};
  const timedOut=await callClaudeLocal({...options,spawnImpl:hangingSpawn,timeoutMs:10,bridgeTransport:async()=>({text:'{"verdicts":[]}'})});
  assert.equal(timedOut.transport,"bridge");assert.equal(timedOut.fallbackReason,"claude-timeout");
  const drift=await callClaudeLocal({...options,model:"claude-opus-5-5",bridgeTransport:async()=>({text:'{"verdicts":[]}'})});
  assert.equal(drift.transport,"bridge");assert.equal(drift.fallbackReason,"claude-model-unavailable","a CLI that answers with another model is not the route");
  const before=calls.length;await callClaudeLocal({...options,model:"claude-opus-5-5",bridgeTransport:async()=>({text:'{"verdicts":[]}'})});
  assert.equal(calls.length,before,"an unavailable model goes straight to the bridge for the rest of the process");
  await assert.rejects(callClaudeLocal({...options,model:"truncate"}),error=>error.code==="claude-output-truncated","a reply cut at the output cap is never parsed as a fragment");
  assert.equal(resultEnvelope(['{"type":"system"}','{"type":"assistant"}','{"type":"result","result":"x"}'].join("\n")).result,"x");
  const desktop=desktopClaudeCli({env:{APPDATA:"A"},exists:file=>file.includes("2.1.295"),listDir:dir=>dir.endsWith("claude-code")?["2.1.9","2.1.295","2.1.284"]:["build1"]});
  assert.match(desktop,/2\.1\.295/,"the newest desktop-bundled CLI is preferred");
  limited=true;let fallback=0;const bridgeTransport=async input=>{fallback++;assert.equal(input.limitError.code,"claude-usage-limit");return {text:'{"verdicts":[]}',usage:{available:false}};};
  const bridgeAnswer=await callClaudeLocal({...options,bridgeTransport});
  assert.equal(bridgeAnswer.transport,"bridge");assert.equal(bridgeAnswer.fallbackReason,"claude-usage-limit");
  const directCount=calls.length;await callClaudeLocal({...options,bridgeTransport});
  assert.equal(calls.length,directCount,"known usage limit bypasses the CLI until reset");assert.equal(fallback,2);
  console.log("test_claude_local_direct: PASS");
} finally {removeTempDirSafe(root);}
