// Kept out of treatment_registry.mjs: that module is a treatment-qualification input (qualification_identity.mjs), and adding this
// allocation helper there invalidated all 62 treatment qualifications (2026-10-18).
// A required enum parameter an editor or producer left out is filled from the treatment's own schema (declared default, else first
// allowed value). Shared by P07 (editor picks) and P10 (every beat producer: P07, mix repair, P08 gap fill, P12 repair) so a valid pick
// never fails P10 on an omitted mode (2026-10-18 rehearsal: object-3d without "variant"). Non-enum required params stay binder-owned.
export function fillRequiredEnumParams(treatment,parameterOptions=[]){
  const schema=treatment?.paramsSchema,present=new Set((parameterOptions||[]).map(row=>row?.name)),filled=[];
  for(const key of schema?.required||[]){if(present.has(key))continue;const rule=schema.properties?.[key];const value=rule&&Object.hasOwn(rule,"default")?rule.default:Array.isArray(rule?.enum)&&rule.enum.length?rule.enum[0]:undefined;if(value!==undefined)filled.push({name:key,value});}
  return {parameterOptions:[...(parameterOptions||[]),...filled],filled};
}
