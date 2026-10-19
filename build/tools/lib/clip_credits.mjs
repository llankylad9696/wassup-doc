import fs from "node:fs";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import { validateClipUseDecision } from "./clip_use_decision.mjs";
import { renameWithRetry } from "./files.mjs";

const oneLine = value => String(value ?? "").replace(/[\r\n]+/g, " ").trim();
const time = seconds => {
  const s = Math.max(0, Number(seconds) || 0), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = (s % 60).toFixed(3).padStart(6, "0");
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${sec}`;
};
const sorted = records => records.map(validateClipUseDecision).filter(row => row.decision !== "reject").sort((a,b) => Number(a.used.startSec)-Number(b.used.startSec)||String(a.id).localeCompare(String(b.id)));
const sourceName = row => oneLine(row.credit?.text || row.source.owner || "Unknown source");
const sourceUrl = row => oneLine(row.source.url || "");
const xml = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const crcTable = (() => { const table=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;table[n]=c>>>0;}return table; })();
function crc32(bytes){let crc=0xffffffff;for(const byte of bytes)crc=crcTable[(crc^byte)&0xff]^(crc>>>8);return(crc^0xffffffff)>>>0;}
function zipFiles(files){
  const localParts=[],centralParts=[];let offset=0;
  for(const [name,value] of Object.entries(files)){
    const nameBytes=Buffer.from(name,"utf8"),raw=Buffer.from(value),compressed=deflateRawSync(raw),crc=crc32(raw);
    const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);local.writeUInt16LE(8,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(compressed.length,18);local.writeUInt32LE(raw.length,22);local.writeUInt16LE(nameBytes.length,26);
    localParts.push(local,nameBytes,compressed);
    const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x0800,8);central.writeUInt16LE(8,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(compressed.length,20);central.writeUInt32LE(raw.length,24);central.writeUInt16LE(nameBytes.length,28);central.writeUInt32LE(offset,42);
    centralParts.push(central,nameBytes);offset+=local.length+nameBytes.length+compressed.length;
  }
  const central=Buffer.concat(centralParts),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(Object.keys(files).length,8);end.writeUInt16LE(Object.keys(files).length,10);end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...localParts,central,end]);
}

export function formatClipCreditLine(record){validateClipUseDecision(record);return oneLine(record.credit.text);}

export function buildSourcesCreditsSection(records=[]){
  const used=sorted(records),lines=["## Sources & credits"];
  if(!used.length)return `\n${lines[0]}\n- No third-party video sources used.\n`;
  for(const row of used)lines.push(`- ${time(row.used.startSec)}-${time(row.used.endSec)} in this video: ${sourceName(row)}; ${oneLine(row.source.title)}; ${sourceUrl(row)} (source ${time(row.source.startSec)}-${time(row.source.endSec)}). Rights basis: ${row.rightsBasis}.`);
  return `\n${lines.join("\n")}\n`;
}

const attributionRequired = value => /\bcc[\s/-]?by(?:[\s/-]?sa)?\b|\bodbl\b|\bosm\b|openstreetmap/i.test(String(value || ""));

function externalCreditLine(kind, row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`${kind} source credit must be an object`);
  const title = oneLine(row.title);
  if (!title) throw new Error(`${kind} source credit needs a title`);
  const attribution = oneLine(row.attribution || row.credit);
  const url = oneLine(row.url);
  const license = oneLine(row.license);
  const details = [attribution, url, license ? `License: ${license}` : ""].filter(Boolean);
  return {text: `- ${kind}: ${title}${details.length ? `; ${details.join("; ")}` : ""}`, requiresAttribution: attributionRequired(license)};
}

export function fitSourcesCreditsToDescription({prefix="",records=[],audioCredits=[],dataCredits=[],maxChars=5000}={}){
  if (!Array.isArray(audioCredits) || !Array.isArray(dataCredits)) throw new Error("audioCredits and dataCredits must be arrays");
  const used=sorted(records),heading="## Sources & credits",videoLines=used.map(row=>({text:`- ${time(row.used.startSec)} ${sourceName(row)} — ${sourceUrl(row)}`,requiresAttribution:attributionRequired([row.rightsBasis,row.rightsEvidence,row.credit?.text].filter(Boolean).join(" "))}));
  const audioLines=audioCredits.map(row=>externalCreditLine("Audio",row)),dataLines=dataCredits.map(row=>externalCreditLine("Data",row));
  const lines=[...videoLines,...audioLines,...dataLines];
  if (!lines.length) lines.push({text:"- No third-party video sources used.",requiresAttribution:false,placeholder:true});
  const included=new Set(),overflow=[],separator=prefix?"\n\n":"";
  const fits=line=>`${prefix}${separator}${[heading,...[...included,line].map(row=>row.text)].join("\n")}`.length<=maxChars;
  for(const line of lines.filter(row=>row.requiresAttribution)){
    if(!fits(line))throw new Error("YouTube description cannot fit an attribution-required source credit");
    included.add(line);
  }
  for(const line of lines.filter(row=>!row.requiresAttribution)){
    if(fits(line))included.add(line);else overflow.push(line);
  }
  const includedLines=lines.filter(row=>included.has(row)),sourceSection=[heading,...includedLines.map(row=>row.text)].join("\n"),description=`${prefix}${separator}${sourceSection}`.trim();
  if(description.length>maxChars)throw new Error(`YouTube description base is over ${maxChars} characters before credits`);
  return {description,sourceSection,pinnedComment:overflow.length?[heading,...overflow.map(row=>row.text)].join("\n"):"",includedCount:includedLines.filter(row=>!row.placeholder).length,overflowCount:overflow.length,maxChars};
}

export function buildDisputePacket({episode,records=[]}={}){
  const clips=sorted(records).map(row=>({
    id:row.id,ourTimestamps:{start:row.used.startSec,end:row.used.endSec,formatted:`${time(row.used.startSec)}-${time(row.used.endSec)}`},
    source:{provider:row.source.provider||"unknown",title:row.source.title,owner:row.source.owner,url:row.source.url,inSec:row.source.startSec,outSec:row.source.endSec,lengthSec:row.source.lengthSec},
    rightsBasis:row.rightsBasis,rightsEvidence:row.rightsEvidence,decision:row.decision,fourFactors:row.fourFactors,narrationQuote:row.narrationQuote,
    creditShown:row.credit.text,localMedia:row.localMedia||null,attributionIsPermission:false,reasons:row.reasons,notice:row.notice,
  }));
  const json={schemaVersion:1,episode:String(episode||""),purpose:"Evidence packet for human review and, if appropriate, a YouTube copyright dispute. It does not grant rights or guarantee an appeal outcome.",attributionNotice:"Credit identifies a source; attribution is never permission and does not establish fair use.",clips};
  const markdown=[`# ${json.episode} - Third-party clip use record`,"",json.purpose,"",...clips.flatMap((clip,index)=>[
    `## Clip ${index+1}: ${clip.source.title}`,`- Used in our video: ${clip.ourTimestamps.formatted}`,`- Provider: ${clip.source.provider}`,
    `- Source: ${clip.source.owner} - ${clip.source.url}`,`- Source interval: ${time(clip.source.inSec)}-${time(clip.source.outSec)} of ${time(clip.source.lengthSec)}`,
    `- Rights basis: ${clip.rightsBasis}; editorial decision: ${clip.decision}`,`- Rights evidence: ${oneLine(clip.rightsEvidence||"not supplied")}`,
    `- Credit shown: ${clip.creditShown}`,`- Narration around the use: "${oneLine(clip.narrationQuote||"not supplied")}"`,
    ...(clip.fourFactors?[`- Purpose: ${oneLine(clip.fourFactors.purpose)}`,`- Nature: ${oneLine(clip.fourFactors.nature)}`,`- Amount: ${oneLine(clip.fourFactors.amount)}`,`- Market effect: ${oneLine(clip.fourFactors.marketEffect)}`]:[]),
    "- Attribution identifies the source; it does not grant permission or establish fair use.","",
  ])].join("\n");
  return {json,markdown};
}

