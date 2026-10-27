// W785 diagnostic only. Run from the W785 checkout with node plan/orders/W785/evidence/probe.mjs.
// All browser/runtime/composition writes stay under plan/orders/W785/.scratch.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const root = process.cwd();
const order = path.join(root, 'plan/orders/W785');
const scratch = path.join(order, '.scratch');
const evidence = path.join(order, 'evidence');
const source = path.join(os.tmpdir(), 'wassupdoc-treatment-fixture-render/composition');
const project = path.join(scratch, 'composition');
const version = process.argv[2] || '0.8.200';
const mode = process.argv[3] || 'hardware';
const count = Number(process.argv[4] || 4);
const overlap = process.argv.includes('--overlap');
const packageRoot = version === '0.8.200' ? path.join(root, 'node_modules/hyperframes') : path.join(scratch, `hf-${version}`, 'node_modules/hyperframes');
const require = createRequire(path.join(root, 'package.json'));
const puppeteer = require('puppeteer-core');

fs.mkdirSync(scratch, { recursive: true });
fs.mkdirSync(evidence, { recursive: true });
if (!fs.existsSync(project)) fs.cpSync(source, project, { recursive: true });

const serverChunkName = version === '0.8.200' ? 'chunk-OE7AUN6G.js' : 'chunk-ZYGIDXAK.js';
const chunk = fs.readFileSync(path.join(packageRoot, 'dist', serverChunkName), 'utf8');
const runtime = fs.readFileSync(path.join(packageRoot, 'dist/hyperframe.runtime.iife.js'), 'utf8');
const shimStart = chunk.indexOf('function buildVirtualTimeShim(options)');
const shimEnd = chunk.indexOf('var VIRTUAL_TIME_SHIM = buildVirtualTimeShim({ seedRandomFromFrame: false });', shimStart);
if (shimStart < 0 || shimEnd < 0) throw new Error('Virtual-time shim source changed');
const virtualShim = new Function(`${chunk.slice(shimStart, shimEnd)}return buildVirtualTimeShim({seedRandomFromFrame:false});`)();
const oldGate = 'jn=()=>{if(!e.tornDown){if(!Ue){window.__renderReady=!1;return}if(window.__hfTimelinesBuilding){window.__renderReady=!1,E_();return}if(lt("discover",e.currentTime),!u_()){window.__renderReady=!1;return}if(!c_()){window.__renderReady=!1;return}S_()}}';
const newGate = 'jn=()=>{if(!e.tornDown){if(!Ue){window.__W785_gate="Ue";window.__renderReady=!1;return}if(window.__hfTimelinesBuilding){window.__W785_gate="timelinesBuilding";window.__renderReady=!1,E_();return}if(lt("discover",e.currentTime),!u_()){window.__W785_gate="adapterReady";window.__renderReady=!1;return}if(!c_()){window.__W785_gate="buildReady";window.__renderReady=!1;return}window.__W785_gate="ready";S_()}}';
const oldGate207 = 'rr=()=>{if(!e.tornDown){if(!Be){window.__renderReady=!1;return}if(window.__hfTimelinesBuilding){window.__renderReady=!1,MC();return}if(ct("discover",e.currentTime),!bC()){window.__renderReady=!1;return}if(!yC()){window.__renderReady=!1;return}RC()}}';
const newGate207 = 'rr=()=>{if(!e.tornDown){if(!Be){window.__W785_gate="Ue";window.__renderReady=!1;return}if(window.__hfTimelinesBuilding){window.__W785_gate="timelinesBuilding";window.__renderReady=!1,MC();return}if(ct("discover",e.currentTime),!bC()){window.__W785_gate="adapterReady";window.__renderReady=!1;return}if(!yC()){window.__W785_gate="buildReady";window.__renderReady=!1;return}window.__W785_gate="ready";RC()}}';
let instrumented = runtime.includes(oldGate) ? runtime.replace(oldGate, newGate) : runtime.includes(oldGate207) ? runtime.replace(oldGate207, newGate207) : runtime;
const oldAdapter = 'let S=g();S&&u.push(S)';
const newAdapter = 'let S=g();if(S){let N=h.name||h.constructor?.name||"unnamed";let R=window.__W785_adapterStates??(window.__W785_adapterStates=[]);let J={name:N,state:"pending"};R.push(J);Promise.resolve(S).then(()=>J.state="resolved",()=>J.state="rejected");u.push(S)}';
if (instrumented.includes(oldAdapter)) instrumented = instrumented.replace(oldAdapter, newAdapter);
fs.writeFileSync(path.join(scratch, `runtime-${version}.js`), instrumented);

