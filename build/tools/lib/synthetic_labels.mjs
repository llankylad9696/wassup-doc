import {segmentsFromGraph} from "./platform_compliance.mjs";

const syntheticSourceTypes=new Set(["ai-reconstruction","generated-photoreal","altered-real-footage"]);
const escape=value=>String(value).replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");

export function syntheticLabelsForGraph({renderGraph,assetManifest,policy}={}){
  const label=policy?.synthetic?.onScreenReconstructionLabel;
  if(typeof label!=="string"||!label.trim())throw Object.assign(new TypeError("platform compliance policy has no on-screen reconstruction label"),{code:"PLATFORM_COMPLIANCE_MISSING"});
  const nodes=(renderGraph?.nodes||[]).filter(node=>!node.kind||node.kind==="visual"),segments=segmentsFromGraph({graph:renderGraph,manifest:assetManifest});
  if(nodes.length!==segments.length)throw new TypeError("P10 synthetic label projection does not match graph visual segments");
  const out=new Map();
  for(let index=0;index<nodes.length;index++){
    const segment=segments[index];
    if(segment.generated===true||syntheticSourceTypes.has(String(segment.sourceType||"").toLowerCase()))out.set(nodes[index].assetId,{text:label,position:"top-left"});
  }
  return out;
}

export function syntheticLabelHtml({assetId,text}={}){
  if(typeof assetId!=="string"||!assetId||typeof text!=="string"||!text.trim())throw new TypeError("synthetic label requires an asset ID and text");
  return `<div class="p-synthetic-label" data-synthetic-label="true" data-label-for="${escape(assetId)}" data-label-position="top-left">${escape(text)}</div>`;
}

export function syntheticLabelCss({width,height,policy}={}){
  const c=policy?.creditOverlay||{},left=Math.round(Number(c.titleSafeInsetPx)*Number(width)/1920),top=Math.round(Number(c.titleSafeInsetPx)*Number(height)/1080),font=Math.round(Number(c.minimumFontPxAt1080p)*Number(height)/1080);
  if(![left,top,font].every(Number.isFinite)||!Number.isFinite(Number(c.opacity))||typeof c.textColor!=="string"||typeof c.shadow!=="string"||c.fontWeight===undefined)throw new TypeError("fair-use credit overlay policy is incomplete for synthetic labels");
  return `.p-synthetic-label{position:absolute;left:${left}px;top:${top}px;z-index:90;font-family:Arial,Helvetica,sans-serif;font-weight:${c.fontWeight};font-size:${font}px;line-height:1.2;color:${c.textColor};opacity:${c.opacity};text-shadow:${c.shadow};background:none;white-space:nowrap;pointer-events:none}`;
}
