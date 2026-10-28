import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {writeCatalogMountProject} from "./lib/catalog_mount_harness.mjs";
import {evaluateHyperFramesCheck} from "./lib/catalog_item_qualification.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const root=process.cwd();
const fixtureDir=path.join(path.dirname(fileURLToPath(import.meta.url)),"fixtures","w798");
const tempRoot=path.join(root,"build/runtime/test-temp/w798");
process.env.TQP_TEST_TEMP_ROOT=tempRoot;
const temp=makeTestTempDir("fixture-scaffold-");

function write(relative,contents){
  const file=path.join(temp,relative);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,contents);
  return file;
}

function project({name,id,type,width,height,duration=4,sourcePath,sourceHtml}){
  const projectRoot=path.join(temp,name);
  write(path.join(name,sourcePath),sourceHtml);
  const item={id,type,version:"fixture-v1",itemHash:"a".repeat(64),durationSec:duration,dimensions:{width,height},flags:{}};
  const registryItem={type:`hyperframes:${type}`,duration,dimensions:{width,height},variables:[]};
  const mounted=writeCatalogMountProject({root,projectRoot,item,registryItem,slots:{},brandTokens:{background:"#fcfcfd",foreground:"#18181b"},installedFiles:[{path:sourcePath}]});
  return{projectRoot,mounted,index:fs.readFileSync(path.join(projectRoot,"index.html"),"utf8"),config:JSON.parse(fs.readFileSync(path.join(projectRoot,"hyperframes.json"),"utf8")),evidence:JSON.parse(fs.readFileSync(path.join(projectRoot,"catalog-mount.json"),"utf8"))};
}

function rootDivChildren(html){
  const rootTag=/<div\b(?=[^>]*\bid="root")[^>]*>/i.exec(html)?.[0];
  assert(rootTag,"fixture scaffold has its #root element");
  const offset=html.indexOf(rootTag)+rootTag.length,tail=html.slice(offset),direct=[];
  let depth=0;
  for(const match of tail.matchAll(/<\/?div\b[^>]*>/gi)){
    if(/^<\//.test(match[0])){if(depth===0)break;depth--;continue;}
    if(depth===0)direct.push(match[0]);
    depth++;
  }
  return direct;
}

function assertRootChildrenAreTimedClips(html){
  const direct=rootDivChildren(html);
  assert(direct.length>0,"fixture root contains a mounted item clip");
  for(const child of direct){
    assert.match(child, /\bclass="[^"]*\bclip\b/);
    assert.match(child, /\bdata-start="[^"]+"/);
    assert.match(child, /\bdata-duration="[^"]+"/);
    assert.match(child, /\bdata-track-index="[^"]+"/);
  }
}

