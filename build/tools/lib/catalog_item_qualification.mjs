import crypto from "node:crypto";
import {parse as parseJavaScript} from "acorn";
import fs from "node:fs";
import {createRequire} from "node:module";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {verifyGenericCatalogFixture,renderGenericCatalogFixture,validateCatalogSlots,genericFixtureCacheKey} from "./hyperframes_catalog.mjs";
import {renderHyperFramesGpu} from "./hyperframes_render_wrapper.mjs";
import {hyperframesBrowserLaunchArgs,oneShotCheckEnv,resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";
import {catalogIsolationCsp} from "./generic_catalog_emission.mjs";
import {catalogQualifierImplementationHash} from "./catalog_qualification_identity.mjs";
import {catalogMechanicalCriteria, itemGround, itemShape, registryFixtureVariableValues} from "./catalog_mount_harness.mjs";
import {reviewCatalogVisual} from "./catalog_visual_review.mjs";
import {HYPERFRAMES_VERSION} from "./hyperframes_version.mjs";

export const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
// UPSTREAM-DOCS: https://hyperframes.heygen.com/concepts/variables and https://hyperframes.heygen.com/packages/cli — preserve variable roles and require the complete check --json browser gate.
const unique = values => [...new Set(values.filter(Boolean))];
const htmlEscape = value => String(value).replace(/[&<>\"]/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'\"':"&quot;"}[char]));
const normalizeRelative = value => String(value || "").replaceAll("\\", "/");
function stringValues(value) {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringValues);
  if (value && typeof value === "object") return Object.values(value).flatMap(stringValues);
  return [];
}
function numberValues(value) {
  if (typeof value === "number" && Number.isFinite(value)) return [String(value)];
  if (Array.isArray(value)) return value.flatMap(numberValues);
  if (value && typeof value === "object") return Object.values(value).flatMap(numberValues);
  return [];
}

function htmlFiles(files) {
  return files.filter(row => /\.html?$/i.test(row.path)).map(row => ({...row, text: row.text ?? row.bytes?.toString("utf8") ?? ""}));
}

function readVisibleTextLiterals(html) {
  const protectedBlocks = [];
  const protectedHtml = String(html).replace(/<!--[\s\S]*?-->|<(script|style|title|textarea|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, block => {
    const marker = `\u0000CATALOG_PROTECTED_${protectedBlocks.length}\u0000`;
    protectedBlocks.push(block);
    return marker;
  });
  const rows = [];
  for (const match of protectedHtml.matchAll(/>([^<>]+)</g)) {
    const value = match[1];
    if (!value.trim()) continue;
    rows.push({value, numeric: /^[\s\d.,%+\-–—:()]+$/.test(value)});
  }
  return {rows, protectedBlocks};
}

function scriptDataDetails(files) {
  const details = [];
  for (const file of files) {
    const source = file.text || "";
    let scriptIndex = 0;
    for (const match of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      const attrs = match[1] || "";
      const code = match[2] || "";
      if (/\bsrc\s*=/.test(attrs) || !code.trim()) continue;
      scriptIndex++;
      const suffix=sha256(normalizeRelative(file.path)).slice(0,8);
      const arrays = [...code.matchAll(/(?:=|\()\s*(\[(?:[^\[\]]|\[[^\[\]]*\])*\]|\{(?:[^{}]|\{[^{}]*\})*\})/g)];
      if (arrays.length) details.push({type:"data", key:`data-${suffix}-${scriptIndex}`, sourcePath:normalizeRelative(file.path), shape:"inline-array-or-object", count:arrays.length});
      const numbers = [...code.matchAll(/(?<![\w$])(?:\d+\.\d+|\d+)(?![\w$])/g)];
      if (numbers.length) details.push({type:"data", key:`numbers-${suffix}-${scriptIndex}`, sourcePath:normalizeRelative(file.path), shape:"inline-numeric-literals", count:numbers.length});
      if (/\b(?:fetch\s*\(|XMLHttpRequest|WebSocket\s*\()/i.test(code)) details.push({type:"network", key:`network-${scriptIndex}`, sourcePath:normalizeRelative(file.path), shape:"inline-network-api"});
    }
  }
  return details;
}

function walkJavaScript(node,parent,visit){
  if(!node||typeof node!=="object"||typeof node.type!=="string")return;
  visit(node,parent);
  for(const [key,value] of Object.entries(node)){
    if(key==="start"||key==="end"||key==="loc")continue;
    if(Array.isArray(value))for(const child of value)walkJavaScript(child,node,visit);
    else if(value&&typeof value==="object"&&typeof value.type==="string")walkJavaScript(value,node,visit);
  }
}

function replaceInlineDataValues(html,{sourcePath,dataDetails,fixtureData}={}){
  let scriptIndex=0,valuesReplaced=0;const failures=[];
  const output=String(html).replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi,(whole,attrs,originalCode)=>{
    if(/\bsrc\s*=/.test(attrs)||!originalCode.trim())return whole;
    scriptIndex++;
    const details=(dataDetails||[]).filter(row=>row.sourcePath===sourcePath&&String(row.key).endsWith(`-${scriptIndex}`));
    if(!details.length)return whole;
    if(/\btype\s*=\s*["']application\/(?:ld\+)?json["']/i.test(attrs)){
      try{
        const parsed=JSON.parse(originalCode);
        const bindJson=value=>{
          if(typeof value==="string"){valuesReplaced++;return fixtureData?.rows?.[0]?.label||"FIXTURE-data-row";}
          if(typeof value==="number"){valuesReplaced++;return fixtureData?.rows?.[0]?.value??1;}
          if(Array.isArray(value))return value.map(bindJson);
          if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).map(([key,entry])=>[key,bindJson(entry)]));
          return value;
        };
        return whole.replace(originalCode,JSON.stringify(bindJson(parsed)));
      }catch(error){failures.push({scriptIndex,reason:"inline-json-data-binding-failed",detail:String(error.message).slice(0,240)});return whole;}
    }
    let ast;
    try{ast=parseJavaScript(originalCode,{ecmaVersion:"latest",sourceType:/\btype\s*=\s*["']module["']/i.test(attrs)?"module":"script"});}
    catch(error){failures.push({scriptIndex,reason:"inline-script-parse-failed",detail:String(error.message).slice(0,240)});return whole;}
    const candidates=[];
    walkJavaScript(ast,null,(node,parent)=>{
      if(!["ArrayExpression","ObjectExpression"].includes(node.type)||!parent)return;
      const assigned=parent.type==="VariableDeclarator"&&parent.init===node||parent.type==="AssignmentExpression"&&parent.right===node;
      const argument=parent.type==="CallExpression"&&parent.arguments?.includes(node)||parent.type==="NewExpression"&&parent.arguments?.includes(node);
      if(assigned||argument)candidates.push(node);
    });
    candidates.sort((a,b)=>a.start-b.start||b.end-a.end);
    const roots=[];
    for(const candidate of candidates)if(!roots.some(row=>row.start<=candidate.start&&row.end>=candidate.end))roots.push(candidate);
    const replacements=[];const replace=(node,value)=>replacements.push({start:node.start,end:node.end,value});
    const arrayOrObject=details.some(row=>row.shape==="inline-array-or-object");
    const numericLiterals=details.some(row=>row.shape==="inline-numeric-literals");
    if(arrayOrObject){
      if(!roots.length)failures.push({scriptIndex,reason:"inline-data-expression-not-found"});
      for(const root of roots)walkJavaScript(root,null,(node,parent)=>{
        if(node.type!=="Literal"||parent?.type==="Property"&&parent.key===node&&!parent.computed)return;
        if(typeof node.value==="string")replace(node,JSON.stringify(fixtureData?.rows?.[0]?.label||"FIXTURE-data-row"));
        else if(typeof node.value==="number")replace(node,String(fixtureData?.rows?.[0]?.value??1));
      });
    }
    if(numericLiterals){
      let found=0;
      walkJavaScript(ast,null,(node,parent)=>{
        if(node.type==="Literal"&&typeof node.value==="number"&&!(parent?.type==="Property"&&parent.key===node&&!parent.computed)){replace(node,String(fixtureData?.rows?.[0]?.value??1));found++;}
      });
      if(!found)failures.push({scriptIndex,reason:"inline-numeric-literal-not-found"});
    }
    const unique=new Map(replacements.map(row=>[`${row.start}:${row.end}`,row]));
    const ordered=[...unique.values()].sort((a,b)=>b.start-a.start);
    let code=originalCode;
    for(const row of ordered){code=code.slice(0,row.start)+row.value+code.slice(row.end);valuesReplaced++;}
    return whole.replace(originalCode,code);
  });
  if((dataDetails||[]).some(row=>row.sourcePath===sourcePath)&&scriptIndex===0)failures.push({reason:"inline-data-script-not-found"});
  return{html:output,valuesReplaced,failures};
}

export function deriveCatalogItemFields({row, registryItem, files = [], factualSafetyNotes = []} = {}) {
  const sourceFiles = htmlFiles(files);
  const textFiles = files.filter(file => /\.(?:html?|css|js|mjs)$/i.test(file.path));
  const fullText = textFiles.map(file => file.text ?? file.bytes?.toString("utf8") ?? "").join("\n");
  const decorativeOnly = factualSafetyNotes.some(note => /decorative treatment only/i.test(note));
  let visibleIndex=0;
  const visible=sourceFiles.flatMap(file=>readVisibleTextLiterals(file.text).rows.map(slot=>({
    type:"text",key:`text-${String(++visibleIndex).padStart(4,"0")}`,sourcePath:normalizeRelative(file.path),valueType:slot.numeric?"number":"string",source:"visible-dom-text",
  })));
  const declared = Array.isArray(registryItem?.variables) ? registryItem.variables : [];
  const variables = declared.filter(value => value && typeof value.id === "string").map(value => JSON.parse(JSON.stringify(value)));
  const variableSlots = variables.filter(value => value.role === "content").map(value => ({
    type:value.type === "image" ? "image" : value.type === "video" ? "video" : value.type === "audio" ? "audio" : value.type === "data" ? "data" : "text",
    key:`variable-${value.id}`, sourcePath:"registry-item.json", source:"declared-variable", valueType:value.type || "string", role:value.role, defaultHash:sha256(String(value.default ?? "")),
  }));
  const mediaSlots = [];
  for (const file of sourceFiles) {
    const re = /<(img|video|audio|source)\b([^>]*?)\b(src|poster)\s*=\s*(["'])(.*?)\4[^>]*>/gi;
    for (const match of file.text.matchAll(re)) {
      const tag = match[1].toLowerCase();
      mediaSlots.push({type:tag === "img" || match[3].toLowerCase() === "poster" ? "image" : tag, key:`${tag}-${String(mediaSlots.length + 1).padStart(3,"0")}`, sourcePath:normalizeRelative(file.path), source:"media-src", urlHash:sha256(match[5])});
    }
    for (const match of file.text.matchAll(/data-hf-slot\s*=\s*(["'])(text|image|video|data|timing):([A-Za-z0-9_.-]+)\1/gi)) {
      mediaSlots.push({type:match[2].toLowerCase(), key:match[3], sourcePath:normalizeRelative(file.path), source:"declared-generic-slot"});
    }
    for (const match of file.text.matchAll(/\{\{\s*(text|image|video|data|timing)\.([A-Za-z0-9_.-]+)\s*\}\}/gi)) {
      mediaSlots.push({type:match[1].toLowerCase(), key:match[2], sourcePath:normalizeRelative(file.path), source:"template-slot"});
    }
  }
  const tags = Array.isArray(registryItem?.tags) ? registryItem.tags : Array.isArray(row?.tags) ? row.tags : [];
  // Inline arrays and numeric constants are shipped implementation unless the registry
  // declares a generic data slot. Guessing they are input rewrites transcripts, chart data
  // and layout tables, and creates slots that the item never offered.
  const scriptDetails = [];
  const slots = [...variableSlots, ...mediaSlots, ...scriptDetails].filter(slot => slot.type !== "network" && !(decorativeOnly && slot.type === "data"));
  const slotTypes = unique(slots.map(slot => slot.type));
  const flags = {
    usesRandomUnseeded:/\bMath\s*\.\s*random\s*\(/.test(fullText),
    usesDateNow:/\bDate\s*\.\s*now\s*\(|\bnew\s+Date\s*\(\s*\)|\bperformance\s*\.\s*now\s*\(/.test(fullText),
    network:/\b(?:fetch\s*\(|XMLHttpRequest|WebSocket\s*\()|(?:https?|wss?|ftp):\/\/|(?:src|href)\s*=\s*["']?\/\/|url\(\s*["']?\/\//i.test(fullText),
    externalFonts:/(?:@import\s+(?:url\()?\s*["']?https?:|@font-face[\s\S]{0,600}?url\(\s*["']?https?:|fonts\.googleapis\.com|fonts\.gstatic\.com)/i.test(fullText),
    webgpu:/\bnavigator\s*\.\s*gpu\b|\bwebgpu\b/i.test(fullText),
    webgl:/\bWebGL(?:2)?RenderingContext\b|\bexperimental-webgl\b|\bwebgl2?\b/i.test(fullText),
  };
  const dimensions = registryItem?.dimensions || row?.dimensions || null;
  const durationSec = Number(registryItem?.duration ?? row?.duration ?? 0) || null;
  const familyTags = unique(tags.map(value => String(value).trim().toLowerCase()).filter(Boolean)).sort();
  const contentBearing = visible.length > 0 || slots.some(slot => slot.type === "text" || slot.type === "image" || slot.type === "video" || slot.valueType === "number");
  const fileHashes = files.map(file => ({path:normalizeRelative(file.path), sha256:file.sha256 || sha256(file.bytes || file.text || "")})).sort((a,b)=>a.path.localeCompare(b.path));
  return {kind:String(row?.type || registryItem?.type || "").toLowerCase().replace(/^hyperframes:/,""),dimensions,durationSec,families:familyTags,variables,variableControls:variables.filter(value=>value.role!=="content"),slots,slotTypes,contentBearing,decorativeOnly,flags,fileHashes};
}

function slotTypeForTag(tag, attr) {
  if (tag === "img" || attr === "poster") return "image";
  if (tag === "video" || tag === "source") return "video";
  if (tag === "audio") return "video";
  return null;
}

export function prepareCatalogFixtureSources({root, item, registryItem, installedFiles, sourceDirectory, syntheticAssets = {image:"fixture-assets/placeholder.svg", video:"fixture-assets/placeholder.mp4"}} = {}) {
  fs.mkdirSync(sourceDirectory,{recursive:true});
  const copied = [];
  const cachePrefix = `build/runtime/catalog-cache/${item.id}@${item.itemHash}/`;
  for (const file of installedFiles) {
    const relative = normalizeRelative(file.path || file);
    const source = path.resolve(root,relative);
    let localRelative = relative.startsWith(cachePrefix) ? relative.slice(cachePrefix.length) : null;
    if (!localRelative) {
      const declaration = (registryItem?.files || []).find(row => {
        const target = normalizeRelative(row.target || row.path || "");
        return target && relative.endsWith(`/${target}`) || target === relative;
      });
      localRelative = declaration ? normalizeRelative(declaration.target || declaration.path) : path.posix.basename(relative);
    }
    if (!localRelative || path.posix.isAbsolute(localRelative) || localRelative.split("/").some(part => !part || part === "." || part === "..")) throw new Error(`catalog-fixture-source-unsafe: ${relative}`);
    const target = path.resolve(sourceDirectory,...localRelative.split("/"));
    if (!source.startsWith(`${path.resolve(root)}${path.sep}`) || !fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error(`catalog-fixture-source-missing: ${relative}`);
    if (!target.startsWith(`${path.resolve(sourceDirectory)}${path.sep}`)) throw new Error(`catalog-fixture-source-unsafe: ${relative}`);
    fs.mkdirSync(path.dirname(target),{recursive:true}); fs.copyFileSync(source,target); copied.push({path:localRelative,sourcePath:path.relative(root,target).replaceAll("\\","/"),catalogSourcePath:relative});
  }
  const html = copied.find(row => /\.html?$/i.test(row.sourcePath));
  if (!html) throw new Error("catalog-fixture-source-missing: registry item has no HTML file");
  const htmlFile = path.resolve(sourceDirectory,...html.path.split("/"));
  let sourceHtml = fs.readFileSync(htmlFile,"utf8");
  const decorativeOnly = item.decorativeOnly === true || (item.factualSafetyNotes || []).some(note => /decorative treatment only/i.test(note));
  if (decorativeOnly) sourceHtml = sourceHtml
    .replace(/<([A-Za-z][\w:-]*)\b([^>]*\bdata-hf-slot\s*=\s*(["'])data:[A-Za-z0-9_.-]+\3[^>]*)>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<[^>]*\bdata-hf-slot\s*=\s*(["'])data:[A-Za-z0-9_.-]+\1[^>]*\/?>/gi, "")
    .replace(/\{\{\s*data\.[A-Za-z0-9_.-]+\s*\}\}/gi, "");
  const slots = {text:{},image:{},video:{},data:{},timing:{startSec:0,durationSec:Math.max(1,Number(item.durationSec)||Number(item.duration)||5)}};
  const details = Array.isArray(item.slots) ? item.slots.filter(row => row.source!=="visible-dom-text"&&row.source!=="declared-variable"&&!row.shape&&!(decorativeOnly && row.type === "data")) : [];
  const shippedText=readVisibleTextLiterals(sourceHtml).rows.map(row=>row.value.trim()).filter(Boolean);
  let textCount=0, imageCount=0, videoCount=0;
  const idFor = (type,index) => `${type}-${String(index).padStart(3,"0")}`;
  const genericRefs=[...sourceHtml.matchAll(/data-hf-slot\s*=\s*(["'])(text|image|video|data|timing):([A-Za-z0-9_.-]+)\1|\{\{\s*(text|image|video|data|timing)\.([A-Za-z0-9_.-]+)\s*\}\}/gi)].map(match=>({type:(match[2]||match[4]).toLowerCase(),key:match[3]||match[5]})).filter(row=>!(decorativeOnly&&row.type==="data"));
  for(const {type,key} of genericRefs){
    if(type==="text")slots.text[key]=`FIXTURE-${key}`;
    else if(type==="image")slots.image[key]=syntheticAssets.image;
    else if(type==="video")slots.video[key]=syntheticAssets.video;
    else if(type==="data")slots.data[key]=key==="rows"?[{label:"FIXTURE-data-row",value:1}]:"FIXTURE-data";
  }
  textCount=genericRefs.filter(row=>row.type==="text").length;
  const sourceDataDetails=details.filter(row=>row.type==="data"&&!row.shape);
  if(sourceDataDetails.length||genericRefs.some(row=>row.type==="data")){
    slots.data.sourceId="FIXTURE-SOURCE";
    slots.data.claimKey="fixture-data";
    slots.data.rows=[{label:"FIXTURE-data-row",value:1}];
  }
  const protectedBlocks=[];
  const decorativeConstants=Array.isArray(registryItem?.decorativeConstants)?registryItem.decorativeConstants.map(value=>String(value).trim()).filter(Boolean):[];
  const tokenize = /<!--[\s\S]*?-->|<![^>]*>|<\/?[A-Za-z][^>]*>|[^<]+|</g;
  let svgDepth=0, ignoreDepth=0, scriptLiteral=0, htmlOut="";
  for (const tokenMatch of sourceHtml.matchAll(tokenize)) {
    const token=tokenMatch[0];
    if(token.startsWith("<!--")||token.startsWith("<!")){htmlOut+=token;continue;}
    if(/^<\/?[A-Za-z]/.test(token)){
      const close=/^<\//.test(token), name=(/^<\/?([A-Za-z0-9:-]+)/.exec(token)?.[1]||"").toLowerCase();
      if(!close&&name==="svg")svgDepth++;
      if(["script","style","title","textarea","template","noscript"].includes(name)){if(close)ignoreDepth=Math.max(0,ignoreDepth-1);else if(!/\/\s*>$/.test(token))ignoreDepth++;}
      if(!close&&["img","video","audio","source"].includes(name)){
        const srcMatch=/\b(src|poster)\s*=\s*(["'])(.*?)\2/i.exec(token);
        if(srcMatch){
          const type=slotTypeForTag(name,srcMatch[1].toLowerCase());
          const index=type==="image"?++imageCount:++videoCount;
          const key=idFor(type,index);const asset=type==="image"?syntheticAssets.image:syntheticAssets.video;
          slots[type][key]=asset;
          const replacement=token.replace(srcMatch[0],`data-hf-slot="${type}:${key}"`);
          htmlOut+=replacement; if(name==="audio"&&!/\bsrc\s*=/.test(replacement)) htmlOut=htmlOut.replace(replacement,`${replacement}<source data-hf-slot="video:${key}">`);
          continue;
        }
      }
      htmlOut+=token;
      if(close&&name==="svg")svgDepth=Math.max(0,svgDepth-1);
      continue;
    }
    if(token==="<"||ignoreDepth>0||!token.trim()){htmlOut+=token;continue;}
    if(decorativeOnly)decorativeConstants.push(token.trim());
    htmlOut+=token;
  }
  sourceHtml=htmlOut;
  const dataBinding=decorativeOnly?{html:sourceHtml,valuesReplaced:0,failures:[]}:replaceInlineDataValues(sourceHtml,{sourcePath:html.catalogSourcePath||html.sourcePath,dataDetails:sourceDataDetails,fixtureData:slots.data});
  sourceHtml=dataBinding.html;
  if(sourceDataDetails.length){
    sourceHtml=sourceHtml.replace(/<body\b[^>]*>/i,match=>`${match}<script type="application/json" data-hf-slot="data:rows">{}</script>`);
  }
  const variableValues = Array.isArray(registryItem?.variables) ? registryItem.variables : [];
  const fixtureVariableValues=registryFixtureVariableValues(variableValues,item.brandTokens||{});
  for(const variable of variableValues){
    if(variable.type==="image"&&variable.role==="content")fixtureVariableValues[variable.id]=syntheticAssets.image;
  }
  if(Object.keys(slots.image).length)slots.image.file=syntheticAssets.image;
  if(Object.keys(slots.video).length)slots.video.file=syntheticAssets.video;
  const strictFixtureCsp=catalogIsolationCsp();
  // X7 repair (official quality bar: "Unseeded randomness ... keep and repair"): seeded random and seek-derived time, per
  // HyperFrames determinism guidance; F5 is still judged by two independent renders.
  if (item.flags?.usesRandomUnseeded || item.flags?.usesDateNow) {
    const seed = Number.parseInt(String(item.itemHash || "0").slice(0, 8), 16) >>> 0;
    // HyperFrames deterministic rendering hooks: plan/orders/W759/docs/hyperframes/concepts-determinism.md
    const prelude = `<script data-catalog-determinism>(function(){const seed=${seed};let state=seed,frameTime=0;const NativeDate=Date;function random(){state=(state+0x6D2B79F5)|0;let value=state;value=Math.imul(value^value>>>15,value|1);value^=value+Math.imul(value^value>>>7,value|61);return((value^value>>>14)>>>0)/4294967296}Math.random=random;class HyperFramesDeterministicDate extends NativeDate{constructor(...args){super(...(args.length?args:[frameTime]))}static now(){return frameTime}}window.Date=HyperFramesDeterministicDate;try{Object.defineProperty(performance,'now',{configurable:true,value:()=>frameTime})}catch{}window.addEventListener('hf-seek',event=>{const time=Number(event.detail&&event.detail.time);frameTime=Number.isFinite(time)?time*1000:0;state=seed});window.__hfCatalogDeterminism={seed,timeSource:'hf-seek',randomSource:'seeded-prng'};})();</script>`;
    sourceHtml = /<head\b[^>]*>/i.test(sourceHtml) ? sourceHtml.replace(/<head\b[^>]*>/i, match => `${match}${prelude}`) : sourceHtml.replace(/<body\b[^>]*>/i, match => `${match}${prelude}`);
  }
  const localAssetShim=localCatalogAssetFetchShim(root,copied,html.path);
  if(localAssetShim)sourceHtml=injectCatalogRuntimeScript(sourceHtml,localAssetShim);
  sourceHtml=replaceCssCsp(sourceHtml,strictFixtureCsp);
  fs.writeFileSync(htmlFile,sourceHtml);
  const slotNeeds=[...new Set(details.map(row=>row.type).filter(type=>["text","image","video","audio","data","timing"].includes(type)))].map(type=>({type:type==="audio"?"video":type,required:true,source:"registry-derived"}));
  if(textCount&&!slotNeeds.some(row=>row.type==="text"))slotNeeds.push({type:"text",required:true,source:"visible-dom-text"});
  if(imageCount&&!slotNeeds.some(row=>row.type==="image"))slotNeeds.push({type:"image",required:true,source:"media-src"});
  if(videoCount&&!slotNeeds.some(row=>row.type==="video"))slotNeeds.push({type:"video",required:true,source:"media-src"});
  if(sourceDataDetails.length&&!slotNeeds.some(row=>row.type==="data"))slotNeeds.push({type:"data",required:true,source:"inline-data"});
  for(const type of ["text","image","video","data"])if(!Object.keys(slots[type]).length||decorativeOnly&&type==="data")delete slots[type];
  return {sourceDirectory,htmlFile,installedFiles:[...copied,{path:syntheticAssets.image,sourcePath:path.relative(root,path.resolve(sourceDirectory,syntheticAssets.image)).replaceAll("\\","/")},{path:syntheticAssets.video,sourcePath:path.relative(root,path.resolve(sourceDirectory,syntheticAssets.video)).replaceAll("\\","/")}],slots,item:{...item,decorativeOnly,slots:slotNeeds},fixtureVariableValues,shippedText,counts:{text:textCount,image:imageCount,video:videoCount,data:decorativeOnly?0:sourceDataDetails.length},dataBinding,decorativeConstants};
}

function openingTagOutsideComment(html,tagName,start=0,end=html.length){
  const pattern=new RegExp(`<${tagName}\\b[^>]*>`,"ig");pattern.lastIndex=start;
  let match;
  while((match=pattern.exec(html))&&match.index<end){
    const before=html.slice(0,match.index),commentStart=before.lastIndexOf("<!--"),commentEnd=before.lastIndexOf("-->");
    if(commentStart<=commentEnd)return match;
  }
  return null;
}

function injectCatalogRuntimeScript(html,script){
  const template=openingTagOutsideComment(html,"template");
  if(template)return html.slice(0,template.index+template[0].length)+script+html.slice(template.index+template[0].length);
  const body=openingTagOutsideComment(html,"body");
  if(body){
    const bodyStart=body.index+body[0].length,bodyClose=html.toLowerCase().indexOf("</body",bodyStart),bodyEnd=bodyClose<0?html.length:bodyClose;
    const pattern=/<([a-z][\w:-]*)([^>]*)>/ig;pattern.lastIndex=bodyStart;let match,root=null;
    while((match=pattern.exec(html))&&match.index<bodyEnd){
      const before=html.slice(0,match.index),commentStart=before.lastIndexOf("<!--"),commentEnd=before.lastIndexOf("-->");
      if(commentStart>commentEnd)continue;
      if(/\bdata-composition-id\s*=/.test(match[2])){root=match;break;}
    }
    const at=root?root.index+root[0].length:bodyStart;
    return html.slice(0,at)+script+html.slice(at);
  }
  return script+html;
}

export function buildFixtureEvidence({root,slots,assetPath}) {
  const evidence={root,beatSourceIds:["FIXTURE-SOURCE"],sourceIds:["FIXTURE-SOURCE"],claims:{},allowedText:Object.values(slots.text||{}),claimText:[],censusAsset:null};
  const asset=assetPath&&fs.existsSync(path.resolve(root,assetPath))?path.resolve(root,assetPath):null;
  if(asset){
    const relative=path.relative(root,asset).replaceAll("\\","/");
    evidence.censusAsset={status:"ready",file:relative,sha256:sha256(fs.readFileSync(asset)),evidenceSources:["FIXTURE-SOURCE"]};
  }
  if(slots.data){
    const sourceId=slots.data.sourceId||"FIXTURE-SOURCE";
    const rows=slots.data.rows||slots.data.points||[];
    evidence.claims[slots.data.claimKey||"fixture-data"]={sourceId,value:{rows}};
    slots.data.sourceId=sourceId;
    slots.data.claimKey=slots.data.claimKey||"fixture-data";
    evidence.beatSourceIds=[sourceId];evidence.sourceIds=[sourceId];
    if(evidence.censusAsset)evidence.censusAsset.evidenceSources=[sourceId];
  }
  return evidence;
}

export function replaceCssCsp(html, csp) {
  const meta=`<meta http-equiv="Content-Security-Policy" content="${htmlEscape(csp)}">`;
  const withoutPrevious=String(html).replace(/<meta\b[^>]*>/gi,tag=>/\bhttp-equiv\s*=\s*(["'])content-security-policy\1/i.test(tag)?"":tag);
  return /<head\b[^>]*>/i.test(withoutPrevious)?withoutPrevious.replace(/<head\b[^>]*>/i,match=>`${match}${meta}`):`<!doctype html><html><head>${meta}</head><body>${withoutPrevious}</body></html>`;
}

function localCatalogAssetFetchShim(root,copied,htmlPath){
  const assets={},basenameCounts=new Map(),maxBytes=5*1024*1024;let total=0;
  for(const row of copied){if(row.path===htmlPath)continue;const basename=path.posix.basename(row.path);basenameCounts.set(basename,(basenameCounts.get(basename)||0)+1);}
  for(const row of copied){
    if(row.path===htmlPath)continue;
    const file=path.resolve(root,row.sourcePath);let bytes;
    try{bytes=fs.readFileSync(file);}catch{continue;}
    if(!bytes.length||bytes.length>maxBytes||total+bytes.length>maxBytes)continue;
    const extension=path.posix.extname(row.path).toLowerCase();
    const mime=({".css":"text/css",".html":"text/html",".js":"text/javascript",".json":"application/json",".svg":"image/svg+xml",".ttf":"font/ttf",".otf":"font/otf",".woff":"font/woff",".woff2":"font/woff2",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".webp":"image/webp"})[extension]||"application/octet-stream";
    const relative=path.posix.normalize(row.path).replace(/^\.\/+/,"").replace(/^\/+/,"");
    assets[relative]={data:bytes.toString("base64"),mime};
    const basename=path.posix.basename(row.path);
    if(basenameCounts.get(basename)===1)assets[basename]={data:bytes.toString("base64"),mime};
    total+=bytes.length;
  }
  if(!Object.keys(assets).length)return "";
  const serialized=JSON.stringify(assets).replaceAll("<","\\u003c");
  return `<script data-catalog-local-assets>(function(){if(window.__catalogLocalAssetFetchShimInstalled)return;window.__catalogLocalAssetFetchShimInstalled=true;const assets=${serialized};const nativeFetch=window.fetch.bind(window);window.fetch=function(input,init){let url;try{url=new URL(typeof input==="string"?input:input.url,document.baseURI)}catch{return nativeFetch(input,init)}const loopback=url.protocol==="http:"&&["127.0.0.1","localhost","[::1]"].includes(url.hostname);const sameOrigin=url.origin===location.origin&&url.protocol===location.protocol;if((sameOrigin||loopback)&&(init?.method||input?.method||"GET").toUpperCase()==="GET"){let key=null;try{const pathname=decodeURIComponent(url.pathname);key=Object.keys(assets).find(candidate=>pathname.endsWith("/"+candidate.replaceAll("\\\\","/")))}catch{}if(key){const asset=assets[key],bytes=Uint8Array.from(atob(asset.data),value=>value.charCodeAt(0));return Promise.resolve(new Response(bytes,{status:200,headers:{"Content-Type":asset.mime}}))}}return nativeFetch(input,init)}})();</script>`;
}

export function parseArgs(argv) {
  const out={only:[],max:null,check:false};
  for(let i=0;i<argv.length;i++){
    if(argv[i]==="--only")out.only.push(...String(argv[++i]||"").split(/[\s,]+/).filter(Boolean));
    else if(argv[i]==="--max"){const n=Number(argv[++i]);if(!Number.isInteger(n)||n<1)throw new Error("--max requires a positive integer");out.max=n;}
    else if(argv[i]==="--check")out.check=true;
    else if(argv[i]==="--help"||argv[i]==="-h")out.help=true;
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return out;
}

export function safeRemoveDirectory(root, target) {
  const base=path.resolve(root), absolute=path.resolve(target), relative=path.relative(base,absolute);
  if(!relative||relative===".."||relative.startsWith(`..${path.sep}`)||path.isAbsolute(relative))throw new Error(`refusing to remove directory outside owned root: ${absolute}`);
  if(!fs.existsSync(absolute))return;
  const inspect=dir=>{
    const stat=fs.lstatSync(dir);
    if(stat.isSymbolicLink())throw new Error(`refusing to remove catalog directory containing a link: ${dir}`);
    if(!stat.isDirectory())return;
    for(const name of fs.readdirSync(dir))inspect(path.join(dir,name));
  };
  inspect(absolute);fs.rmSync(absolute,{recursive:true,force:false});
}

const NEUTRAL_BRAND=Object.freeze({accent:"#666666",primary:"#555555",background:"#eeeeec",foreground:"#171717",ink:"#171717",fontFamily:"Arial, sans-serif"});

// W751a collection: one shared qualification identity (lib/catalog_qualification_identity.mjs) for qualifier and selector.
export {catalogQualifierImplementationHash as catalogImplementationHash};

function boundedRemove(root,target){
  const relative=path.relative(path.resolve(root),path.resolve(target));
  if(!relative||relative===".."||relative.startsWith(`..${path.sep}`)||path.isAbsolute(relative))throw new Error(`refusing to remove qualification output outside ${root}`);
  if(!fs.existsSync(target))return;
  const check=dir=>{const stat=fs.lstatSync(dir);if(stat.isSymbolicLink())throw new Error(`refusing to remove qualification output containing a link: ${dir}`);if(stat.isDirectory())for(const name of fs.readdirSync(dir))check(path.join(dir,name));};
  check(target);fs.rmSync(target,{recursive:true,force:false});
}

async function boundedRemoveRetry(root,target,{attempts=8,delayMs=75}={}){
  let lastError;
  for(let attempt=0;attempt<attempts;attempt++){
    try{boundedRemove(root,target);return;}
    catch(error){lastError=error;if(!["EPERM","EBUSY","EACCES","ENOTEMPTY"].includes(error?.code)||attempt===attempts-1)break;await new Promise(resolve=>setTimeout(resolve,delayMs*(attempt+1)));}
  }
  if(lastError){lastError.message=`catalog-browser-profile-cleanup-failed: ${lastError.message}`;throw lastError;}
}

async function launchCatalogBrowser(puppeteer,{root,browserPath,args=[]}={}){
  const profileBase=path.join(root,"build/runtime/catalog-fixtures/browser-profiles"),profile=path.join(profileBase,crypto.randomUUID());
  fs.mkdirSync(profile,{recursive:true});
  try{
    const browser=await puppeteer.launch({executablePath:browserPath,headless:true,userDataDir:profile,args});
    return{browser,close:async()=>{let closeError=null;try{await browser.close();}catch(error){closeError=error;}try{await boundedRemoveRetry(profileBase,profile);}catch(error){if(closeError)closeError.message=`${closeError.message}; ${error.message}`;else closeError=error;}if(closeError)throw closeError;}};
  }catch(error){try{await boundedRemoveRetry(profileBase,profile);}catch(cleanupError){error.message=`${error.message}; ${cleanupError.message}`;}throw error;}
}

function runFfmpegFrame(ffmpegPath,videoPath,seconds){
  const result=spawnSync(ffmpegPath,["-hide_banner","-loglevel","error","-ss",Number(seconds).toFixed(3),"-i",videoPath,"-frames:v","1","-f","image2pipe","-vcodec","png","pipe:1"],{encoding:null,timeout:30000,maxBuffer:24*1024*1024,shell:false,windowsHide:true});
  if(result.error||result.status!==0||!result.stdout?.length){const error=new Error(`frame-sampling-failed: ${result.error?.message||Buffer.from(result.stderr||[]).toString("utf8").slice(-1000)||`exit ${result.status}`}`);error.stderrTail=Buffer.from(result.stderr||[]).toString("utf8").slice(-4000);throw error;}
  return result.stdout;
}

export async function frameStats(buffer,{alphaOnly=false}={}){
  const sharp=(await import("sharp")).default;
  const {data,info}=await sharp(buffer).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  let nonZeroAlpha=0;
  for(let index=3;index<data.length;index+=info.channels)if(data[index]>0)nonZeroAlpha++;
  if(alphaOnly)return{nonBlank:nonZeroAlpha>0,alphaNonZeroPixels:nonZeroAlpha,width:info.width,height:info.height,channels:info.channels,mode:"alpha"};
  const stats=await sharp(buffer).stats();
  const stdev=Math.max(...stats.channels.slice(0,3).map(channel=>Number(channel.stdev)||0));
  return{nonBlank:stdev>1.1,stdev:Number(stdev.toFixed(3)),width:info.width,height:info.height,alphaNonZeroPixels:nonZeroAlpha,mode:"luma"};
}

async function writeContactSheet(root,frames,destination){
  const sharp=(await import("sharp")).default;
  fs.mkdirSync(path.dirname(destination),{recursive:true});
  let width=1080,quality=42,buffer=null;
  while(width>=480){
    const cellWidth=Math.floor(width/frames.length),cellHeight=Math.round(cellWidth*9/16);
    const cells=[];
    for(let index=0;index<frames.length;index++){
      const resized=await sharp(frames[index]).resize(cellWidth,cellHeight,{fit:"fill"}).jpeg({quality:60,mozjpeg:true}).toBuffer();
      cells.push({input:resized,left:index*cellWidth,top:0});
    }
    buffer=await sharp({create:{width:cellWidth*frames.length,height:cellHeight,channels:3,background:"#111111"}}).composite(cells).jpeg({quality,mozjpeg:true}).toBuffer();
    if(buffer.length<=60*1024)break;
    if(quality>24)quality-=6;else width=Math.floor(width*.8);
  }
  if(!buffer||buffer.length>60*1024)throw new Error("contact-sheet-over-60kb");
  const policy=JSON.parse(fs.readFileSync(path.join(root,"build/config/disk_budget.json"),"utf8")).smallAssetPersistence;
  const maxFile=Math.min(60*1024,Number(policy.maxFileBytes));
  if(!policy.allowedClasses?.["small-asset"]?.includes("image")||buffer.length>maxFile)throw new Error("contact-sheet-small-asset-policy-failed");
  const dir=path.dirname(destination);
  const total=fs.readdirSync(dir,{withFileTypes:true}).filter(entry=>entry.isFile()&&/\.jpe?g$/i.test(entry.name)).reduce((sum,entry)=>sum+fs.statSync(path.join(dir,entry.name)).size,0);
  if(total+buffer.length>Number(policy.maxTotalBytes))throw new Error("contact-sheet-total-budget-exceeded");
  fs.writeFileSync(destination,buffer);
  return{path:path.relative(root,destination).replaceAll("\\","/"),bytes:buffer.length,sha256:sha256(buffer)};
}

async function psnrBetweenFrames(first,second){
  const sharp=(await import("sharp")).default;
  const a=await sharp(first).resize(320,180,{fit:"fill"}).removeAlpha().raw().toBuffer();
  const b=await sharp(second).resize(320,180,{fit:"fill"}).removeAlpha().raw().toBuffer();
  if(a.length!==b.length||!a.length)return null;
  let mse=0;for(let index=0;index<a.length;index++){const difference=a[index]-b[index];mse+=difference*difference;}
  mse/=a.length;
  return mse===0?99.99:Number((10*Math.log10((255*255)/mse)).toFixed(3));
}

function createPlaceholderMedia(root,sourceDirectory,files){
  const imagePath=path.join(sourceDirectory,"fixture-assets/placeholder.svg");
  const videoPath=path.join(sourceDirectory,"fixture-assets/placeholder.mp4");
  fs.mkdirSync(path.dirname(imagePath),{recursive:true});
  fs.writeFileSync(imagePath,'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#777777"/><text x="24" y="94" fill="#ffffff" font-family="Arial" font-size="22">FIXTURE-image</text></svg>');
  const {ffmpegPath}=resolveHyperframesBinaries();
  const video=spawnSync(ffmpegPath,["-hide_banner","-loglevel","error","-f","lavfi","-i","color=c=#777777:s=320x180:r=30:d=2","-an","-c:v","libx264","-pix_fmt","yuv420p","-movflags","+faststart","-y",videoPath],{encoding:"utf8",timeout:60000,maxBuffer:1024*1024,shell:false,windowsHide:true});
  if(video.error||video.status!==0||!fs.existsSync(videoPath))throw new Error("fixture-video-asset-generation-failed");
  return{image:path.relative(root,imagePath).replaceAll("\\","/"),video:path.relative(root,videoPath).replaceAll("\\","/")};
}

export function classifyCatalogFixtureText(texts,boundTextValues=[],decorativeConstants=[]){
  const allowedText=new Set([...boundTextValues,...decorativeConstants].map(value=>String(value).trim()).filter(Boolean));
  const visible=(texts||[]).map(value=>String(value).trim()).filter(Boolean);
  return{leftovers:visible.filter(value=>!allowedText.has(value)),boundFixtureTextCount:visible.filter(value=>allowedText.has(value)&&value.startsWith("FIXTURE-")).length,decorativeConstants:[...decorativeConstants]};
}

async function auditFixturePage({root,projectDir,boundTextValues=[],decorativeConstants=[],transparentOverlay=false,webgpu=false}){
  const require=createRequire(path.join(root,"package.json"));
  const puppeteer=require("puppeteer-core");
  const {browserPath}=resolveHyperframesBinaries();
  const {browser,close}=await launchCatalogBrowser(puppeteer,{root,browserPath,args:hyperframesBrowserLaunchArgs([
    ...(webgpu?["--enable-unsafe-webgpu","--disable-dawn-features=use_dxc"]:[]),
    "--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE localhost,EXCLUDE 127.0.0.1,EXCLUDE ::1",
    "--proxy-server=http://127.0.0.1:9","--proxy-bypass-list=localhost;127.0.0.1;[::1]","--disable-background-networking","--disable-webrtc",
  ])});
  const attempts=[],blocked=[],violations=[];
  try{
    const page=await browser.newPage();
    await page.evaluateOnNewDocument(()=>{window.__catalogCspViolations=[];document.addEventListener("securitypolicyviolation",event=>window.__catalogCspViolations.push({blockedURI:event.blockedURI,directive:event.violatedDirective}));});
    await page.setRequestInterception(true);
    page.on("request",request=>{
      const url=request.url();let local=false;try{const parsed=new URL(url);local=["file:","data:","about:","blob:"].includes(parsed.protocol)||(parsed.hostname==="localhost"||parsed.hostname==="127.0.0.1"||parsed.hostname==="::1");}catch{}
      if(local){request.continue().catch(()=>{});return;}
      attempts.push(url);blocked.push(url);request.abort("blockedbyclient").catch(()=>{});
    });
    page.on("requestfailed",request=>{const url=request.url();if(/^https?:/i.test(url)&&!blocked.includes(url))blocked.push(url);});
    await page.goto(`file:///${path.resolve(projectDir,"index.html").replaceAll("\\","/")}`,{waitUntil:"domcontentloaded",timeout:30000});
    await new Promise(resolve=>setTimeout(resolve,500));
    const frames=page.frames();
    const frameResults=[];
    for(const frame of frames){
      try{
        frameResults.push(await frame.evaluate(()=>{
          const walker=document.createTreeWalker(document.body||document.documentElement,NodeFilter.SHOW_TEXT);const texts=[];let node;
          while((node=walker.nextNode())){if(!node.nodeValue.trim())continue;const parent=node.parentElement;if(!parent)continue;const style=getComputedStyle(parent);if(style.display==="none"||style.visibility==="hidden"||Number(style.opacity)===0)continue;const range=document.createRange();range.selectNodeContents(node);const rect=range.getBoundingClientRect();if(rect.width>0&&rect.height>0)texts.push(node.nodeValue.trim());}
          return{texts,cspViolations:window.__catalogCspViolations||[],fonts:[...document.fonts].map(font=>({family:font.family,status:font.status}))};
        }));
      }catch{}
    }
    const allTexts=frameResults.flatMap(result=>result.texts||[]),pageViolations=frameResults.flatMap(result=>result.cspViolations||[]),fonts=frameResults.flatMap(result=>result.fonts||[]);
    violations.push(...pageViolations);
    const textAudit=classifyCatalogFixtureText(allTexts,boundTextValues,decorativeConstants);
    const leftovers=textAudit.leftovers;
    const networkOk=attempts.length===0&&blocked.length===0&&violations.length===0;
    let alphaAudit=null;
    if(transparentOverlay){
      await page.evaluate(()=>{document.documentElement.style.setProperty("background","transparent","important");document.body?.style.setProperty("background","transparent","important");document.querySelector(".brand-fixture")?.style.setProperty("background","transparent","important");});
      alphaAudit=await frameStats(await page.screenshot({type:"png",omitBackground:true}),{alphaOnly:true});
    }
    return{pass:networkOk&&leftovers.length===0,attemptedNetworkRequests:[...attempts],blockedRequests:[...blocked],cspViolations:violations,fonts,visibleTextCount:allTexts.length,boundFixtureTextCount:textAudit.boundFixtureTextCount,decorativeConstants:textAudit.decorativeConstants,leftovers,alphaAudit};
  }finally{await close();}
}

export async function probeCatalogWebGpu({root=process.cwd()}={}){
  const require=createRequire(path.join(root,"package.json"));
  const puppeteer=require("puppeteer-core");
  const {browserPath}=resolveHyperframesBinaries();
  const flags=["--enable-unsafe-webgpu","--disable-dawn-features=use_dxc"];
  const probeRoot=path.join(root,"build/runtime/catalog-fixtures/webgpu-probes"),probeDir=path.join(probeRoot,crypto.randomUUID());
  fs.mkdirSync(probeDir,{recursive:true});
  const probeFile=path.join(probeDir,"probe.html");
  fs.writeFileSync(probeFile,"<!doctype html><html><head><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; connect-src 'none'\"></head><body>WebGPU probe</body></html>");
  let session=null;
  const launchArgs=hyperframesBrowserLaunchArgs(flags);
  try{
    session=await launchCatalogBrowser(puppeteer,{root,browserPath,args:launchArgs});
    const {browser}=session;
    const page=await browser.newPage();
    await page.goto(pathToFileURL(probeFile).href,{waitUntil:"domcontentloaded",timeout:10000});
    const probe=await page.evaluate(async()=>{
      const timeout = promise => Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error("timeout")),10000))]);
      if(!navigator.gpu)return{available:false,adapter:{available:false},device:{created:false,reason:"navigator.gpu-missing"},reason:"navigator.gpu-missing"};
      let adapter=null, device=null;
      try{
        adapter=await timeout(navigator.gpu.requestAdapter());
        if(!adapter)return{available:false,adapter:{available:false},device:{created:false,reason:"adapter-unavailable"},reason:"adapter-unavailable"};
        const info=adapter.info||{};
        try {
          device=await timeout(adapter.requestDevice());
          if(!device)return{available:false,adapter:{available:true,info},device:{created:false,reason:"device-unavailable"},reason:"device-unavailable",info};
          device.destroy?.();
          if(info.isFallbackAdapter)return{available:false,adapter:{available:true,info},device:{created:true},reason:"fallback-adapter",info};
          return{available:true,adapter:{available:true,info},device:{created:true},info};
        } catch(error) {
          return{available:false,adapter:{available:true,info},device:{created:false,reason:String(error?.message||error).slice(0,500)},reason:/timeout/i.test(String(error?.message||error))?"device-timeout":"device-unavailable",info};
        }
      }catch(error){
        const reason=/timeout/i.test(String(error?.message||error))?"adapter-timeout":"adapter-unavailable";
        return{available:false,adapter:{available:false,reason},device:{created:false,reason},reason,detail:String(error?.message||error).slice(0,500)};
      }
    });
    return{...probe,browserPath,launchArgs,browserGpuMode:"hardware"};
  }finally{try{await session?.close();}finally{if(fs.existsSync(probeDir))boundedRemove(probeRoot,probeDir);}}
}

export function webGpuProbeFailure(probe = {}) {
  if (probe.available === true && probe.device?.created === true) return null;
  return makeFailure("gpu-device-unavailable",probe.reason || "WebGPU adapter device creation failed","","environment","gpu-device");
}

// hyperframes lint/check --json print one pretty-printed JSON document (many lines), possibly after log lines.
function parseCliJson(stdout){
  const text=String(stdout||"");
  for(let start=text.indexOf("{");start>=0;start=text.indexOf("{",start+1)){
    if(start>0&&text[start-1]!=="\n")continue;
    try{return JSON.parse(text.slice(start).trim());}catch{}
  }
  return null;
}

function lintFixture(root,projectDir){
  const installed=JSON.parse(fs.readFileSync(path.join(root,"node_modules/hyperframes/package.json"),"utf8"));
  const cli=path.resolve(root,"node_modules/hyperframes",typeof installed.bin==="string"?installed.bin:installed.bin?.hyperframes||"bin/hyperframes.mjs");
  const result=spawnSync(process.execPath,[cli,"lint",projectDir,"--json"],{cwd:root,encoding:"utf8",timeout:120000,maxBuffer:8*1024*1024,shell:false,windowsHide:true,env:{...process.env,HYPERFRAMES_NO_TELEMETRY:"1",npm_config_offline:"true",npm_config_ignore_scripts:"true"}});
  if(result.error)return{pass:false,reason:"lint-process-failed",detail:String(result.error.message).slice(0,1000),stderrTail:String(result.stderr||"").slice(-4000)};
  let payload=parseCliJson(result.stdout);
  const errors=Number(payload?.errorCount??payload?.summary?.errors??payload?.errors??0);
  return{pass:result.status===0&&errors===0,reason:result.status!==0&&errors===0?"lint-process-failed":errors===0?null:"lint-findings",errors,warnings:Number(payload?.summary?.warnings??payload?.warnings??0),detail:result.status!==0?String(result.stdout||result.stderr||"").slice(0,1600):undefined,stderrTail:String(result.stderr||"").slice(-4000)};
}

function collectConsoleErrors(value,out=[]){
  if(!value||typeof value!=="object")return out;
  if(Array.isArray(value)){for(const row of value)collectConsoleErrors(row,out);return out;}
  const marker=`${value.source||""} ${value.section||""} ${value.code||""} ${value.type||""}`.toLowerCase();
  if(/console|pageerror|javascript exception/.test(marker)&&String(value.severity||value.level||"error").toLowerCase()==="error")out.push(value);
  for(const [key,row] of Object.entries(value)){
    if(/consoleErrors|console_errors/.test(key)&&Array.isArray(row))out.push(...row);
    else if(row&&typeof row==="object")collectConsoleErrors(row,out);
  }
  return out;
}

function checkFixture(root,projectDir){
  const installed=JSON.parse(fs.readFileSync(path.join(root,"node_modules/hyperframes/package.json"),"utf8"));
  const cli=path.resolve(root,"node_modules/hyperframes",typeof installed.bin==="string"?installed.bin:installed.bin?.hyperframes||"bin/hyperframes.mjs");
  const result=spawnSync(process.execPath,[cli,"check",projectDir,"--json"],{cwd:root,encoding:"utf8",timeout:180000,maxBuffer:12*1024*1024,shell:false,windowsHide:true,env:{...oneShotCheckEnv(process.env),HYPERFRAMES_NO_TELEMETRY:"1",npm_config_offline:"true",npm_config_ignore_scripts:"true"}});
  if(result.error)return evaluateHyperFramesCheck({exitCode:null,processError:result.error,stderrTail:result.stderr});
  let payload=parseCliJson(result.stdout);
  return evaluateHyperFramesCheck({payload,exitCode:result.status,stdout:result.stdout,stderrTail:result.stderr});
}

function findingRows(payload) {
  const rows=[];
  const add=(value,section,assumeError=false)=>{
    if(Array.isArray(value)){for(const row of value)add(row,section,assumeError);return;}
    if(!value||typeof value!=="object")return;
    const current=String(value.section||section||"").toLowerCase();
    const severity=String(value.severity||value.level||value.type||"").toLowerCase();
    if(assumeError||/error|fail/.test(severity)||value.error===true)rows.push({...value,section:current});
  };
  add(payload?.findings,"findings");add(payload?.issues,"issues");add(payload?.errors,"check",true);
  for(const section of ["lint","runtime","layout","motion","contrast","craft","audio","hdr","snapshots"]){
    const value=payload?.[section];
    if(value&&typeof value==="object"){
      add(value.findings,section);add(value.issues,section);add(value.errors,section,true);add(value.consoleErrors,section,true);add(value.failedRequests,section,true);
      if(Number(value.errorCount)>0&&!rows.some(row=>row.section===section))rows.push({section,code:`${section}-errors`,message:`${value.errorCount} errors reported`});
    }
  }
  return [...new Map(rows.map(row=>[`${row.section}|${row.code||row.message||JSON.stringify(row)}`,row])).values()];
}

function checkCauseForFinding(row,{browserSkipped=false}={}) {
  const text=`${row.section||""} ${row.code||""} ${row.message||""}`.toLowerCase();
  if(/lint/.test(text))return{cause:"lint",class:"hyperframes-lint-findings",origin:"item"};
  if(/font|typeface/.test(text))return{cause:"font",class:/licen[cs]e|external/i.test(text)?"external-font-license-unverified":"font-load-failed",origin:/licen[cs]e|external/i.test(text)?"item":"environment"};
  if(/webgpu|gpu.device|device creation|requestdevice/.test(text))return{cause:"gpu-device",class:"gpu-device-unavailable",origin:"environment"};
  if(/chrome|browser|launch|startup|timed? ?out|timeout/.test(text)||browserSkipped)return{cause:"chrome-start/timeout",class:"chrome-start-timeout",origin:"environment"};
  if(/layout|contrast|overflow|overlap|occlu|clipp|bbox|motion|craft/.test(text))return{cause:"layout",class:"render-layout-error",origin:"item"};
  return{cause:"runtime",class:"render-script-error",origin:"item"};
}

function checkFindingLocation(row) {
  const raw=row?.sourceFile??row?.filePath??row?.file??row?.path??row?.source??"";
  const sourceFile=String(raw).replaceAll("\\","/").replace(/^file:\/\//i,"");
  if(/(?:^|\/)compositions\/(?:[^/]+\/)*[^/]+\.html?$/i.test(sourceFile))return{cause:"item-check",origin:"item",sourceFile};
  return{cause:"fixture-check",origin:"harness",sourceFile:sourceFile||null};
}

function checkFailureForFinding(row,{browserSkipped=false,stderrTail=""}={}) {
  const classification=checkCauseForFinding(row,{browserSkipped});
  if(classification.origin==="environment")return makeFailure(classification.class,row.message||row.code||classification.cause,stderrTail,classification.origin,classification.cause);
  const location=checkFindingLocation(row);
  const failure=makeFailure(classification.class,row.message||row.code||classification.cause,stderrTail,location.origin,location.cause);
  failure.checkCause=classification.cause;
  if(location.sourceFile)failure.sourceFile=location.sourceFile;
  return failure;
}

export function evaluateHyperFramesCheck({payload=null,exitCode=null,processError=null,stdout="",stderrTail=""}={}) {
  const tail=String(stderrTail||"").slice(-4000);
  if(processError)return{pass:false,reason:/timed? ?out|timeout/i.test(String(processError.message))?"hyperframes-check-timeout":"hyperframes-check-process-failed",exitCode,ok:null,browserSkipped:null,errors:[],failures:[makeFailure("hyperframes-check-process-failed",String(processError.message||processError),tail,"environment","check-process")],consoleErrors:[],layoutFindings:[],detail:String(processError.message||processError).slice(0,1000),stderrTail:tail};
  if(!payload)return{pass:false,reason:"hyperframes-check-output-invalid",exitCode,ok:null,browserSkipped:null,errors:[],failures:[makeFailure("hyperframes-check-output-invalid",String(stdout||tail||"check --json did not return valid JSON").slice(-1600),tail,"environment","check-process")],consoleErrors:[],layoutFindings:[],detail:String(stdout||tail||"").slice(-1600),stderrTail:tail};
  const findings=findingRows(payload),consoleErrors=collectConsoleErrors(payload);
  const count=value=>Array.isArray(value)?value.length:Number(value)||0;
  const explicitErrors=count(payload.errorCount??payload.summary?.errorCount??payload.errors??payload.summary?.errors??0);
  const lintErrorCount=count(payload.lint?.errorCount??payload.lint?.errors??0);
  const errors=[...new Map([...findings,...consoleErrors].map((row,index)=>[`${row.section||row.source||""}|${row.code||row.message||row.text||index}`,row])).values()];
  const hasExplicitFindings=explicitErrors>0||errors.length>0;
  const browserSkipped=payload.browserSkipped===true;
  const failures=[];
  if(explicitErrors>0&&!errors.length&&!lintErrorCount&&!browserSkipped)failures.push(makeFailure("render-script-error",`${explicitErrors} errors reported by check --json`,tail,"item","runtime"));
  if(lintErrorCount>0&&!findings.some(row=>/lint/i.test(`${row.section||""} ${row.code||""}`))){
    failures.push(makeFailure("hyperframes-lint-findings",`${lintErrorCount} lint errors reported`,tail,"item","lint"));
  }
  if(browserSkipped&&lintErrorCount===0&&!findings.some(row=>/lint/i.test(`${row.section||""} ${row.code||""}`))){
    failures.push(makeFailure("chrome-start-timeout","HyperFrames check skipped the browser audit","","environment","chrome-start/timeout"));
  }
  for(const row of errors)failures.push(checkFailureForFinding(row,{browserSkipped,stderrTail:tail}));
  if(payload.ok!==true&&!failures.length)failures.push(checkFailureForFinding({section:browserSkipped?"browser":"runtime",message:"check returned ok=false"},{browserSkipped,stderrTail:tail}));
  if(exitCode!==0&&!failures.length)failures.push(makeFailure("hyperframes-check-process-failed",`HyperFrames check exited with status ${exitCode}`,tail,"environment","check-process"));
  const pass=exitCode===0&&payload.ok===true&&!browserSkipped&&!hasExplicitFindings&&failures.length===0;
  const layoutFindings=errors.filter(row=>checkCauseForFinding(row).cause==="layout");
  return{pass,reason:pass?null:failures[0]?.class||"hyperframes-check-findings",exitCode,ok:payload.ok??null,browserSkipped,errors,failures,consoleErrors,layoutFindings,detail:undefined,stderrTail:tail};
}

function copyFixtureTree(source,target){
  const visit=directory=>{for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const file=path.join(directory,entry.name);if(entry.isSymbolicLink())throw new Error(`catalog-render-project-link-forbidden: ${file}`);if(entry.isDirectory())visit(file);}};
  visit(source);fs.mkdirSync(path.dirname(target),{recursive:true});fs.cpSync(source,target,{recursive:true,dereference:false,force:true});
}

function renderCatalogFixtureGpu(options){
  const config=JSON.parse(fs.readFileSync(path.join(options.projectDir,"hyperframes.json"),"utf8"));
  const sourceWidth=Number(config.width),sourceHeight=Number(config.height);
  if(!Number.isFinite(sourceWidth)||sourceWidth<=0||!Number.isFinite(sourceHeight)||sourceHeight<=0)throw new Error("catalog-fixture-render-dimensions-invalid");
  // Keep the registry's native canvas and host dimensions. Scaling both the
  // project and #root shrinks a composition twice in HyperFrames.
  config.fps=10;
  fs.writeFileSync(path.join(options.projectDir,"hyperframes.json"),JSON.stringify(config,null,2));
  const mainRoot=path.resolve(options.root),renderBase=path.join(mainRoot,"build/runtime/catalog-fixtures/render-roots"),renderRoot=path.join(renderBase,path.basename(options.projectDir)),workerProject=path.join(renderRoot,"project"),link=path.join(renderRoot,"node_modules","hyperframes");
  if(!path.resolve(options.projectDir).startsWith(`${path.resolve(mainRoot,"build/runtime/catalog-fixtures/projects")}${path.sep}`))throw new Error("catalog-render-project-outside-fixture-root");
  fs.mkdirSync(path.dirname(link),{recursive:true});
  if(!fs.existsSync(link))fs.symlinkSync(path.join(mainRoot,"node_modules","hyperframes"),link,"junction");
  if(fs.existsSync(workerProject))boundedRemove(renderRoot,workerProject);
  copyFixtureTree(options.projectDir,workerProject);
  const workerOutput=path.join(workerProject,path.basename(options.outputFile));
  const result=renderHyperFramesGpu({...options,root:renderRoot,projectDir:workerProject,outputFile:workerOutput,fps:10});
  fs.copyFileSync(workerOutput,options.outputFile);
  return{...result,outputFile:path.relative(mainRoot,options.outputFile).replaceAll("\\","/"),bytes:fs.statSync(options.outputFile).size};
}

function validateSyntheticSlots(root,fixture){
  const failures=[];
  const slotGroups=["text","image","video","data","timing"];
  for(const type of slotGroups){
    if(!fixture.slots[type])continue;
    const selected=fixture.item.slots.filter(need=>need.type===type);
    if(!selected.length)continue;
    const validationItem={...fixture.item,slots:selected};
    const groupSlots={[type]:fixture.slots[type]};
    const assetPath=type==="image"?fixture.slots.image.file:type==="video"?fixture.slots.video.file:(fixture.installedFiles.find(row=>row.path.endsWith("placeholder.svg"))?.sourcePath);
    const evidence=buildFixtureEvidence({root,slots:groupSlots,assetPath});
    const validation=validateCatalogSlots(validationItem,groupSlots,evidence);
    if(!validation.valid)failures.push(...validation.errors.map(reason=>`${type}: ${reason}`));
  }
  return{pass:failures.length===0,failures};
}

export function classifyCatalogFailure(message,{transparentOverlay=false}={}){
  const text=String(message||"").toLowerCase();
  if(/catalog-browser-profile-cleanup-failed|browser cleanup failed/.test(text))return"catalog-browser-cleanup-failed";
  if(/webgpu|web\s*gpu|navigator\.gpu|adapter unavailable|no hardware webgpu/.test(text))return"webgpu-unavailable";
  if(/catalog-cache-asset-budget-exceeded|catalog-cache-assets-over-total-limit/.test(text))return"catalog-cache-asset-budget-exceeded";
  if(/network-asset-unlicensed/.test(text))return"network-asset-unlicensed";
  if(/font-license-not-allowed/.test(text))return"font-license-not-allowed";
  if(/external-font-license|external-fonts-present/.test(text))return"external-font-license-unverified";
  if(/frame-sampling-failed/.test(text))return"frame-sampling-failed";
  if(/lint-process/.test(text))return"lint-process-failed";
  if(/enoent|missing asset|asset missing|file not found|net::err_file_not_found|404/.test(text))return"render-missing-asset";
  if(/delayrender|composition timing|invalid duration|duration.*(?:missing|invalid|must)|seek.*timeout|check did not finish within its deadline|no progress for \d+ s after chrome was ready|hyperframes check failed before render[\s\S]{0,600}etimedout/.test(text))return"render-composition-timing";
  if(/composition uses gsap but no gsap script is loaded|gsap script (?:is )?(?:missing|not loaded)/.test(text))return"render-script-error";
  if(/referenceerror|typeerror|syntaxerror|uncaught|script error|javascript exception/.test(text))return"render-script-error";
  if(/missing_or_empty_sub_composition/.test(text))return"render-missing-asset";
  if(/text_occluded|content_overlap|layout[_ -](?:error|issue)/.test(text))return"render-layout-error";
  if(/gpu render failed/.test(text))return"gpu-render-failed";
  if(/network-isolation|connect-src|csp violation|net::err_|network request/.test(text))return"network-isolation-failed";
  if(/placeholder|unresolved template|residual text/.test(text))return"residual-placeholder-text";
  if(/slot-contract|slot .* missing|data slot/.test(text))return"slot-contract-failed";
  if(/blank|nonblank|empty frame|no visible pixels/.test(text))return transparentOverlay?"render-blank-by-design":"render-blank";
  if(/determinism|non-deterministic|frame hash/.test(text))return"non-deterministic-frames";
  return"catalog-qualification-failed";
}

function makeFailure(failureClass,reason,stderrTail="",origin="item",cause=null){
  return{class:failureClass,reason:String(reason||failureClass),stderrTail:String(stderrTail||"").slice(-4000),origin,...(cause?{cause}:{})};
}

function readDocsRouteEvidence(root,item){
  if(item?.type!=="block")return null;
  const directory=path.join(root,"build/tools/fixtures/w798/docs_route",String(item.id||""));
  const checkPath=path.join(directory,"check-summary.json"),snapshotPath=path.join(directory,"snapshot-hashes.json");
  if(!fs.existsSync(checkPath)&&!fs.existsSync(snapshotPath))return null;
  let checkSummary,snapshots;
  try{checkSummary=JSON.parse(fs.readFileSync(checkPath,"utf8"));snapshots=JSON.parse(fs.readFileSync(snapshotPath,"utf8"));}
  catch(error){throw new Error(`docs-route-evidence-invalid: ${item.id}: ${error.message}`);}
  if(checkSummary.itemHash!==item.itemHash||snapshots.itemHash!==item.itemHash)throw new Error(`docs-route-evidence-item-hash-mismatch: ${item.id}`);
  if(checkSummary.cliVersion!==HYPERFRAMES_VERSION||snapshots.cliVersion!==HYPERFRAMES_VERSION)throw new Error(`docs-route-evidence-cli-version-mismatch: ${item.id}`);
  if(checkSummary.ok!==true||checkSummary.browserSkipped===true)throw new Error(`docs-route-check-not-passing: ${item.id}`);
  const frames=Array.isArray(snapshots.frames)?snapshots.frames:[];
  if(frames.length!==4||frames.some((row,index)=>Number(row.timestampSec)!==[0.3,1.98,3.96,5.4][index]||!row.firstSha256||!row.secondSha256))throw new Error(`docs-route-snapshot-evidence-incomplete: ${item.id}`);
  const deterministic=frames.every(row=>row.firstSha256===row.secondSha256&&row.same===true)&&snapshots.deterministic===true;
  return{itemHash:item.itemHash,cliVersion:snapshots.cliVersion,check:{ok:checkSummary.ok,browserSkipped:checkSummary.browserSkipped,lintWarningCount:checkSummary.lint?.warningCount||0,historyRecord:checkSummary.historyRecord||null},deterministic,times:frames.map(row=>row.timestampSec),frames:frames.map(({timestampSec,firstSha256,secondSha256,same})=>({timestampSec,firstSha256,secondSha256,same})),evidencePath:path.relative(root,snapshotPath).replaceAll("\\","/")};
}

export async function qualifyCatalogItem({root=process.cwd(),item,registryItem,installedFiles,implementationHash=catalogQualifierImplementationHash(root),renderWrapper=renderCatalogFixtureGpu,verifyFixture=verifyGenericCatalogFixture,auditPage=auditFixturePage,lint=lintFixture,check=checkFixture,makeSheet=writeContactSheet,visualReview=reviewCatalogVisual}={}){
  const failures=[];const checks={};let fixture=null,firstFrames=[],contactSheet=null,renderedAt=new Date().toISOString(),projectToRemove=null;
  try{
    if(!item||!item.id||!item.itemHash||!Array.isArray(installedFiles)||!installedFiles.length)throw new Error("catalog-item-input-invalid");
    const docsRoute=readDocsRouteEvidence(root,item);
    if(docsRoute){
      checks.docsRoute=docsRoute;
      if(!docsRoute.deterministic){
        const failure=makeFailure("item-nondeterministic",`official HyperFrames docs route produced different snapshots for ${docsRoute.frames.filter(row=>!row.same).length} of four timestamps` ,"","item","item-nondeterministic");
        failure.evidence=docsRoute.evidencePath;
        failures.push(failure);
      }
    }
    const localization=item.assetLocalization||{status:"none",assets:[],licenses:[],failures:[]};
    checks.assets={pass:localization.status!=="failed",status:localization.status||"none",localizedAssets:localization.assets||[],licenses:localization.licenses||[],failures:localization.failures||[]};
    if(localization.status==="failed")for(const row of localization.failures||[])failures.push(makeFailure(row.class||"network-asset-unlicensed",row.reason||row.url||"asset localization failed","",row.class?.includes("budget")?"environment":"item"));
    if(localization.status==="failed"&&!failures.length)failures.push(makeFailure("network-asset-unlicensed","asset localization failed"));
    // A failed intake must stay terminal. Rendering it would ask the pinned CLI
    // to resolve the still-remote URL before the browser CSP can block it.
    if(localization.status==="failed")return{status:"FAIL",checks,failures,reasons:[...new Set(failures.map(row=>row.reason))],itemHash:item.itemHash,implementationHash,renderedAt,contactSheet:null};
    const sourceDirectory=path.join(root,"build/runtime/catalog-fixtures/sources",`${sha256(item.id).slice(0,16)}-${crypto.randomUUID().slice(0,8)}`);
    const syntheticAssets={image:"fixture-assets/placeholder.svg",video:"fixture-assets/placeholder.mp4"};
    fixture=prepareCatalogFixtureSources({root,item,registryItem,installedFiles,sourceDirectory,syntheticAssets});
    const sourceRow=installedFiles.find(row=>/\.html?$/i.test(String(row.path||row)));
    const originalHtml=fs.readFileSync(path.resolve(root,String(sourceRow.path||sourceRow)),"utf8");
    const shape=itemShape(originalHtml),ground=itemGround(item,originalHtml,item.posterGround,registryItem);
    const sourceFiles=fixture.installedFiles.filter(row=>row.sourcePath&&/\.(?:html?|css|js|mjs)$/i.test(row.path)&&fs.existsSync(path.resolve(root,row.sourcePath))).map(row=>({path:row.path,text:fs.readFileSync(path.resolve(root,row.sourcePath),"utf8")}));
    const mechanical=catalogMechanicalCriteria({item,html:originalHtml,registryItem,sourceFiles});
    checks.shape=shape;checks.ground=ground;
    checks.sourceProbe={name:"standalone-source-probe",pass:Boolean(sourceRow&&originalHtml.trim()),shape,criteria:mechanical.criteria};
    checks.variables={bound:fixture.fixtureVariableValues,content:(registryItem.variables||[]).filter(row=>row?.role==="content").map(row=>({id:row.id,value:fixture.fixtureVariableValues[row.id]})),styleAndTimingDefaultsKept:(registryItem.variables||[]).filter(row=>row?.role!=="content").map(row=>({id:row.id,role:row.role,default:row.default,bound:fixture.fixtureVariableValues[row.id]}))};
    checks.criteria={...mechanical.criteria};
    const assetPaths=createPlaceholderMedia(root,sourceDirectory,fixture.installedFiles);
    fixture.slots.image&&(fixture.slots.image.file=assetPaths.image);
    fixture.slots.video&&(fixture.slots.video.file=assetPaths.video);
    fixture.installedFiles=fixture.installedFiles.filter(row=>!row.path.endsWith("placeholder.svg")&&!row.path.endsWith("placeholder.mp4"));
    fixture.installedFiles.push({path:syntheticAssets.image,sourcePath:assetPaths.image},{path:syntheticAssets.video,sourcePath:assetPaths.video});
    for(const key of Object.keys(fixture.slots.image||{}))if(key!=="file")fixture.slots.image[key]=assetPaths.image;
    for(const key of Object.keys(fixture.slots.video||{}))if(key!=="file")fixture.slots.video[key]=assetPaths.video;
    fixture.slots.timing.durationSec=Number(registryItem.duration??item.durationSec??item.duration)||5;
    const slotCheck=validateSyntheticSlots(root,fixture);
    const dataBindingFailures=fixture.dataBinding?.failures||[];
    checks.inlineData={pass:dataBindingFailures.length===0,valuesReplaced:fixture.dataBinding?.valuesReplaced||0,failures:dataBindingFailures};
    checks.slots={pass:slotCheck.pass&&dataBindingFailures.length===0,slotCount:fixture.item.slots.length,counts:fixture.counts,failures:[...slotCheck.failures,...dataBindingFailures.map(row=>row.reason)],syntheticMarker:"FIXTURE-<slot>",role:fixture.item.decorativeOnly?"decoration":"content"};
    if(!slotCheck.pass)for(const reason of slotCheck.failures)failures.push(makeFailure(classifyCatalogFailure(reason),reason));
    if(dataBindingFailures.length)for(const row of dataBindingFailures)failures.push(makeFailure("slot-contract-failed",row.reason||"inline data fixture binding failed"));
    const brandTokens={background:ground.color,foreground:ground.inkColor||"#18181b"};
    const fixtureItem={...fixture.item,fixtureVariableValues:fixture.fixtureVariableValues,posterGround:item.posterGround||null,id:item.id,type:item.type,itemHash:item.itemHash,version:item.version||item.itemHash,dimensions:registryItem.dimensions||item.dimensions,durationSec:fixture.slots.timing.durationSec,flags:item.flags||{},factualSafetyNotes:item.factualSafetyNotes||[],category:item.category||[],tags:item.tags||[],title:item.title,description:item.description};
    const fixtureRoot="build/runtime/catalog-fixtures/projects";
    const fixtureKey=genericFixtureCacheKey(fixtureItem,brandTokens,fixture.slots);
    projectToRemove=path.resolve(root,fixtureRoot,`${sha256(item.id).slice(0,16)}-${fixtureKey.slice(0,16)}`);
    const rendered=await verifyFixture({root,item:fixtureItem,slots:fixture.slots,brandTokens,installed:{files:fixture.installedFiles},fixtureCacheKey:item.itemHash,renderWrapper,fixtureRoot});
    const projectDir=path.resolve(root,rendered.fixtureProject);
    const mountEvidence=JSON.parse(fs.readFileSync(path.join(projectDir,"catalog-mount.json"),"utf8"));
    const declaredType=String(registryItem.type||"").toLowerCase().replace(/^hyperframes:/,"");
    checks.mount={pass:mountEvidence.registryType===`hyperframes:${declaredType}`&&((declaredType==="component"&&mountEvidence.shape==="pasted-component")||(declaredType==="block"&&mountEvidence.shape==="subcomposition")),registryType:mountEvidence.registryType,method:mountEvidence.shape,sourceShape:mountEvidence.sourceShape};
    if(!checks.mount.pass)failures.push(makeFailure("catalog-mount-type-mismatch","fixture mount does not match the declared registry type"));
    const boundTextValues=[...Object.values(fixture.slots.text||{}),...stringValues(fixture.slots.data||{}),...numberValues(fixture.slots.data||{}),...Object.values(fixture.fixtureVariableValues).map(String),...fixture.shippedText];
    const isTransparentOverlay=fixture.item.decorativeOnly&&/overlay/.test(`${item.id} ${(item.tags||[]).join(" ")} ${(item.category||[]).join(" ")}`.toLowerCase());
    const network=await auditPage({root,projectDir,boundTextValues,decorativeConstants:fixture.decorativeConstants||[],transparentOverlay:isTransparentOverlay,webgpu:item.flags?.webgpu===true});
    checks.isolation={pass:network.attemptedNetworkRequests.length===0&&network.blockedRequests.length===0&&network.cspViolations.length===0,attemptedNetworkRequests:network.attemptedNetworkRequests,blockedRequests:network.blockedRequests,cspViolations:network.cspViolations,fonts:network.fonts};
    checks.domText={pass:network.leftovers.length===0,visibleNodes:network.visibleTextCount,boundSlotNodes:network.boundFixtureTextCount,leftovers:network.leftovers,shippedText:fixture.shippedText,decorativeConstants:network.decorativeConstants||[]};
    if(!checks.isolation.pass)failures.push(makeFailure("network-isolation-failed","fixture attempted or violated network access"));
    if(item.flags?.externalFonts)failures.push(makeFailure("external-font-license-unverified","external font references remain in the cached source"));
    if(!checks.domText.pass)failures.push(makeFailure("residual-placeholder-text",network.leftovers.join(" | ")));
    for(const id of ["X1","X6","X7","X8"])if(checks.criteria[id]?.pass===false){const failure=makeFailure(id==="X7"?"non-deterministic-frames":"catalog-qualification-failed",`${id}: ${checks.criteria[id].reason||"mechanical criterion failed"}`);failure.criterion=id;failures.push(failure);}
    if(item.flags?.webgpu){
      let probe;
      try{probe=await probeCatalogWebGpu({root});}
      catch(error){probe={available:false,reason:String(error?.message||error).slice(0,500),stderrTail:String(error?.stderrTail||"").slice(-4000)};}
      checks.webgpu={pass:probe.available===true,probe};
      if(!checks.webgpu.pass)failures.push(webGpuProbeFailure(checks.webgpu.probe));
    }else checks.webgpu={pass:true,skipped:true};
    const firstPath=path.resolve(root,rendered.renderPath);
    const duration=fixture.slots.timing.durationSec;
    const fractions=[0.05,0.33,0.66,0.9],timestamps=fractions.map(value=>Number((duration*value).toFixed(6)));
    if(new Set(timestamps.map(value=>value.toFixed(3))).size<4)throw new Error("frame-sampling-failed: the item's duration is too short for four distinct timestamp samples");
    renderedAt=new Date().toISOString();
    const {ffmpegPath}=resolveHyperframesBinaries();
    const firstHashes=[],frameMeasurements=[];
    for(const timestamp of timestamps){
      const frame=runFfmpegFrame(ffmpegPath,firstPath,timestamp);firstFrames.push(frame);const measured=await frameStats(frame);frameMeasurements.push(measured);firstHashes.push({timestampSec:timestamp,sha256:sha256(frame),...measured});
    }
    const psnr=firstFrames.length>1?await psnrBetweenFrames(firstFrames[0],firstFrames.at(-1)):null;
    const itemText=`${item.id} ${item.title||""} ${item.description||""} ${(item.tags||[]).join(" ")} ${(item.category||[]).join(" ")}`.toLowerCase();
    const environmentSet=/\b(?:background|backdrop|environment|wallpaper|set|scene)\b/.test(itemText);
    const n3=mechanical.deliberateStatic===true,n4=environmentSet&&psnr!==null&&psnr>=45,n5=Boolean(mechanical.recipe)&&!frameMeasurements[0].nonBlank&&frameMeasurements.slice(1).some(row=>row.nonBlank),n6=mechanical.attachment&&mechanical.markupCount===0;
    const visuallyBlank=frameMeasurements.every(row=>!row.nonBlank);
    const alphaPass=isTransparentOverlay&&network.alphaAudit?.nonBlank===true;
    const blankExemption=n3||n4||n5||n6;
    const renderPass=rendered.status==="passed"&&rendered.gpu===true&&rendered.browserGpu===true&&(isTransparentOverlay?alphaPass:!visuallyBlank||blankExemption);
    checks.criteria.N3={pass:true,applies:n3,reason:n3?"description identifies a deliberate static item":null};
    checks.criteria.N4={pass:true,applies:n4,psnrBetweenFrames:psnr,thresholdDb:45,reason:n4?"environment set has calm-set PSNR at or above threshold":null};
    checks.criteria.N5={pass:true,applies:n5,reason:n5?"first rendered sample is the recipe's rest state":null};
    checks.criteria.N6={pass:true,applies:n6,reason:n6?"attachment snippet is exempt from F3 for stillness":null};
    checks.render={pass:renderPass,gpu:rendered.gpu===true,browserGpu:rendered.browserGpu===true,renderBytes:rendered.renderBytes,frameCount:firstHashes.length,transparentOverlay:isTransparentOverlay,blankJudge:isTransparentOverlay?"alpha":"luma",alphaAudit:network.alphaAudit||null,samples:firstHashes,psnrBetweenFirstAndLastFrames:psnr,calmEnvironmentSet:environmentSet,blankExemption:n3?"N3":n4?"N4":n5?"N5":n6?"N6":null};
    if(!checks.render.pass){
      const failureClass=isTransparentOverlay?"render-blank-by-design":"render-blank";
      const failure=makeFailure(failureClass,isTransparentOverlay?"transparent overlay has no visible alpha pixels":"rendered sample frames are blank");failure.criterion="F3";failures.push(failure);
    }
    const secondPath=path.join(projectDir,"fixture-repeat.mp4");
    renderGenericCatalogFixture({root,projectDir,outputFile:secondPath,renderWrapper,requiresWebGpu:item.flags?.webgpu===true});
    const secondHashes=[],secondFrames=[];
    for(const timestamp of timestamps){const bytes=runFfmpegFrame(ffmpegPath,secondPath,timestamp);secondFrames.push(bytes);secondHashes.push({timestampSec:timestamp,sha256:sha256(bytes)});}
    const F5_SAME_FRAME_DB=45;
    const diffs=[];
    for(let index=0;index<firstHashes.length;index++){
      if(firstHashes[index].sha256===secondHashes[index]?.sha256)continue;
      const psnr=firstFrames[index]&&secondFrames[index]?await psnrBetweenFrames(firstFrames[index],secondFrames[index]):null;
      if(psnr===null||psnr<F5_SAME_FRAME_DB)diffs.push({timestampSec:firstHashes[index].timestampSec,first:firstHashes[index].sha256,second:secondHashes[index]?.sha256||null,psnr});
    }
    checks.criteria.F5={pass:diffs.length===0,criterion:"F5",reason:diffs.length?"same timestamp produced visibly different frames (PSNR below 45 dB) across independent GPU renders":null,sameFrameThresholdDb:45,first:firstHashes.map(({timestampSec,sha256})=>({timestampSec,sha256})),second:secondHashes,diffs};
    checks.determinism={pass:diffs.length===0,first:firstHashes.map(({timestampSec,sha256})=>({timestampSec,sha256})),second:secondHashes,diffs,criterion:"F5",x7Repair:{applied:Boolean(item.flags?.usesRandomUnseeded||item.flags?.usesDateNow),seed:item.flags?.usesRandomUnseeded||item.flags?.usesDateNow?Number.parseInt(String(item.itemHash).slice(0,8),16)>>>0:null}};
    if(!checks.determinism.pass){const failure=makeFailure("non-deterministic-frames",`${diffs.length} sampled frames differ between independent renders`);failure.criterion="F5";failures.push(failure);}
    checks.lint=lint(root,projectDir);
    if(!checks.lint.pass)failures.push(makeFailure(checks.lint.reason==="lint-process-failed"?"lint-process-failed":"hyperframes-lint-findings",checks.lint.detail||checks.lint.reason||"HyperFrames lint failed",checks.lint.stderrTail||"",checks.lint.origin||"item","lint"));
    checks.hyperframesCheck=check(root,projectDir);
    if(!checks.hyperframesCheck.pass){
      const typed=checks.hyperframesCheck.failures?.length?checks.hyperframesCheck.failures:[makeFailure(checks.hyperframesCheck.reason||"render-script-error","HyperFrames check did not pass its complete JSON/browser gate",checks.hyperframesCheck.stderrTail||"","item","runtime")];
      failures.push(...typed);
    }
    const sheetPath=path.join(root,"build/qualification/catalog_items/contact_sheets",`${item.id}.jpg`);
    try{contactSheet=await makeSheet(root,firstFrames,sheetPath);}catch(error){failures.push(makeFailure("contact-sheet-generation-failed",error.message,error.stderrTail||"","environment"));}
    const posterRow=fixture.installedFiles.find(row=>/preview\/poster\.(?:png|jpe?g|webp)$/i.test(row.path));
    const visual=await visualReview({root,item:fixtureItem,contactSheet:contactSheet?.path||null,contactSheetSha256:contactSheet?.sha256||null,frames:firstFrames.map((bytes,index)=>({bytes,timeSec:timestamps[index]})),posterPath:posterRow?.sourcePath||null,ground,criteria:checks.criteria,temporaryDirectory:fixture.sourceDirectory});
    checks.visualReview=visual;
    if(visual.status==="FAIL"){const failure=makeFailure("catalog-qualification-failed",visual.reason||"visual review failed F1/F3/F4");failure.criterion=(visual.checks||["F1","F3","F4"]).join("/");failures.push(failure);}
    const reasons=[...new Set(failures.map(row=>row.reason))];
    const status=failures.length?"FAIL":visual.status==="UNREVIEWED"?"UNREVIEWED":"PASS";
    return{status,checks,criteria:checks.criteria,shape,ground,variables:checks.variables,failures,reasons,itemHash:item.itemHash,implementationHash,renderedAt,contactSheet:contactSheet?.path||null,contactSheetBytes:contactSheet?.bytes||null,contactSheetSha256:contactSheet?.sha256||null,slotCompatibility:slotCheck.pass?"valid":"invalid",fixtureProject:rendered.fixtureProject,fixtureRender:rendered.renderPath};
  }catch(error){
    const message=String(error?.message||error),stderr=String(error?.stderrTail||"");
    const failureClass=classifyCatalogFailure(`${message}\n${stderr}`);
    const origin=failureClass==="webgpu-unavailable"||failureClass==="frame-sampling-failed"||failureClass==="gpu-render-failed"||failureClass==="catalog-browser-cleanup-failed"?"environment":"item";
    failures.push(makeFailure(failureClass,message,stderr,origin,failureClass==="webgpu-unavailable"?"gpu-device":failureClass==="render-layout-error"?"layout":failureClass==="render-script-error"?"runtime":null));
    if(item?.flags?.webgpu&&!checks.webgpu){
      try{const probe=await probeCatalogWebGpu({root});checks.webgpu={pass:probe.available===true,probe};if(!probe.available)failures.push(webGpuProbeFailure(probe));}
      catch(probeError){const probeReason=String(probeError?.message||probeError);checks.webgpu={pass:false,probe:{available:false,reason:probeReason,stderrTail:String(probeError?.stderrTail||"").slice(-4000)}};failures.push(webGpuProbeFailure(checks.webgpu.probe));}
    }
    return{status:"FAIL",checks:{...checks,execution:{pass:false,reason:message,stderrTail:stderr}},failures,reasons:[...new Set(failures.map(row=>row.reason))],itemHash:item?.itemHash||null,implementationHash,renderedAt,contactSheet:contactSheet?.path||null,contactSheetBytes:contactSheet?.bytes||null,contactSheetSha256:contactSheet?.sha256||null};
  }finally{
    if(projectToRemove)try{boundedRemove(path.join(root,"build/runtime/catalog-fixtures/projects"),projectToRemove);}catch{}
    if(projectToRemove)try{const renderBase=path.join(root,"build/runtime/catalog-fixtures/render-roots"),renderRoot=path.join(renderBase,path.basename(projectToRemove)),link=path.join(renderRoot,"node_modules","hyperframes");if(fs.existsSync(link)&&fs.lstatSync(link).isSymbolicLink()){if(process.platform==="win32")fs.rmdirSync(link);else fs.unlinkSync(link);}boundedRemove(renderBase,renderRoot);}catch{}
    if(fixture?.sourceDirectory)try{boundedRemove(path.join(root,"build/runtime/catalog-fixtures/sources"),fixture.sourceDirectory);}catch{}
  }
}
