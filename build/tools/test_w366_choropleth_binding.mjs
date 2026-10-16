import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createExpression, latest } from "@maplibre/maplibre-gl-style-spec";
import { mapTheme, mapRuntimeTimeline } from "../treatments/map-common.mjs";
import { regionColorForValue, regionFillExpression, render } from "../treatments/map-choropleth.mjs";
import { choroplethFixtureCameras } from "./render_treatment_fixture.mjs";

const theme=mapTheme({palette:{surfaceAlt:"#314353",signal:"#FFC53D",secondary:"#FF9A5C"}});
const regions=[{id:"ZAF",label:"South Africa",value:72},{id:"LSO",label:"Lesotho",value:41},{id:"ZWE",label:"Zimbabwe",value:58},{id:"NAM",label:"Namibia",value:49}];
test("typed choropleth match expression evaluates fixture features and legend uses identical colours",()=>{
  const low=41,high=72,params={regions,regionIdProperty:"ADM0_A3"},expr=regionFillExpression(params,theme,low,high),compiled=createExpression(expr,latest.paint_fill["fill-color"]);assert.equal(compiled.result,"success");
  const colors=regions.map(row=>[row.id,regionColorForValue(row.value,low,high,theme)]),distinct=new Set(colors.map(row=>row[1]));assert.equal(distinct.size,4);for(const [id,color] of colors){const feature={type:"Feature",id:1,properties:{ADM0_A3:id},geometry:{type:"Polygon",coordinates:[]}};assert.equal(compiled.value.evaluate({},feature),color);}
  assert.notEqual(regionColorForValue(low,low,high,theme).toUpperCase(),theme.land.toUpperCase(),"minimum valued region is distinct from no-data land");
  assert.equal(compiled.value.evaluate({}, {type:"Feature",id:1,properties:{ADM0_A3:"XYZ"},geometry:null}),"rgba(0,0,0,0)");assert.equal(regionColorForValue(7,7,7,theme),theme.accent);assert.throws(()=>regionFillExpression({regions:[{id:"zaf",value:1},{id:" ZAF ",value:2}],regionIdProperty:"ADM0_A3"},theme,1,2));
  const hash="a".repeat(64),camera=choroplethFixtureCameras(),valid={pmtilesFile:"a.pmtiles",pmtilesSha256:hash,styleFile:"s.json",styleSha256:hash,spriteJsonFile:"sp.json",spriteJsonSha256:hash,spritePngFile:"sp.png",spritePngSha256:hash,glyphFontFile:"g.pbf",glyphFontSha256:hash,attribution:"Source",coordinateCrs:"OGC:CRS84",geodataBinding:{bundleFile:"m.json",sha256:hash},fallbackBehavior:"BLOCK",zoomBounds:{minZoom:0,maxZoom:16},regionsGeoJsonFile:"r.json",regionsGeoJsonSha256:hash,regionIdProperty:"ADM0_A3",regions,legendTitle:"Fixture",sourceLine:"Source",...camera};
  const out=render({params:valid,beat:{id:"map",durationSec:4},look:{palette:{surfaceAlt:"#314353",signal:"#FFC53D",secondary:"#FF9A5C"}},canvas:{width:1920,height:1080}});for(const [,color] of colors)assert.ok(out.html.includes(`background:${color}`));assert.ok(out.timeline.includes(JSON.stringify(expr)));assert.notDeepEqual(camera.wideCamera,camera.targetCamera,"fixture exercises a camera move");assert.match(out.timeline,/mode==="choropleth"\)style\.layers=.*filter\(layer=>layer\.type!=="symbol"&&layer\.id!=="map-roads"\)/);
});
test("Natural Earth country polygons and buffered Cape Town edge sit in the country-scale frame",()=>{
  const geo=JSON.parse(fs.readFileSync("build/fixtures/maps/natural-earth-admin0-southern-africa.geojson","utf8")),camera=choroplethFixtureCameras().targetCamera,w=1920,h=1080,scale=512*2**camera.zoom;
  const merc=(lng,lat)=>{const x=(lng+180)/360*scale,y=(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*scale,cx=(camera.center[0]+180)/360*scale,cy=(1-Math.asinh(Math.tan(camera.center[1]*Math.PI/180))/Math.PI)/2*scale;return[w/2+x-cx,h/2+y-cy];};
  const extents=new Map();for(const f of geo.features){const id=f.properties.ADM0_A3;const points=[];const visit=v=>{if(Array.isArray(v)&&v.length>=2&&typeof v[0]==="number")points.push(merc(v[0],v[1]));else if(Array.isArray(v))v.forEach(visit);};visit(f.geometry.coordinates);if(points.length)extents.set(id,{left:Math.min(...points.map(p=>p[0])),right:Math.max(...points.map(p=>p[0])),top:Math.min(...points.map(p=>p[1])),bottom:Math.max(...points.map(p=>p[1]))});}
  for(const id of ["ZAF","LSO","ZWE","NAM"]){const b=extents.get(id);assert.ok(b&&b.right>0&&b.left<w&&b.bottom>0&&b.top<h,id);}
  assert.ok(extents.get("BWA").right>0);const edge=18.65,latitude=-33.78,radius=2/scale*360,a=merc(edge-radius,latitude),b=merc(edge+radius,latitude);assert.ok(a[0]>=0&&b[0]<=w&&Math.abs(a[1]-b[1])<1);
  const zaf=geo.features.find(f=>f.properties.ADM0_A3==="ZAF"),ring=zaf.geometry.type==="Polygon"?zaf.geometry.coordinates[0]:zaf.geometry.coordinates[0][0],inside=(x,y)=>{let hit=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const [xi,yi]=ring[i],[xj,yj]=ring[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)hit=!hit;}return hit;};assert.ok(inside(edge-radius,latitude)&&inside(edge+radius,latitude));assert.equal(zaf.properties.ADM0_A3,"ZAF");
});

