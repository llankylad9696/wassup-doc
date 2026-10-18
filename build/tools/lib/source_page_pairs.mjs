import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {download as httpDownload} from "./http.mjs";
import {canonicalHash} from "./data_source_router.mjs";
import {extractWebPageEvidence, politeHtml, webDomainClass, webPageRights} from "./providers/web_discovery.mjs";

const DOMAINS = JSON.parse(fs.readFileSync(new URL("../../config/web_discovery_domains.json", import.meta.url), "utf8"));
const POLICY = JSON.parse(fs.readFileSync(new URL("../../config/image_treatment_policy.json", import.meta.url), "utf8"));
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const decode = value => String(value ?? "").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">");
const plain = value => decode(String(value ?? "").replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
const attr = (tag, name) => tag.match(new RegExp("\\b" + name + "\\s*=\\s*[\"']([^\"']*)[\"']", "i"))?.[1] || "";
const fileUrl = value => /\.(?:jpe?g|png|tiff?)(?:[?#].*)?$/i.test(String(value || ""));
const month = {january:"01",february:"02",march:"03",april:"04",may:"05",june:"06",july:"07",august:"08",september:"09",october:"10",november:"11",december:"12"};
function dateIn(value) {
  const text = String(value);
  let m = text.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{4})\b/i);
  if (m) return {date:m[3]+"-"+month[m[1].toLowerCase()]+"-"+String(Number(m[2])).padStart(2,"0"), label:m[0]};
  m = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (m) return {date:m[1]+"-"+m[2]+"-"+m[3],label:m[0]};
  m = text.match(/\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})\b/i);
  if (m) return {date:m[3]+"-"+month[m[2].toLowerCase()]+"-"+String(Number(m[1])).padStart(2,"0"),label:m[0]};
  return null;
}
function captionFor(html, start, end, linkText = "") {
  const figureStart = html.toLowerCase().lastIndexOf("<figure", start), figureEnd = html.toLowerCase().indexOf("</figure", end);
  if (figureStart >= 0 && figureEnd >= 0) {
    const figure = html.slice(figureStart, figureEnd), cap = figure.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption\s*>/i);
    if (cap) return plain(cap[1]);
  }
  if (linkText) return plain(linkText);
  const blockStart = Math.max(html.lastIndexOf("<div", start), html.lastIndexOf("<p", start), html.lastIndexOf("<li", start), html.lastIndexOf("<td", start));
  const blockEndCandidates = ["</div","</p","</li","</td"].map(tag => html.toLowerCase().indexOf(tag, end)).filter(n => n >= 0);
  const block = html.slice(blockStart >= 0 ? blockStart : 0, blockEndCandidates.length ? Math.min(...blockEndCandidates) : html.length);
  const pos = Math.max(0, start - (blockStart >= 0 ? blockStart : 0));
  return plain(block.slice(0,pos)).split(/[.!?]\s+/).at(-1) || plain(block.slice(pos)).split(/[.!?]\s+/)[0] || "";
}

