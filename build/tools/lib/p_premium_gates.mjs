// Pure P-chapter counterparts of the applicable S-era premium gates. The caller
// supplies emitted HTML, the locked timeline, and frozen channel configuration.
import nspell from "nspell";
import dictionaryEn from "dictionary-en";
import {checkPCrossref} from "./p_crossref_gate.mjs";

const en = nspell(typeof dictionaryEn === "function" ? await new Promise((resolve, reject) => dictionaryEn((error, dictionary) => error ? reject(error) : resolve(dictionary))) : dictionaryEn);
const textOnly = html => String(html).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, " ")
  .replace(/<[^>]+>/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, "&").replace(/&[a-z]+;/gi, " ").replace(/\s+/g, " ").trim();
const norm = value => String(value).toLowerCase().replace(/[§.,;:!?"'()\-–—]/g, " ").replace(/\s+/g, " ").trim();
const overlap = (a,b) => a.startMs < b.startMs+b.durationMs-20 && b.startMs < a.startMs+a.durationMs-20;
const attr = (tag,key) => tag.match(new RegExp(`\\b${key}="([^"]*)"`))?.[1];
const number = value => value === undefined ? NaN : Number(value);
const median = values => { if (!values.length) return null; const sorted=[...values].sort((a,b)=>a-b); return (sorted[Math.floor((sorted.length-1)/2)]+sorted[Math.floor(sorted.length/2)])/2; };

export function pVisibleClips(html,timeline) {
  const starts=[...String(html).matchAll(/<div\b[^>]*\bdata-node-id="([^"]+)"[^>]*>/g)];
  return starts.map((match,index) => {
    const row=timeline.items.find(item=>item.id===match[1]);
    const fragment=html.slice(match.index,starts[index+1]?.index ?? html.indexOf("</main>",match.index));
    return {id:match[1],tag:match[0],html:fragment,text:textOnly(fragment),startMs:row?.startMs,durationMs:row?.durationMs,kind:row?.kind};
  });
}

function sharedRun(a,b) {
  a=norm(a);b=norm(b);if(a.length<12||b.length<12)return null;
  const [shorter,longer]=a.length<=b.length?[a,b]:[b,a];
  if(shorter.includes(" ")&&longer.includes(shorter))return shorter;
  const wa=new Set(a.split(" ").filter(w=>w.length>3)),wb=new Set(b.split(" ").filter(w=>w.length>3));
  const inter=[...wa].filter(w=>wb.has(w)),union=new Set([...wa,...wb]);
  if(inter.length>=3&&inter.length/union.size>=0.55)return inter.join(" ");
  const aa=a.split(" "),bb=b.split(" ");let best=[];
  for(let i=0;i<aa.length;i++)for(let j=0;j<bb.length;j++){let k=0;while(aa[i+k]&&aa[i+k]===bb[j+k])k++;if(k>best.length)best=aa.slice(i,i+k);}
  return best.length>=3&&best.join(" ").length>=12?best.join(" "):null;
}

export function checkPContentDupe(clips) {
  const findings=[];
  for(let i=0;i<clips.length;i++)for(let j=i+1;j<clips.length;j++){
    const a=clips[i],b=clips[j];if(!a.text||!b.text||!overlap(a,b))continue;
    const shared=sharedRun(a.text,b.text);if(shared)findings.push(`duplicate visible copy in ${a.id} and ${b.id}: ${shared.slice(0,80)}`);
  }
  return findings;
}

export function checkPCssRisk(html) {
  const findings=[],markup=html.replace(/<script[\s\S]*?<\/script>/gi,"");
  for(const match of markup.matchAll(/<\w+[^>]*\bstyle='[^']*'[^>]*>/g))findings.push(`single-quoted inline style cannot be analyzed: ${match[0].slice(0,80)}`);
  for(const match of markup.matchAll(/<(\w+)([^>]*\bstyle="([^"]*)"[^>]*)>/g)){
    const style={};for(const declaration of match[3].split(";")){const index=declaration.indexOf(":");if(index>=0)style[declaration.slice(0,index).trim().toLowerCase()]=declaration.slice(index+1).trim().toLowerCase();}
    const label=attr(match[0],"id")||attr(match[0],"data-node-id")||`<${match[1]}>`;
    const cap=(style.height&&style.height!=="auto")||(style["max-height"]&&style["max-height"]!=="none");
    if(style.position==="absolute"&&style.bottom&&style.bottom!=="auto"&&!style.top&&!cap&&(!style.overflow||style.overflow==="visible"))findings.push(`${label}: uncapped bottom anchor can occlude content`);
    const fixed=style.width&&style.width!=="auto";
    if(fixed&&/^0\s+0\b/.test(style.flex||"")&&!style["min-width"])findings.push(`${label}: fixed-width flex child lacks min-width:0`);
    if(fixed&&style["white-space"]==="nowrap"&&!style["overflow-wrap"]&&!style["text-overflow"])findings.push(`${label}: fixed-width nowrap text can overflow`);
  }
  return findings;
}

const meta=[/\bBEAT\s+[a-z0-9_]+/i,/\bEXPLICITLY AUTHORED\b/i,/\bAUTHORED (?:ASSET|VARIANT)\b/i,/\bstoryboard\b/i,/\brationale\b/i,/\bcandidate\b/i,/\bvariant \d+\b/i,/\bplaceholder\b/i,/\bPlatzhalter\b/i,/\bTODO\b/,/\bTBD\b/,/\binsert here\b/i,/\bhier einfügen\b/i,/\brejected\b/i,/\babgelehnt\b/i,/\breviewed clip\b/i,/\bspoken[_ ]summary\b/i,/\bviewer[_ ]takeaway\b/i,/\bmust[_ ]show\b/i,/\b(?:hook_open|hook_close|closing_bridge)\b/i,/\bb\d+_[a-z0-9_]+\b/i,/\bitem\d+_[a-z0-9]+\b/i];
const voice=[/\bthe episode uses\b/i,/\bwe could not\b/i,/\bno reviewed clip\b/i,/\bthis beat\b/i,/\bdesigned card\b/i,/\bevidence-led visual treatment\b/i,/\bkein(?:e)? geprüfte[rs]? Clip\b/i,/\bdiese Szene wird\b/i];
export function checkPProse(html,{productionStrings=[]}={}) {
  const findings=[];const visible=html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi,"");
  for(const match of visible.matchAll(/>([^<>{}]+)</g)){
    const text=textOnly(match[1]);if(text.length<3)continue;
    if([...meta,...voice].some(pattern=>pattern.test(text)))findings.push(`production prose on screen: ${text.slice(0,100)}`);
    const normalized=norm(text);if(normalized.split(" ").length>=8&&productionStrings.some(value=>{const source=norm(value);return source.split(" ").length>=8&&(source.includes(normalized)||normalized.includes(source));}))findings.push(`verbatim production rationale on screen: ${text.slice(0,100)}`);
  }
  return findings;
}

export function checkPReadability(clips,{readableIds=[]}={}) {
  const findings=[];const readable=clips.filter(c=>readableIds.includes(c.id)||attr(c.tag,"data-readable")==="true");
  for(const clip of readable){if(!clip.text){findings.push(`${clip.id}: readable clip has no measurable HTML text`);continue;}
    const needed=Math.max(3.5,Math.round((clip.text.length/12+1.2)*10)/10)*1000;
    if(clip.durationMs<needed-500)findings.push(`${clip.id}: ${clip.durationMs}ms dwell is below ${needed}ms needed`);
  }
  for(let i=0;i<readable.length;i++)for(let j=i+1;j<readable.length;j++)if(overlap(readable[i],readable[j]))findings.push(`${readable[i].id} and ${readable[j].id}: two readable clips overlap`);
  return findings;
}

export function checkPLayout({html,timeline,clips,rules={}}) {
  const findings=[];const duration=timeline.durationMs;
  if(!Number.isInteger(duration)||duration<=0)findings.push("chapter duration cannot be measured");
  for(const clip of clips)if(!Number.isInteger(clip.startMs)||!Number.isInteger(clip.durationMs)||clip.durationMs<=0||clip.startMs<0||clip.startMs+clip.durationMs>duration+1)findings.push(`${clip.id}: invalid visual timing`);
  // P clips have full-frame hosts; measure visual coverage from their union, not
  // legacy card-host rectangles. The channel's existing audit_rules floor applies.
  const windows=clips.filter(c=>Number.isInteger(c.startMs)&&Number.isInteger(c.durationMs)).map(c=>[c.startMs,c.startMs+c.durationMs]).sort((a,b)=>a[0]-b[0]);
  let covered=0,end=0;for(const [start,stop] of windows){covered+=Math.max(0,stop-Math.max(start,end));end=Math.max(end,stop);}
  const floor=rules.coverage??0.60;if(!Number.isFinite(floor)||floor<0||floor>1)findings.push("invalid configured coverage floor");
  else if(duration>0&&covered/duration<floor)findings.push(`visual coverage ${(covered/duration).toFixed(3)} is below ${floor}`);
  return findings;
}

export function checkPRenderSignature({html,timeline,profile={}}) {
  const findings=[];const defaults={bodyMedianMaxSec:4.2,coldOpenFloorSec:1.2,staticHoldMaxSec:8.7};
  const pacing={...defaults,...(profile.cutPacing||{})};
  if(Object.keys(profile.cutPacing||{}).some(key=>!(key in defaults))||Object.values(pacing).some(value=>!Number.isFinite(Number(value))||Number(value)<=0))return ["invalid render signature profile"];
  const visuals=timeline.items.filter(row=>["video","image","designed","data"].includes(row.kind));
  const body=visuals.filter(row=>!/^hook/i.test(row.beatId||""));const hook=visuals.filter(row=>/^hook/i.test(row.beatId||""));
  const bm=median(body.map(row=>row.durationMs/1000)),hm=median(hook.map(row=>row.durationMs/1000));
  if(bm!==null&&bm>pacing.bodyMedianMaxSec)findings.push(`body median ${bm}s exceeds ${pacing.bodyMedianMaxSec}s`);
  if(hm!==null&&hm<pacing.coldOpenFloorSec)findings.push(`cold-open median ${hm}s is below ${pacing.coldOpenFloorSec}s`);
  for(const row of visuals.filter(row=>row.kind!=="video"))if(row.durationMs/1000>pacing.staticHoldMaxSec)findings.push(`${row.id}: static hold exceeds ${pacing.staticHoldMaxSec}s`);
  if(/accent-glitch|data-(?:auto|automatic)-transition|tl\.fromTo\('#accent-(?:radialblur|lightleak)'/i.test(html))findings.push("renderer-owned transition accent is forbidden");
  return findings;
}

export function checkPText(html,{langs=["en"],ignore=[]}={}) {
  if(langs.some(lang=>lang!=="en"))return [`spell dictionary unavailable for configured languages: ${langs.join(",")}`];
  const ignored=new Set(ignore.map(word=>String(word).toLowerCase())),findings=[];
  for(const match of textOnly(html).normalize("NFC").matchAll(/(?<![A-Za-zÄÖÜäöüß])[A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß’'-]{2,}(?![A-Za-zÄÖÜäöüß])/g)){
    const word=match[0].replace(/[’']s$/i,"").replace(/-$/,"");
    if(/^[A-ZÄÖÜ]{2,4}$/.test(word)||ignored.has(word.toLowerCase()))continue;
    const known=part=>ignored.has(part.toLowerCase())||en.correct(part)||en.correct(part.toLowerCase())||en.correct(part[0].toUpperCase()+part.slice(1).toLowerCase());
    if(word.split(/[-–]/).every(known))continue;
    findings.push(`unknown on-screen word: ${word}`);
  }
  return [...new Set(findings)];
}

export function auditPPremiumGates({html,timeline,config={}}) {
  if(timeline?.schemaVersion!=="PChapterTimelineV1"||!Array.isArray(timeline.items))throw new TypeError("current PChapterTimelineV1 is required for premium audit");
  const clips=pVisibleClips(html,timeline);
  return {
    contentDupe:checkPContentDupe(clips),cssRisk:checkPCssRisk(html),
    layout:checkPLayout({html,timeline,clips,rules:config.auditRules}),
    prose:checkPProse(html,{productionStrings:config.productionStrings}),
    readability:checkPReadability(clips,{readableIds:config.readableIds}),
    renderSignature:checkPRenderSignature({html,timeline,profile:config.renderSignature}),
    text:checkPText(html,config.spell),
    crossref:checkPCrossref({html,chapterId:config.chapterId,narrationWords:config.narrationWords,boundDataValues:config.boundDataValues}),
  };
}
