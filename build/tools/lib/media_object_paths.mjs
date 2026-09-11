import path from "node:path";
import crypto from "node:crypto";

const token=value=>crypto.createHash("sha256").update(String(value||"")).digest("hex").slice(0,24);

// Cache path tokens are locators only. The JSON metadata stores and revalidates every full
// batch/source/content hash before reuse, so shortening a pathname never shortens trust identity.
export function nativeMediaReadPath(file,{platform=process.platform}={}){
  const value=String(file||"");
  if(platform!=="win32")return value;
  const absolute=path.win32.resolve(value);
  // libvips/Sharp still hits the legacy Win32 MAX_PATH boundary for ordinary C:\... paths
  // even when Node itself can create/read the same file. Qualification worktrees intentionally
  // nest exact-head runtime caches deeply, so preserve the same bytes but use the Win32 extended
  // namespace only once a native media reader could cross that boundary.
  return absolute.length>=240?path.win32.toNamespacedPath(absolute):value;
}

export function mediaObjectCachePaths({root,batchHash,sourceKey,mediaSha256="",artifactType="",ext=".bin",pid=process.pid,nonce="pending"}){
  const objectDir=path.join(root,"build","runtime","media-cache","review",token(batchHash),token(sourceKey));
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
