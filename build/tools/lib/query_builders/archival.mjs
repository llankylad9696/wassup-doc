import {buildFamilyVariants, widenFamilyVariant, widenText} from "./shared.mjs";
export const build = input => buildFamilyVariants({...input, queryKind: input.requirement?.queryKind || "archival"});
export const widen = input => widenFamilyVariant({...input, queryTransform: (query, step, context, contract) => widenText(query, step, context, contract)});
