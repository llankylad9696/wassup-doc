import path from "node:path";
import crypto from "node:crypto";

const token=value=>crypto.createHash("sha256").update(String(value||"")).digest("hex").slice(0,24);

export function nativeMediaReadPath(file,{platform=process.platform}={}){
  const value=String(file||"");if(platform!=="win32")return value;const absolute=path.win32.resolve(value);return absolute.length>=240?path.win32.toNamespacedPath(absolute):value;
}

// Cache path tokens are locators only. The JSON metadata stores and revalidates every full
// batch/source/content hash before reuse, so shortening a pathname never shortens trust identity.
export function mediaObjectCachePaths({root,batchHash,sourceKey,episode=null,mediaSha256="",artifactType="",ext=".bin",pid=process.pid,nonce="pending"}){
  const episodeId=String(episode||"").toUpperCase();
  if(episodeId&&!/^EP\d{3}$/.test(episodeId))throw new Error(`invalid episode-scoped media cache id: ${episode}`);
  const cacheRoot=episodeId
    ? path.join(root,"build","runtime","episode-media",episodeId,"review")
    : path.join(root,"build","runtime","media-cache","review");
  const objectDir=path.join(cacheRoot,token(batchHash),token(sourceKey));
  const contentToken=mediaSha256?token(mediaSha256):"pending";
  const artifactExt=artifactType==="strip"?".jpg":artifactType==="waveform"?".png":ext;
  return {
    objectDir,
    indexFile:path.join(objectDir,"source.json"),
    temporaryFile:path.join(objectDir,`.source.${pid}.${nonce}.tmp${ext}`),
    sourceFile:path.join(objectDir,`source-${contentToken}${ext}`),
    reviewMetadataFile:path.join(objectDir,`review-${contentToken}.json`),
    reviewTemporaryFile:path.join(objectDir,`.review-${artifactType||"artifact"}.${pid}.${nonce}.tmp${artifactExt}`),
    reviewFile:path.join(objectDir,`review-${contentToken}-${artifactType||"artifact"}${artifactExt}`),
  };
}
