import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const hash=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function verifyCensusFresh(root,census){
  const errors=[];
  if(census.schemaVersion!==3||census.status!=="ready")errors.push("schema-v3 ready census required");
  for(const [field,hashField] of [["plan","planSha256"],["providerPreflight","providerPreflightSha256"],["registry","registrySha256"],["contracts","contractsSha256"]]){const file=path.resolve(root,census[field]||"");if(!census[field]||!fs.existsSync(file)||sha(file)!==census[hashField])errors.push(`${field} missing, changed, or unbound`);}
  for(const binding of census.manifestBindings||[]){const file=path.resolve(root,binding.file||"");if(!binding.file||!fs.existsSync(file)||sha(file)!==binding.sha256)errors.push(`manifest binding changed: ${binding.file||"missing path"}`);}
  if(census.censusHash!==hash({...census,generatedAt:undefined,censusHash:undefined}))errors.push("census payload/hash mismatch");
  return errors;
}
