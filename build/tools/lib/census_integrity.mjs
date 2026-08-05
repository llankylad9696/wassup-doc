import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {planBindingValid} from "./plan_binding.mjs";
import {assertInside} from "./files.mjs";

const sha=file=>{try{return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");}catch{return null;}};
const hash=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
// A census field must resolve to a real path under root -- an absolute path or ../ segment
// escaping the project root is treated as missing/unbound, never followed and hashed.
const resolveInRoot=(root,value)=>{try{return assertInside(root,path.resolve(root,value||""));}catch{return null;}};

export function verifyCensusFresh(root,census){
  const errors=[];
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
  for(const binding of census.manifestBindings||[]){const file=binding.file?resolveInRoot(root,binding.file):null;if(!binding.file||!file||!fs.existsSync(file)||sha(file)!==binding.sha256)errors.push(`manifest binding changed: ${binding.file||"missing path"}`);}
  if(census.censusHash!==hash({...census,generatedAt:undefined,censusHash:undefined}))errors.push("census payload/hash mismatch");
  return errors;
}
