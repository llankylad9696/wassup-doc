import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {registryComponentMarkup} from "./generic_catalog_emission.mjs";

// UPSTREAM-DOCS: https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes-registry/references/wiring-components.md ; https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes-registry/references/wiring-blocks.md ; https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes-registry/references/component-quality-bar.md — mount components by pasting and blocks by composition source.

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const SCAFFOLD_FIXTURE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../fixtures/w798");
// Escapes both quote kinds: variable JSON is written into single-quoted attributes (an apostrophe in "What's" ended the attribute).
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
const normalize = value => String(value || "").replaceAll("\\", "/");
const VALID_COLOR_NAMES = new Map([["black","000000"],["white","ffffff"],["transparent",null],["navy","000080"],["purple","800080"],["gray","808080"],["grey","808080"],["silver","c0c0c0"],["maroon","800000"],["teal","008080"],["olive","808000"],["lime","00ff00"],["yellow","ffff00"],["red","ff0000"],["blue","0000ff"],["fuchsia","ff00ff"],["aqua","00ffff"]]);

function decodeHtml(value) {
  return String(value).replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'").replace(/&amp;/gi,"&");
}

function stripComments(html) {
  return String(html || "").replace(/<!--[\s\S]*?-->/g, "");
}

function getAttribute(source, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`\\b${escaped}\\s*=\\s*(?:([\"'])([\\s\\S]*?)\\1|([^\\s>]+))`, "i").exec(source);
  return match ? decodeHtml(match[2] ?? match[3] ?? "") : null;
}

function parseColor(value) {
  const input = String(value || "").trim().toLowerCase();
  let hex = input.startsWith("#") ? input.slice(1) : VALID_COLOR_NAMES.get(input);
  if (hex === null || hex === undefined) {
    const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,[^)]*)?\s*\)$/.exec(input);
    if (rgb) hex = rgb.slice(1,4).map(part => Math.max(0,Math.min(255,Number(part))).toString(16).padStart(2,"0")).join("");
  }
  if (!hex || !/^(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex)) return null;
  if (hex.length === 3 || hex.length === 4) hex = [...hex.slice(0,3)].map(char => char + char).join("");
  hex = hex.slice(0,6).toLowerCase();
  const channels = [0,2,4].map(index => Number.parseInt(hex.slice(index,index+2),16)/255).map(value => value <= 0.04045 ? value/12.92 : ((value+0.055)/1.055)**2.4);
  return {hex:`#${hex}`,luminance:0.2126*channels[0]+0.7152*channels[1]+0.0722*channels[2]};
}

function colorFromExpression(expression) {
  const value = String(expression || "").trim();
  const direct = parseColor(value);
  if (direct) return direct;
  const fallback = /var\(\s*--[\w-]+\s*,\s*([^,)]+)\s*\)/i.exec(value);
  return fallback ? parseColor(fallback[1]) : null;
}

