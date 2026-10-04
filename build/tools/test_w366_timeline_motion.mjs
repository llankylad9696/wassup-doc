import test from "node:test";
import assert from "node:assert/strict";
import { render } from "../treatments/diagram.mjs";

function recordingTimeline(source){const calls=[],tl={fromTo:(target,from,to,duration)=>{calls.push({target,from,to,duration});return tl;},to(){return tl;}};new Function("tl","t0",source)(tl,0);return calls;}
const ease=t=>t<.5?2*t*t:1-((-2*t+2)**2)/2;
test("timeline rail tween advances visibly and keeps event bindings intact",()=>{
  for(const [events,duration] of [[[{label:"First",year:-400},{label:"Second",year:1200}],4],[[{label:"Solo",year:5}],3],[[{label:"Short A",year:1},{label:"Short B",year:2}],.12]]){
    const out=render({params:{variant:"timeline",events},beat:{id:"timeline",durationSec:duration},canvas:{width:1920,height:1080}});const rail=out.html.match(/<rect id="diagram-timeline-timeline-progress" x="([\d.]+)" y="([\d.]+)" width="0" height="16" rx="8" fill="([^"]+)"\/>/);assert.ok(rail);const x0=Number(rail[1]),targetWidth=1920-300;assert.equal(x0,150);
    const calls=recordingTimeline(out.timeline),progress=calls.find(call=>call.target==="#diagram-timeline-timeline-progress");assert.ok(progress);assert.deepEqual(progress.from,{attr:{width:0}});assert.equal(progress.to.attr.width,targetWidth);assert.equal(progress.to.ease,"power1.inOut");assert.ok(Number.isFinite(progress.to.duration)&&progress.to.duration>0&&progress.to.duration<=duration);let prior=0;for(const p of [.1,.5,.9]){const width=targetWidth*ease(p);assert.ok(width>prior&&width<=targetWidth);prior=width;}
    events.forEach((event,index)=>{assert.match(out.html,new RegExp(`data-year="${event.year}" data-position="[\\d.]+"`));assert.match(out.html,new RegExp(`id="diagram-timeline-event-${index}"`));assert.ok(out.qa.expectText.includes(event.label));});
  }
});
