// W748 (user 2026-10-25: "test if luna on xhigh can be a good fast substitute for our review lanes ... it may become first choice
// above gemini"; then "Yes: build W748"): gpt-6-luna on the Codex subscription is the first P05 visual judge. Measured on 192 real
// EP001 pairs: 82.6 pairs/min, 0 failed calls (16 pairs/call, 2 calls per account), while the free Gemini Flash-Lite judge ran at
// 0-40 ok/min under 429 waves. This transport launches the repo-pinned Codex CLI (the global CLI hides gpt-6 models) with the sheets
// as image attachments, rotates the Codex accounts, and parks an account that reports a usage or rate limit.
import crypto from "node:crypto";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import {spawn as nodeSpawn} from "node:child_process";
import {codexAccounts,codexAccountHome,codexCooldownMarker,parseCooldownMarker,codexAccountIds} from "./codex_accounts.mjs";
// The Codex client and launcher resolver load lazily: codex_text_client pulls in the autopilot supervisor graph, which must not
// load with every importer of the P05 judge (ship 20261025b preship: test_p_recovery_memo_closed broke on that import chain).
const codexDeps=(()=>{let pending=null;return ()=>pending??=Promise.all([import("./codex_text_client.mjs"),import("./autopilot_supervisor.mjs")]).then(([client,supervisor])=>({client,supervisor}));})();

const fail=(code,message,extra={})=>Object.assign(new Error(message),{code,errorClass:code,...extra});
const EFFORTS=new Set(["medium","high","xhigh"]);

/** Fail-closed reader for p05_demand.json lunaJudge; absent or enabled:false means the judge order is Gemini first (declared). */
export function p05LunaJudgeConfig(demandConfig){
  const value=demandConfig?.lunaJudge;
  if(value===undefined||value?.enabled===false)return null;
  const second=value?.secondOpinion;
  const ok=value&&value.enabled===true&&value.model==="gpt-6-luna"&&EFFORTS.has(value.reasoningEffort)&&Number.isSafeInteger(value.perAccount)&&value.perAccount>=1&&value.perAccount<=8&&(value.poolReasoningEffort===undefined||EFFORTS.has(value.poolReasoningEffort))
    &&(value.adaptive===undefined||(Number.isSafeInteger(value.adaptive.maxPerAccount)&&value.adaptive.maxPerAccount>=value.perAccount&&value.adaptive.maxPerAccount<=64&&value.adaptive.latencyInflation>1&&value.adaptive.latencyInflation<=4&&value.adaptive.increasePerSuccess>0&&value.adaptive.increasePerSuccess<=2&&Number.isSafeInteger(value.adaptive.minFreeMemoryMb)&&value.adaptive.minFreeMemoryMb>=256))
    &&Number.isSafeInteger(value.timeoutMs)&&value.timeoutMs>=30000&&value.timeoutMs<=900000&&Number.isSafeInteger(value.rateLimitCooldownMs)&&value.rateLimitCooldownMs>0&&Number.isSafeInteger(value.quotaCooldownMs)&&value.quotaCooldownMs>0
    &&second&&Number.isSafeInteger(second.minScore)&&Number.isSafeInteger(second.maxScore)&&second.minScore>=0&&second.maxScore<=59&&second.minScore<=second.maxScore&&Array.isArray(second.hardFlags)
    &&Array.isArray(value.accounts)&&value.accounts.length>0&&value.accounts.every(id=>codexAccountIds().includes(id))&&new Set(value.accounts).size===value.accounts.length;
  if(!ok)throw fail("SCHEMA_MISMATCH","p05_demand.json lunaJudge is malformed");
  return value;
}

// OpenAI structured output is strict: every property required, no extras. Optional answer fields become nullable instead.
export function strictAnswerSchema(schema){
  const walk=node=>{
    if(!node||typeof node!=="object")return node;
    if(Array.isArray(node))return node.map(walk);
    const out=Object.fromEntries(Object.entries(node).map(([key,value])=>[key,key==="properties"?Object.fromEntries(Object.entries(value).map(([name,child])=>[name,walk(child)])):walk(value)]));
    if(out.type==="object"&&out.properties){
      const required=new Set(node.required||[]);
      for(const [name,child] of Object.entries(out.properties))if(!required.has(name))out.properties[name]={anyOf:[child,{type:"null"}]};
      out.required=Object.keys(out.properties);out.additionalProperties=false;
    }
    return out;
  };
  return walk(schema);
}

