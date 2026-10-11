import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveEpisodeMode, sliceBasename } from "./episode_mode.mjs";
import { reuseComponentDigests, reuseIdentitySha256 } from "./reuse_ledger.mjs";

export const sha256File=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/** Identity for one rendered chapter. Values describe inputs only; paths and run details are excluded. */
export function renderChunkIdentity({root,chapterDir,chapterInputHash,graphHash,chapterDependencyHash=null,deliveryProfileHash,rendererHash,gpu,frameStart,frameEnd,chapterId}={}){
  if(!root||!chapterDir||!chapterId||![chapterInputHash,graphHash,deliveryProfileHash,rendererHash].every(value=>/^[a-f0-9]{64}$/i.test(String(value||""))))throw new TypeError("render chunk identity requires current chapter, graph, profile, and renderer hashes");
  if(gpu!==true)throw new TypeError("render chunk identity requires GPU rendering");
  if(!Number.isSafeInteger(frameStart)||!Number.isSafeInteger(frameEnd)||frameStart<0||frameEnd<frameStart)throw new TypeError("render chunk identity requires exact valid frame bounds");
  if(chapterDependencyHash!==null&&!/^[a-f0-9]{64}$/i.test(chapterDependencyHash))throw new TypeError("chapter dependency hash is invalid");
  const portableDependency=chapterDependencyHash?portableChapterDependency(root,chapterDir):null;
  const effectiveDependency=portableDependency||chapterDependencyHash;
  const closureHash=chapterFingerprint(root,chapterDir,{chapterDependencyHash:effectiveDependency});
  if(!closureHash)throw new Error("render chunk asset closure is unavailable");
  const components={chapterId,...(effectiveDependency?{chapterDependencyHash:effectiveDependency}:{chapterInputHash,graphHash}),assetClosureHash:closureHash,deliveryProfileHash,rendererHash,gpu,frameStart,frameEnd};
  const componentDigests=reuseComponentDigests(components);
  return {components,componentDigests,identitySha256:reuseIdentitySha256(componentDigests)};
}
function portableChapterDependency(root,chDir){
  const file=path.join(chDir,"render-inputs.json");
  if(!fs.existsSync(file))return null;
  if(!fs.lstatSync(file).isFile())throw new Error("portable chapter render inputs are unsafe");
  const input=JSON.parse(fs.readFileSync(file,"utf8"));
  const hash=/^[a-f0-9]{64}$/;
  if(input?.schemaVersion!=="PChapterInputV1"||!Array.isArray(input.assets)||!hash.test(String(input.narration?.sha256||""))||input.narration.path!==`sha256:${input.narration.sha256}`||!hash.test(String(input.audioMixSha256||""))||input.assets.some(row=>!hash.test(String(row.sourceHash||""))||row.path!==`sha256:${row.sourceHash}`))throw new Error("portable chapter render inputs are malformed");
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
export function chapterFingerprint(root,chDir,{chapterDependencyHash=null}={}){
  root=path.resolve(root);chDir=path.resolve(chDir);
  const mode=resolveEpisodeMode(root).mode,legacyInput=mode==="missing"?null:path.join(chDir,sliceBasename(mode));
  const indexFile=path.join(chDir,"index.html"),inputFile=chapterDependencyHash||!legacyInput||!fs.existsSync(legacyInput)?path.join(chDir,"p"):legacyInput;
  if(!fs.existsSync(indexFile)||!fs.existsSync(inputFile))return null;
  if(chapterDependencyHash&&fs.existsSync(path.join(chDir,"render-inputs.json"))){
    const portable=portableChapterDependency(root,chDir);
    if(portable!==chapterDependencyHash)throw new Error("portable chapter dependency differs from current render inputs");
    const timeline=path.join(chDir,"timeline.json");if(!fs.existsSync(timeline))return null;
    const referenced=[];
    const canonicalSource=(source,baseDir,visited=new Set())=>source.replace(/(?:src|href)=["']([^"']+)["']|url\(["']?([^"')]+)["']?\)|@import\s+["']([^"']+)["']/gi,(match,first,second,third)=>{
      const ref=(first||second||third||"").trim();if(!ref||/^(?:https?:|data:|#|%23)/i.test(ref))return match;
      const clean=ref.split(/[?#]/)[0].replaceAll("/",path.sep),file=path.resolve(/^(?:assets|fonts|vendor)[\\/]/i.test(clean)?root:baseDir,clean);
      if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.lstatSync(file).isFile())throw new Error(`${path.basename(chDir)} references missing or unsafe render input: ${ref}`);
      const digest=sha256File(file);referenced.push(digest);
      if(/\.css$/i.test(file)){
        if(visited.has(file))return match.replace(ref,`sha256:${digest}`);
        visited.add(file);const css=canonicalSource(fs.readFileSync(file,"utf8"),path.dirname(file),visited);
        return match.replace(ref,`sha256:${crypto.createHash("sha256").update(css).digest("hex")}`);
      }
      return match.replace(ref,`sha256:${digest}`);
    });
    const html=canonicalSource(fs.readFileSync(indexFile,"utf8"),chDir);
    return crypto.createHash("sha256").update(JSON.stringify({html,referenced:referenced.sort(),portable,timeline:sha256File(timeline)})).digest("hex");
  }
  const html=fs.readFileSync(indexFile,"utf8"),pkgFile=path.join(root,"package.json"),deliveryProfile=path.join(root,"build/config/delivery_profiles.json"),refs=new Set([indexFile,inputFile,...(!chapterDependencyHash&&fs.existsSync(pkgFile)?[pkgFile]:[]),...(!chapterDependencyHash&&fs.existsSync(deliveryProfile)?[deliveryProfile]:[])]);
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
  // The P marker is provenance, not media. Its exact bytes were checked by the
  // P10/P11 boundary; use the chapter projection while still hashing every media ref.
  const rows=[...refs].sort().map(file=>`${path.relative(root,file).replaceAll("\\","/")}:${file===inputFile&&path.basename(file)==="p"&&chapterDependencyHash?chapterDependencyHash:sha256File(file)}`);
  return crypto.createHash("sha256").update(rows.join("\n")).digest("hex");
}