/** Extract image-file URLs with an explicit full-date caption. */
export function extractDatedImages(html, pageUrl) {
  const source = String(html ?? ""), found = new Map();
  const add = (raw,start,end,linkText="") => {
    const value = decode(raw).trim().split(/\s+/)[0];
    if (!fileUrl(value)) return;
    let url; try { url = new URL(value,pageUrl).toString(); } catch { return; }
    const caption = captionFor(source,start,end,linkText), date = dateIn(caption);
    const parsedDate = date ? new Date(date.date+"T00:00:00Z") : null;
    if (date && Number.isFinite(parsedDate.getTime()) && parsedDate.toISOString().slice(0,10)===date.date && !found.has(url)) found.set(url,{url,caption,date:date.date});
  };
  for (const m of source.matchAll(/<img\b[^>]*>/gi)) {
    const tag=m[0], start=m.index, end=start+tag.length, urls=[attr(tag,"src"),attr(tag,"data-src"),...attr(tag,"srcset").split(",").map(x=>x.trim().split(/\s+/)[0])].filter(Boolean);
    const a=source.lastIndexOf("<a",start), close=source.indexOf("</a",end), inAnchor=a>=0&&close>=0&&a>source.lastIndexOf("</a",start);
    const linkText=inAnchor?source.slice(a,close).replace(/<img\b[^>]*>/gi," "):"";
    for(const url of urls)add(url,inAnchor?a:start,inAnchor?close:end,linkText);
  }
  for(const m of source.matchAll(/<a\b[^>]*href=[\"']([^\"']+)[\"'][^>]*>([\s\S]*?)<\/a\s*>/gi)) if(!/<img\b/i.test(m[2])) add(m[1],m.index,m.index+m[0].length,m[2]);
  return [...found.values()].sort((a,b)=>a.url.localeCompare(b.url));
}

/** Choose the earliest and latest dated images sharing one URL directory. */
export function selectMatchedPair(images) {
  const groups=new Map();
  for(const image of images||[]){let url;try{url=new URL(image.url)}catch{continue}const folder=url.origin+url.pathname.slice(0,url.pathname.lastIndexOf("/")+1);if(!groups.has(folder))groups.set(folder,[]);groups.get(folder).push(image);}
  const ranked=[...groups].map(([folder,rows])=>({folder,rows,dates:[...new Map(rows.filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x.date||"")).map(x=>[x.date,x])).values()].sort((a,b)=>a.date.localeCompare(b.date))})).filter(x=>x.dates.length>=2).sort((a,b)=>b.rows.length-a.rows.length||a.folder.localeCompare(b.folder));
  if(!ranked.length)return null;return {before:ranked[0].dates[0],after:ranked[0].dates.at(-1),folder:ranked[0].folder};
}
function licensePolicy(url,evidence) {
  const host=new URL(url).hostname.toLowerCase().replace(/^www\./,"");
  const agency=DOMAINS.federalAgencies.find(row=>row.domains.some(domain=>host===domain||host.endsWith("."+domain)));
  const rights=webPageRights(url,evidence), license=String(rights.license||rights.rawRights||"");
  if(webDomainClass(url)!=="institutional"||!rights.usable||!(agency?.sitePolicy||/creative commons|\bcc0\b|public domain/i.test(license)))return null;
  return {basis:rights.license||"public-domain",statement:rights.rawRights||rights.license||agency.sitePolicy,evidenceUri:url};
}
function correlation(a,b) {
  let ma=0,mb=0;for(let i=0;i<a.length;i++){ma+=a[i];mb+=b[i]}ma/=a.length;mb/=b.length;
  let n=0,aa=0,bb=0;for(let i=0;i<a.length;i++){const x=a[i]-ma,y=b[i]-mb;n+=x*y;aa+=x*x;bb+=y*y}
  return !aa||!bb?(Buffer.from(a).equals(Buffer.from(b))?1:0):n/Math.sqrt(aa*bb);
}
async function probe(file) {
  const meta=await sharp(file).metadata();if(!Number.isInteger(meta.width)||!Number.isInteger(meta.height)||meta.width<1||meta.height<1)throw Object.assign(new Error("image dimensions unavailable"),{code:"PAIR_VIEWPOINT_MISMATCH"});
  return {width:meta.width,height:meta.height,pixels:await sharp(file).rotate().resize(POLICY.pairedMedia.comparisonWidth,POLICY.pairedMedia.comparisonHeight,{fit:"fill"}).greyscale().raw().toBuffer()};
}

/** Resolve a matched dated pair from the exact cited source page. */
// A fetch, robots or download failure is this value's outcome (TRANSIENT_FAILURE), never a P04 crash: the shot keeps its footage (DECISIONS 2026-10-18).
export async function resolveSourcePagePair(options={}) {
  try { return await resolveSourcePagePairUnchecked(options); }
  catch (error) { return {status:"UNRESOLVED",code:error?.code==="robots-disallowed"?"RIGHTS_UNKNOWN":"TRANSIENT_FAILURE",message:String(error?.message||error).slice(0,300)}; }
}
async function resolveSourcePagePairUnchecked({sourceRef,opportunity,root,episodeId,runId,fetchHtml=politeHtml,download=httpDownload}={}) {
  const pageUrl=sourceRef?.url;
  if(!/^https?:\/\//i.test(String(pageUrl||""))||!root||!/^EP\d{3}$/.test(String(episodeId||""))||!/^run-v1-[a-f0-9]{64}$/.test(String(runId||"")))return {status:"UNRESOLVED",code:"NOT_RESOLVED"};
  if(webDomainClass(pageUrl)!=="institutional")return {status:"UNRESOLVED",code:"RIGHTS_UNKNOWN"};
  const html=await fetchHtml(pageUrl), htmlBytes=Buffer.from(String(html)), evidence=extractWebPageEvidence(html,pageUrl), rights=licensePolicy(pageUrl,evidence);
  if(!rights)return {status:"UNRESOLVED",code:"RIGHTS_UNKNOWN"};
  const pair=selectMatchedPair(extractDatedImages(html,pageUrl));if(!pair)return {status:"UNRESOLVED",code:"NOT_RESOLVED"};
  const pairId=canonicalHash({pageUrl,beforeUrl:pair.before.url,afterUrl:pair.after.url}).slice(0,24), viewpointId="vp-"+sha(pair.folder).slice(0,16);
  const placeId=opportunity?.context?.places?.[0]?.placeId;if(!placeId)return {status:"UNRESOLVED",code:"NOT_RESOLVED"};
  const subjectId=opportunity?.context?.entities?.[0]?.entityId||placeId, base="videos/"+episodeId+"/_work/"+runId+"/pairs/"+pairId;
  const citation=(evidence.credit?.length>=8?evidence.credit:((evidence.title||sourceRef.title||"Source page")+" — "+new URL(pageUrl).hostname)).trim().slice(0,300);
  const states=[];
  for(const [role,item] of [["before",pair.before],["after",pair.after]]) {
    const ext=new URL(item.url).pathname.match(/\.(jpe?g|png|tiff?)$/i)?.[0]?.toLowerCase()||".jpg", relative=base+"/"+role+ext, file=path.resolve(root,relative);
    fs.mkdirSync(path.dirname(file),{recursive:true});await download(item.url,file,{maxBytes:100*1024*1024,expectedKind:"image"});
    const measured=await probe(file);states.push({role,file:relative,sha256:sha(fs.readFileSync(file)),url:item.url,date:item.date,label:dateIn(item.caption)?.label||item.date,width:measured.width,height:measured.height,pixels:measured.pixels});
  }
  const rule=POLICY.pairedMedia;
  if(Math.abs(states[0].width/states[0].height-states[1].width/states[1].height)>rule.maxAspectRatioDelta||correlation(states[0].pixels,states[1].pixels)<rule.minGrayscaleCorrelation)return {status:"UNRESOLVED",code:"PAIR_VIEWPOINT_MISMATCH"};
  for(const state of states)delete state.pixels;
  return {status:"RESOLVED",sourceId:"src-"+sha(pageUrl).slice(0,16),value:{pairId,placeId,subjectId,viewpointId,pageUrl,citation,pageSha256:sha(htmlBytes),states},rights};
}
