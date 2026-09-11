import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveEpisodeMode, sliceBasename } from "./episode_mode.mjs";

export const sha256File=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const SHA256_RE=/^[a-f0-9]{64}$/;
export function normalizeRenderContract(contract){
  if(!contract||contract.schemaVersion!==1)throw new Error("render contract schemaVersion must be 1");
  const normalized={
    schemaVersion:1,
    format:String(contract.format||""),
    quality:String(contract.quality||""),
    fps:Number(contract.fps),
    accelerator:String(contract.accelerator||""),
    ffmpegVersionSha256:String(contract.ffmpegVersionSha256||"").toLowerCase(),
  };
  if(normalized.format!=="mp4")throw new Error(`unsupported render format in contract: ${normalized.format||"missing"}`);
  if(!new Set(["draft","standard","high"]).has(normalized.quality))throw new Error(`invalid render quality in contract: ${normalized.quality||"missing"}`);
  if(!Number.isInteger(normalized.fps)||normalized.fps<1||normalized.fps>120)throw new Error(`invalid render fps in contract: ${contract.fps}`);
  if(normalized.accelerator!=="gpu")throw new Error(`unsupported render accelerator in contract: ${normalized.accelerator||"missing"}`);
  if(!SHA256_RE.test(normalized.ffmpegVersionSha256))throw new Error("render contract requires a valid FFmpeg version SHA-256");
  return normalized;
}
export function renderContractFingerprint(contract){
  return crypto.createHash("sha256").update(JSON.stringify(normalizeRenderContract(contract))).digest("hex");
}
export function chapterFingerprint(root,chDir,renderContract){
  root=path.resolve(root);chDir=path.resolve(chDir);const indexFile=path.join(chDir,"index.html"),inputFile=path.join(chDir,sliceBasename(resolveEpisodeMode(root).mode));
  if(!fs.existsSync(indexFile)||!fs.existsSync(inputFile))return null;
  const contractFingerprint=renderContractFingerprint(renderContract);
  const html=fs.readFileSync(indexFile,"utf8"),policyFiles=["package.json","package-lock.json","build/tools/render_chapter.mjs"].map(file=>path.join(root,file));
  for(const file of policyFiles)if(!fs.existsSync(file)||!fs.statSync(file).isFile())throw new Error(`render cache identity requires ${path.relative(root,file).replaceAll("\\","/")}`);
  const refs=new Set([indexFile,inputFile,...policyFiles]);
  // TRANSITIVE CSS (2026-08-06): the fingerprint only ever walked references made by index.html
  // itself. If a chapter ever links a stylesheet, everything that stylesheet references (a
  // background image, a font, an @import) was invisible -- change one of those and the fingerprint
  // is unchanged, so the render cache serves a stale video. This producer currently inlines all CSS
  // (no .css reference exists in generated chapters today), so this is a hole being closed before
  // it is hit, not a live bug. Queue-driven so a stylesheet chain of any depth is covered; the refs
  // set doubles as the visited set, so an @import cycle terminates.
  const pending=[{source:html,baseDir:chDir}];
  while(pending.length){
  const {source,baseDir}=pending.shift();
  for(const match of source.matchAll(/(?:src|href)=["']([^"']+)["']|url\(["']?([^"')]+)["']?\)|@import\s+["']([^"']+)["']/gi)){
    const ref=(match[1]||match[2]||match[3]||"").trim();
    // BUG FIX (2026-07-20): the outer url("data:image/svg+xml,...") in .grain's inline SVG
    // texture is skipped correctly (data: prefix), but the regex's non-nesting url(...) match
    // ALSO separately finds the INNER SVG-internal filter='url(%23n)' reference nested inside
    // that same data URI (matchAll can't tell it's nested) -- %23 is the percent-encoded form of
    // "#" (an SVG element-id fragment reference, not a file path), and the fragment skip below
    // only matched a literal leading "#", not its percent-encoded form, so "%23n" slipped through
    // and failed fs.existsSync() as a bogus "missing local render input". Skip that form too.
    if(!ref||/^(?:https?:|data:|#|%23)/i.test(ref))continue;
    const clean=ref.split(/[?#]/)[0].replaceAll("/",path.sep),file=path.resolve(/^(?:assets|fonts|vendor)[\\/]/i.test(clean)?root:baseDir,clean);
    if(!file.startsWith(root+path.sep))throw new Error(`${path.basename(chDir)} render reference escapes project root: ${ref}`);
    if(!fs.existsSync(file)||!fs.statSync(file).isFile())throw new Error(`${path.basename(chDir)} references missing local render input: ${ref}`);
    if(!refs.has(file)&&/\.css$/i.test(file))pending.push({source:fs.readFileSync(file,"utf8"),baseDir:path.dirname(file)});
    refs.add(file);
  }
  }
  const rows=[...refs].sort().map(file=>`${path.relative(root,file).replaceAll("\\","/")}:${sha256File(file)}`);
  rows.push(`@render-contract:${contractFingerprint}`);
  return crypto.createHash("sha256").update(rows.join("\n")).digest("hex");
}
