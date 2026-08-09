import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {planBindingValid} from "./plan_binding.mjs";
import {assertInside} from "./files.mjs";

const sha=file=>{try{return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");}catch{return null;}};
const hash=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
// A census field must resolve to a real path under root -- an absolute path or ../ segment
// escaping the project root is treated as missing/unbound, never followed and hashed.
// A non-string path field (number, object, array) used to reach path.resolve() and throw a raw
// TypeError out of this function, breaking the caller instead of returning an error string -- a
// malformed census must be REPORTED as unverifiable, which is what every caller already treats as
// a hard failure, not crash the verifier (2026-08-06).
const resolveInRoot=(root,value)=>{if(typeof value!=="string"||!value)return null;try{return assertInside(root,path.resolve(root,value));}catch{return null;}};

export function verifyCensusFresh(root,census){
  const errors=[];
  // Same reason: a census that is null/an array/a scalar has no fields to check, and reading them
  // threw. Return the single error that says so rather than letting the TypeError escape.
  if(!census||typeof census!=="object"||Array.isArray(census))return ["census is not an object -- cannot verify freshness"];
  if(census.schemaVersion!==3||census.status!=="ready")errors.push("schema-v3 ready census required");
  // "plan" gets the timing-only-replan allowance (see lib/plan_binding.mjs): a plan whose ONLY
  // change since this census was built is timelineStartSec/EndSec drift correction still binds.
  // providerPreflight/registry/contracts are policy/config, not planning data -- they keep the
  // strict raw-hash check unconditionally.
  {
    const file=census.plan?resolveInRoot(root,census.plan):null;
    if(!census.plan||!file||!fs.existsSync(file)||!planBindingValid(census,file))errors.push("plan missing, changed, or unbound");
  }
  for(const [field,hashField] of [["providerPreflight","providerPreflightSha256"],["registry","registrySha256"],["contracts","contractsSha256"]]){const file=census[field]?resolveInRoot(root,census[field]):null;if(!census[field]||!file||!fs.existsSync(file)||sha(file)!==census[hashField])errors.push(`${field} missing, changed, or unbound`);}
  // manifestBindings must be an array: for-of over a non-iterable threw, and for-of over a STRING
  // silently iterated characters and "verified" nothing real.
  if(census.manifestBindings!==undefined&&!Array.isArray(census.manifestBindings))errors.push("manifestBindings must be an array");
  else for(const binding of census.manifestBindings||[]){const file=binding&&typeof binding==="object"?resolveInRoot(root,binding.file):null;if(!file||!fs.existsSync(file)||sha(file)!==binding.sha256)errors.push(`manifest binding changed: ${(binding&&binding.file)||"missing path"}`);}
  // The census preserves the selected byte hash as well as the manifest that introduced it.
  // Freshness must verify both: a current manifest alone cannot prove that a selected media file
  // was not replaced after the census was produced.
  if(!Array.isArray(census.items)) errors.push("census items must be an array");
  else for(const item of census.items){
    if(!item?.selected) continue;
    const file=resolveInRoot(root,item.selected.file);
    if(!file||!fs.existsSync(file)||typeof item.selected.fileSha256!=="string"||sha(file)!==item.selected.fileSha256)errors.push(`selected media binding changed: ${item?.name||item?.allocationId||"unknown item"}`);
  }
  if(census.censusHash!==hash({...census,generatedAt:undefined,censusHash:undefined}))errors.push("census payload/hash mismatch");
  return errors;
}
