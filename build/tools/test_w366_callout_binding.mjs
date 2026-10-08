import test from "node:test";
import assert from "node:assert/strict";
import { arrowPointerGeometry, projectCalloutTarget, render } from "../treatments/callout.mjs";
import { calloutFixtureSpec, calloutFixtureSvg } from "./render_treatment_fixture.mjs";

test("the dedicated fixture bounds its true detected subject without unrelated bottom artwork",()=>{
  const spec=calloutFixtureSpec(),svg=calloutFixtureSvg();assert.equal(spec.subject.fill,"#FF3B81");assert.ok(Math.abs(spec.target.x*spec.width-(spec.subject.cx-spec.subject.r-spec.subject.strokeWidth/2))<1e-9);assert.ok(Math.abs((spec.target.x+spec.target.w)*spec.width-(spec.subject.cx+spec.subject.r+spec.subject.strokeWidth/2))<1e-9);assert.ok(Math.abs(spec.target.y*spec.height-(spec.subject.cy-spec.subject.r-spec.subject.strokeWidth/2))<1e-9);assert.ok(Math.abs((spec.target.y+spec.target.h)*spec.height-(spec.subject.cy+spec.subject.r+spec.subject.strokeWidth/2))<1e-9);assert.doesNotMatch(svg,/M120 930H1800/);assert.match(svg,/stroke="#00FF00"/);
});
test("all callout variants share cover-mapped source geometry, camera ancestry, and touching annotations",()=>{
  const expected=(target,{sourceWidth,sourceHeight,width,height})=>{const s=Math.max(width/sourceWidth,height/sourceHeight),ox=(width-sourceWidth*s)/2,oy=(height-sourceHeight*s)/2;return{x:target.x*sourceWidth*s+ox,y:target.y*sourceHeight*s+oy,w:target.w*sourceWidth*s,h:target.h*sourceHeight*s};};
  for(const dims of [{sourceWidth:1920,sourceHeight:1080,width:1080,height:1920},{sourceWidth:1080,sourceHeight:1920,width:1920,height:1080}]){const target={x:.4,y:.4,w:.2,h:.2};const actual=projectCalloutTarget(target,dims),want=expected(target,dims);for(const key of ["x","y","w","h"])assert.ok(Math.abs(actual[key]-want[key])<1e-9);}
  const spec=calloutFixtureSpec(),variants=["highlight","underline","circle","arrow","dim-surround"];
  for(const variant of variants){const out=render({params:{variant,target:spec.target,label:"Named detail"},media:{file:"fixture.png",width:spec.width,height:spec.height},beat:{id:"callout",durationSec:4},canvas:{width:1920,height:1080}});assert.match(out.html,/class="callout-camera"[^>]*>.*class="callout-media".*data-role="overlay"/s);assert.match(out.html,/Named detail/);assert.match(out.timeline,/fromTo\(trCamera/);assert.match(out.timeline,/trTarget0/);}
  const underline=render({params:{variant:"underline",target:spec.target,label:"Named detail"},media:{file:"fixture.png",width:1920,height:1080},beat:{id:"underline",durationSec:4},canvas:{width:1920,height:1080}});const y=Number(underline.html.match(/class="callout-underline"[^>]*y1="([\d.]+)"/)[1]);assert.equal(y,(spec.target.y+spec.target.h)*1080);
  const arrow=render({params:{variant:"arrow",target:spec.target,label:"Named detail"},media:{file:"fixture.png",width:1920,height:1080},beat:{id:"arrow",durationSec:4},canvas:{width:1920,height:1080}});assert.match(arrow.html,/refX="12"/);assert.match(arrow.html,/y2="318\.00"/);
  assert.throws(()=>projectCalloutTarget({x:.98,y:.2,w:.1,h:.1},{sourceWidth:100,sourceHeight:100,width:100,height:100}),/CALLOUT_TARGET_UNSAFE/);assert.throws(()=>projectCalloutTarget(spec.target,{sourceWidth:0,sourceHeight:1080,width:1920,height:1080}),/CALLOUT_TARGET_UNSAFE/);
});
test("arrow variant draws a visible arrow whose tip touches the subject edge, and connectors sit above labels",()=>{
  const spec=calloutFixtureSpec(),canvas={width:1920,height:1080},media={file:"fixture.png",width:spec.width,height:spec.height};
  const box={x:spec.target.x*1920,y:spec.target.y*1080,w:spec.target.w*1920,h:spec.target.h*1080};
  const arrow=render({params:{variant:"arrow",target:spec.target,label:"Named detail"},media,beat:{id:"arrow",durationSec:4},canvas});
  assert.match(arrow.html,/class="callout-pointer-shaft" x1="[\d.]+" y1="[\d.]+" x2="[\d.]+" y2="[\d.]+"/,"arrow variant renders a shaft");
  const head=arrow.html.match(/class="callout-pointer-head" points="([^"]+)"/);assert.ok(head,"arrow variant renders a head");
  const [tipX,tipY]=head[1].split(" ")[0].split(",").map(Number),geo=arrowPointerGeometry(box,"Named detail",1920,1080);
  assert.ok(Math.abs(tipX-geo.tipX)<.01&&Math.abs(tipY-geo.tipY)<.01);
  const onEdge=((Math.abs(tipY-box.y)<.01||Math.abs(tipY-box.y-box.h)<.01)&&tipX>=box.x&&tipX<=box.x+box.w)||((Math.abs(tipX-box.x)<.01||Math.abs(tipX-box.x-box.w)<.01)&&tipY>=box.y&&tipY<=box.y+box.h);
  assert.ok(onEdge,"arrow tip touches the subject bbox edge");
  assert.ok(geo.length>=90,"arrow shaft is long enough to read at contact-sheet scale");
  assert.notEqual(geo.side,"above","arrow never shares the label side");
  assert.ok(geo.tailX>=24&&geo.tailY>=24&&geo.tailX<=1896&&geo.tailY<=1056,"arrow tail stays title-safe");
  assert.match(arrow.timeline,/callout-pointer-shaft/);assert.match(arrow.timeline,/callout-pointer-head/);
  for(const variant of ["highlight","underline","circle","arrow","dim-surround"]){const out=render({params:{variant,target:spec.target,label:"Named detail"},media,beat:{id:variant,durationSec:4},canvas});
    assert.ok(out.html.indexOf('class="callout-label"')<out.html.search(/class="callout-(?:leader|arrow)"/),`${variant}: connector is drawn above its label`);
    assert.match(out.html,/markerWidth="18" markerHeight="18"[^>]*markerUnits="userSpaceOnUse"/,`${variant}: connector head fits the label gap`);}
});
test("fixture source text stays inside every zoomed callout camera window",()=>{
  const spec=calloutFixtureSpec(),detail=spec.sourceDetail,svg=calloutFixtureSvg();assert.match(svg,/SOURCE DETAIL/);
  for(const variant of ["highlight","underline","circle","dim-surround"]){
    const out=render({params:{variant,target:spec.target,label:"Named detail"},media:{file:"fixture.png",width:1920,height:1080},beat:{id:"zoom",durationSec:4},canvas:{width:1920,height:1080}});
    const pose=out.timeline.match(/\},\{scale:([\d.]+),x:(-?[\d.]+),y:(-?[\d.]+),duration/);assert.ok(pose,`${variant}: final camera pose present`);const [scale,x,y]=pose.slice(1).map(Number);
    assert.ok(detail.x*scale+x>=0&&(detail.x+detail.w)*scale+x<=1920&&detail.y*scale+y>=0&&(detail.y+detail.h)*scale+y<=1080,`${variant}: source text box fully visible at the final camera pose`);
  }
  const sub=spec.subject;assert.ok(detail.x>sub.cx+sub.r+sub.strokeWidth,"source text does not overlap the subject");
});
