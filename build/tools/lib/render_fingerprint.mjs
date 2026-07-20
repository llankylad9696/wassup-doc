import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveEpisodeMode, sliceBasename } from "./episode_mode.mjs";

export const sha256File=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
export function chapterFingerprint(root,chDir){
  root=path.resolve(root);chDir=path.resolve(chDir);const indexFile=path.join(chDir,"index.html"),inputFile=path.join(chDir,sliceBasename(resolveEpisodeMode(root).mode));
  if(!fs.existsSync(indexFile)||!fs.existsSync(inputFile))return null;
  const html=fs.readFileSync(indexFile,"utf8"),refs=new Set([indexFile,inputFile,path.join(root,"package.json")]);
  for(const match of html.matchAll(/(?:src|href)=["']([^"']+)["']|url\(["']?([^"')]+)["']?\)/gi)){
    const ref=(match[1]||match[2]||"").trim();if(!ref||/^(?:https?:|data:|#)/i.test(ref))continue;
    const clean=ref.split(/[?#]/)[0].replaceAll("/",path.sep),file=path.resolve(/^(?:assets|fonts|vendor)[\\/]/i.test(clean)?root:chDir,clean);
    if(!file.startsWith(root+path.sep))throw new Error(`${path.basename(chDir)} render reference escapes project root: ${ref}`);
    if(!fs.existsSync(file)||!fs.statSync(file).isFile())throw new Error(`${path.basename(chDir)} references missing local render input: ${ref}`);
    refs.add(file);
  }
  const rows=[...refs].sort().map(file=>`${path.relative(root,file).replaceAll("\\","/")}:${sha256File(file)}`);
  return crypto.createHash("sha256").update(rows.join("\n")).digest("hex");
}
