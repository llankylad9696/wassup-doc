import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {loadEnv} from "./env.mjs";
import {geminiConfiguredKeyBucketPairs} from "./llm_client.mjs";
import {geminiKeyFingerprint} from "./gemini_key_loader.mjs";

export const GEMINI_P_AUDIO_ADAPTER_ID="gemini-generate-content-p-audio-v1";
export const GEMINI_P_AUDIO_MODEL="gemini-3-flash-preview";
const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
const canon=value=>Array.isArray(value)?`[${value.map(canon).join(",")}]`:value&&typeof value==="object"?`{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canon(value[k])}`).join(",")}}`:JSON.stringify(value);
const resolve=(root,file)=>{if(typeof file!=="string"||path.isAbsolute(file)||file.includes(".."))throw new Error("qualification path must be project relative");const full=path.resolve(root,file);if(!full.startsWith(`${path.resolve(root)}${path.sep}`))throw new Error("qualification path escapes root");return full;};

export function validateGeminiPAudioAuthority({root=process.cwd(),path:relative="build/config/standing_user_authorizations.json",now=new Date()}={}){
  try{
    const d=JSON.parse(fs.readFileSync(resolve(root,relative),"utf8"));
    const entry=d.geminiBillingDisabledAttestations?.find(x=>x?.id==="gemini-billing-disabled-existing-pool-20261007");
    const text="Yes, billing disabled";
    const digest=sha(text);
    if(!entry||entry.enabled!==true||entry.authorizedBy!=="user"||entry.authorizedOn!=="2026-10-07"||entry.timezone!=="Africa/Harare"||entry.userStatement!==text||entry.userStatementSha256!==digest||entry.scope!=="existing configured nineteen Gemini keys and their projects"||entry.configuredKeyCountAttested!==19||entry.billingDisabled!==true||entry.evidenceClass!=="user-attestation"||entry.existingConfiguredPoolOnly!==true||entry.additionalBudgetUsd!==0||entry.secretsAllowed!==false) return {ok:false,code:"SPEND_AUTHORITY_REQUIRED",reason:"billing-disabled user attestation is missing or malformed"};
    const free=d.geminiFreeTierReview?.find(x=>x?.enabled===true&&x.provider==="gemini"&&x.mode==="free-tier-only"&&x.configuredKeyCountAttested===19&&x.additionalBudgetUsd===0&&x.secretsAllowed===false);
    const transmission=d.mediaReviewTransmission?.find(x=>x?.enabled===true&&x.allowedProviders?.includes("gemini")&&x.minimumNecessaryPayload===true&&x.secretsAllowed===false);
    if(!free||!transmission)return {ok:false,code:"SPEND_AUTHORITY_REQUIRED",reason:"existing Gemini free-tier and media transmission authority are required"};
    const pairs=geminiConfiguredKeyBucketPairs({...loadEnv(root),...process.env});
    if(pairs.length!==19)return {ok:false,code:"SPEND_AUTHORITY_REQUIRED",reason:"configured Gemini pool differs from the attested nineteen-key pool"};
    const poolFingerprint=sha(canon(pairs.map(p=>({bucketId:p.bucketId,keyFingerprint:geminiKeyFingerprint(p.key)})).sort((a,b)=>a.bucketId.localeCompare(b.bucketId))));
    return {ok:true,fingerprint:sha(canon({entry,free,transmission,poolFingerprint})),poolFingerprint,allowedBuckets:[...new Set(pairs.map(p=>p.bucketId))].sort(),evidenceClass:"user-attestation",additionalBudgetUsd:0};
  }catch{return {ok:false,code:"SPEND_AUTHORITY_REQUIRED",reason:"authority or configured pool is unreadable"};}
}

export function validateGeminiPAudioQualification({root=process.cwd(),path:relative="build/qualification/gemini_p_audio_v1.json",authority=null,now=new Date()}={}){
  try{
    const file=resolve(root,relative),record=JSON.parse(fs.readFileSync(file,"utf8"));
    if(record?.schemaVersion!==1||record?.artifact!=="GeminiPAudioQualificationV1"||record.status!=="QUALIFIED"||record.source!=="live"||record.adapterId!==GEMINI_P_AUDIO_ADAPTER_ID||record.model!==GEMINI_P_AUDIO_MODEL||Date.parse(record.expiresAt)<=new Date(now).getTime())return {ok:false,code:"QUALIFICATION_REQUIRED",reason:"no current live P09 audio qualification"};
    const {evidenceHash,...body}=record;if(sha(canon(body))!==evidenceHash)return {ok:false,code:"QUALIFICATION_STALE",reason:"P09 audio qualification evidence hash is stale"};
    if(!authority?.ok||record.authorityFingerprint!==authority.fingerprint||record.poolFingerprint!==authority.poolFingerprint)return {ok:false,code:"QUALIFICATION_STALE",reason:"P09 audio qualification authority or pool changed"};
    return {ok:true,record,fingerprint:evidenceHash,allowedBuckets:authority.allowedBuckets};
  }catch{return {ok:false,code:"QUALIFICATION_REQUIRED",reason:"P09 audio qualification evidence is absent or malformed"};}
}

export async function qualifyGeminiPAudio({root=process.cwd(),manifestPath,spendAuthorityPath="build/config/standing_user_authorizations.json",maxRequests=8,maxUsd=0,live=false}={}){
  let auth;try{auth=validateGeminiPAudioAuthority({root,path:spendAuthorityPath});if(!auth.ok)throw new Error(auth.reason);if(maxUsd!==0||!Number.isInteger(maxRequests)||maxRequests<1||maxRequests>8)throw new Error("qualification caps are invalid");if(!manifestPath)throw new Error("director-approved audio benchmark manifest is required");const manifest=JSON.parse(fs.readFileSync(resolve(root,manifestPath),"utf8"));if(manifest?.artifact!=="GeminiPAudioBenchmarkV1"||manifest?.approvedBy==null||!Array.isArray(manifest.cases)||manifest.cases.length<3||manifest.cases.length>8||new Set(manifest.cases.map(x=>x.outcome)).size<3||!manifest.cases.some(x=>x.role==="OBSERVER")||!manifest.cases.some(x=>x.role==="REVIEWER")||!manifest.intendedUse)throw new Error("benchmark must be director-approved and cover positive, negative, uncertainty, both roles, and intended use");return {exitCode:0,status:"DRY_VALID",networkCalls:0,authorityFingerprint:auth.fingerprint,caseCount:manifest.cases.length};}catch(error){return {exitCode:2,status:"INVALID",reason:error.message};}
}
