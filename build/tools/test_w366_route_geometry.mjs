import test from "node:test";
import assert from "node:assert/strict";
import { layoutRouteLabels } from "../treatments/map-common.mjs";
import { render } from "../treatments/map-route.mjs";

const line=[[743.6483655222588,602.9458290309634],[927.6715948481618,554.9800645678683],[1176.3516344777413,477.1315944238945]];
const labels=[{index:0,anchorIndex:0,width:346.390625,height:79.828125,kind:"start"},{index:1,anchorIndex:1,width:263.671875,height:79.828125,kind:"waypoint"},{index:2,anchorIndex:2,width:287.75,height:79.828125,kind:"end"}];
const reservations=[{left:100,top:30,right:1820,bottom:130},{left:650,top:1020,right:1270,bottom:1070}];
function pointSeg(p,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],d=dx*dx+dy*dy,t=d?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/d)):0;return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);}
function rectDist(a,b){return Math.hypot(Math.max(a.left-b.right,0,b.left-a.right),Math.max(a.top-b.bottom,0,b.top-a.bottom));}
function segmentRect(a,b,r){const corners=[[r.left,r.top],[r.right,r.top],[r.right,r.bottom],[r.left,r.bottom]];const inside=p=>p[0]>=r.left&&p[0]<=r.right&&p[1]>=r.top&&p[1]<=r.bottom; if(inside(a)||inside(b))return 0;for(let i=0;i<4;i++){const c=corners[i],d=corners[(i+1)%4],den=(b[0]-a[0])*(d[1]-c[1])-(b[1]-a[1])*(d[0]-c[0]);if(!den)continue;const t=((c[0]-a[0])*(d[1]-c[1])-(c[1]-a[1])*(d[0]-c[0]))/den,u=((c[0]-a[0])*(b[1]-a[1])-(c[1]-a[1])*(b[0]-a[0]))/den;if(t>=0&&t<=1&&u>=0&&u<=1)return 0;}return Math.min(pointSeg([r.left,r.top],a,b),pointSeg([r.right,r.top],a,b),pointSeg([r.right,r.bottom],a,b),pointSeg([r.left,r.bottom],a,b),rectDist({left:a[0],right:a[0],top:a[1],bottom:a[1]},r),rectDist({left:b[0],right:b[0],top:b[1],bottom:b[1]},r));}
function fullDistance(poly,r){return Math.min(...poly.slice(1).map((p,i)=>segmentRect(poly[i],p,r)));}
test("route labels use deterministic normal geometry with full-route clearance and bound vertices",()=>{
  const result=layoutRouteLabels({line,labels,width:1920,height:1080,reservedRects:reservations});
  assert.equal(result.length,3);
  for(let i=0;i<result.length;i++){const item=result[i],label=labels[i];assert.ok(item.rect.left>=24&&item.rect.top>=24&&item.rect.right<=1896&&item.rect.bottom<=1056);assert.ok(fullDistance(line,item.rect)-13>=64-1e-6);for(const r of [...reservations,...result.filter(x=>x!==item).map(x=>x.rect)])assert.ok(item.rect.right+8<=r.left||r.right+8<=item.rect.left||item.rect.bottom+8<=r.top||r.bottom+8<=item.rect.top);const c=[(item.rect.left+item.rect.right)/2,(item.rect.top+item.rect.bottom)/2],d=[c[0]-item.anchor[0],c[1]-item.anchor[1]];assert.ok(Math.abs(d[0]*item.normal[1]-d[1]*item.normal[0])<1e-6);assert.ok(Math.abs((item.leaderEnd[0]-item.anchor[0])*item.normal[1]-(item.leaderEnd[1]-item.anchor[1])*item.normal[0])<1e-6);assert.ok(item.rect.left-1e-5<=item.leaderEnd[0]&&item.leaderEnd[0]<=item.rect.right+1e-5&&item.rect.top-1e-5<=item.leaderEnd[1]&&item.leaderEnd[1]<=item.rect.bottom+1e-5);assert.equal(item.index,label.index);}
  assert.deepEqual(layoutRouteLabels({line,labels,width:1920,height:1080,reservedRects:reservations}),result);
  for(const other of [[[0,0],[100,300],[300,100]],[[100,100],[500,100],[500,500]]]){const size=other.length;assert.equal(layoutRouteLabels({line:other,labels:[{index:0,anchorIndex:Math.floor((size-1)/2),width:80,height:32,kind:"waypoint"}],width:1000,height:800})[0].index,0);}const reversal=layoutRouteLabels({line:[[200,200],[500,500],[200,200]],labels:[{index:0,anchorIndex:1,width:80,height:32,kind:"waypoint"}],width:1000,height:800})[0];assert.ok(Math.abs(reversal.normal[0]-Math.SQRT1_2)<1e-9&&Math.abs(reversal.normal[1]+Math.SQRT1_2)<1e-9);
  assert.throws(()=>layoutRouteLabels({line:[[0,0],[10,0]],labels:[{index:0,anchorIndex:0,width:500,height:100,kind:"start"}],width:100,height:100}),/MAP_ROUTE_LABEL_LAYOUT_UNSAFE/);
  assert.throws(()=>layoutRouteLabels({line:[[0,0],[10,0]],labels:[{index:0,anchorIndex:8,width:20,height:20}],width:100,height:100}),/MAP_ROUTE_LABEL_LAYOUT_UNSAFE/);
});
test("route output binds every waypoint to its original vertex and serializes the exported helper",()=>{
  const hash="a".repeat(64),params={pmtilesFile:"a.pmtiles",pmtilesSha256:hash,styleFile:"s.json",styleSha256:hash,spriteJsonFile:"sp.json",spriteJsonSha256:hash,spritePngFile:"sp.png",spritePngSha256:hash,glyphFontFile:"g.pbf",glyphFontSha256:hash,attribution:"Source",coordinateCrs:"OGC:CRS84",geodataBinding:{bundleFile:"m.json",sha256:hash},fallbackBehavior:"BLOCK",zoomBounds:{minZoom:0,maxZoom:16},coordinates:[[1,1],[2,2],[3,3]],startLabel:"Start",endLabel:"End",zoom:4,waypoints:[{index:1,label:"City Bowl"}]};
  const out=render({params,beat:{id:"route",durationSec:4},canvas:{width:1920,height:1080}});
  assert.match(out.html,/data-route-vertex-index="0"/);assert.match(out.html,/data-route-vertex-index="1"/);assert.match(out.html,/data-route-vertex-index="2"/);assert.ok(out.timeline.includes(layoutRouteLabels.toString()));assert.match(out.timeline,/routeScreenLine/);assert.doesNotMatch(out.timeline,/scale:\.85/);
});
