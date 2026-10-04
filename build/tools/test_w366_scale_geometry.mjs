import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { computeScaleLayout, projectStageBoundsToRoot, render } from "../treatments/object-3d.mjs";

test("scale layout uses root-local projected extents and keeps painted content safe",()=>{
  const width=1920,height=1080,geometry=new THREE.BoxGeometry(1,2,1),mesh=new THREE.Mesh(geometry),camera=new THREE.PerspectiveCamera(38,width/height,.1,100);camera.position.set(0,1.4,6);camera.lookAt(0,0,0);
  for(const scale of [.25,1,1.5])for(const progress of [0,.1,.5,.9,1]){
    mesh.rotation.y=progress*Math.PI*2;mesh.updateMatrixWorld(true);camera.updateMatrixWorld(true);const box=new THREE.Box3().setFromObject(mesh),points=[];
    for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){const p=new THREE.Vector3(x,y,z).project(camera);points.push({x:(p.x*.5+.5)*width,y:(-p.y*.5+.5)*height});}
    const rootRect={left:133*scale,top:87*scale,width:width*scale,height:height*scale},stageRect={left:rootRect.left,top:rootRect.top,width:rootRect.width,height:rootRect.height};
    const projected=projectStageBoundsToRoot({projectedBounds:{left:Math.min(...points.map(p=>p.x)),right:Math.max(...points.map(p=>p.x)),top:Math.min(...points.map(p=>p.y)),bottom:Math.max(...points.map(p=>p.y))},canvasWidth:width,canvasHeight:height,stageRect,rootRect,rootWidth:width,rootHeight:height});
    const layout=computeScaleLayout({projectedBounds:projected,width,height,widgetWidth:420,labelHeight:76,objectHeightMeters:2,referenceHeightMeters:1.8});assert.ok(layout);assert.equal(layout.baselineY,projected.bottom);assert.ok(Math.abs(layout.objectBarHeight/layout.referenceBarHeight-2/1.8)<1e-9);
    const safe={left:width*.05,top:height*.05,right:width*.95,bottom:height*.95},barsTop=layout.top+layout.barsTop;
    const parts=[{left:layout.x,top:layout.top,right:layout.x+layout.width,bottom:layout.top+76},{left:layout.x+6,top:layout.baselineY-layout.referenceBarHeight,right:layout.x+38,bottom:layout.baselineY},{left:layout.x+50,top:layout.baselineY-layout.objectBarHeight,right:layout.x+82,bottom:layout.baselineY}];
    const painted={left:Math.min(...parts.map(p=>p.left))-2,top:Math.min(...parts.map(p=>p.top))-2,right:Math.max(...parts.map(p=>p.right))+2,bottom:Math.max(...parts.map(p=>p.bottom))+2};assert.ok(painted.left>=safe.left-2&&painted.top>=safe.top-2&&painted.right<=safe.right+2&&painted.bottom<=safe.bottom+2);
    assert.ok(layout.x>=projected.right+48.02*width/1920+2-1e-6||layout.x+layout.width<=projected.left-(48.02*width/1920+2)+1e-6);assert.ok(barsTop>=layout.top+76+layout.labelGap-1e-6);
  }
  assert.throws(()=>projectStageBoundsToRoot({projectedBounds:{left:0,right:10,top:0,bottom:10},canvasWidth:0,canvasHeight:100,stageRect:{left:0,top:0,width:10,height:10},rootRect:{left:0,top:0,width:10,height:10},rootWidth:10,rootHeight:10}),/MODEL3D_SCALE_LAYOUT_UNSAFE/);
  assert.equal(computeScaleLayout({projectedBounds:{left:200,right:100,top:0,bottom:400},width,height,widgetWidth:400,labelHeight:72,objectHeightMeters:2,referenceHeightMeters:1.8}),null);
  assert.equal(computeScaleLayout({projectedBounds:{left:10,right:1890,top:10,bottom:1040},width,height,widgetWidth:900,labelHeight:240,objectHeightMeters:2,referenceHeightMeters:3}),null);
  const long=computeScaleLayout({projectedBounds:{left:1600,right:1650,top:200,bottom:700},width,height,widgetWidth:1400,labelHeight:90,objectHeightMeters:2,referenceHeightMeters:4});assert.ok(long);assert.ok(long.width>=1400);
  const reference=computeScaleLayout({projectedBounds:{left:400,right:700,top:200,bottom:700},width,height,widgetWidth:200,labelHeight:70,objectHeightMeters:2,referenceHeightMeters:5});assert.ok(reference&&reference.referenceBarHeight>reference.objectBarHeight);
});

test("scale runtime wires conversion and explicit visible bar geometry",()=>{
  const out=render({params:{variant:"scale",proceduralFallback:true,reconstruction:true,reconstructionLabel:"Illustrative reconstruction",modelDimensions:{heightMeters:2},referenceHeightMeters:1.8,referenceLabel:"A very long reference object label",title:"Scale"},beat:{id:"scale-fixture",durationSec:4},canvas:{width:1920,height:1080}});
  assert.match(out.html,/projectStageBoundsToRoot/);assert.match(out.html,/indicator\.hidden = false/);assert.match(out.css,/object3d-scale-bars\{position:absolute;left:0;right:0;top:0;bottom:0;height:auto;/);assert.match(out.html,/MODEL3D_SCALE_LAYOUT_UNSAFE/);assert.match(out.html,/bars\.style\.top = layout\.barsTop/);assert.doesNotMatch(out.html,/indicator\.hidden = true/);
});
