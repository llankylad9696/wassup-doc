import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildEpisodeState, buildTimeline, listEpisodes, readProject, resolveMediaFile, MEDIA_TYPES, EPISODE_PATTERN, withStateHash } from "./board_state.mjs";
import { assertObservationalToolRegistered } from "../lib/gate_integrity.mjs";

export const BOARD_DEFAULT_PORT=4317;
export const READ_ONLY_METHODS=Object.freeze(new Set(["GET","HEAD"]));
export const SSE_EVENTS=Object.freeze(["hello","library","episode"]);
const UI_DIR=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../board_ui");
export function parseBoardArgs(argv) {
  let root,port,seen=new Set();
  try { for(let i=0;i<argv.length;i++){const k=argv[i];if(!["--root","--port"].includes(k)||seen.has(k)||!argv[i+1])throw 0;seen.add(k);const v=argv[++i];if(k==="--root")root=v;else{if(!/^\d+$/.test(v)||Number(v)<0||Number(v)>65535)throw 0;port=Number(v);}} }
  catch { throw new TypeError("usage: board [--root <dir>] [--port <n>]"); }
  return {root:path.resolve(root??process.cwd()),port:port??BOARD_DEFAULT_PORT};
}
export async function createBoardServer({root,port=BOARD_DEFAULT_PORT,resolveRecovery,debounceMs=400,keepaliveMs=15000}={}) {
  root=path.resolve(root??process.cwd());try{if(!fs.statSync(root).isDirectory())throw 0;}catch{throw new TypeError("board root is not a directory");}
  const states=new Map(), clients=new Set(), watchers=new Map();let library=null, actualPort=port, timer=null, closed=false, server;
  const buildLib=()=>library??(library=listEpisodes(root,{resolveRecovery}));
  const getState=ep=>{if(!states.has(ep))states.set(ep,buildEpisodeState(root,ep,{resolveRecovery}));return states.get(ep);};
  const send=(res,status,body,type="application/json; charset=utf-8",extra={})=>{const bytes=Buffer.isBuffer(body)?body:Buffer.from(body);res.writeHead(status,{"Content-Type":type,"Content-Length":bytes.length,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer",...(type.startsWith("text/html")||type.startsWith("application/json")?{"Content-Security-Policy":"default-src 'self'; img-src 'self'; media-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}:{}),...extra});if(res.req?.method==="HEAD")res.end();else res.end(bytes);};
  const json=(res,req,status,value)=>{res.req=req;const response=req.url?.split("?")[0]==="/api/project"||value?.stateHash?value:withStateHash(value);send(res,status,JSON.stringify(response),"application/json; charset=utf-8");};
  function event(res,name,data){res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);}
  function rearm(target,recursive){if(closed||watchers.has(target))return;try{const w=fs.watch(target,{recursive},(kind,filename)=>onChange(target,filename));w.on("error",()=>{try{w.close();}catch{}watchers.delete(target);});watchers.set(target,w);}catch{}}
  function allKnown(){return [...new Set([...states.keys(),...(library?.episodes||[]).map(x=>x.episodeId)])];}
  function onChange(target,filename){const rel=path.relative(root,path.join(target,String(filename??""))).replaceAll("\\","/");if(target===path.join(root,"build"))armWatchers();dirty.add(rel.startsWith("build/runtime/pipeline/")?rel.split("/")[3]:"*");clearTimeout(timer);timer=setTimeout(recompute,debounceMs);}
  const dirty=new Set();
  function recompute(){const changed=[...dirty];dirty.clear();const eps=new Set();for(const x of changed){if(x!=="*"&&EPISODE_PATTERN.test(x))eps.add(x);else for(const ep of allKnown())eps.add(ep);}for(const ep of eps){const old=states.get(ep)?.stateHash;states.delete(ep);const next=getState(ep);if(old!==next.stateHash)for(const c of clients)event(c,"episode",{schemaVersion:"BoardEventV1",episodeId:ep,stateHash:next.stateHash});}
    const oldLib=library?.stateHash;library=null;const next=buildLib();if(oldLib!==next.stateHash)for(const c of clients)event(c,"library",{schemaVersion:"BoardEventV1",libraryHash:next.stateHash});armWatchers();}
  function armWatchers(){rearm(path.join(root,"build/runtime/pipeline"),true);rearm(path.join(root,"production/jobs"),true);rearm(path.join(root,"build"),false);rearm(path.join(root,"build/analytics"),false);}
  server=http.createServer((req,res)=>{
    res.req=req;const headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};
    if(![`${"127.0.0.1"}:${actualPort}`,`localhost:${actualPort}`].includes(req.headers.host)){send(res,421,"misdirected request","text/plain; charset=utf-8",headers);return;}
    if(!READ_ONLY_METHODS.has(req.method)){send(res,405,"method not allowed","text/plain; charset=utf-8",{...headers,Allow:"GET, HEAD"});return;}
    let u;try{u=new URL(req.url,"http://127.0.0.1");}catch{json(res,req,400,{error:"bad request"});return;}
    try {
      const staticFiles={"/":"index.html","/board.css":"board.css","/board.js":"board.js"};if(staticFiles[u.pathname]){const type={"/":"text/html; charset=utf-8","/board.css":"text/css; charset=utf-8","/board.js":"text/javascript; charset=utf-8"}[u.pathname];send(res,200,fs.readFileSync(path.join(UI_DIR,staticFiles[u.pathname])),type,headers);return;}
      if(u.pathname==="/api/project"){json(res,req,200,readProject(root));return;}
      if(u.pathname==="/api/episodes"){json(res,req,200,buildLib());return;}
      let m=u.pathname.match(/^\/api\/episodes\/([^/]+)\/timeline$/);if(m){if(!EPISODE_PATTERN.test(m[1])){json(res,req,400,{error:"episode id is not canonical"});return;}json(res,req,200,buildTimeline(root,m[1]));return;}
      m=u.pathname.match(/^\/api\/episodes\/([^/]+)$/);if(m){if(!EPISODE_PATTERN.test(m[1])){json(res,req,400,{error:"episode id is not canonical"});return;}json(res,req,200,getState(m[1]));return;}
      if(u.pathname==="/api/file"){
        const ep=u.searchParams.get("episode"),rel=u.searchParams.get("path");if(!EPISODE_PATTERN.test(String(ep))){json(res,req,400,{error:"episode id is not canonical"});return;}
        const found=resolveMediaFile(root,getState(ep),rel);if(!found.ok){json(res,req,found.status,{error:found.reason});return;}
        let start=0,end=found.size-1,status=200;const range=req.headers.range;
        if(range){const mm=/^bytes=(\d*)-(\d*)$/.exec(range);if(!mm||(!mm[1]&&!mm[2])){send(res,416,"",found.type,{...headers,"Content-Range":`bytes */${found.size}`,"Accept-Ranges":"bytes"});return;}
          if(!mm[1]){const n=Number(mm[2]);if(n===0){send(res,416,"",found.type,{...headers,"Content-Range":`bytes */${found.size}`,"Accept-Ranges":"bytes"});return;}start=Math.max(0,found.size-n);end=found.size-1;}
          else {start=Number(mm[1]);end=mm[2]?Math.min(Number(mm[2]),found.size-1):found.size-1;}
          if(start>end||start>=found.size){send(res,416,"",found.type,{...headers,"Content-Range":`bytes */${found.size}`,"Accept-Ranges":"bytes"});return;}status=206;
        }
        const extra={...headers,"Content-Type":found.type,"Accept-Ranges":"bytes","Content-Length":Math.max(0,end-start+1)};if(status===206)extra["Content-Range"]=`bytes ${start}-${end}/${found.size}`;res.writeHead(status,extra);if(req.method==="HEAD")res.end();else fs.createReadStream(found.file,{start,end}).pipe(res);return;
      }
      if(u.pathname==="/api/events") {res.writeHead(200,{...headers,"Content-Type":"text/event-stream",Connection:"keep-alive"});if(req.method==="HEAD"){res.end();return;}clients.add(res);event(res,"hello",{schemaVersion:"BoardEventV1",libraryHash:buildLib().stateHash});const beat=setInterval(()=>res.write(": keepalive\n\n"),keepaliveMs);req.on("close",()=>{clearInterval(beat);clients.delete(res);});return;}
      json(res,req,404,{error:"not found"});
    } catch(e){json(res,req,500,{error:String(e.message).slice(0,300)});}
  });
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(port,"127.0.0.1",()=>{actualPort=server.address().port;server.removeListener("error",reject);resolve();});});
  armWatchers();const url=`http://127.0.0.1:${actualPort}/`;
  async function close(){closed=true;clearTimeout(timer);for(const w of watchers.values())w.close();watchers.clear();for(const c of clients){c.write("event: close\ndata: {}\n\n");c.end();}clients.clear();await new Promise(resolve=>server.close(()=>resolve()));}
  return {server,port:actualPort,url,close};
}
if(import.meta.url===pathToFileURL(process.argv[1]??"").href){
  try {assertObservationalToolRegistered("build/tools/board/board_server.mjs");const {root,port}=parseBoardArgs(process.argv.slice(2));const app=await createBoardServer({root,port});console.log(`BOARD ${app.url} root=${root} kind=${readProject(root).kind}`);for(const sig of ["SIGINT","SIGTERM"])process.once(sig,async()=>{await app.close();process.exit(0);});}
  catch(e){if(e?.code==="EADDRINUSE"){console.error(`BOARD port ${process.argv.includes("--port")?process.argv[process.argv.indexOf("--port")+1]:BOARD_DEFAULT_PORT} is in use; pass --port <n>`);process.exitCode=2;}else{console.error(String(e.message));process.exitCode=1;}}
}