const { createFileServer } = await import(pathToFileURL(path.join(packageRoot, 'dist', serverChunkName)).href);
const server = await createFileServer({projectDir:project, compiledDir:path.join(scratch, 'compiled'), port:0, preHeadScripts:[virtualShim], headScripts:[instrumented], fps:5});
const browserPath = process.env.HYPERFRAMES_BROWSER_PATH || path.join(os.homedir(), '.cache/hyperframes/chrome/chrome-headless-shell/win64-152.0.7977.30/chrome-headless-shell-win64/chrome-headless-shell.exe');
const args = mode === 'software' ? ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-gpu-compositing'] : ['--use-gl=angle','--use-angle=d3d11','--enable-gpu-rasterization'];
args.push('--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage','--enable-webgl','--ignore-gpu-blocklist','--font-render-hinting=none','--force-color-profile=srgb','--force-device-scale-factor=1','--window-size=1920,1080','--disable-background-timer-throttling','--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--autoplay-policy=no-user-gesture-required','--no-first-run');

async function one(label) {
  const out = fs.createWriteStream(path.join(evidence, `gates-${version}-${mode}-${label}.jsonl`));
  const browser = await puppeteer.launch({headless:true, executablePath:browserPath, args, defaultViewport:null, timeout:120000, protocolTimeout:240000});
  let page;
  try { page = await browser.newPage(); await page.setViewport({width:1920,height:1080,deviceScaleFactor:1}); }
  catch(error) {out.write(JSON.stringify({event:'launch-error',error:String(error)})+'\n');await browser.close();out.end();return;}
  page.on('console', msg => { const type=msg.type(); if(type==='error'||type==='warning') out.write(JSON.stringify({event:'console',type,text:msg.text().slice(0,300)})+'\n'); });
  page.on('pageerror', err => out.write(JSON.stringify({event:'pageerror',text:String(err).slice(0,500)})+'\n'));
  page.on('requestfailed', req => out.write(JSON.stringify({event:'requestfailed',url:req.url().replace(server.url,''),reason:req.failure()?.errorText})+'\n'));
  const started = Date.now();
  try {
    await page.goto(server.url, {waitUntil:'domcontentloaded',timeout:120000});
    for(let second=0;second<=200;second++) {
      const state = await page.evaluate(async () => {
        const hf=window.__hf||{}; const registry=hf.buildReady||{}; const keys=Object.keys(registry);
        const seen=window.__W785_seen||(window.__W785_seen=new Map());
        for(const key of keys) if(seen.get(key)?.promise!==registry[key]) {const record={promise:registry[key],state:'pending'};seen.set(key,record);Promise.resolve(registry[key]).then(()=>record.state='resolved',()=>record.state='rejected');}
        await new Promise(resolve=>(window.__HF_VIRTUAL_TIME__?.originalSetTimeout||setTimeout)(resolve,0));
        const media=Array.from(document.querySelectorAll('video')).filter(e=>e.readyState<1).map(e=>({id:e.id,src:e.getAttribute('src'),error:e.error?.code}));
        const images=Array.from(document.images).filter(e=>!e.complete).map(e=>({id:e.id,src:e.getAttribute('src')}));
        const hosts=Array.from(document.querySelectorAll('[data-composition-id]')).map(e=>({id:e.id,compositionId:e.getAttribute('data-composition-id'),loaded:e.dataset.hfLoaded||null}));
        return {ready:!!window.__renderReady,player:!!window.__playerReady,gate:window.__W785_gate||null,timelinesBuilding:window.__hfTimelinesBuilding??null,duration:hf.duration??null,seek:typeof hf.seek,buildReady:Object.fromEntries(keys.map(k=>[k,seen.get(k)?.state])),startupError:window.__hfStartupError||null,documentReady:document.readyState,fonts:document.fonts?.status,images,media,hosts,adapterStates:(window.__W785_adapterStates||[]).filter(e=>e.state==='pending').reduce((a,e)=>(a[e.name]=(a[e.name]||0)+1,a),{})};
      });
      out.write(JSON.stringify({second,elapsedMs:Date.now()-started,...state})+'\n');
      if(state.ready && state.duration>0) {out.write(JSON.stringify({event:'result',status:'ready',elapsedMs:Date.now()-started})+'\n');return;}
      if(second<200) await new Promise(r=>setTimeout(r,1000));
    }
    out.write(JSON.stringify({event:'result',status:'timeout',elapsedMs:Date.now()-started})+'\n');
  } catch(error) {out.write(JSON.stringify({event:'result',status:'error',elapsedMs:Date.now()-started,error:String(error)})+'\n');}
  finally {await browser.close();out.end();}
}

try {
  for(let i=1;i<=count;i++){console.log(`start ${version} ${mode} sequential ${i}`);await one(`seq${i}`);console.log(`done ${i}`);}
  if(overlap){console.log('start overlapping pair');await Promise.all([one('overlap-a'),one('overlap-b')]);console.log('done overlapping pair');}
} finally {server.close();}