function declaredVariables(html, registryItem) {
  const rows = Array.isArray(registryItem?.variables) ? registryItem.variables : [];
  const match = /\bdata-composition-variables\s*=\s*(["'])([\s\S]*?)\1/i.exec(String(html || ""));
  if (!match) return rows;
  try {
    const parsed = JSON.parse(decodeHtml(match[2]));
    const byId=new Map(rows.filter(row=>row?.id).map(row=>[row.id,row]));
    for(const row of Array.isArray(parsed)?parsed:[])if(row?.id)byId.set(row.id,{...byId.get(row.id),...row});
    return [...byId.values()];
  } catch {
    return [...new Map(rows.filter(row=>row?.id).map(row=>[row.id,row])).values()];
  }
}

/** Shape is determined only by whether uncommented source declares a composition id. */
export function itemShape(html) {
  const source = stripComments(html);
  const match = /\bdata-composition-id\s*=\s*(["'])(.*?)\1|\bdata-composition-id\s*=\s*([^\s>]+)/i.exec(source);
  const compositionId = match ? decodeHtml(match[2] ?? match[3] ?? "").trim() : null;
  return compositionId ? {kind:"subcomposition",compositionId} : {kind:"snippet",compositionId:null};
}

/**
 * Select the qualification canvas in the order fixed by W771. The returned source is kept in
 * every qualification record so a later reviewer can tell which evidence supplied the ground.
 */
export function itemGround(item, html, posterGround = null, registryItem = null) {
  const clean = stripComments(html);
  const variables = declaredVariables(clean, registryItem);
  const tokens = ["--hf-ui-canvas","--_hf-ui-canvas"];
  for (const token of tokens) {
    const declared = variables.find(row => row?.id === token.slice(2) && row?.default !== undefined);
    const cssValue = new RegExp(`${token.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}\\s*:\\s*([^;}]+)`,"i").exec(clean)?.[1];
    const color = colorFromExpression(declared?.default ?? cssValue);
    if (color) return {color:color.hex,source:`item-canvas-token-default:${token}`,inkColor:null,inkSource:null};
  }
  const customGrounds = [...clean.matchAll(/--([\w-]*(?:ground|canvas|background)[\w-]*)\s*:\s*([^;}]+)/gi)];
  for (const [, name, cssValue] of customGrounds) {
    const declared = variables.find(row => row?.id === name && row?.default !== undefined);
    const color = colorFromExpression(declared?.default ?? cssValue);
    if (color) return {color:color.hex,source:`item-canvas-token-default:--${name}`,inkColor:null,inkSource:null};
  }
  const poster = parseColor(posterGround || item?.posterGround);
  if (poster) return {color:poster.hex,source:"official-preview-poster-dominant-edge",inkColor:null,inkSource:null};

  let ink = null, inkSource = null;
  for (const token of ["--hf-ui-ink","--_hf-ui-ink","--hf-ink","--_hf-ink","--fg"]) {
    const declared = variables.find(row => row?.id === token.slice(2) && row?.default !== undefined);
    const cssValue = new RegExp(`${token.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}\\s*:\\s*([^;}]+)`,"i").exec(clean)?.[1];
    const candidate = colorFromExpression(declared?.default ?? cssValue);
    if (candidate) {ink=candidate;inkSource=`item-ink-token:${token}`;break;}
  }
  if (!ink) {
    const colorProperty = /(?:^|[;{])\s*(?:color|fill)\s*:\s*([^;}]+)/i.exec(clean)?.[1];
    ink = colorFromExpression(colorProperty);
    if (ink) inkSource="item-ink-style";
  }
  if (!ink) {ink=parseColor("#18181b");inkSource="catalog-default-dark-ink-assumption";}
  const darkInk = ink.luminance >= 0.5;
  return {color:darkInk?"#1b1230":"#fcfcfd",source:`registry-shipped-ground:${darkInk?"bold-dark":"neutral-light"}`,inkColor:ink.hex,inkSource};
}

function boundedDuration(item, registryItem) {
  const value = Number(registryItem?.duration ?? item?.durationSec ?? item?.duration);
  return Number.isFinite(value) && value > 0 ? Number(value.toFixed(3)) : 5;
}

function validDimension(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : fallback;
}

function variablesAttribute(variables) {
  if (!Array.isArray(variables) || !variables.length) return "";
  return ` data-composition-variables='${escapeHtml(JSON.stringify(variables))}'`;
}

function valuesAttribute(values) {
  if (!values || !Object.keys(values).length) return "";
  return ` data-variable-values='${escapeHtml(JSON.stringify(values))}'`;
}

export function fixtureContentVariableValues(variables = []) {
  const values = {};
  for (const variable of Array.isArray(variables) ? variables : []) {
    if (!variable || variable.role !== "content" || typeof variable.id !== "string") continue;
    const type = String(variable.type || "string");
    const fallback = variable.default;
    if (type === "string") {
      // The item is judged as designed (quality bar: "mounted by itself ... with its recipe applied"): the declared default is
      // bound through data-variable-values. Synthetic "XXXX" text broke structured strings (agent-cursor's steps list).
      const defaultText = String(fallback ?? "");
      const declaredMax = Number(variable.maxLength);
      values[variable.id] = Number.isFinite(declaredMax) && declaredMax >= 0 ? defaultText.slice(0, declaredMax) : defaultText;
    } else if (type === "number") {
      let number = Number(fallback);
      if (!Number.isFinite(number)) continue;
      if (Number.isFinite(Number(variable.min))) number = Math.max(number,Number(variable.min));
      if (Number.isFinite(Number(variable.max))) number = Math.min(number,Number(variable.max));
      values[variable.id] = number;
    } else if (type === "enum") {
      const options = Array.isArray(variable.options) ? variable.options.map(row => row?.value).filter(value => value !== undefined) : [];
      const defaultValue = options.length && !options.some(value => String(value) === String(fallback)) ? options[0] : (fallback ?? options[0]);
      if (defaultValue !== undefined) {
        const defaultLength = String(fallback ?? defaultValue).length;
        values[variable.id] = String(defaultValue).length <= defaultLength ? defaultValue : (options.find(value => String(value).length <= defaultLength) ?? fallback);
      }
    }
  }
  return values;
}

function valueFitsDeclaration(variable, value) {
  if (value === undefined || value === null) return false;
  if (variable.type === "enum") return !Array.isArray(variable.options) || variable.options.some(option => String(option?.value ?? option) === String(value));
  if (variable.type === "number") {
    const number = Number(value);
    return Number.isFinite(number) && (!Number.isFinite(Number(variable.min)) || number >= Number(variable.min)) && (!Number.isFinite(Number(variable.max)) || number <= Number(variable.max));
  }
  if (variable.type === "string") return typeof value === "string" && (!Number.isFinite(Number(variable.maxLength)) || value.length <= Number(variable.maxLength));
  return true;
}

/** Bind declared control variables from matching brand tokens or their registry defaults. */
export function registryFixtureVariableValues(variables = [], brandTokens = {}, contentValues = fixtureContentVariableValues(variables)) {
  const values = {...contentValues};
  const tokens = new Map(Object.entries(brandTokens || {}).map(([key, value]) => [key.toLowerCase(), value]));
  for (const variable of Array.isArray(variables) ? variables : []) {
    if (!variable || typeof variable.id !== "string" || variable.role === "content") continue;
    const brand = variable.role === "style" ? tokens.get(variable.id.toLowerCase()) : undefined;
    const candidate = valueFitsDeclaration(variable, brand) ? brand : variable.default;
    if (valueFitsDeclaration(variable, candidate)) values[variable.id] = candidate;
  }
  return values;
}

function scaffoldResolution(width, height) {
  if (width === height) return "square";
  return width > height ? "landscape" : "portrait";
}

function setAttribute(tag, name, value) {
  const escaped = escapeHtml(value);
  const pattern = new RegExp(`\\b${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "i");
  return pattern.test(tag) ? tag.replace(pattern, `${name}="${escaped}"`) : tag.replace(/>$/, ` ${name}="${escaped}">`);
}

function rootDocument({root, item, duration, width, height, ground, requiresWebGpu, body, rootVariables = "", hostTimeline = ""}) {
  const rootId = "main";
  const background = ground.color;
  const foreground = ground.inkColor || "#18181b";
  const fixturePath = path.join(SCAFFOLD_FIXTURE_ROOT, `${scaffoldResolution(width,height)}.html`);
  if (!fs.existsSync(fixturePath)) throw new Error(`catalog-fixture-scaffold-missing: ${fixturePath}`);
  let html = fs.readFileSync(fixturePath, "utf8");
  const viewport = /(<meta\s+name="viewport"\s+content=")width=\d+,\s*height=\d+("\s*\/>)/i;
  if (!viewport.test(html)) throw new Error(`catalog-fixture-scaffold-viewport-invalid: ${fixturePath}`);
  html = html.replace(viewport, `$1width=${width}, height=${height}$2`)
    .replace(/width:\s*\d+px;/gi, `width: ${width}px;`)
    .replace(/height:\s*\d+px;/gi, `height: ${height}px;`)
    .replace(/(--ground:\s*)#[0-9a-f]{3,8}(\s*;)/i, `$1${background}$2`)
    .replace(/(--ink:\s*)#[0-9a-f]{3,8}(\s*;)/i, `$1${foreground}$2`);

  const rootTagPattern = /<div\b(?=[^>]*\bid="root")[^>]*>/i;
  const rootTag = rootTagPattern.exec(html)?.[0];
  if (!rootTag) throw new Error(`catalog-fixture-scaffold-root-missing: ${fixturePath}`);
  let rootAttrs = rootTag;
  for (const [name,value] of [["data-composition-id",rootId],["data-start","0"],["data-duration",duration],["data-width",width],["data-height",height]]) rootAttrs = setAttribute(rootAttrs,name,value);
  if (requiresWebGpu) rootAttrs = setAttribute(rootAttrs,"data-requires-webgpu","true");
  else rootAttrs = rootAttrs.replace(/\sdata-requires-webgpu\s*=\s*(["'])[^"']*\1/i,"");
  if (rootVariables) rootAttrs = setAttribute(rootAttrs,"data-composition-variables",rootVariables.replace(/^\\s*data-composition-variables=['"]?/,"").replace(/['"]$/, ""));
  html = html.replace(rootTag,rootAttrs);

  const sampleClip = /<h1\b(?=[^>]*\bid="title")(?=[^>]*\bclass="clip")[^>]*>\s*Title\s*<\/h1>/i;
  if (!sampleClip.test(html)) throw new Error(`catalog-fixture-scaffold-sample-clip-missing: ${fixturePath}`);
  html = html.replace(sampleClip,body);

  const timelineRegistration = /window\.__timelines\["main"\]\s*=\s*tl\s*;/;
  if (!timelineRegistration.test(html)) throw new Error(`catalog-fixture-scaffold-timeline-missing: ${fixturePath}`);
  const integration = `window.__timelines=window.__timelines||{};const startTime=0,endTime=${duration},t0=0;${hostTimeline}`;
  html = html.replace(timelineRegistration,`${integration}${integration.endsWith(";")||!hostTimeline?"":";"}\nwindow.__timelines[${JSON.stringify(rootId)}]=tl;`);
  html = html.replace(/\s*<script\s+src="https:\/\/cdn\.jsdelivr\.net\/npm\/gsap@[^\"]+"><\/script>/i, "");
  html = html.replace("</head>", `<meta http-equiv="Content-Security-Policy" content="default-src 'self' file: data:; connect-src 'none'; img-src 'self' file: data:; media-src 'self' file: data:; frame-src 'self'; style-src 'self' 'unsafe-inline' file:; script-src 'self' 'unsafe-inline' file:; font-src 'self' file: data:"><style>#root{position:relative;overflow:hidden;background:var(--ground);color:var(--ink);--hf-ui-canvas:${background};--_hf-ui-canvas:${background};}</style></head>`);
  html = html.replace("</body>", `<script>window.__catalogFixture={itemId:${JSON.stringify(String(item?.id || "unknown"))},ground:${JSON.stringify(ground)}};</script></body>`);
  return html;
}

export function buildSubcompositionHost({root = process.cwd(), item, sourcePath, durationSec, width, height, ground, variableValues = {}, includeVariableValues = true, requiresWebGpu = false, variables = []} = {}) {
  const id = String(item?.id || "");
  const w = validDimension(width ?? item?.dimensions?.width,1920), h = validDimension(height ?? item?.dimensions?.height,1080);
  const duration = Number(durationSec) > 0 ? Number(durationSec) : boundedDuration(item);
  const mount = `<div data-composition-id="${escapeHtml(id)}" data-composition-src="${escapeHtml(normalize(sourcePath))}" data-duration="${duration}" data-width="${w}" data-height="${h}"${includeVariableValues ? valuesAttribute(variableValues) : ""}></div>`;
  return rootDocument({root,item,duration,width:w,height:h,ground,requiresWebGpu,body:mount});
}

function declaredRootDimensions(html) {
  const source = stripComments(String(html));
  const root = /<[a-z][\w:-]*\b[^>]*\bdata-composition-id\s*=[^>]*>/i.exec(source)?.[0] || "";
  const read = name => Number(new RegExp(`\\b${name}\\s*=\\s*["']?(\\d+)`,"i").exec(root)?.[1]);
  return {width: read("data-width"), height: read("data-height")};
}

function rewriteLocalReferences(html, sourcePath) {
  const base = path.posix.dirname(normalize(sourcePath));
  const resolve = value => {
    const input = String(value || "").trim();
    if (!input || /^(?:[a-z][a-z0-9+.-]*:|\/|#|\/\/)/i.test(input)) return value;
    const [pathname, suffix = ""] = input.split(/(?=[?#])/,2);
    const target = path.posix.normalize(path.posix.join(base,pathname));
    if (target === ".." || target.startsWith("../") || path.posix.isAbsolute(target)) return value;
    return `${target}${suffix}`;
  };
  return String(html).replace(/\b(src|href|poster)\s*=\s*(["'])(.*?)\2/gi,(whole,name,quote,value)=>`${name}=${quote}${escapeHtml(resolve(value))}${quote}`)
    .replace(/url\(\s*(["']?)([^)"']+)\1\s*\)/gi,(whole,quote,value)=>`url(${quote}${escapeHtml(resolve(value))}${quote})`);
}

function extractTimelineRecipe(html) {
  const comments = [...String(html).matchAll(/<!--[\s\S]*?-->/g)].map(row=>row[0]);
  for (const comment of comments) {
    const index = comment.search(/timeline\s+integration\s*:/i);
    if (index < 0) continue;
    const text = comment.slice(index).replace(/^timeline\s+integration\s*:/i,"").replace(/-->$/," ");
    const start = text.search(/\btl\s*\./);
    if (start < 0) return "";
    return text.slice(start).replace(/^\s*\*\s?/gm,"").trim();
  }
  return "";
}

function extractSnippet(html, sourcePath, durationSec = 5) {
  const recipe = extractTimelineRecipe(html);
  const source = rewriteLocalReferences(String(html),sourcePath);
  const styles = [], scripts = [], externalScripts = [];
  let body = source.replace(/<!doctype[^>]*>/gi,"").replace(/<html\b[^>]*>|<\/html\s*>|<head\b[^>]*>|<\/head\s*>|<body\b[^>]*>|<\/body\s*>/gi,"");
  body = body.replace(/<!--([\s\S]*?)-->/g,(whole,comment)=>/timeline\s+integration\s*:/i.test(comment)?"":whole);
  body = body.replace(/<template\b[^>]*>([\s\S]*?)<\/template\s*>/gi,(_whole,content)=>content);
  body = body.replace(/<meta\b[^>]*>|<title\b[^>]*>[\s\S]*?<\/title\s*>|<base\b[^>]*>/gi,"");
  body = body.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi,(_whole,css)=>{styles.push(css);return "";});
  body = body.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi,(whole,attrs,code)=>{
    const src = getAttribute(attrs,"src");
    if (src) {externalScripts.push(whole);return "";}
    if (code.trim()) scripts.push(code);
    return "";
  });
  const styleMarkup = styles.length ? `<style>${styles.join("\n")}</style>` : "";
  const sourceScripts = scripts.join("\n;\n");
  const script = `<script>(function(){const gsap=window.gsap;const tl=gsap.timeline({paused:true});const startTime=0,endTime=${Number(durationSec)||5};${sourceScripts}\n${recipe}\nwindow.__timelines=window.__timelines||{};window.__timelines[${JSON.stringify(String("catalog-fixture-root"))}]=tl;})();</script>`;
  return {markup:`${styleMarkup}${body}${externalScripts.join("\n")}${script}`,recipe,sourceScripts};
}

function localGsap(root, projectRoot) {
  let source=null;
  for(const require of [createRequire(path.join(root,"package.json")),createRequire(import.meta.url)]){
    try{source=require.resolve("gsap/dist/gsap.min.js");break;}catch{}
  }
  if(!source)throw new Error("catalog-fixture-gsap-missing: project GSAP is unavailable locally");
  const relative = "assets/vendor/gsap.min.js", target = path.join(projectRoot,...relative.split("/"));
  fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source,target);
  return relative;
}

const GSAP_PLUGINS = Object.freeze([["MotionPathPlugin",/\bmotionPath\s*:|MotionPathPlugin/],["CustomEase",/\bCustomEase\b/],["CustomWiggle",/\bCustomWiggle\b/],
  ["CustomBounce",/\bCustomBounce\b/],["Flip",/\bFlip\s*\./],["DrawSVGPlugin",/\bdrawSVG\s*:|DrawSVGPlugin/],["MorphSVGPlugin",/\bmorphSVG\s*:|MorphSVGPlugin/],
  ["ScrambleTextPlugin",/\bscrambleText\s*:|ScrambleTextPlugin/],["TextPlugin",/\btext\s*:\s*\{|TextPlugin/],["SplitText",/\bSplitText\b/],["Physics2DPlugin",/\bphysics2D\s*:|Physics2DPlugin/],
  ["PhysicsPropsPlugin",/\bphysicsProps\s*:|PhysicsPropsPlugin/],["EasePack",/\b(?:RoughEase|SlowMo|ExpoScaleEase)\b/]]);

function localGsapPlugins(root, projectRoot, html) {
  const code = String(html);
  const wanted = GSAP_PLUGINS.filter(([,pattern])=>pattern.test(code)).map(([name])=>name);
  const rows = [];
  for (const name of wanted) {
    let source = null;
    for (const require of [createRequire(path.join(root,"package.json")),createRequire(import.meta.url)]) { try { source = require.resolve(`gsap/dist/${name}.min.js`); break; } catch {} }
    if (!source) throw new Error(`catalog-fixture-gsap-plugin-missing: ${name} is not in the installed gsap package`);
    const relative = `assets/vendor/gsap-${name}.min.js`, target = path.join(projectRoot,...relative.split("/"));
    fs.mkdirSync(path.dirname(target),{recursive:true}); fs.copyFileSync(source,target);
    rows.push({name: name === "EasePack" ? "RoughEase" : name, path: relative});
  }
  return rows;
}

/** Build the isolated HyperFrames project around the selected item shape. */
export function writeCatalogMountProject({root = process.cwd(), projectRoot, item, registryItem = {}, slots = {}, brandTokens = {}, installedFiles = [], sourcePath = null} = {}) {
  if (!projectRoot || !item?.id || !Array.isArray(installedFiles) || !installedFiles.length) throw new Error("catalog-fixture-project: item and installed registry files are required");
  const htmlRow = installedFiles.find(row => (typeof row === "string" ? row : row.path)?.toLowerCase().endsWith(".html"));
  if (!htmlRow) throw new Error("catalog-fixture-project: installed registry item has no HTML source");
  const htmlRelative = normalize(typeof htmlRow === "string" ? htmlRow : htmlRow.path);
  const htmlFile = path.join(projectRoot,...htmlRelative.split("/"));
  let html = fs.readFileSync(htmlFile,"utf8");
  const sourceShape = itemShape(html);
  const registryType = String(registryItem?.type || "").toLowerCase().replace(/^hyperframes:/, "");
  if (!new Set(["block", "component"]).has(registryType)) throw new Error(`catalog-fixture-project: registry type is missing or unsupported (${registryItem?.type || "missing"})`);
  const shape = registryType === "component"
    ? {kind:"pasted-component",compositionId:sourceShape.compositionId}
    : {kind:"subcomposition",compositionId:sourceShape.compositionId || String(item.id)};
  const declared = registryType === "block" ? declaredRootDimensions(html) : {};
  const width = validDimension(declared.width ?? registryItem.dimensions?.width ?? item.dimensions?.width,1920), height = validDimension(declared.height ?? registryItem.dimensions?.height ?? item.dimensions?.height,1080);
  const duration = boundedDuration(item,registryItem);
  const ground = itemGround(item,html,item.posterGround,registryItem);
  const variableDefinitions = declaredVariables(html,registryItem);
  const variableValues = item.fixtureVariableValues || registryFixtureVariableValues(variableDefinitions,brandTokens);
  const needsGsap = true;
  const gsapPath = needsGsap ? localGsap(root,projectRoot) : null;
  const pluginPaths = localGsapPlugins(root,projectRoot,html);
  let indexHtml, component = null;
  if (registryType === "block") {
    if(variableDefinitions.length&&!/\bdata-composition-variables\s*=/.test(html)){
      const rootPattern=new RegExp(`<([a-z][\\w:-]*)([^>]*\\bdata-composition-id\\s*=\\s*(?:["'][^"']*["']|[^\\s>]+)[^>]*)>`,"i");
      const found=rootPattern.exec(html);
      if(found){const declaration=` data-composition-variables='${escapeHtml(JSON.stringify(variableDefinitions))}'`;html=html.replace(found[0],`<${found[1]}${found[2]}${declaration}>`);fs.writeFileSync(htmlFile,html);}
    }
    indexHtml = buildSubcompositionHost({root,item,sourcePath:htmlRelative,durationSec:duration,width,height,ground,variableValues,includeVariableValues:false,requiresWebGpu:item.flags?.webgpu===true,variables:variableDefinitions});
  } else {
    component = registryComponentMarkup({sourceHtml:html,sourcePath:htmlRelative,id:String(item.id),beatId:`catalog-fixture-${item.id}`,version:String(item.version||item.itemHash||"fixture"),itemHash:String(item.itemHash||"0".repeat(64)),slots,brandTokens,startSec:0,durationSec:duration,track:1,width,height,variables:variableDefinitions,variableValues});
    const sceneFile = path.join(projectRoot,...component.scenePath.split("/"));
    fs.mkdirSync(path.dirname(sceneFile),{recursive:true});
    fs.writeFileSync(sceneFile,component.sceneHtml);
    indexHtml = rootDocument({root,item,duration,width,height,ground,requiresWebGpu:item.flags?.webgpu===true,body:component.markup});
  }
  const pluginTags = pluginPaths.map(row=>`<script src="${row.path}"></script>`).join("");
  const register = pluginPaths.length ? `<script>gsap.registerPlugin(${pluginPaths.map(row=>row.name).join(",")});</script>` : "";
  indexHtml = indexHtml.replace("</head>",`<script src="${gsapPath}"></script>${pluginTags}${register}</head>`);
  fs.writeFileSync(path.join(projectRoot,"index.html"),indexHtml);
  fs.writeFileSync(path.join(projectRoot,"hyperframes.json"),JSON.stringify({width,height,fps:30,duration},null,2));
  const evidence = {schemaVersion:1,itemId:item.id,registryType:`hyperframes:${registryType}`,shape:shape.kind,sourceShape,compositionId:shape.compositionId,scenePath:registryType==="component"?component.scenePath:null,ground,variables:{definitions:variableDefinitions,boundValues:variableValues},durationSec:duration,width,height,recipe:registryType==="component"?null:extractTimelineRecipe(html),sourcePath:htmlRelative};
  fs.writeFileSync(path.join(projectRoot,"catalog-mount.json"),`${JSON.stringify(evidence,null,2)}\n`);
  return {projectRoot,indexHtml,shape,sourceShape,registryType:`hyperframes:${registryType}`,ground,variableDefinitions,variableValues,duration,width,height,recipe:evidence.recipe,sourcePath:htmlRelative};
}

export function catalogMechanicalCriteria({item,html,registryItem = {},sourceFiles = []} = {}) {
  const clean = stripComments(html).replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>|<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,"").replace(/<!doctype[^>]*>|<\/?(?:html|head|body|template)\b[^>]*>/gi,"");
  const shape = itemShape(html);
  const recipe = extractTimelineRecipe(html);
  const allSource = [html,...(Array.isArray(sourceFiles)?sourceFiles:[]).map(row=>typeof row==="string"?row:row?.text||"")].join("\n");
  const sourceWithoutComments = stripComments(allSource);
  const cssAnimations = [...sourceWithoutComments.matchAll(/@(?:-webkit-)?keyframes\s+([-\w]+)/gi)].map(row=>row[1]);
  const hasSeekableCssAnimation = cssAnimations.some(name => {
    const escaped = name.replace(/[|\\{}()[\]^$+*?.]/g,"\\$&");
    return new RegExp("(?:^|[;{])\\s*animation(?:-name)?\\s*:[^;}]*\\b"+escaped+"\\b","i").test(sourceWithoutComments);
  });
  const hasSeekEventAdapter = /\baddEventListener\s*\(\s*["']hf-seek["']/i.test(sourceWithoutComments);
  const tags = [...(item?.tags||[]),...(item?.category||[])].join(" ");
  const description = `${item?.title||""} ${item?.description||""} ${tags}`.toLowerCase();
  const promisesMotion = /\b(?:animate|animation|motion|transition|wipe|reveal|slide|scale|rotate|bounce|fade|blur|sweep|stagger|kinetic|draw|race|pulse|move|spin|shake|zoom)\b/i.test(description);
  const deliberateStatic = /\b(?:static|still|passive|non[- ]animated|no motion|without motion)\b/i.test(description);
  const attachment = /\b(?:attachment|splitter|utility|helper|filter|plugin)\b/i.test(description);
  const markupCount = [...clean.matchAll(/<[a-z][\w:-]*(?:\s[^>]*)?>/gi)].length;
  const hasTimelineRegistration = /__timelines/.test(sourceWithoutComments);
  const x1Exempt = deliberateStatic ? "N3" : attachment && markupCount===0 ? "N6" : null;
  const hasMotionIntegration = Boolean(recipe || hasTimelineRegistration || hasSeekableCssAnimation || hasSeekEventAdapter);
  const x1Pass = Boolean(hasMotionIntegration || !promisesMotion || x1Exempt);
  const numberVariables = Array.isArray(registryItem.variables) ? registryItem.variables.filter(row=>row?.type==="number") : [];
  const unboundedNumbers = numberVariables.filter(row=>!Number.isFinite(Number(row.min))||!Number.isFinite(Number(row.max))).map(row=>row.id);
  const randomSources = [...new Set((stripComments(html).match(/\b(?:Math\s*\.\s*random|Date\s*\.\s*now|performance\s*\.\s*now|requestAnimationFrame)\b/gi)||[]).map(value=>value.replace(/\s+/g,"")))];
  const criteria = {
    X1:{pass:x1Pass,exemption:x1Exempt,shape:shape.kind,hasTimelineRegistration,recipeApplied:Boolean(recipe),cssAnimationSeekable:hasSeekableCssAnimation,seekEventAdapter:hasSeekEventAdapter,reason:x1Pass?null:"motion is promised but no timeline registration or HyperFrames-seekable integration is present"},
    X6:{pass:markupCount>0,exemption:attachment&&markupCount===0?"N6":null,markupElementCount:markupCount,reason:markupCount?null:"source contains no markup after comments, style, and script are removed"},
    X7:{pass:randomSources.length===0,candidate:randomSources.length>0,sources:randomSources,reason:randomSources.length?"non-deterministic source requires visual seekability review":null},
    X8:{pass:unboundedNumbers.length===0,candidate:unboundedNumbers.length>0,variables:unboundedNumbers,reason:unboundedNumbers.length?"number variables require both min and max bounds":null},
  };
  return {shape,recipe,criteria,markupCount,promisesMotion,deliberateStatic,attachment,hasSeekableCssAnimation,hasSeekEventAdapter};
}

export async function dominantEdgeColor(imageBytes) {
  if (!Buffer.isBuffer(imageBytes) || !imageBytes.length) return null;
  try {
    const {default:sharp}=await import("sharp");
    const {data,info}=await sharp(imageBytes).resize(40,40,{fit:"fill"}).removeAlpha().raw().toBuffer({resolveWithObject:true});
    const counts=new Map();
    for(let y=0;y<info.height;y++)for(let x=0;x<info.width;x++){
      if(x!==0&&x!==info.width-1&&y!==0&&y!==info.height-1)continue;
      const index=(y*info.width+x)*info.channels;
      const rgb=[data[index],data[index+1],data[index+2]],key=rgb.map(value=>Math.round(value/8)).join(":");
      const row=counts.get(key)||{count:0,sum:[0,0,0]};row.count++;for(let channel=0;channel<3;channel++)row.sum[channel]+=rgb[channel];counts.set(key,row);
    }
    const winner=[...counts.values()].sort((a,b)=>b.count-a.count)[0];
    if(!winner)return null;
    const hex=winner.sum.map(value=>Math.round(value/winner.count).toString(16).padStart(2,"0")).join("");
    return `#${hex}`;
  } catch {
    return null;
  }
}
