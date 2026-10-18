import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import sharp from "sharp";
import {fileURLToPath} from "node:url";
import {runLocalCutout, verifyCutoutQuality, classifyStillTreatment} from "./image_treatment.mjs";
import {createDepthMap} from "./depth_map.mjs";
import {groundSubject, GROUNDING_TASKS} from "./p_subject_grounding.mjs";

// Readiness and paths resolve from the engine tree, never the caller cwd (production runs from the channel directory).
const ENGINE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const shaFile = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const canonical=value=>Array.isArray(value)?`[${value.map(canonical).join(",")}]`:value&&typeof value==="object"?`{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`:JSON.stringify(value);
const hash = value => crypto.createHash("sha256").update(canonical(value)).digest("hex");
const safe = value => String(value || "").replace(/[^a-zA-Z0-9_-]/g, "_");
const inside = (root, rel) => { const file = path.resolve(root, rel); if (!file.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error("still derivation path escapes root"); return file; };

export function stillDerivationReady(root = ENGINE_ROOT) {
  const py = path.join(root, "build/runtime/venv-cv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const ready = [
    ["depth-model", "build/runtime/tools/depth-anything-v2-small.onnx"],
    ["python-venv", path.relative(root, py)],
    ["hyperframes-cutout", "node_modules/hyperframes/bin/hyperframes.mjs"],
    ["offline-network-guard", "build/tools/lib/s15_s30_no_network_guard.cjs"],
  ];
  const reasons = ready.filter(([, rel]) => !fs.existsSync(path.join(root, rel))).map(([name]) => `${name}-missing`);
  return {ready: reasons.length === 0, reasons};
}
export function episodeDerivationCapExceeded(index, cap) { return Number(index) >= Math.max(0, Number(cap) || 0); }
export function episodeDerivationCapFailure() { return {status:"FAILED",reasons:["episode-derivation-cap"]}; }

async function verifyDepth(file, width, height) {
  const meta = await sharp(file).metadata();
  if (meta.width !== width || meta.height !== height || !/ushort|16/i.test(String(meta.depth || ""))) throw new Error("depth output must be source-sized and 16-bit");
  const channel = (await sharp(file).stats()).channels?.[0];
  if (!channel || !(Number(channel.max) > Number(channel.min))) throw new Error("depth output is constant");
  return {width, height, depth: meta.depth};
}
function encodeGray16Png(width,height,raw){
  const crc=buffer=>{let c=0xffffffff;for(const byte of buffer){c^=byte;for(let i=0;i<8;i++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;}return(c^0xffffffff)>>>0;};
  const chunk=(name,data)=>{const type=Buffer.from(name),size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(data.length);sum.writeUInt32BE(crc(Buffer.concat([type,data])));return Buffer.concat([size,type,data,sum]);};
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=16;ihdr[9]=0;
  const source=Buffer.from(raw.buffer,raw.byteOffset,raw.byteLength),rowBytes=width*2,scanlines=Buffer.alloc(height*(rowBytes+1));
  for(let y=0;y<height;y++){const out=y*(rowBytes+1)+1;for(let x=0;x<width;x++){const value=source.readUInt16LE((y*width+x)*2);scanlines.writeUInt16BE(value,out+x*2);}}
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",ihdr),chunk("IDAT",zlib.deflateSync(scanlines)),chunk("IEND",Buffer.alloc(0))]);
}

export async function deriveStillLayers({root = ENGINE_ROOT, episodeId, runId, asset, policy = {}, cutout = runLocalCutout, depthMap = createDepthMap} = {}) {
  const sourceFile = path.resolve(root, asset?.path || ""), base=path.resolve(root);
  const fail = (status, reasons) => ({status, reasons});
  if (!/^EP\d{3,}$/i.test(String(episodeId || "")) || !runId || !asset?.sourceHash || !sourceFile.startsWith(`${base}${path.sep}`) || !fs.existsSync(sourceFile)) return fail("FAILED", ["invalid-identity-or-source"]);
  if (shaFile(sourceFile) !== asset.sourceHash) return fail("FAILED", ["source-hash-mismatch"]);
  const metadata = await sharp(sourceFile).metadata();
  const eligibility = classifyStillTreatment({allocation: {status:"ready",selectedMediaType:"image"}, item: asset.item || {}, manifestEntry: asset, metadata, policy});
  if (!eligibility.eligible) return fail("INELIGIBLE", eligibility.reasons);
  const ready = stillDerivationReady(root);
  if (!ready.ready) return fail("FAILED", ready.reasons);
  const modelFile = path.join(root, "build/runtime/tools/depth-anything-v2-small.onnx"), modelSha256 = shaFile(modelFile);
  const policyFile = path.join(root, "build/config/image_treatment_policy.json"), policySha256 = fs.existsSync(policyFile) ? shaFile(policyFile) : null;
  if (!policySha256) return fail("FAILED", ["image-treatment-policy-missing"]);
  const key = hash({sourceHash: asset.sourceHash, modelSha256, policySha256});
  const directory = `videos/${String(episodeId).toUpperCase()}/_work/${safe(runId)}/derived/${key}`;
  const foregroundFile = `${directory}/foreground.png`, depthFile = `${directory}/depth-16.png`, depthJson = `${directory}/depth.json`, recordFile = `${directory}/record.json`;
  const foregroundPath = inside(root, foregroundFile), depthPath = inside(root, depthFile), depthJsonPath = inside(root, depthJson), recordPath = inside(root, recordFile);
  if (fs.existsSync(recordPath)) {
    try {
      const record = JSON.parse(fs.readFileSync(recordPath, "utf8"));
      if (record.key === key && record.sourceHash === asset.sourceHash && record.modelSha256 === modelSha256 && record.policySha256 === policySha256 && record.foregroundSha256 === shaFile(foregroundPath) && record.depthSha256 === shaFile(depthPath) && record.depthJsonSha256 === shaFile(depthJsonPath))
        return {status:"DERIVED", foregroundFile, foregroundSha256:record.foregroundSha256, depthMap:{file:depthFile,sha256:record.depthSha256,maskConfidence:0.9}};
    } catch {}
  }
  fs.mkdirSync(path.dirname(foregroundPath), {recursive:true});
  try {
    await cutout({root,sourceFile,outputFile:foregroundFile,policy});
    const quality = await verifyCutoutQuality(foregroundPath,{expectedWidth:metadata.width,expectedHeight:metadata.height,policy});
    if (!quality.passed) return fail("FAILED", ["cutout-quality-failed", ...Object.entries(quality.checks).filter(([,ok])=>!ok).map(([name])=>name)]);
    const generated = await depthMap({root,sourceFile,renderWidth:metadata.width,renderHeight:metadata.height,modelFile,outputFile:depthFile,suggestionFile:depthJsonPath,retentionLifetimeClass:"render-intermediate",retentionEvictAfter:"render"});
    const depthQuality=await verifyDepth(depthPath,metadata.width,metadata.height);
    if (generated?.record) fs.writeFileSync(depthJsonPath, `${JSON.stringify(generated.record,null,2)}\n`);
    if (!fs.existsSync(depthJsonPath)) fs.writeFileSync(depthJsonPath, `${JSON.stringify({sourceHash:asset.sourceHash,modelSha256,width:metadata.width,height:metadata.height})}\n`);
    const record = {key,sourceHash:asset.sourceHash,modelSha256,policySha256,foregroundSha256:shaFile(foregroundPath),depthSha256:shaFile(depthPath),depthJsonSha256:shaFile(depthJsonPath),cutoutQuality:quality.checks,depthQuality,width:metadata.width,height:metadata.height};
    fs.writeFileSync(recordPath, `${JSON.stringify(record,null,2)}\n`);
    return {status:"DERIVED",foregroundFile,foregroundSha256:record.foregroundSha256,depthMap:{file:depthFile,sha256:record.depthSha256,maskConfidence:0.9}};
  } catch (error) { return fail("FAILED", [String(error?.message || error).slice(0,300)]); }
}

export async function transformLayersForDerivative({root = ENGINE_ROOT, layers, recipe = {}, after = {}} = {}) {
  if (!layers?.foregroundFile || !layers?.depthMap?.file || !(after.width > 0 && after.height > 0)) throw new TypeError("derivative layers and output dimensions are required");
  const transform = async (source, output, depth = false) => {
    let image = sharp(path.resolve(root, source));
    const cropFilter=(recipe.filters||[]).find(value=>/^crop=/.test(value)),cropMatch=cropFilter?.match(/^crop=(\d+):(\d+):(\d+):(\d+)$/);
    const crop = recipe.crop || recipe.cropRect || (cropMatch?{width:Number(cropMatch[1]),height:Number(cropMatch[2]),left:Number(cropMatch[3]),top:Number(cropMatch[4])}:null);
    if (crop) {
      const {left,top,width,height} = crop;
      image = image.extract({left:Math.round(left),top:Math.round(top),width:Math.round(width),height:Math.round(height)});
    }
    const resize=Number(after.width)!==Number(crop?.width||await sharp(path.resolve(root,source)).metadata().then(meta=>meta.width))||Number(after.height)!==Number(crop?.height||await sharp(path.resolve(root,source)).metadata().then(meta=>meta.height));
    if(depth){if(resize)image=image.resize(after.width,after.height,{fit:"fill",kernel:(recipe.filters||[]).some(value=>/^scale=.*flags=lanczos/.test(value))?"lanczos3":"cubic"});const {data,info}=await image.raw({depth:"ushort"}).toBuffer({resolveWithObject:true});fs.writeFileSync(path.resolve(root,output),encodeGray16Png(info.width,info.height,data));}
    else {if(resize)image=image.resize(after.width,after.height,{fit:"fill",kernel:(recipe.filters||[]).some(value=>/^scale=.*flags=lanczos/.test(value))?"lanczos3":"cubic"});await image.toFile(path.resolve(root,output));}
    if (depth) await verifyDepth(path.resolve(root,output),after.width,after.height);
    else { const meta=await sharp(path.resolve(root,output)).metadata(); if(meta.width!==after.width||meta.height!==after.height)throw new Error("foreground derivative dimensions mismatch"); }
    return shaFile(path.resolve(root,output));
  };
  const dir = path.dirname(path.resolve(root,recipe.derivativeFile||after.path||layers.foregroundFile));
  const foregroundFile = path.relative(root,path.join(dir,"foreground-final.png")).replaceAll("\\","/"), depthFile = path.relative(root,path.join(dir,"depth-final-16.png")).replaceAll("\\","/");
  const foregroundSha256 = await transform(layers.foregroundFile,inside(root,foregroundFile));
  const depthSha256 = await transform(layers.depthMap.file,inside(root,depthFile),true);
  return {foregroundFile,foregroundSha256,depthMap:{file:depthFile,sha256:depthSha256,maskConfidence:layers.depthMap.maskConfidence}};
}

export async function groundStillTarget({root = ENGINE_ROOT, episodeId, asset, subjectName, services = {}} = {}) {
  if (!subjectName || !asset?.path) return null;
  const base=path.resolve(root),file=path.resolve(base,asset.path);
  if(!file.startsWith(`${base}${path.sep}`))throw new Error("subject grounding source escapes project root");
  const image = await sharp(file).jpeg().toBuffer();
  const frame = {bytes:image,sha256:crypto.createHash("sha256").update(image).digest("hex"),timeMs:0};
  if (services.grounding) {
    const result = await services.grounding({root,episode:episodeId,subject:subjectName,frame,routing:services.routing||null});
    return result?.status === "GROUNDED" ? result.bbox : null;
  }
  const routing = services.routing || JSON.parse(fs.readFileSync(path.join(root,"build/config/llm_routing.json"),"utf8"));
  const result = await groundSubject({root,episode:episodeId,subject:subjectName,frame,routing,transport:services.transport || null});
  return result.status === "GROUNDED" ? result.bbox : null;
}

export function groundingReady(root = ENGINE_ROOT) {
  try { const routes=JSON.parse(fs.readFileSync(path.join(root,"build/config/llm_routing.json"),"utf8")); const models=Object.values(GROUNDING_TASKS).map(task=>routes?.tasks?.[task]?.model); return models.every(Boolean) && new Set(models).size===2; } catch { return false; }
}