test("choropleth fill and edge overlap cover the east extract probe window",()=>{
  const geo=JSON.parse(fs.readFileSync("build/fixtures/maps/natural-earth-admin0-southern-africa.geojson","utf8"));
  const manifest=JSON.parse(fs.readFileSync("build/fixtures/maps/cape-town/manifest.json","utf8"));
  const zaf=geo.features.find(feature=>feature.properties.ADM0_A3==="ZAF");
  assert.ok(zaf);
  const polygons=zaf.geometry.type==="Polygon"?[zaf.geometry.coordinates]:zaf.geometry.coordinates;
  const inRing=(ring,[x,y])=>{let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i],b=ring[j];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside;}return inside;};
  const inCountry=point=>polygons.some(rings=>rings.reduce((inside,ring)=>inside!==inRing(ring,point),false));
  const longitude=manifest.plan.bbox[2],latitude=-34.035;
  const distanceToSegment=(point,a,b)=>{const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy,t=length?Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/length)):0;return Math.hypot(point[0]-a[0]-t*dx,point[1]-a[1]-t*dy);};
  for(const camera of Object.values(choroplethFixtureCameras())){
    const scale=512*2**camera.zoom,centerX=(camera.center[0]+180)/360*scale,centerY=(1-Math.asinh(Math.tan(camera.center[1]*Math.PI/180))/Math.PI)/2*scale;
    const project=([lon,lat])=>[960+(lon+180)/360*scale-centerX,540+(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*scale-centerY];
    const segments=polygons.flatMap(rings=>rings.flatMap(ring=>ring.slice(1).map((point,index)=>[project(ring[index]),project(point)])));
    const [screenX,screenY]=project([longitude,latitude]);
    // The pixel judge averages a three-by-three window around each two-pixel-offset probe at quarter size.
    for(const side of [-2,2])for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
      const native=[(Math.floor(screenX/4+side)+dx)*4+2,(Math.floor(screenY/4)+dy)*4+2];
      const mercX=(centerX+native[0]-960)/scale,mercY=(centerY+native[1]-540)/scale;
      const coordinate=[mercX*360-180,Math.atan(Math.sinh(Math.PI*(1-2*mercY)))*180/Math.PI];
      const distance=Math.min(...segments.map(([a,b])=>distanceToSegment(native,a,b)));
      assert.ok(inCountry(coordinate)||distance<=4,`uncovered extract probe pixel at zoom ${camera.zoom}: ${coordinate}`);
    }
  }
  const params={extractBounds:manifest.plan.bbox};
  const runtime=mode=>mapRuntimeTimeline({selector:".m",rootId:"m",mode,duration:4,params,theme});
  assert.match(runtime("choropleth"),/id:"wd-choropleth-edge"/);
  assert.match(runtime("choropleth"),/"line-width":8/);
  assert.match(runtime("choropleth"),/buffer:512,tolerance:0/);
  for(const mode of ["locator","route"])assert.doesNotMatch(runtime(mode),/wd-choropleth-edge/);
});
test("map runtime awaits declared world/source readiness and rejects incomplete themed layers",()=>{
  const hash="a".repeat(64),params={worldGeoJsonFile:"world.json",regionsGeoJsonFile:"regions.json",__regionValueFillExpression:["match",["get","id"],"zaf","#FF9A5C","rgba(0,0,0,0)"],regions:[{id:"ZAF"}],regionIdProperty:"ADM0_A3"};
  const runtime=mapRuntimeTimeline({selector:".m",rootId:"m",mode:"choropleth",duration:4,params,theme});
  assert.match(runtime,/const __wdWorldReady=.*\.then\(world=>\{/);assert.match(runtime,/buffer:512,tolerance:0/);assert.match(runtime,/await __wdWorldReady/);assert.match(runtime,/Promise\.resolve\(__wdWorldReady\)\.then/);assert.match(runtime,/areTilesLoaded/);assert.match(runtime,/source\/layer missing after add/);assert.match(runtime,/choropleth region missing or malformed/);assert.match(runtime,/styleLayers\.find\(layer=>layer\.id==="map-roads"\|\|layer\.type==="symbol"\)/);assert.doesNotMatch(runtime,/worldGeoJsonFile\?__wdJson[\s\S]*\.catch\(error=>\{__wdRoot\.dataset\.worldBaseError/);
  assert.equal(hash.length,64);
});

test("emitted seek cannot copy before world and thematic sources settle",async()=>{
  let releaseWorld,copied=0;const worldGate=new Promise(resolve=>{releaseWorld=resolve;}),sourceRows=new Map(),layers=[];
  const style={version:8,sources:{basemap:{type:"vector"}},layers:[{id:"map-land",type:"fill"},{id:"map-water",type:"fill"},{id:"map-roads",type:"line"},{id:"map-labels",type:"symbol"}]};layers.push(...style.layers);style.layers=layers;
  class MapMock { constructor(){this.handlers={};this.sources=sourceRows;} loaded(){return true;} once(name,fn){fn();} on(name,fn){(this.handlers[name] ||= []).push(fn);} off(){} resize(){} getCanvas(){return {width:1920,height:1080,style:{}};} getStyle(){return style;} addSource(id,source){sourceRows.set(id,{...source,setData(){}});} getSource(id){return sourceRows.get(id);} addLayer(layer,before){const list=style.layers,idx=before?list.findIndex(x=>x.id===before):-1;if(idx<0)list.push(layer);else list.splice(idx,0,layer);} getLayer(id){return style.layers.find(x=>x.id===id);} project(){return{x:1,y:1};} jumpTo(){} areTilesLoaded(){return true;} triggerRepaint(){for(const f of [...(this.handlers.render||[]),...(this.handlers.idle||[])])f();} }
  const mapNode={appendChild(){}};const root={clientWidth:1920,clientHeight:1080,dataset:{},querySelector:q=>q==='[data-role="map"]'?mapNode:null,querySelectorAll:()=>[],getBoundingClientRect:()=>({left:0,top:0,width:1920,height:1080})};
  const documentMock={baseURI:"https://local.test/project/",location:{origin:"https://local.test"},fonts:{ready:Promise.resolve()},getElementById:()=>root,createElement:()=>({width:0,height:0,dataset:{},style:{},getContext:()=>({drawImage(){copied++;}})})};
  globalThis.document=documentMock;globalThis.window={setTimeout,clearTimeout,__WD_TREATMENT_VENDOR_URLS:{},maplibregl:{Map:MapMock,addProtocol(){}},pmtiles:{Protocol:class{tile(){}}},addEventListener:(name,fn)=>{globalThis.window.seek=fn;}};
  globalThis.fetch=async url=>({ok:true,json:async()=>{if(String(url).includes("world.json"))return worldGate;if(String(url).includes("regions.json"))return{type:"FeatureCollection",features:[{type:"Feature",id:"ZAF",properties:{ADM0_A3:"ZAF"},geometry:{type:"Polygon",coordinates:[[[18,-34],[19,-34],[19,-33],[18,-33],[18,-34]]]}}]};return style;}});
  const hash="a".repeat(64),params={styleFile:"style.json",pmtilesFile:"base.pmtiles",worldGeoJsonFile:"world.json",regionsGeoJsonFile:"regions.json",__regionValueFillExpression:["match",["get","ADM0_A3"],"zaf","#FF9A5C","rgba(0,0,0,0)"],regions:[{id:"ZAF"}],regionIdProperty:"ADM0_A3",wideCamera:{center:[25,-27],zoom:4.9},targetCamera:{center:[25,-27],zoom:5}};
  const runtime=mapRuntimeTimeline({selector:".m",rootId:"m",mode:"choropleth",duration:4,params,theme}),tl={fromTo(){return tl;},to(){return tl;}};new Function("tl","t0",runtime)(tl,0);
  const waits=[],event={detail:{time:0,waitUntil:p=>waits.push(p)}};globalThis.window.seek(event);await Promise.resolve();await Promise.resolve();assert.equal(copied,0);assert.equal(sourceRows.has("wd-world-base"),false);releaseWorld({type:"FeatureCollection",features:[]});for(let i=0;i<8&&!sourceRows.has("wd-choropleth");i++)await new Promise(resolve=>setTimeout(resolve,0));assert.ok(sourceRows.has("wd-world-base"));assert.ok(sourceRows.has("wd-choropleth"));const active=style.layers;assert.ok(active.some(x=>x.id==="wd-world-base-fill"));assert.ok(active.some(x=>x.id==="wd-choropleth-fill"));assert.ok(active.every(x=>x.type!=="symbol"&&x.id!=="map-roads"),"unrelated glyph and road strokes are removed");
  const edge=active.find(x=>x.id==="wd-choropleth-edge");assert.ok(edge);assert.ok(active.indexOf(edge)>active.findIndex(x=>x.id==="wd-choropleth-fill"));assert.deepEqual(edge.paint["line-color"],params.__regionValueFillExpression);assert.equal(edge.paint["line-width"],8);
  await Promise.all(waits);assert.ok(copied>0);
  delete globalThis.document;delete globalThis.window;delete globalThis.fetch;
});

test("emitted map runtime rejects bad world data, unmatched regions, missing layers, and MapLibre errors",async()=>{
  async function rejects(failure){
    let copied=0;const sources=new Map(),layers=[{id:"map-land",type:"fill"},{id:"map-water",type:"fill"},{id:"map-roads",type:"line"},{id:"map-labels",type:"symbol"}],style={version:8,sources:{basemap:{type:"vector"}},layers};
    class MapMock{constructor(){this.handlers={};}loaded(){return true;}once(_,fn){fn();}on(n,fn){(this.handlers[n] ||= []).push(fn);}off(){}resize(){}getCanvas(){return{width:1920,height:1080,style:{}};}getStyle(){return style;}addSource(id,row){sources.set(id,{...row,setData(){}});}getSource(id){return sources.get(id);}addLayer(row,before){if(row.id===failure.layer)return;const i=before?layers.findIndex(x=>x.id===before):-1;i<0?layers.push(row):layers.splice(i,0,row);}getLayer(id){return layers.find(x=>x.id===id);}areTilesLoaded(){return true;}project(){return{x:0,y:0};}jumpTo(){}triggerRepaint(){if(failure.mapError)for(const fn of this.handlers.error||[])fn({error:new Error("fixture map error")});for(const fn of [...(this.handlers.render||[]),...(this.handlers.idle||[])])fn();}}
    const root={clientWidth:1920,clientHeight:1080,dataset:{},querySelector:q=>q==='[data-role="map"]'?{}:null,querySelectorAll:()=>[],getBoundingClientRect:()=>({left:0,top:0,width:1920,height:1080})};globalThis.document={baseURI:"https://local.test/",location:{origin:"https://local.test"},fonts:{ready:Promise.resolve()},getElementById:()=>root,createElement:()=>({width:0,height:0,dataset:{},style:{},getContext:()=>({drawImage(){copied++;}})})};globalThis.window={setTimeout,clearTimeout,maplibregl:{Map:MapMock,addProtocol(){}},pmtiles:{Protocol:class{tile(){}}},addEventListener:(n,fn)=>{globalThis.window.seek=fn;}};
    globalThis.fetch=async url=>({ok:true,json:async()=>{if(String(url).includes("world.json")){if(failure.world)throw new Error("bad world");return{type:"FeatureCollection",features:[]};}if(String(url).includes("regions.json"))return{type:"FeatureCollection",features:failure.unmatched?[]:[{type:"Feature",id:"ZAF",properties:{ADM0_A3:"ZAF"},geometry:{type:"Polygon",coordinates:[[[0,0],[1,0],[1,1],[0,1],[0,0]]]}}]};return style;}});
    const params={styleFile:"style.json",pmtilesFile:"base.pmtiles",worldGeoJsonFile:"world.json",regionsGeoJsonFile:"regions.json",regions:[{id:"ZAF"}],regionIdProperty:"ADM0_A3",__regionValueFillExpression:["match",["get","ADM0_A3"],"zaf","#fff","rgba(0,0,0,0)"],wideCamera:{center:[25,-27],zoom:4.9},targetCamera:{center:[25,-27],zoom:5}},tl={fromTo(){return tl;},to(){return tl;}};new Function("tl","t0",mapRuntimeTimeline({selector:".m",rootId:"m",mode:"choropleth",duration:4,params,theme}))(tl,0);const waits=[],event={detail:{time:0,waitUntil:p=>waits.push(p)}};globalThis.window.seek(event);await assert.rejects(Promise.all(waits));assert.equal(copied,0);delete globalThis.document;delete globalThis.window;delete globalThis.fetch;
  }
  await rejects({world:true});await rejects({unmatched:true});await rejects({layer:"wd-choropleth-fill"});await rejects({mapError:true});
});
