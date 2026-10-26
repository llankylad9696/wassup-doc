import crypto from "node:crypto";
import {parse as parseJavaScript} from "acorn";
import fs from "node:fs";
import {createRequire} from "node:module";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {verifyGenericCatalogFixture,renderGenericCatalogFixture,validateCatalogSlots,genericFixtureCacheKey} from "./hyperframes_catalog.mjs";
import {renderHyperFramesGpu} from "./hyperframes_render_wrapper.mjs";
import {hyperframesBrowserLaunchArgs,resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";
import {catalogIsolationCsp} from "./generic_catalog_emission.mjs";
import {catalogQualifierImplementationHash} from "./catalog_qualification_identity.mjs";

export const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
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

export function deriveCatalogItemFields({row, registryItem, files = []} = {}) {
  const sourceFiles = htmlFiles(files);
  const fullText = files.map(file => file.text ?? file.bytes?.toString("utf8") ?? "").join("\n");
  let visibleIndex=0;
  const visible=sourceFiles.flatMap(file=>readVisibleTextLiterals(file.text).rows.map(slot=>({
    type:"text",key:`text-${String(++visibleIndex).padStart(4,"0")}`,sourcePath:normalizeRelative(file.path),valueType:slot.numeric?"number":"string",source:"visible-dom-text",
  })));
  const declared = Array.isArray(registryItem?.variables) ? registryItem.variables : [];
  const variables = declared.filter(value => value && typeof value.id === "string").map(value => ({
    type:["image"].includes(value.type)?"image":(["number"].includes(value.type)?"text":"text"),
    key:`variable-${value.id}`, sourcePath:"registry-item.json", source:"declared-variable", valueType:value.type || "string", role:value.role || "content", defaultHash:sha256(String(value.default ?? "")),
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
  const scriptDetails = scriptDataDetails(sourceFiles);
  const slots = [...visible, ...variables, ...mediaSlots, ...scriptDetails].filter(slot => slot.type !== "network");
  const slotTypes = unique(slots.map(slot => slot.type));
  const flags = {
    usesRandomUnseeded:/\bMath\s*\.\s*random\s*\(/.test(fullText),
    usesDateNow:/\bDate\s*\.\s*now\s*\(|\bnew\s+Date\s*\(\s*\)/.test(fullText),
    network:/\b(?:fetch\s*\(|XMLHttpRequest|WebSocket\s*\()|(?:https?|wss?|ftp):\/\/|(?:src|href)\s*=\s*["']?\/\/|url\(\s*["']?\/\//i.test(fullText),
    externalFonts:/(?:@import\s+(?:url\()?\s*["']?https?:|@font-face[\s\S]{0,600}?url\(\s*["']?https?:|fonts\.googleapis\.com|fonts\.gstatic\.com)/i.test(fullText),
    webgpu:/\bnavigator\s*\.\s*gpu\b|\bwebgpu\b/i.test(fullText),
    webgl:/\bWebGL(?:2)?RenderingContext\b|\bexperimental-webgl\b|\bwebgl2?\b/i.test(fullText),
  };
  const dimensions = registryItem?.dimensions || row?.dimensions || null;
  const durationSec = Number(registryItem?.duration ?? row?.duration ?? 0) || null;
  const familyTags = unique(tags.map(value => String(value).trim().toLowerCase()).filter(Boolean)).sort();
  const contentBearing = slots.some(slot => slot.type === "text" || slot.type === "image" || slot.valueType === "number" || slot.shape === "inline-numeric-literals");
  const fileHashes = files.map(file => ({path:normalizeRelative(file.path), sha256:file.sha256 || sha256(file.bytes || file.text || "")})).sort((a,b)=>a.path.localeCompare(b.path));
  return {kind:String(row?.type || registryItem?.type || "").toLowerCase().replace(/^hyperframes:/,""),dimensions,durationSec,families:familyTags,slots,slotTypes,contentBearing,flags,fileHashes};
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
  for (const file of installedFiles) {
    const relative = normalizeRelative(file.path || file);
    const source = path.resolve(root,relative);
    const target = path.resolve(sourceDirectory,relative);
    if (!source.startsWith(`${path.resolve(root)}${path.sep}`) || !fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error(`catalog-fixture-source-missing: ${relative}`);
    if (!target.startsWith(`${path.resolve(sourceDirectory)}${path.sep}`)) throw new Error(`catalog-fixture-source-unsafe: ${relative}`);
    fs.mkdirSync(path.dirname(target),{recursive:true}); fs.copyFileSync(source,target); copied.push({path:path.relative(root,target).replaceAll("\\","/"),sourcePath:relative});
  }
  const html = copied.find(row => /\.html?$/i.test(row.sourcePath));
  if (!html) throw new Error("catalog-fixture-source-missing: registry item has no HTML file");
  const htmlFile = path.resolve(root,html.path);
  let sourceHtml = fs.readFileSync(htmlFile,"utf8");
  const slots = {text:{},image:{},video:{},data:{},timing:{startSec:0,durationSec:Math.max(1,Number(item.durationSec)||Number(item.duration)||5)}};
  const details = Array.isArray(item.slots) ? item.slots : [];
  let textCount=0, imageCount=0, videoCount=0;
  const idFor = (type,index) => `${type}-${String(index).padStart(3,"0")}`;
  const genericRefs=[...sourceHtml.matchAll(/data-hf-slot\s*=\s*(["'])(text|image|video|data|timing):([A-Za-z0-9_.-]+)\1|\{\{\s*(text|image|video|data|timing)\.([A-Za-z0-9_.-]+)\s*\}\}/gi)].map(match=>({type:(match[2]||match[4]).toLowerCase(),key:match[3]||match[5]}));
  for(const {type,key} of genericRefs){
    if(type==="text")slots.text[key]=`FIXTURE-${key}`;
    else if(type==="image")slots.image[key]=syntheticAssets.image;
    else if(type==="video")slots.video[key]=syntheticAssets.video;
    else if(type==="data")slots.data[key]=key==="rows"?[{label:"FIXTURE-data-row",value:1}]:"FIXTURE-data";
  }
  const sourceDataDetails=details.filter(row=>row.type==="data");
  if(sourceDataDetails.length||genericRefs.some(row=>row.type==="data")){
    slots.data.sourceId="FIXTURE-SOURCE";
    slots.data.claimKey="fixture-data";
    slots.data.rows=[{label:"FIXTURE-data-row",value:1}];
  }
  const protectedBlocks=[];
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
    const key=idFor("text",++textCount); slots.text[key]=`FIXTURE-${key}`;
    const element=svgDepth>0?"tspan":"span";
    htmlOut+=`<${element} data-hf-slot="text:${key}">${token}</${element}>`;
  }
  sourceHtml=htmlOut;
  const dataBinding=replaceInlineDataValues(sourceHtml,{sourcePath:html.sourcePath,dataDetails:sourceDataDetails,fixtureData:slots.data});
  sourceHtml=dataBinding.html;
  if(sourceDataDetails.length){
    sourceHtml=sourceHtml.replace(/<body\b[^>]*>/i,match=>`${match}<script type="application/json" data-hf-slot="data:rows">{}</script>`);
  }
  const variableValues = Array.isArray(registryItem?.variables) ? registryItem.variables : [];
  for(const variable of variableValues){
    if(variable.type==="image") slots.image[`variable-${variable.id}`]=syntheticAssets.image;
    else if(variable.type==="number"||variable.type==="string"||variable.type==="enum") slots.text[`variable-${variable.id}`]=`FIXTURE-variable-${variable.id}`;
  }
  if(Object.keys(slots.image).length)slots.image.file=syntheticAssets.image;
  if(Object.keys(slots.video).length)slots.video.file=syntheticAssets.video;
  const variablePlaceholders=variableValues.map(variable=>{
    if(variable.type==="image")return `<img hidden data-hf-slot="image:variable-${htmlEscape(variable.id)}">`;
    if(["number","string","enum"].includes(variable.type)&&variable.role==="content")return `<span hidden data-hf-slot="text:variable-${htmlEscape(variable.id)}"></span>`;
    return "";
  }).join("");
  if(variablePlaceholders)sourceHtml=sourceHtml.replace(/<body\b[^>]*>/i,match=>`${match}${variablePlaceholders}`);
  const variablesMatch=/data-composition-variables\s*=\s*(["'])([\s\S]*?)\1/i.exec(sourceHtml);
  if(variablesMatch){
    try{
      const vars=JSON.parse(variablesMatch[2].replaceAll("&quot;",'"').replaceAll("&#39;","'").replaceAll("&amp;","&"));
      for(const variable of vars){
        if(variable.role==="content"&&["string","enum","number"].includes(variable.type)) variable.default=`FIXTURE-variable-${variable.id}`;
        if(variable.type==="image") variable.default=syntheticAssets.image;
      }
      const encoded=JSON.stringify(vars).replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
      sourceHtml=sourceHtml.replace(variablesMatch[0],`data-composition-variables='${encoded}'`);
    }catch{}
  }
  const strictFixtureCsp=catalogIsolationCsp().replace("font-src 'self' data:","font-src 'self' file: data:");
  sourceHtml=replaceCssCsp(sourceHtml,strictFixtureCsp);
  fs.writeFileSync(htmlFile,sourceHtml);
  const slotNeeds=[...new Set(details.map(row=>row.type).filter(type=>["text","image","video","audio","data","timing"].includes(type)))].map(type=>({type:type==="audio"?"video":type,required:true,source:"registry-derived"}));
  if(textCount&&!slotNeeds.some(row=>row.type==="text"))slotNeeds.push({type:"text",required:true,source:"visible-dom-text"});
  if(imageCount&&!slotNeeds.some(row=>row.type==="image"))slotNeeds.push({type:"image",required:true,source:"media-src"});
  if(videoCount&&!slotNeeds.some(row=>row.type==="video"))slotNeeds.push({type:"video",required:true,source:"media-src"});
  if(sourceDataDetails.length&&!slotNeeds.some(row=>row.type==="data"))slotNeeds.push({type:"data",required:true,source:"inline-data"});
  for(const type of ["text","image","video","data"])if(!Object.keys(slots[type]).length)delete slots[type];
  const decorativeConstants=Array.isArray(registryItem?.decorativeConstants)?registryItem.decorativeConstants.map(value=>String(value).trim()).filter(Boolean):[];
  return {sourceDirectory,htmlFile,installedFiles:[...copied.map(row=>({path:row.path})),{path:path.relative(root,path.resolve(sourceDirectory,syntheticAssets.image)).replaceAll("\\","/")},{path:path.relative(root,path.resolve(sourceDirectory,syntheticAssets.video)).replaceAll("\\","/")}],slots,item:{...item,slots:slotNeeds},counts:{text:textCount,image:imageCount,video:videoCount,data:sourceDataDetails.length},dataBinding,decorativeConstants};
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
  return /<head\b[^>]*>/i.test(html)?String(html).replace(/<head\b[^>]*>/i,match=>`${match}${meta}`):`<!doctype html><html><head>${meta}</head><body>${html}</body></html>`;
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

function runFfmpegFrame(ffmpegPath,videoPath,seconds){
  const result=spawnSync(ffmpegPath,["-hide_banner","-loglevel","error","-ss",Number(seconds).toFixed(3),"-i",videoPath,"-frames:v","1","-f","image2pipe","-vcodec","png","pipe:1"],{encoding:null,timeout:30000,maxBuffer:24*1024*1024,shell:false,windowsHide:true});
  if(result.error||result.status!==0||!result.stdout?.length)throw new Error("frame-sampling-failed");
  return result.stdout;
}

async function frameStats(buffer){
  const sharp=(await import("sharp")).default;
  const stats=await sharp(buffer).stats();
  const stdev=Math.max(...stats.channels.map(channel=>Number(channel.stdev)||0));
  return{nonBlank:stdev>1.1,stdev:Number(stdev.toFixed(3)),width:stats.channels.length?undefined:undefined};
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

async function auditFixturePage({root,projectDir,boundTextValues=[],decorativeConstants=[]}){
  const require=createRequire(path.join(root,"package.json"));
  const puppeteer=require("puppeteer-core");
  const {browserPath}=resolveHyperframesBinaries();
  const browser=await puppeteer.launch({executablePath:browserPath,headless:true,args:hyperframesBrowserLaunchArgs([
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
    return{pass:networkOk&&leftovers.length===0,attemptedNetworkRequests:[...attempts],blockedRequests:[...blocked],cspViolations:violations,fonts,visibleTextCount:allTexts.length,boundFixtureTextCount:textAudit.boundFixtureTextCount,decorativeConstants:textAudit.decorativeConstants,leftovers};
  }finally{await browser.close();}
}

function lintFixture(root,projectDir){
  const installed=JSON.parse(fs.readFileSync(path.join(root,"node_modules/hyperframes/package.json"),"utf8"));
  const cli=path.resolve(root,"node_modules/hyperframes",typeof installed.bin==="string"?installed.bin:installed.bin?.hyperframes||"bin/hyperframes.mjs");
  const result=spawnSync(process.execPath,[cli,"lint",projectDir,"--json"],{cwd:root,encoding:"utf8",timeout:120000,maxBuffer:8*1024*1024,shell:false,windowsHide:true,env:{...process.env,npm_config_offline:"true",npm_config_ignore_scripts:"true"}});
  if(result.error)return{pass:false,reason:"lint-process-error",detail:String(result.error.message).slice(0,1000)};
  let payload=null;try{payload=JSON.parse(String(result.stdout||"").trim().split(/\r?\n/).filter(Boolean).at(-1));}catch{}
  const errors=Number(payload?.errorCount??payload?.summary?.errors??payload?.errors??0);
  return{pass:result.status===0&&errors===0,reason:result.status!==0&&errors===0?"lint-process-failed":errors===0?null:"lint-findings",errors,warnings:Number(payload?.summary?.warnings??payload?.warnings??0),detail:result.status!==0?String(result.stdout||result.stderr||"").slice(0,1600):undefined};
}

function copyFixtureTree(source,target){
  const visit=directory=>{for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const file=path.join(directory,entry.name);if(entry.isSymbolicLink())throw new Error(`catalog-render-project-link-forbidden: ${file}`);if(entry.isDirectory())visit(file);}};
  visit(source);fs.mkdirSync(path.dirname(target),{recursive:true});fs.cpSync(source,target,{recursive:true,dereference:false,force:true});
}

function renderCatalogFixtureGpu(options){
  const index=path.join(options.projectDir,"index.html");
  const config=JSON.parse(fs.readFileSync(path.join(options.projectDir,"hyperframes.json"),"utf8"));
  config.width=640;config.height=360;config.fps=10;
  fs.writeFileSync(path.join(options.projectDir,"hyperframes.json"),JSON.stringify(config,null,2));
  const rootAttributes=`data-composition-id="catalog-fixture-entry" data-start="0" data-duration="${Math.max(1,Number(config.duration)||8)}" data-width="640" data-height="360" data-no-timeline`;
  let html=fs.readFileSync(index,"utf8");
  if(!/<main\b/i.test(html))throw new Error("catalog-fixture-entry-root-missing");
  html=html.replace(/<main\b([^>]*)>/i,(_match,attributes)=>`<main${attributes} ${rootAttributes}>`).replace(/\.brand-fixture\s*\{/i,match=>`${match}transform:scale(.333333);transform-origin:top left;`);
  fs.writeFileSync(index,html);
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
    const assetPath=type==="image"?fixture.slots.image.file:type==="video"?fixture.slots.video.file:(fixture.installedFiles.find(row=>row.path.endsWith("placeholder.svg"))?.path);
    const evidence=buildFixtureEvidence({root,slots:groupSlots,assetPath});
    const validation=validateCatalogSlots(validationItem,groupSlots,evidence);
    if(!validation.valid)failures.push(...validation.errors.map(reason=>`${type}: ${reason}`));
  }
  return{pass:failures.length===0,failures};
}

export async function qualifyCatalogItem({root=process.cwd(),item,registryItem,installedFiles,implementationHash=catalogQualifierImplementationHash(root),renderWrapper=renderCatalogFixtureGpu,verifyFixture=verifyGenericCatalogFixture,auditPage=auditFixturePage,lint=lintFixture,makeSheet=writeContactSheet}={}){
  const reasons=[];const checks={};let fixture=null,firstFrames=[],contactSheet=null,renderedAt=new Date().toISOString(),projectToRemove=null;
  try{
    if(!item||!item.id||!item.itemHash||!Array.isArray(installedFiles)||!installedFiles.length)throw new Error("catalog-item-input-invalid");
    const sourceDirectory=path.join(root,"build/runtime/catalog-fixtures/sources",`${item.id}-${crypto.randomUUID()}`);
    const syntheticAssets={image:"fixture-assets/placeholder.svg",video:"fixture-assets/placeholder.mp4"};
    fixture=prepareCatalogFixtureSources({root,item,registryItem,installedFiles,sourceDirectory,syntheticAssets});
    const assetPaths=createPlaceholderMedia(root,sourceDirectory,fixture.installedFiles);
    fixture.slots.image&&(fixture.slots.image.file=assetPaths.image);
    fixture.slots.video&&(fixture.slots.video.file=assetPaths.video);
    fixture.installedFiles=fixture.installedFiles.filter(row=>!row.path.endsWith("placeholder.svg")&&!row.path.endsWith("placeholder.mp4"));
    fixture.installedFiles.push({path:assetPaths.image},{path:assetPaths.video});
    for(const [key,value] of Object.entries(fixture.slots.image||{}))if(key!=="file")fixture.slots.image[key]=assetPaths.image;
    for(const [key,value] of Object.entries(fixture.slots.video||{}))if(key!=="file")fixture.slots.video[key]=assetPaths.video;
    fixture.slots.timing.durationSec=Math.max(1,Number(item.durationSec)||Number(registryItem.duration)||5);
    const slotCheck=validateSyntheticSlots(root,fixture);
    const dataBindingFailures=fixture.dataBinding?.failures||[];
    checks.inlineData={pass:dataBindingFailures.length===0,valuesReplaced:fixture.dataBinding?.valuesReplaced||0,failures:dataBindingFailures};
    checks.slots={pass:slotCheck.pass&&dataBindingFailures.length===0,slotCount:fixture.item.slots.length,counts:fixture.counts,failures:[...slotCheck.failures,...dataBindingFailures.map(row=>row.reason)],syntheticMarker:"FIXTURE-<slot>"};
    if(!slotCheck.pass)reasons.push(...slotCheck.failures.map(reason=>`slot-contract-failed: ${reason}`));
    if(dataBindingFailures.length)reasons.push("inline-data-fixture-binding-failed");
    const brandTokens={...NEUTRAL_BRAND};
    const fixtureItem={...fixture.item,id:item.id,type:item.type,itemHash:item.itemHash,version:item.version||item.itemHash,dimensions:item.dimensions,durationSec:item.durationSec};
    const fixtureRoot="build/runtime/catalog-fixtures/projects";
    projectToRemove=path.resolve(root,fixtureRoot,`${item.id}-${genericFixtureCacheKey(fixtureItem,brandTokens,fixture.slots).slice(0,16)}`);
    const rendered=await verifyFixture({root,item:fixtureItem,slots:fixture.slots,brandTokens,installed:{files:fixture.installedFiles},fixtureCacheKey:item.itemHash,renderWrapper,fixtureRoot});
    const projectDir=path.resolve(root,rendered.fixtureProject);
    const boundTextValues=[...Object.values(fixture.slots.text||{}),...stringValues(fixture.slots.data||{}),...numberValues(fixture.slots.data||{})];
    const network=await auditPage({root,projectDir,boundTextValues,decorativeConstants:fixture.decorativeConstants||[]});
    checks.isolation={pass:network.attemptedNetworkRequests.length===0&&network.blockedRequests.length===0&&network.cspViolations.length===0,attemptedNetworkRequests:network.attemptedNetworkRequests,blockedRequests:network.blockedRequests,cspViolations:network.cspViolations,fonts:network.fonts};
    checks.domText={pass:network.leftovers.length===0,visibleNodes:network.visibleTextCount,boundSlotNodes:network.boundFixtureTextCount,leftovers:network.leftovers,decorativeConstants:network.decorativeConstants||[]};
    if(!checks.isolation.pass)reasons.push("network-isolation-failed");
    if(item.flags?.externalFonts)reasons.push("external-fonts-present");
    if(!checks.domText.pass)reasons.push("residual-placeholder-text");
    const firstPath=path.resolve(root,rendered.renderPath);
    const duration=Math.max(1,Number(item.durationSec)||fixture.slots.timing.durationSec);
    const fractions=[0.1,0.5,0.9],timestamps=fractions.map(value=>Number((duration*value).toFixed(3)));
    renderedAt=new Date().toISOString();
    const {ffmpegPath}=resolveHyperframesBinaries();
    const firstHashes=[];let allNonBlank=true;
    for(const timestamp of timestamps){
      const frame=runFfmpegFrame(ffmpegPath,firstPath,timestamp);firstFrames.push(frame);const measured=await frameStats(frame);firstHashes.push({timestampSec:timestamp,sha256:sha256(frame),...measured});if(!measured.nonBlank)allNonBlank=false;
    }
    checks.render={pass:rendered.status==="passed"&&rendered.gpu===true&&allNonBlank,gpu:rendered.gpu===true,renderBytes:rendered.renderBytes,samples:firstHashes};
    if(!checks.render.pass)reasons.push("render-failed-or-blank");
    const secondPath=path.join(projectDir,"fixture-repeat.mp4");
    const repeat=renderGenericCatalogFixture({root,projectDir,outputFile:secondPath,renderWrapper});
    const secondHashes=[];
    for(const timestamp of timestamps)secondHashes.push({timestampSec:timestamp,sha256:sha256(runFfmpegFrame(ffmpegPath,secondPath,timestamp))});
    const diffs=firstHashes.filter((row,index)=>row.sha256!==secondHashes[index]?.sha256).map((row,index)=>({timestampSec:row.timestampSec,first:row.sha256,second:secondHashes[index]?.sha256||null}));
    checks.determinism={pass:diffs.length===0,first:firstHashes.map(({timestampSec,sha256})=>({timestampSec,sha256})),second:secondHashes,diffs};
    if(!checks.determinism.pass)reasons.push("non-deterministic-frames");
    checks.lint=lint(root,projectDir);
    if(!checks.lint.pass)reasons.push(checks.lint.reason||"hyperframes-lint-failed");
    const sheetPath=path.join(root,"build/qualification/catalog_items/contact_sheets",`${item.id}.jpg`);
    try{contactSheet=await makeSheet(root,firstFrames,sheetPath);}catch(error){reasons.push(String(error.message).startsWith("contact-sheet")?error.message:"contact-sheet-failed");}
    return{status:reasons.length?"FAIL":"PASS",checks,reasons:[...new Set(reasons)],itemHash:item.itemHash,implementationHash,renderedAt,contactSheet:contactSheet?.path||null,contactSheetBytes:contactSheet?.bytes||null,contactSheetSha256:contactSheet?.sha256||null,slotCompatibility:slotCheck.pass?"valid":"invalid",fixtureProject:rendered.fixtureProject,fixtureRender:rendered.renderPath};
  }catch(error){
    const message=String(error?.message||error);
    const reason=item?.flags?.webgpu&&/webgpu|web\s*gpu|navigator\.gpu|adapter unavailable|no adapter/i.test(message)?"webgpu-unavailable":message.split(":")[0].slice(0,100)||"catalog-qualification-failed";
    reasons.push(reason);
    return{status:"FAIL",checks:{...checks,execution:{pass:false,reason}},reasons:[...new Set(reasons)],itemHash:item?.itemHash||null,implementationHash,renderedAt,contactSheet:contactSheet?.path||null,contactSheetBytes:contactSheet?.bytes||null,contactSheetSha256:contactSheet?.sha256||null};
  }finally{
    if(projectToRemove)try{boundedRemove(path.join(root,"build/runtime/catalog-fixtures/projects"),projectToRemove);}catch{}
    if(projectToRemove)try{const renderBase=path.join(root,"build/runtime/catalog-fixtures/render-roots"),renderRoot=path.join(renderBase,path.basename(projectToRemove)),link=path.join(renderRoot,"node_modules","hyperframes");if(fs.existsSync(link)&&fs.lstatSync(link).isSymbolicLink()){if(process.platform==="win32")fs.rmdirSync(link);else fs.unlinkSync(link);}boundedRemove(renderBase,renderRoot);}catch{}
    if(fixture?.sourceDirectory)try{boundedRemove(path.join(root,"build/runtime/catalog-fixtures/sources"),fixture.sourceDirectory);}catch{}
  }
}
