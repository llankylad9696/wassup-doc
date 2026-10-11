import test from "node:test";
import assert from "node:assert/strict";
import { projectCalloutTarget, render } from "../treatments/callout.mjs";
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
  const arrow=render({params:{variant:"arrow",target:spec.target,label:"Named detail"},media:{file:"fixture.png",width:1920,height:1080},beat:{id:"arrow",durationSec:4},canvas:{width:1920,height:1080}});assert.match(arrow.html,/markerUnits="userSpaceOnUse"/);assert.match(arrow.html,/class="callout-arrow"[^>]*x2="862\.00" y2="500\.00"/,"the side leader touches the subject edge");
  assert.throws(()=>projectCalloutTarget({x:.98,y:.2,w:.1,h:.1},{sourceWidth:100,sourceHeight:100,width:100,height:100}),/CALLOUT_TARGET_UNSAFE/);assert.throws(()=>projectCalloutTarget(spec.target,{sourceWidth:0,sourceHeight:1080,width:1920,height:1080}),/CALLOUT_TARGET_UNSAFE/);
});