export function writeDisputePacket({root,episode,records}){
  if(!/^EP\d{3,4}$/i.test(String(episode||"")))throw new Error("dispute packet requires a valid episode id");
  const {json,markdown}=buildDisputePacket({episode,records}),directory=path.join(root,"videos",episode,"rights");fs.mkdirSync(directory,{recursive:true});
  for(const [name,bytes] of [["dispute_packet.json",`${JSON.stringify(json,null,2)}\n`],["dispute_packet.md",markdown]]){const target=path.join(directory,name),temporary=`${target}.${process.pid}.tmp`;fs.writeFileSync(temporary,bytes,{flag:"wx"});renameWithRetry(temporary,target,{removeSourceOnFailure:true});}
  return {directory,json,markdown};
}

export function buildCreditsDocument({episode,records=[]}={}){
  const clips=sorted(records),lines=[`# ${episode} - Sources and credits`,"","Third-party source credit and use details, ordered by appearance time in the finished video.",""];
  if(!clips.length)lines.push("No third-party video excerpts were used.");
  for(const row of clips)lines.push(`## ${time(row.used.startSec)}-${time(row.used.endSec)} - ${oneLine(row.source.title)}`,
    `- Provider: ${oneLine(row.source.provider||"unknown")}`,`- Source title: ${oneLine(row.source.title)}`,`- Channel/owner: ${sourceName(row)}`,
    `- URL: ${sourceUrl(row)}`,`- Source interval: ${time(row.source.startSec)}-${time(row.source.endSec)}`,
    `- Rights basis: ${oneLine(row.rightsBasis)}`,`- Rights evidence: ${oneLine(row.rightsEvidence||"not supplied")}`,
    `- Beat text: ${oneLine(row.narrationQuote||"not supplied")}`,"");
  const markdown=lines.join("\n"),paragraph=(value,style="")=>`<w:p>${style?`<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`:""}<w:r><w:t xml:space="preserve">${xml(value)}</w:t></w:r></w:p>`;
  const body=lines.map((line,index)=>paragraph(line,index===0?"Title":/^## /.test(line)?"Heading1":"")).join("");
  const document=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr></w:body></w:document>`;
  const styles=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`;
  const rels=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const types=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;
  const docx=zipFiles({"[Content_Types].xml":types,"_rels/.rels":`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,"word/document.xml":document,"word/styles.xml":styles,"word/_rels/document.xml.rels":rels});
  return {episode,clips:clips.length,markdown,docx};
}

export function writeCreditsDocuments({root,episode,records=[]}={}){
  if(!/^EP\d{3,4}$/i.test(String(episode||"")))throw new Error("credits documents require a valid episode id");
  const doc=buildCreditsDocument({episode,records}),directory=path.join(root,"videos",episode,"delivery");fs.mkdirSync(directory,{recursive:true});
  for(const [name,bytes] of [["credits.md",doc.markdown],["credits.docx",doc.docx]]){const target=path.join(directory,name),temporary=`${target}.${process.pid}.tmp`;fs.writeFileSync(temporary,bytes,{flag:"wx"});renameWithRetry(temporary,target,{removeSourceOnFailure:true});}
  return {directory,clips:doc.clips,markdown:path.join(directory,"credits.md"),docx:path.join(directory,"credits.docx")};
}

export {time as formatClipTimestamp};
