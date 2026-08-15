import path from "node:path";
import crypto from "node:crypto";

const token=value=>crypto.createHash("sha256").update(String(value||"")).digest("hex").slice(0,24);

// Cache path tokens are locators only. The JSON metadata stores and revalidates every full
// batch/source/content hash before reuse, so shortening a pathname never shortens trust identity.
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
