import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {titleSafeInsets} from "./lib/adaptive_contract.mjs";
import {auditPChapterComposition} from "./lib/p_chapter_audit.mjs";
import {pTitleSafeZoneCss} from "./lib/p_render_adapters.mjs";
import {runPinnedCompositionCheck} from "./p11_render_chapters.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";

const repoRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const root=makeTestTempDir("title-safe-containment-");
const previousUserProfile=process.env.USERPROFILE,previousHome=process.env.HOME,previousBrowser=process.env.HYPERFRAMES_BROWSER_PATH;
const pinnedBrowser=resolveHyperframesBinaries().browserPath;
const isolatedHome=path.join(root,"user-home");
fs.mkdirSync(isolatedHome,{recursive:true});
fs.symlinkSync(path.join(repoRoot,"node_modules"),path.join(root,"node_modules"),process.platform==="win32"?"junction":"dir");
process.env.USERPROFILE=isolatedHome;
process.env.HOME=isolatedHome;
process.env.HYPERFRAMES_BROWSER_PATH=pinnedBrowser;
let episode;
do{episode=`EP${crypto.randomInt(100000,999999)}`;}while(fs.existsSync(path.join(root,"videos",episode)));
const chapterRoot=path.join(root,"videos",episode,"chapters");
const safe=titleSafeInsets({width:1920,height:1080});
assert.deepEqual(safe,{top:"10%",right:"10%",bottom:"10%",left:"10%"});
assert.match(pTitleSafeZoneCss(1920,1080),/inset:10% 10% 10% 10%/);

const context={root,episode,runId:"title-safe-test",contextHash:"context"};
const renderGraph={graphHash:"graph",nodes:[{nodeId:"text-node",kind:"visual",wordStartMs:0,wordEndMs:5000}]};
const chapterInput={chapterId:"inside",presentationStartMs:0,presentationEndMs:5000,overlays:[],assets:[]};
const composition={inputHash:"input"};
function writeChapter(chapterId,position){
  const dir=path.join(chapterRoot,chapterId);fs.mkdirSync(dir,{recursive:true});
  const html=`<!doctype html><html><head><meta name="viewport" content="width=1920,height=1080"><style>html,body{margin:0;width:1920px;height:1080px;overflow:hidden}.clip{position:absolute;inset:0}.p-safe-zone{position:absolute;inset:10%;overflow:hidden}.label{position:absolute;${position};top:0;width:160px;white-space:nowrap}</style></head><body><main data-composition-id="p11-${episode}-${chapterId}" data-no-timeline data-duration="5" data-width="1920" data-height="1080"><div class="clip" data-node-id="text-node"><div class="p-safe-zone" data-safe-zone="true"><div class="label">TITLE SAFE CHECK</div></div></div></main></body></html>`;
  fs.writeFileSync(path.join(dir,"index.html"),html);
  fs.writeFileSync(path.join(dir,"timeline.json"),JSON.stringify({schemaVersion:"PChapterTimelineV0",items:[{id:`chapter-mix-${chapterId}`,kind:"audio",startMs:0,durationMs:5000}]}));
}

try{
  for(const [chapterId,position] of [["inside","right:0"],["outside","left:calc(100% + 20px)"]]){
    writeChapter(chapterId,position);
    const current={...chapterInput,chapterId};
    const warningAudit=auditPChapterComposition({root,context,renderGraph,chapterInput:current,composition,hyperframesCheck:{status:"PASS",issues:[{code:"clipped_text",severity:"warning",selector:".label",timestamp:2}]}});
    assert(warningAudit.findings.some(row=>row.includes(`chapter ${chapterId}`)&&row.includes("element .label")&&row.includes("timestamp 2")),"qualifying warning must identify chapter, selector and timestamp");
    const check=await runPinnedCompositionCheck(context,current);
    if(chapterId==="inside")assert.equal(check.status,"PASS",`${chapterId} pinned check failed: ${check.errors?.join("; ")||"unknown error"}`);
    const qualifying=check.issues.filter(issue=>["clipped_text","container_overflow","text_box_overflow","canvas_overflow"].includes(issue.code));
    const audit=auditPChapterComposition({root,context,renderGraph,chapterInput:current,composition,hyperframesCheck:check});
    if(chapterId==="inside"){
      assert.equal(qualifying.length,0,`inside safe-zone unexpectedly reported layout issues: ${JSON.stringify(check.report)}`);
      assert(!audit.findings.some(row=>row.startsWith("TEXT_OUTSIDE_TITLE_SAFE")));
    }else{
      assert(qualifying.length>0,`pinned JSON had no qualifying layout issue codes: ${JSON.stringify(check.report)}`);
      assert(audit.findings.some(row=>row.startsWith("TEXT_OUTSIDE_TITLE_SAFE")),`outside safe-zone did not fail containment: ${JSON.stringify(check.report)}`);
    }
  }
}finally{
  if(previousUserProfile===undefined)delete process.env.USERPROFILE;else process.env.USERPROFILE=previousUserProfile;
  if(previousHome===undefined)delete process.env.HOME;else process.env.HOME=previousHome;
  if(previousBrowser===undefined)delete process.env.HYPERFRAMES_BROWSER_PATH;else process.env.HYPERFRAMES_BROWSER_PATH=previousBrowser;
  removeTempDirSafe(root);
}

console.log("title-safe containment passed");