try{
  const dimensions={landscape:[1920,1080],portrait:[1080,1920],square:[1080,1080]};
  for(const [preset,[width,height]] of Object.entries(dimensions)){
    const scaffold=fs.readFileSync(path.join(fixtureDir,`${preset}.html`),"utf8");
    assert.match(scaffold,new RegExp(`<html[^>]*data-resolution="${preset}"`),`${preset} capture comes from the matching init preset`);
    assert.match(scaffold,new RegExp(`name="viewport" content="width=${width}, height=${height}"`));
    assert.match(scaffold,new RegExp(`width: ${width}px;`));
    assert.match(scaffold,new RegExp(`height: ${height}px;`));
    assert.match(scaffold,/data-composition-id="main"[\s\S]*?data-start="0"[\s\S]*?data-duration="10"[\s\S]*?data-width=/);
  }

  const componentId="w798-component";
  const component=project({name:"component",id:componentId,type:"component",width:1280,height:720,sourcePath:`compositions/components/${componentId}.html`,sourceHtml:`<!doctype html><html><head><style>#root{color:#222}</style></head><body><!-- Timeline integration:\n * tl.to("#root",{opacity:1,duration:endTime-startTime});\n --><section id="root" data-composition-id="${componentId}"><h1 class="authored-title">Pasted</h1></section><script>window.__fixtureComponentScript=true;</script></body></html>`});
  assert.deepEqual([component.config.width,component.config.height],[1280,720]);
  assert.match(component.index,/name="viewport" content="width=1280, height=720"/);
  assert.match(component.index,/width: 1280px;/);assert.match(component.index,/height: 720px;/);
  assert.doesNotMatch(component.index,/catalog-ground/);
  assertRootChildrenAreTimedClips(component.index);
  assert.match(component.index,/<div\b(?=[^>]*\bid="root")[^>]*>\s*<div id="w798-component-[a-f0-9]{12}" class="clip generic-catalog-component"[^>]*data-start="0\.0000" data-duration="4\.0000" data-track-index="1"/s);
  assert.doesNotMatch(component.index,/class="authored-title"|Timeline integration:|tl\.to\(/,"the root chapter contains only the timed component scene host");
  assert.equal(rootDivChildren(component.index).length,1,"the root contains one timed scene host and no nested component clip");
  assert.match(component.index,/data-composition-src="compositions\/w798-component-[a-f0-9]{12}\.html"/);
  const scene=fs.readFileSync(path.join(component.projectRoot,component.evidence.scenePath),"utf8");
  assert.match(scene,/^<template>/,"pasted component is wrapped in a scene sub-composition template");
  assert.match(scene,/<section\b[^>]*id="root"[^>]*data-composition-id="w798-component-[a-f0-9]{12}"[^>]*style="[^"]*width:1280px;[^"]*height:720px;/);
  assert.match(scene,/class="authored-title"/);
  assert.match(scene,/window\.__fixtureComponentScript=true;/,"pasted component scripts stay in the scene composition");
  assert.doesNotMatch(scene,/Timeline integration:/i,"the wiring comment is consumed when applied to the scene timeline");
  assert.match(scene,/const sceneId="w798-component-[a-f0-9]{12}";const tl=window\.__timelines\[sceneId\]\|\|gsap\.timeline\(\{paused:true\}\)/);
  assert.match(scene,/tl\.to\("#root"/,"component timeline integration runs on its scene composition timeline");
  assert.match(scene,/window\.__timelines\[sceneId\]=tl;/,"the paused timeline is registered under the scene composition id");

  const docsSnippet=fs.readFileSync(path.join(fixtureDir,"docs_route","carousel-circle-5","snippet.html"),"utf8").trim();
  const docsHost=/<div\b[^>]*><\/div>/.exec(docsSnippet)?.[0];
  assert(docsHost,"captured docs-route snippet is one empty block host");
  const docsAttrs=Object.fromEntries([...docsHost.matchAll(/\s([\w-]+)="([^"]*)"/g)].map(([,key,value])=>[key,value]));
  const block=project({name:"docs-block",id:"carousel-circle-5",type:"block",width:1920,height:1080,duration:6,sourcePath:"compositions/carousel-circle-5.html",sourceHtml:`<!doctype html><html><body><template><div data-composition-id="carousel-circle-5" data-width="1920" data-height="1080"><span>Block content</span></div></template></body></html>`});
  assert.deepEqual([block.config.width,block.config.height],[1920,1080]);
  assert.match(block.index,/name="viewport" content="width=1920, height=1080"/);
  assert.match(block.index,/width: 1920px;/);assert.match(block.index,/height: 1080px;/);
  assert.doesNotMatch(block.index,/catalog-ground/);
  const blockChildren=rootDivChildren(block.index);
  const blockHost=blockChildren[0];
  assert.equal(blockChildren.length,1,"the root holds exactly one block host");
  assert(blockHost,"root contains only the docs-route block host");
  assert.deepEqual(Object.fromEntries([...blockHost.matchAll(/\s([\w-]+)="([^"]*)"/g)].map(([,key,value])=>[key,value])),docsAttrs,"fixture block host attributes match the captured add --json snippet");
  assert.equal(`${blockHost}</div>`,docsHost);
  assert.equal(fs.readFileSync(path.join(block.projectRoot,"compositions/carousel-circle-5.html"),"utf8").startsWith("<!doctype html>"),true,"block composition stays in its own source file");

  const itemCheck=evaluateHyperFramesCheck({exitCode:1,payload:{ok:false,browserSkipped:false,contrast:{errorCount:1,findings:[{code:"contrast_floor",severity:"error",message:"contrast floor",sourceFile:`compositions/${componentId}.html`}]}}});
  assert.equal(itemCheck.failures[0].cause,"item-check");assert.equal(itemCheck.failures[0].checkCause,"layout");assert.equal(itemCheck.failures[0].origin,"item");
  const fixtureCheck=evaluateHyperFramesCheck({exitCode:1,payload:{ok:false,browserSkipped:false,layout:{errorCount:1,findings:[{code:"viewport_size",severity:"error",message:"viewport dimensions differ",sourceFile:"index.html"}]}}});
  assert.equal(fixtureCheck.failures[0].cause,"fixture-check");assert.equal(fixtureCheck.failures[0].checkCause,"layout");assert.equal(fixtureCheck.failures[0].origin,"harness");

  console.log("test_w798_fixture_scaffold: PASS (pinned init captures, scene-host components, docs-route block host parity, typed check ownership)");
}finally{
  removeTempDirSafe(temp,{allowedRoot:tempRoot});
}