// User 2026-10-25: "we can stick to accounts B and C for now" -> lunaJudge.accounts names the Codex accounts the judge may use.
function accountState(root,clock,allowed){
  return codexAccounts().filter(row=>allowed.includes(row.id)).map(row=>{
    let home;try{home=codexAccountHome(row.id);}catch{return null;}
    if(!fs.existsSync(path.join(home,"auth.json")))return null;
    let until=0;try{until=parseCooldownMarker(fs.readFileSync(codexCooldownMarker(root,row.id),"utf8"));}catch{until=0;}
    return {id:row.id,home,until:Number.isFinite(until)?until:Infinity,eligible:!(until>clock())};
  }).filter(Boolean);
}

/**
 * Judge transport: ({systemText,userText,imageAttachments,schema}) -> {text,accountId,sessionId,responseHash,durationMs}.
 * A batch waits for a free account slot (perAccount per account); a rate or usage limit parks that account (cooldown marker in
 * <root>/.tmp, the same markers lane.sh and the Luna text route read) and the batch moves to the next account. No eligible
 * account -> LUNA_UNAVAILABLE, which the batch judge answers with the Gemini-first path.
 */
const WAIT_RECHECK_MS=5000,LATENCY_WINDOW=10;
export function createP05LunaJudgeTransport({root,config,spawnImpl=nodeSpawn,clock=Date.now,env=process.env,launcher=null}={}){
  // User 2026-10-25: "isn't it up to luna to tell us what can run in parallel?" - adaptive concurrency (AIMD, as TCP congestion
  // control): each account starts at perAccount, gains a slot per flat-latency success while its slots are full, shrinks when a
  // call's latency inflates past latencyInflation x the task's best recent latency, and halves on a rate or usage limit (the
  // account is also parked). adaptive.maxPerAccount is a safety cap, not a target; a free-memory floor protects this machine.
  // EP001 2026-10-25 P05 exited 0 without a result after 52 minutes (event loop drained). release() woke only one waiter, which could
  // be waiting on another account (its tried set) and go back to sleep: a timerless lost wakeup. Every release now wakes every waiter
  // and every wait is timer-backed, so a missed wakeup costs at most WAIT_RECHECK_MS and never lets the loop drain.
  // Latency is judged on a rolling median against the best median seen (single calls vary 16-45 s with content, not load: per-call
  // comparison collapsed the limit to ~2), and latency alone never takes an account below perAccount; only a rate limit does.
  const adaptive=config.adaptive||null,busy=new Map(),limits=new Map(),windows=new Map(),waiting=[];
  const limitOf=id=>limits.get(id)??config.perAccount;
  const wakeAll=()=>{for(const next of waiting.splice(0))next();};
  const release=id=>{busy.set(id,(busy.get(id)||1)-1);wakeAll();};
  const waitForSlot=()=>new Promise(resolve=>{const timer=setTimeout(resolve,WAIT_RECHECK_MS);waiting.push(()=>{clearTimeout(timer);resolve();});});
  const memoryOk=()=>!adaptive||os.freemem()>=adaptive.minFreeMemoryMb*1024*1024||[...busy.values()].every(count=>!count);
  const adapt=(id,task,outcome,ms)=>{
    if(!adaptive)return;
    const limit=limitOf(id);
    if(outcome==="limited"){limits.set(id,Math.max(1,Math.floor(limit/2)));return;}
    const row=windows.get(task)||{recent:[],bestMedian:Infinity};row.recent.push(ms);if(row.recent.length>LATENCY_WINDOW)row.recent.shift();windows.set(task,row);
    if(row.recent.length>=LATENCY_WINDOW){
      const sorted=[...row.recent].sort((a,b)=>a-b),median=sorted[Math.floor(sorted.length/2)];row.bestMedian=Math.min(row.bestMedian,median);
      if(median>row.bestMedian*adaptive.latencyInflation){limits.set(id,Math.max(config.perAccount,limit*0.85));row.recent=[];return;}
    }
    if((busy.get(id)||0)>=Math.floor(limit)-1){limits.set(id,Math.min(adaptive.maxPerAccount,limit+adaptive.increasePerSuccess));if(Math.floor(limitOf(id))>Math.floor(limit))wakeAll();}
  };
  const acquire=async(tried)=>{
    for(;;){
      const accounts=accountState(root,clock,config.accounts).filter(row=>row.eligible&&!tried.has(row.id));
      if(!accounts.length)throw fail("LUNA_UNAVAILABLE",tried.size?"every eligible Codex account failed this Luna judge batch":"no Codex account is eligible for the Luna judge");
      const free=memoryOk()?accounts.filter(row=>(busy.get(row.id)||0)<Math.floor(limitOf(row.id))).sort((a,b)=>(busy.get(a.id)||0)/limitOf(a.id)-(busy.get(b.id)||0)/limitOf(b.id)):[];
      if(!free.length&&!memoryOk())await new Promise(resolve=>setTimeout(resolve,2000));
      else if(free.length){busy.set(free[0].id,(busy.get(free[0].id)||0)+1);return free[0];}
      await waitForSlot();
    }
  };
  const park=(account,ms)=>{const file=codexCooldownMarker(root,account.id);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,new Date(clock()+ms).toISOString());};
  let cliPending=null;
  const resolveCli=async()=>launcher||(cliPending??=codexDeps().then(({client,supervisor})=>client.codexCliLauncher(root,env,supervisor.resolveCodexLauncher)));
  // Every call is a spend-ledger row (task p05-luna-judge) so stage_pulse sees Luna throughput and errors like any other P05 route.
  const ledger=(request,account,started,outcome,extra)=>import("./llm_client.mjs").then(({appendSpendLedger})=>appendSpendLedger(root,{at:new Date().toISOString(),task:request.task||"p05-luna-judge",episode:request.episode||null,provider:"codex-subscription",model:config.model,routeId:`codex-subscription/${config.model}`,promptTokens:extra.usage?.input_tokens||0,completionTokens:extra.usage?.output_tokens||0,cachedTokens:extra.usage?.cached_input_tokens||0,costUsd:0,priced:false,rateSource:"subscription",attempts:1,durationMs:clock()-started,outcome,errorClass:extra.errorClass||null,errorMessage:extra.errorMessage||null,accountId:account.id,reasoningEffort:request.reasoningEffort||config.reasoningEffort,concurrencyLimit:extra.concurrencyLimit??null})).catch(()=>{/* telemetry never fails a judgement */});
  const once=async(account,request)=>{const started=clock(),[cli,{client}]=await Promise.all([resolveCli(),codexDeps()]);
    try{const answer=await onceWith(cli,client.classifyCodex,account,request);adapt(account.id,`${request.task||"p05-luna-judge"}:${request.imageAttachments?.length||0}`,"ok",clock()-started);await ledger(request,account,started,"ok",{usage:answer.usage,concurrencyLimit:limitOf(account.id)});return answer;}
    catch(error){if(["RATE_LIMIT","QUOTA_EXHAUSTED"].includes(error.code))adapt(account.id,request.task,"limited",0);await ledger(request,account,started,"error",{errorClass:error.code||null,errorMessage:String(error.message||"").slice(0,240)});throw error;}};
  const onceWith=(cli,classifyCodex,account,request)=>new Promise((resolve,reject)=>{const {systemText,userText,imageAttachments,schema}=request;
    const scratch=path.join(root,"build","runtime","codex-judge",crypto.randomUUID());fs.mkdirSync(scratch,{recursive:true});
    const schemaFile=path.join(scratch,"schema.json"),output=path.join(scratch,"answer.json");fs.writeFileSync(schemaFile,JSON.stringify(schema),{flag:"wx"});
    const argv=[...cli.args,"exec","--json","--ephemeral","--skip-git-repo-check","-m",config.model,"-s","read-only","-c","approval_policy=\"never\"","-c","model_provider=\"openai\"","-c",`model_reasoning_effort="${request.reasoningEffort&&EFFORTS.has(request.reasoningEffort)?request.reasoningEffort:config.reasoningEffort}"`,
      "-c","notify=[]","-c","features.apps=false","-c","features.browser_use=false","-c","features.computer_use=false","-c","features.shell_tool=false","-c","features.unified_exec=false",
      "--output-schema",schemaFile,"-o",output,...(imageAttachments?.length?["--image",imageAttachments.map(row=>path.resolve(root,row.path)).join(",")]:[]),"-"];
    const childEnv={...env,CODEX_HOME:account.home};for(const key of ["OPENAI_API_KEY","CODEX_API_KEY","OPENAI_BASE_URL","OPENAI_ORG_ID","OPENAI_PROJECT_ID"])delete childEnv[key];
    const started=clock();let jsonl="",stderr="",timedOut=false;
    const child=spawnImpl(cli.command,argv,{cwd:root,env:childEnv,shell:false,windowsHide:true,stdio:["pipe","pipe","pipe"]});
    child.stdout?.on("data",chunk=>{jsonl+=chunk;if(jsonl.length>4*1024*1024)child.kill();});child.stderr?.on("data",chunk=>{stderr=(stderr+chunk).slice(-2000);});
    const timer=setTimeout(()=>{timedOut=true;child.kill();},config.timeoutMs);
    child.once("error",error=>{clearTimeout(timer);reject(fail("TRANSPORT_FAILURE",`Codex judge launch failed: ${error.message}`));});
    child.once("close",code=>{
      clearTimeout(timer);
      const cleanup=()=>{try{fs.rmSync(scratch,{recursive:true,force:true});}catch{/* scratch is swept by the runtime sweep */}};
      const events=jsonl.split(/\r?\n/).filter(Boolean).map(line=>{try{return JSON.parse(line);}catch{return null;}}).filter(Boolean);
      if(timedOut){cleanup();return reject(fail("TRANSPORT_FAILURE","Codex judge call timed out",{retryable:true}));}
      let text="";try{text=fs.readFileSync(output,"utf8");}catch{/* missing answer handled below */}
      const failed=code!==0||events.some(event=>/^(error|turn\.failed)$/.test(String(event.type||"")));
      if(failed||!text.trim()){const errorCode=classifyCodex(events),detail=String(events.filter(event=>/error|failed/.test(String(event.type||""))).map(event=>event.message||event.error?.message||"").join(" | ")||`exit ${code}: ${stderr.trim().split(/\r?\n/).slice(-3).join(" ")}`).slice(0,300);cleanup();return reject(fail(errorCode,`Codex judge call failed (${errorCode}): ${detail}`,{accountId:account.id,detail,retryable:errorCode!=="AUTH_UNAVAILABLE"}));}
      const session=events.find(event=>event.thread_id||event.session_id);
      cleanup();
      resolve({text,accountId:account.id,sessionId:session?.thread_id||session?.session_id||null,responseHash:crypto.createHash("sha256").update(text).digest("hex"),durationMs:clock()-started,usage:events.findLast?.(event=>event.usage)?.usage||null});
    });
    child.stdin?.end(`${systemText}\n\n${userText}`);
  });
  return async function lunaJudge(request){
    const tried=new Set(),failures=[];
    for(;;){
      let account;
      try{account=await acquire(tried);}catch(error){if(failures.length)error.message+=`: ${failures.join(" ; ")}`;throw error;}
      tried.add(account.id);
      try{return await once(account,request);}
      catch(error){
        failures.push(`${account.id} ${error.message}`.slice(0,320));
        if(error.code==="RATE_LIMIT")park(account,config.rateLimitCooldownMs);
        else if(error.code==="QUOTA_EXHAUSTED")park(account,config.quotaCooldownMs);
        else if(error.code==="AUTH_UNAVAILABLE")park(account,config.quotaCooldownMs);
        else if(error.code!=="TRANSPORT_FAILURE")throw error;
      }finally{release(account.id);}
    }
  };
}
