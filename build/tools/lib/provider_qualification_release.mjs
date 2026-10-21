import crypto from "node:crypto";
import fs from "node:fs";
import {performance} from "node:perf_hooks";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {normalizeSlug,readRegistry,channelBySlug} from "./channel_projects.mjs";
import {sha256 as canonicalContractContentHash} from "./provider_contracts.mjs";
import {validateProtectedValidationEvidence,verifyAnnotatedReleaseEvidence} from "../protected_validation_evidence.mjs";
import {validateProtectedContextQualification} from "./provider_protected_context.mjs";
import {credential, loadEnv} from "./env.mjs";
import {readGitObjects} from "./git_batch.mjs";
import {cacheKey, readVerifiedCache, sourceDigest, writeVerifiedCache} from "./verified_release_cache.mjs";

export const POLICY_PATH = "build/config/provider_qualification_policy.json";
export const PROJECTION_PATH = "build/audit/provider_qualification_release.json";
export const sha256 = value => crypto.createHash("sha256").update(Buffer.isBuffer(value) ? value : typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const hash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const fail = (code, message) => Object.assign(new Error(message), {code});
const parse = file => JSON.parse(fs.readFileSync(file, "utf8"));
export const exactDigest = bytes => sha256(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes));

const IDENTITY_DOMAIN="wassup-doc:accepted-provider-qualification:v1";
const ENTRY_DOMAIN="wassup-doc:provider-qualification-ledger-entry:v1";
const ANCHOR_PREFIX=Buffer.from("wassup-doc:provider-qualification-anchor:v1\n");
const LEDGER_RELATIVE=target=>`research/channel/provider-qualification/${target.episodeId}/lineage.jsonl`;
const ANCHOR_REF=target=>`refs/wassup-doc/provider-qualification/${target.slug}/${target.episodeId}`;
const exactKeys=(value,keys)=>!!value&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).sort().join("\0")===[...keys].sort().join("\0");
import {VALIDATE_ONCE_CEILING_MS} from "./validate_once_policy.mjs";
import {appendReuseLedgerRow, readReuseLedger, reuseComponentDigests, reuseIdentitySha256} from "./reuse_ledger.mjs";
export {VALIDATE_ONCE_CEILING_MS};
export const QUALIFICATION_LEGACY_MAX_AGE_MS=14400000;
export const RECEIPT_IDENTITY_SUFFIX=".live.identity.json";
const LINEAGE_BASE="research/channel/provider-qualification";
const EPISODE_ID=/^EP\d{3}$/;
const CREDENTIAL_DOMAIN="wassup-doc:provider-credential-fingerprint:v1";
const CREDENTIAL_VALUE_PREFIX="wassup-doc:provider-credential-value:v1\n";
const sameChannelTarget=(value,lineageTarget)=>exactKeys(value,["slug","episodeId"])&&value.slug===lineageTarget.slug&&EPISODE_ID.test(value.episodeId);

function canonicalValue(value){
  if(value===null||typeof value==="string"||typeof value==="boolean")return value;
  if(typeof value==="number"){if(!Number.isFinite(value)||Number.isInteger(value)&&!Number.isSafeInteger(value))throw fail("SCHEMA_MISMATCH","qualification JSON has an unsafe number");return value;}
  if(Array.isArray(value))return value.map(canonicalValue);
  if(!value||Object.getPrototypeOf(value)!==Object.prototype)throw fail("SCHEMA_MISMATCH","qualification JSON contains a non-plain object");
  const out={};for(const key of Object.keys(value).sort()) {const item=value[key];if(item===undefined||typeof item==="function"||typeof item==="symbol")throw fail("SCHEMA_MISMATCH","qualification JSON contains an unsupported value");out[key]=canonicalValue(item);}return out;
}
export function canonicalQualificationBytes(value){return Buffer.from(JSON.stringify(canonicalValue(value)),"utf8");}
export function qualificationDomainDigest(domain,value){if(typeof domain!=="string"||!domain)throw fail("SCHEMA_MISMATCH","qualification digest domain is required");return sha256(Buffer.concat([Buffer.from(`${domain}\n`),canonicalQualificationBytes(value)]));}
export const acceptedQualificationIdentityDigest=identity=>qualificationDomainDigest(IDENTITY_DOMAIN,identity);
export function acceptedQualificationIdentity({binding,releaseEvidence}={}){
  const p=binding?.predecessor;if(!binding||!releaseEvidence||!p)throw fail("QUALIFICATION_INVALID","accepted identity requires authenticated release binding");
  const identity={kind:"AcceptedProviderQualificationIdentityV1",target:binding.target,generation:binding.generation,projectionDigest:binding.projectionDigest,inventoryHash:binding.inventoryHash,sourceCommit:releaseEvidence.sourceCommit,policyHash:binding.policyHash,validatorEngineTreeHash:binding.validatorEngineTreeHash,engineTreeHash:releaseEvidence.engineTreeHash,releaseIdentityHash:releaseEvidence.releaseIdentityHash,predecessor:p};
  validateAcceptedIdentity(identity);return identity;
}
function validateAcceptedIdentity(x){
  if(!exactKeys(x,["kind","target","generation","projectionDigest","inventoryHash","sourceCommit","policyHash","validatorEngineTreeHash","engineTreeHash","releaseIdentityHash","predecessor"])||x.kind!=="AcceptedProviderQualificationIdentityV1"||!exactKeys(x.target,["slug","episodeId"])||x.target.slug!==normalizeSlug(x.target.slug)||!/^EP\d{3}$/.test(x.target.episodeId)||!Number.isSafeInteger(x.generation)||x.generation<0||![x.projectionDigest,x.inventoryHash,x.policyHash,x.validatorEngineTreeHash,x.engineTreeHash,x.releaseIdentityHash].every(hash)||!/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(x.sourceCommit)||!exactKeys(x.predecessor,["generation","digest","adoptionDigest"]))throw fail("SCHEMA_MISMATCH","accepted qualification identity is malformed");
  const p=x.predecessor;if(p.generation===null){if(p.digest!==null||p.adoptionDigest!==null||x.generation!==0)throw fail("SCHEMA_MISMATCH","genesis predecessor is malformed");}else if(!Number.isSafeInteger(p.generation)||p.generation<0||p.generation+1!==x.generation||!hash(p.digest)||!hash(p.adoptionDigest))throw fail("SCHEMA_MISMATCH","successor predecessor is malformed");return true;
}
function git(root,args,options={}){return execFileSync("git",args,{cwd:root,encoding:Object.hasOwn(options,"encoding")?options.encoding:"utf8",input:options.input,shell:false,windowsHide:true,maxBuffer:32*1024*1024});}
const gitAllow=(root,args)=>{try{return git(root,args).trim();}catch{return null;}};
function real(p){return fs.realpathSync.native(path.resolve(p));}
function pathEqual(a,b){const x=real(a),y=real(b);return process.platform==="win32"?x.toLowerCase()===y.toLowerCase():x===y;}
export function resolveQualificationTarget({engineRoot,targetRoot,targetSlug,targetEpisode}={}){
  const engine=real(engineRoot),slug=normalizeSlug(targetSlug);if(!/^EP\d{3}$/.test(targetEpisode||""))throw fail("QUALIFICATION_TARGET_INVALID","target episode is invalid");
  const registry=readRegistry(engine);if(typeof registry.engine?.root!=="string"||!path.isAbsolute(registry.engine.root)||!pathEqual(registry.engine.root,engine))throw fail("QUALIFICATION_TARGET_INVALID","registry engine root does not match canonical engine root");
  const row=channelBySlug(registry,slug);if(row.slug!==slug||typeof row.root!=="string"||!path.isAbsolute(row.root)||typeof row.engineRoot!=="string"||!path.isAbsolute(row.engineRoot)||typeof row.branch!=="string"||!row.branch)throw fail("QUALIFICATION_TARGET_INVALID","registered channel identity is malformed");
  if(!pathEqual(targetRoot,row.root)||!pathEqual(row.engineRoot,engine))throw fail("QUALIFICATION_TARGET_INVALID","target root is not the registered channel for this engine");
  const project=parse(path.join(real(targetRoot),"build/channel_project.json"));if(project.schemaVersion!==1||project.slug!==slug||!pathEqual(project.engineRoot,engine))throw fail("QUALIFICATION_TARGET_INVALID","channel project identity does not match registry");
  const target={slug,episodeId:targetEpisode},registryIdentityDigest=exactDigest(canonicalQualificationBytes({registryEngineRoot:engine,slug,root:real(row.root),engineRoot:real(row.engineRoot),branch:row.branch,projectSlug:project.slug,projectEngineRoot:real(project.engineRoot)}));
  return {root:real(targetRoot),target,registryIdentityDigest};
}

function parseStrictJson(text){
  let i=0;const ws=()=>{while(/[\t\r\n ]/.test(text[i]||"\0"))i++;},string=()=>{const start=i++;let escaped=false;for(;i<text.length;i++){const c=text[i];if(escaped){escaped=false;continue;}if(c==="\\"){escaped=true;continue;}if(c==='"'){i++;return JSON.parse(text.slice(start,i));}}throw new Error("unterminated JSON string");};
  const value=()=>{ws();const c=text[i];if(c==="{"){i++;ws();const out={},keys=new Set();if(text[i]==="}"){i++;return out;}for(;;){ws();if(text[i]!=='"')throw new Error("object key expected");const key=string();if(keys.has(key))throw new Error("duplicate object key");keys.add(key);ws();if(text[i++]!==":")throw new Error("colon expected");out[key]=value();ws();const next=text[i++];if(next==="}")return out;if(next!==",")throw new Error("object delimiter expected");}}
    if(c==="["){i++;ws();const out=[];if(text[i]==="]"){i++;return out;}for(;;){out.push(value());ws();const next=text[i++];if(next==="]")return out;if(next!==",")throw new Error("array delimiter expected");}}
    if(c==='"')return string();const start=i;while(i<text.length&&!/[\s,\]}]/.test(text[i]))i++;if(start===i)throw new Error("value expected");return JSON.parse(text.slice(start,i));};
  const result=value();ws();if(i!==text.length)throw new Error("trailing JSON data");return result;
}
function strictCanonicalJson(bytes,label){let value;try{value=parseStrictJson(bytes.toString("utf8"));}catch{throw fail("QUALIFICATION_LINEAGE_CORRUPT",`${label} is malformed JSON or contains duplicate keys`);}if(!canonicalQualificationBytes(value).equals(bytes))throw fail("QUALIFICATION_LINEAGE_CORRUPT",`${label} is not canonical JSON`);return value;}
function qualificationPaths(root,target){const base=path.resolve(root,"research/channel/provider-qualification"),ledger=path.resolve(root,LEDGER_RELATIVE(target));if(!ledger.startsWith(`${base}${path.sep}`))throw fail("QUALIFICATION_LINEAGE_CORRUPT","lineage path escapes channel storage");for(let p=base;p.startsWith(path.resolve(root));p=path.dirname(p)){try{if(fs.lstatSync(p).isSymbolicLink())throw fail("QUALIFICATION_LINEAGE_CORRUPT","lineage path contains a symbolic link");}catch(error){if(error.code!=="ENOENT")throw error;}if(p===path.resolve(root))break;}try{if(fs.lstatSync(ledger).isSymbolicLink()||!fs.lstatSync(ledger).isFile())throw fail("QUALIFICATION_LINEAGE_CORRUPT","lineage ledger is not a regular file");}catch(error){if(error.code!=="ENOENT")throw error;}return {ledger,ref:ANCHOR_REF(target)};}
export function resolveQualificationLineageLocation({root,target}={}){
  const slug=normalizeSlug(target?.slug),prefix=`refs/wassup-doc/provider-qualification/${slug}/`;
  const refEpisodes=git(root,["for-each-ref","--format=%(refname)",prefix]).trim().split(/\r?\n/).filter(Boolean).map(name=>{const episode=name.slice(prefix.length);if(!EPISODE_ID.test(episode))throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification anchor namespace contains an unexpected ref");return episode;});
  const base=path.resolve(root,LINEAGE_BASE),ledgerEpisodes=[];
  if(fs.existsSync(base))for(const entry of fs.readdirSync(base,{withFileTypes:true})){if(entry.isSymbolicLink())throw fail("QUALIFICATION_LINEAGE_CORRUPT","lineage path contains a symbolic link");if(entry.isDirectory()&&fs.existsSync(path.join(base,entry.name,"lineage.jsonl"))){if(!EPISODE_ID.test(entry.name))throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification lineage storage contains an unexpected entry");ledgerEpisodes.push(entry.name);}}
  const episodes=[...new Set([...refEpisodes,...ledgerEpisodes])].sort();
  if(episodes.length>1)throw fail("QUALIFICATION_LINEAGE_CORRUPT",`channel ${slug} has more than one qualification lineage (${episodes.join(", ")}); later episodes inherit the channel lineage`);
  return Object.freeze({slug,episodeId:episodes[0]??null,ledgerPath:episodes[0]?LEDGER_RELATIVE({episodeId:episodes[0]}):null,refName:episodes[0]?ANCHOR_REF({slug,episodeId:episodes[0]}):null});
}
// Every input below is a content-addressed git object reached from the release tag ref, plus HEAD for the ancestry
// check, so one (tag object, HEAD) pair always yields the same verdict. Re-verifying every lineage row on every read
// (~15 git spawns + two tree hashes per row) made adoptedEngineRelease take 100 s in the 10-row EP001 channel, paid per
// supervisor cycle and twice per P05 transfer (2026-10-11 profile). Only successes are cached; failures re-verify.
const releaseEvidenceMemo=new Map();
const releaseVerifierSources=[fileURLToPath(import.meta.url),...["../protected_validation_evidence.mjs","./engine_tree.mjs","./git_batch.mjs","./verified_release_cache.mjs","./canonical_test_cache_inputs.mjs","./provider_contracts.mjs","./provider_contract_primitives.mjs","./provider_protected_context.mjs","./channel_projects.mjs"].map(relative=>fileURLToPath(new URL(relative,import.meta.url)))];
function validateReleaseEvidence(root,target,evidence,{cache="use"}={}){
  let key=null,head=null,peeled=null;
  if(/^engine-release-[0-9a-f]{64}-[0-9a-f]{64}$/.test(String(evidence?.tag||"")))try{
    const refs=git(root,["rev-parse",`refs/tags/${evidence.tag}`,`refs/tags/${evidence.tag}^{commit}`,"HEAD"]).trim().split(/\s+/);
    if(refs.length===3&&refs.every(oid=>/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(oid))){peeled=refs[1];head=refs[2];key=cacheKey(["lineage-release-v1",sourceDigest(releaseVerifierSources),real(root),target,evidence,refs[0],peeled]);}
  }catch{key=null;}
  if(key&&cache!=="bypass"){
    // The disk entry holds only the verified object ids (the release record is up to ~7 MB, beyond the cache's 2 MB entry cap, which made
    // every persistent lookup miss, 2026-10-12); the release is re-read from git by its content-addressed blob id.
    let hit=releaseEvidenceMemo.get(key)||null;
    if(!hit){const stored=readVerifiedCache(root,"lineage-release",key),oid=/^([0-9a-f]{40}|[0-9a-f]{64})$/;
      if(stored&&oid.test(stored.head||"")&&oid.test(stored.projectionOid||"")&&oid.test(stored.evidenceOid||""))try{
        const blob=readGitObjects(root,[stored.evidenceOid]).get(stored.evidenceOid);
        if(blob&&!blob.missing&&blob.type==="blob"&&blob.oid===stored.evidenceOid)hit={head:stored.head,verified:{projectionOid:stored.projectionOid,evidenceOid:stored.evidenceOid,release:JSON.parse(blob.bytes.toString("utf8"))}};
      }catch{hit=null;}}
    const verified=hit?.verified,release=verified?.release,binding=release?.qualificationBinding,tagParts=evidence.tag.match(/^engine-release-([a-f0-9]{64})-([a-f0-9]{64})$/);
    if(/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(hit?.head||"")&&peeled===evidence.peeledCommit&&
      /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(verified?.projectionOid||"")&&/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(verified?.evidenceOid||"")&&
      release?.releaseIdentityHash===evidence.releaseIdentityHash&&release.tagName===evidence.tag&&release.engineTreeHash===tagParts?.[1]&&
      binding?.projectionDigest===tagParts?.[2]&&binding?.target?.slug===target.slug&&binding?.target?.episodeId===target.episodeId&&
      gitAllow(root,["merge-base","--is-ancestor",hit.head,head])!==null)return structuredClone(verified);
  }
  const verified=validateReleaseEvidenceUncached(root,target,evidence);
  if(key){const value={head,verified};if(releaseEvidenceMemo.size>=256)releaseEvidenceMemo.clear();releaseEvidenceMemo.set(key,structuredClone(value));writeVerifiedCache(root,"lineage-release",key,{head,projectionOid:verified.projectionOid,evidenceOid:verified.evidenceOid});}
  return verified;
}
function validateReleaseEvidenceUncached(root,target,evidence){
  if(!exactKeys(evidence,["releaseIdentityHash","tag","peeledCommit","evidencePath","projectionPath"])||!hash(evidence.releaseIdentityHash)||!/^engine-release-[0-9a-f]{64}-[0-9a-f]{64}$/.test(evidence.tag)||!/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(evidence.peeledCommit)||evidence.projectionPath!==PROJECTION_PATH||typeof evidence.evidencePath!=="string"||evidence.evidencePath.startsWith("/")||evidence.evidencePath.includes("\\")||/^[A-Za-z]:/.test(evidence.evidencePath)||evidence.evidencePath.split("/").some(p=>!p||p==="."||p===".."))throw fail("QUALIFICATION_LINEAGE_CORRUPT","lineage release evidence is malformed");
  const tagRef=`refs/tags/${evidence.tag}`,peeledSpec=`${tagRef}^{commit}`,projectionSpec=`${evidence.peeledCommit}:${evidence.projectionPath}`,evidenceSpec=`${evidence.peeledCommit}:${evidence.evidencePath}`;
  const objects=readGitObjects(root,[tagRef,peeledSpec,projectionSpec,evidenceSpec]);
  const peeled=objects.get(peeledSpec)?.oid;if(peeled!==evidence.peeledCommit||objects.get(peeledSpec)?.type!=="commit")throw fail("QUALIFICATION_LINEAGE_CORRUPT","lineage release tag peel changed");
  const tag=objects.get(tagRef);if(tag?.missing||tag?.type!=="tag")throw fail("QUALIFICATION_LINEAGE_CORRUPT","lineage release tag is not annotated");
  const rawTag=tag.bytes.toString("utf8"),separator=rawTag.search(/\r?\n\r?\n/),annotation=separator<0?"":rawTag.slice(separator).replace(/^\r?\n\r?\n/,""),tree=[evidence.tag.match(/engine-release-([0-9a-f]{64})-([0-9a-f]{64})$/)?.[1],evidence.tag.match(/-([0-9a-f]{64})$/)?.[1]];
  const engineRows=[...annotation.matchAll(/(?:^|\n)engineTreeHash=([0-9a-f]{64})(?=\r?\n|$)/g)].map(x=>x[1]),projectionRows=[...annotation.matchAll(/(?:^|\n)qualificationProjectionDigest=([0-9a-f]{64})(?=\r?\n|$)/g)].map(x=>x[1]);
  if(!tree[0]||!tree[1]||engineRows.length!==1||engineRows[0]!==tree[0]||projectionRows.length!==1||projectionRows[0]!==tree[1])throw fail("QUALIFICATION_LINEAGE_CORRUPT","lineage release tag annotation is invalid");
  const projection=objects.get(projectionSpec),releaseObject=objects.get(evidenceSpec),projectionOid=projection?.oid,evidenceOid=releaseObject?.oid;
  if(projection?.missing||releaseObject?.missing||projection?.type!=="blob"||releaseObject?.type!=="blob")throw fail("QUALIFICATION_LINEAGE_CORRUPT","lineage evidence paths are not blobs");
  let release;try{release=JSON.parse(releaseObject.bytes.toString("utf8"));}catch{throw fail("QUALIFICATION_LINEAGE_CORRUPT","lineage release evidence JSON is malformed");}
  if(release.releaseIdentityHash!==evidence.releaseIdentityHash||release.tagName!==evidence.tag||release.qualificationBinding?.target?.slug!==target.slug||release.qualificationBinding?.target?.episodeId!==target.episodeId||release.engineTreeHash!==tree[0]||release.qualificationBinding?.projectionDigest!==tree[1])throw fail("QUALIFICATION_LINEAGE_CORRUPT","lineage release evidence identity does not match target");
  try{validateProtectedValidationEvidence(release,{root,engineTreeHash:release.engineTreeHash,requireReleaseRecord:true});verifyAnnotatedReleaseEvidence(root,release,{targetRef:"HEAD",requireAncestor:true,cache:"bypass"});}catch(error){throw fail("QUALIFICATION_LINEAGE_CORRUPT",`lineage protected release validation failed: ${error.message}`);}
  if(exactDigest(projection.bytes)!==release.qualificationBinding.projectionDigest)throw fail("QUALIFICATION_LINEAGE_CORRUPT","lineage projection blob differs from protected release binding");
  return {projectionOid,evidenceOid,release};
}

function readAnchor(root,target){
  const {ref}=qualificationPaths(root,target),oid=gitAllow(root,["rev-parse","--verify",ref]);if(!oid)return null;
  if(git(root,["cat-file","-t",oid]).trim()!=="blob")throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification anchor ref does not point to a blob");
  const bytes=Buffer.from(git(root,["cat-file","blob",oid],{encoding:null}));if(!bytes.subarray(0,ANCHOR_PREFIX.length).equals(ANCHOR_PREFIX)||bytes.at(-1)!==10)throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification anchor encoding is invalid");
  const anchor=strictCanonicalJson(bytes.subarray(ANCHOR_PREFIX.length,-1),"qualification anchor");
  if(!exactKeys(anchor,["schemaVersion","target","sequence","entryDigest","acceptedIdentityDigest","ledgerByteLength","ledgerSha256"])||anchor.schemaVersion!==1||!sameChannelTarget(anchor.target,target)||!Number.isSafeInteger(anchor.sequence)||anchor.sequence<0||!hash(anchor.entryDigest)||!hash(anchor.acceptedIdentityDigest)||!Number.isSafeInteger(anchor.ledgerByteLength)||anchor.ledgerByteLength<=0||!hash(anchor.ledgerSha256))throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification anchor schema is invalid");
  return {anchor,oid};
}
function validateLineageRow(root,target,row,sequence,previous,{cache="use",verifyRelease=true}={}){
  if(row?.kind==="MigrationRootV1"){
    const manifestFields=["kind","schemaVersion","target","releaseTag","sourceCommit","engineTreeHash","projectionDigest","registryIdentityDigest","generation","qualifiedProviders","observedLegacyEvidence","refName","ledgerPath"],manifest=row.manifest;
    const legacyValid=Array.isArray(manifest?.observedLegacyEvidence)&&manifest.observedLegacyEvidence.every(item=>exactKeys(item,["path","sha256","bytes"])&&item.path==="build/runtime/engine_release_adoption.json"&&hash(item.sha256)&&Number.isSafeInteger(item.bytes)&&item.bytes>=0);
    if(sequence!==0||!exactKeys(row,["schemaVersion","sequence","target","generation","kind","manifest","manifestDigest","previousEntryDigest","entryDigest"])||row.schemaVersion!==1||row.sequence!==0||row.generation!==0||row.previousEntryDigest!==null||!canonicalQualificationBytes(row.target).equals(canonicalQualificationBytes(target))||!exactKeys(manifest,manifestFields)||manifest.kind!=="migration-root"||manifest.schemaVersion!==1||!canonicalQualificationBytes(manifest.target).equals(canonicalQualificationBytes(target))||!/^engine-release-[0-9a-f]{64}-[0-9a-f]{64}$/.test(manifest.releaseTag||"")||!/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(manifest.sourceCommit||"")||![manifest.engineTreeHash,manifest.projectionDigest,manifest.registryIdentityDigest].every(hash)||manifest.generation!==0||!Array.isArray(manifest.qualifiedProviders)||manifest.qualifiedProviders.length!==0||!legacyValid||manifest.refName!==ANCHOR_REF(target)||manifest.ledgerPath!==LEDGER_RELATIVE(target)||row.manifestDigest!==qualificationDomainDigest("wassup-doc:provider-qualification-migration-root:v1",manifest)||!hash(row.entryDigest))throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification migration root row is invalid");
    const {entryDigest,...body}=row;if(qualificationDomainDigest(ENTRY_DOMAIN,body)!==entryDigest)throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification migration root entry digest is invalid");
    return row;
  }
  if(!exactKeys(row,["schemaVersion","sequence","target","generation","acceptedIdentity","acceptedIdentityDigest","previousEntryDigest","entryDigest","releaseEvidence"])||row.schemaVersion!==1||row.sequence!==sequence||!(sequence===0?canonicalQualificationBytes(row.target).equals(canonicalQualificationBytes(target)):sameChannelTarget(row.target,target))||!Number.isSafeInteger(row.generation)||row.generation<0||!hash(row.acceptedIdentityDigest)||!hash(row.entryDigest)||row.previousEntryDigest!==(sequence===0?null:previous?.entryDigest))throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification lineage row schema or linkage is invalid");
  validateAcceptedIdentity(row.acceptedIdentity);if(!canonicalQualificationBytes(row.acceptedIdentity.target).equals(canonicalQualificationBytes(row.target))||row.acceptedIdentity.generation!==row.generation||acceptedQualificationIdentityDigest(row.acceptedIdentity)!==row.acceptedIdentityDigest)throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification lineage identity digest is invalid");
  const parent=row.acceptedIdentity.predecessor;if(sequence===0){if(row.generation!==0||parent.generation!==null)throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification lineage genesis row is invalid");}else if(previous?.kind==="MigrationRootV1") {if(sequence!==1||row.generation!==1||parent.generation!==0||parent.digest!==previous.manifestDigest||parent.adoptionDigest!==previous.manifestDigest)throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification successor does not extend migration root");}else if(parent.generation!==sequence-1||parent.generation+1!==row.generation||parent.digest!==previous.acceptedIdentity.projectionDigest||parent.adoptionDigest!==previous.acceptedIdentityDigest)throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification lineage generation or predecessor skips history");
  const {entryDigest,...body}=row;if(qualificationDomainDigest(ENTRY_DOMAIN,body)!==entryDigest)throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification lineage entry digest is invalid");
  if(verifyRelease){
    const verified=validateReleaseEvidence(root,row.target,row.releaseEvidence,{cache}),release=verified.release,releaseIdentity=acceptedQualificationIdentity({binding:release.qualificationBinding,releaseEvidence:release});
    if(!canonicalQualificationBytes(releaseIdentity).equals(canonicalQualificationBytes(row.acceptedIdentity))||release.releaseIdentityHash!==row.releaseEvidence.releaseIdentityHash||release.sourceCommit!==row.acceptedIdentity.sourceCommit)throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification lineage does not match its authenticated tagged release");
  }
  return row;
}
const VERIFIED_PREFIX_VERSION=1;
function verifiedPrefixFile(root,target){return path.join(root,"build/runtime/qualification_lineage_verified",`${target.slug}-${target.episodeId}.json`);}
function safeVerifiedPrefixDirectory(root,{create=false}={}){
  let current=path.resolve(root);
  for(const part of ["build","runtime","qualification_lineage_verified"]){
    current=path.join(current,part);
    if(create&&!fs.existsSync(current))fs.mkdirSync(current);
    const stat=fs.lstatSync(current);
    if(!stat.isDirectory()||stat.isSymbolicLink())throw new Error("qualification verified-prefix directory is unsafe");
  }
  return current;
}
function releaseTagRefs(root){
  const refs=new Map();
  for(const line of git(root,["for-each-ref","--format=%(refname) %(objectname)","refs/tags/engine-release-"]).trim().split(/\r?\n/).filter(Boolean)){
    const match=line.match(/^(refs\/tags\/engine-release-[a-f0-9]{64}-[a-f0-9]{64}) ([a-f0-9]{40}|[a-f0-9]{64})$/);
    if(match)refs.set(match[1],match[2]);
  }
  return refs;
}
function prefixRefsDigest(rows,sequence,refs){
  return exactDigest(rows.slice(0,sequence+1).filter(row=>row.releaseEvidence).map(row=>`${row.releaseEvidence.tag}\0${refs.get(`refs/tags/${row.releaseEvidence.tag}`)||"missing"}\n`).join(""));
}
function readVerifiedPrefix(root,target,prefix,rows,lines,refs,head,verifierDigest){
  try{
    safeVerifiedPrefixDirectory(root);
    const file=verifiedPrefixFile(root,target),stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>4096)return null;
    const record=JSON.parse(fs.readFileSync(file,"utf8"));
    if(!exactKeys(record,["version","verifierDigest","ledgerByteLength","ledgerSha256","sequence","entryDigest","releaseRefsSha256","verifiedHead"])||
      record.version!==VERIFIED_PREFIX_VERSION||record.verifierDigest!==verifierDigest||!Number.isSafeInteger(record.ledgerByteLength)||record.ledgerByteLength<=0||
      record.ledgerByteLength>prefix.length||!Number.isSafeInteger(record.sequence)||record.sequence<0||record.sequence>=rows.length||
      !hash(record.ledgerSha256)||!hash(record.entryDigest)||!hash(record.releaseRefsSha256)||!/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(record.verifiedHead)||
      exactDigest(prefix.subarray(0,record.ledgerByteLength))!==record.ledgerSha256||rows[record.sequence].entryDigest!==record.entryDigest||
      prefixRefsDigest(rows,record.sequence,refs)!==record.releaseRefsSha256||
      gitAllow(root,["merge-base","--is-ancestor",record.verifiedHead,head])===null)return null;
    const rowEnd=Buffer.byteLength(`${lines.slice(0,record.sequence+1).join("\n")}\n`);
    return rowEnd===record.ledgerByteLength?record:null;
  }catch{return null;}
}
function writeVerifiedPrefix(root,target,record){
  let temporary;
  try{
    const dir=safeVerifiedPrefixDirectory(root,{create:true}),file=verifiedPrefixFile(root,target);
    temporary=`${file}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`;
    fs.writeFileSync(temporary,`${JSON.stringify(record)}\n`,{flag:"wx",mode:0o600});fs.renameSync(temporary,file);
  }catch{/* Disposable cache failure must not affect verified lineage. */}
  finally{if(temporary)try{fs.unlinkSync(temporary);}catch{}}
}
export function readQualificationLineage({root,target,allowPending=false,cache="use"}={}){
  const location=resolveQualificationLineageLocation({root,target});
  if(location.episodeId===null){
    const head=gitAllow(root,["rev-parse","--verify","HEAD"]);
    const recorded=head?git(root,["log","--format=%H",head,"--",LINEAGE_BASE]).trim():"";
    if(recorded)throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification lineage was recorded in channel Git history but its ledger and anchor are missing");
    throw fail("QUALIFICATION_LINEAGE_MIGRATION_REQUIRED","qualification lineage is not initialized; authenticated migration is required");
  }
  const lineageTarget={slug:location.slug,episodeId:location.episodeId}, {ledger,ref}=qualificationPaths(root,lineageTarget),anchorState=readAnchor(root,lineageTarget),exists=fs.existsSync(ledger);
  if(!anchorState||!exists)throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification lineage ledger and anchor are inconsistent");
  const bytes=fs.readFileSync(ledger),{anchor,oid}=anchorState;if(bytes.length<anchor.ledgerByteLength)throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification lineage ledger is truncated");
  const prefix=bytes.subarray(0,anchor.ledgerByteLength);if(exactDigest(prefix)!==anchor.ledgerSha256)throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification lineage anchored prefix changed");
  const pendingBytes=bytes.subarray(anchor.ledgerByteLength);if(pendingBytes.length&&!allowPending)throw fail("QUALIFICATION_LINEAGE_RECOVERY_REQUIRED","qualification lineage has an unanchored suffix");
  const lines=prefix.toString("utf8").split("\n");if(lines.at(-1)!=="")throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification lineage final LF is missing");lines.pop();if(!lines.length)throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification lineage is empty");
  const rows=lines.map((line,index)=>{if(!line)throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification lineage contains a blank row");return strictCanonicalJson(Buffer.from(line),`qualification lineage row ${index}`);});
  // A repo without a commit has no HEAD: no verified-prefix cache, full verification (rows still fail closed as CORRUPT).
  const head=gitAllow(root,["rev-parse","--verify","HEAD"]),verifierDigest=sourceDigest(releaseVerifierSources),refsBefore=releaseTagRefs(root);
  const verifiedPrefix=cache==="bypass"||!head?null:readVerifiedPrefix(root,lineageTarget,prefix,rows,lines,refsBefore,head,verifierDigest);
  let previous=null;rows.forEach((row,index)=>{validateLineageRow(root,lineageTarget,row,index,previous,{cache:index===rows.length-1?"bypass":cache,verifyRelease:!verifiedPrefix||index>verifiedPrefix.sequence||index===rows.length-1});previous=row;});
  const tail=rows.at(-1),tailIdentityDigest=tail.kind==="MigrationRootV1"?tail.manifestDigest:tail.acceptedIdentityDigest;if(anchor.sequence!==tail.sequence||anchor.entryDigest!==tail.entryDigest||anchor.acceptedIdentityDigest!==tailIdentityDigest||!canonicalQualificationBytes(anchor.target).equals(canonicalQualificationBytes(tail.target)))throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification anchor does not bind the ledger tail");
  const refsAfter=releaseTagRefs(root),releaseRefsSha256=prefixRefsDigest(rows,rows.length-1,refsAfter);
  if(gitAllow(root,["rev-parse","--verify","HEAD"])!==head||gitAllow(root,["rev-parse","--verify",ref])!==oid||
    prefixRefsDigest(rows,rows.length-1,refsBefore)!==releaseRefsSha256)throw fail("QUALIFICATION_LINEAGE_RECOVERY_REQUIRED","qualification lineage refs changed during verification");
  if(cache!=="bypass"&&head)writeVerifiedPrefix(root,lineageTarget,{version:VERIFIED_PREFIX_VERSION,verifierDigest,ledgerByteLength:anchor.ledgerByteLength,ledgerSha256:anchor.ledgerSha256,sequence:tail.sequence,entryDigest:tail.entryDigest,releaseRefsSha256,verifiedHead:head});
  return {rows,tail,anchor,anchorOid:oid,pendingBytes,lineageTarget};
}
export function readQualificationPredecessor({root,target}={}){const lineage=readQualificationLineage({root,target}),tail=lineage.tail,project=parse(path.join(root,"build/channel_project.json")),resolved=resolveQualificationTarget({engineRoot:project.engineRoot,targetRoot:root,targetSlug:target.slug,targetEpisode:target.episodeId});if(tail.kind==="MigrationRootV1")return {generation:0,digest:tail.manifestDigest,adoptionDigest:tail.manifestDigest,anchorOid:lineage.anchorOid,identity:null,registryIdentityDigest:resolved.registryIdentityDigest};const i=tail.acceptedIdentity;return {generation:i.generation,digest:i.projectionDigest,adoptionDigest:tail.acceptedIdentityDigest,anchorOid:lineage.anchorOid,identity:i,registryIdentityDigest:resolved.registryIdentityDigest};}
export function commitQualificationAcceptance({root,target,candidate,releaseEvidence,expectedAnchorOid}={}){
  const prior=readQualificationLineage({root,target,allowPending:true});if(!expectedAnchorOid||prior.anchorOid!==expectedAnchorOid)throw fail("QUALIFICATION_CONFLICT","qualification lineage anchor changed");
  if(prior.tail.kind==="MigrationRootV1"&&candidate?.generation===0)throw fail("QUALIFICATION_LINEAGE_MIGRATION_REQUIRED","generation-zero migration root cannot be adopted as provider qualification");
  const prev=prior.tail,release=validateReleaseEvidence(root,target,releaseEvidence),identity=acceptedQualificationIdentity({binding:qualificationBinding(candidate),releaseEvidence:{...releaseEvidence,...release.release}});
  if(candidate.generation===prev.generation&&canonicalQualificationBytes(identity).equals(canonicalQualificationBytes(prev.acceptedIdentity))){if(releaseEvidence.releaseIdentityHash!==prev.releaseEvidence.releaseIdentityHash)throw fail("QUALIFICATION_EQUIVOCATION","same accepted identity is bound to another release");return {identity,acceptedIdentityDigest:prev.acceptedIdentityDigest,anchorOid:prior.anchorOid,sequence:prev.sequence,replay:true};}
  const parentDigest=prev.kind==="MigrationRootV1"?prev.manifestDigest:prev.acceptedIdentity.projectionDigest,parentAdoption=prev.kind==="MigrationRootV1"?prev.manifestDigest:prev.acceptedIdentityDigest;
  if(identity.predecessor.generation!==prev.generation||identity.predecessor.digest!==parentDigest||identity.predecessor.adoptionDigest!==parentAdoption)throw fail("QUALIFICATION_CONFLICT","candidate does not extend authenticated qualification lineage");
  const body={schemaVersion:1,sequence:prev.sequence+1,target,generation:candidate.generation,acceptedIdentity:identity,acceptedIdentityDigest:acceptedQualificationIdentityDigest(identity),previousEntryDigest:prev.entryDigest,releaseEvidence:{releaseIdentityHash:releaseEvidence.releaseIdentityHash,tag:releaseEvidence.tag,peeledCommit:releaseEvidence.peeledCommit,evidencePath:releaseEvidence.evidencePath,projectionPath:PROJECTION_PATH}};
  const row={...body,entryDigest:qualificationDomainDigest(ENTRY_DOMAIN,body)},line=Buffer.concat([canonicalQualificationBytes(row),Buffer.from("\n")]),{ledger,ref}=qualificationPaths(root,prior.lineageTarget),before=Buffer.concat(prior.rows.map(r=>Buffer.concat([canonicalQualificationBytes(r),Buffer.from("\n")])));
  if(prior.pendingBytes?.length){
    if(prior.pendingBytes.at(-1)!==10||prior.pendingBytes.subarray(0,-1).includes(10))throw fail("QUALIFICATION_LINEAGE_CORRUPT","pending qualification suffix is not exactly one complete row");
    const pending=strictCanonicalJson(prior.pendingBytes.subarray(0,-1),"pending qualification lineage row");validateLineageRow(root,prior.lineageTarget,pending,prev.sequence+1,prev);
    if(!canonicalQualificationBytes(pending.acceptedIdentity).equals(canonicalQualificationBytes(identity))||!canonicalQualificationBytes(pending.releaseEvidence).equals(canonicalQualificationBytes(body.releaseEvidence)))throw fail("QUALIFICATION_LINEAGE_CORRUPT","pending suffix does not match the installed candidate; refusing repair");
    const combined=Buffer.concat([before,prior.pendingBytes]),anchor={schemaVersion:1,target,sequence:pending.sequence,entryDigest:pending.entryDigest,acceptedIdentityDigest:pending.acceptedIdentityDigest,ledgerByteLength:combined.length,ledgerSha256:exactDigest(combined)},anchorBytes=Buffer.concat([ANCHOR_PREFIX,canonicalQualificationBytes(anchor),Buffer.from("\n")]);
    const oid=git(root,["hash-object","-w","--stdin"],{input:anchorBytes,encoding:"utf8"});git(root,["update-ref",ref,oid.trim(),expectedAnchorOid]);return {identity,acceptedIdentityDigest:pending.acceptedIdentityDigest,anchorOid:oid.trim(),sequence:pending.sequence,replay:false,recovered:true};
  }
  const current=fs.readFileSync(ledger);if(!current.equals(before))throw fail("QUALIFICATION_LINEAGE_CORRUPT","qualification ledger changed before append");
  const fd=fs.openSync(ledger,"a");try{fs.writeSync(fd,line);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}const combined=Buffer.concat([before,line]),anchor={schemaVersion:1,target,sequence:row.sequence,entryDigest:row.entryDigest,acceptedIdentityDigest:row.acceptedIdentityDigest,ledgerByteLength:combined.length,ledgerSha256:exactDigest(combined)},anchorBytes=Buffer.concat([ANCHOR_PREFIX,canonicalQualificationBytes(anchor),Buffer.from("\n")]);
  const oid=git(root,["hash-object","-w","--stdin"],{input:anchorBytes,encoding:"utf8"});void release;
  try{git(root,["update-ref",ref,oid.trim(),expectedAnchorOid]);}catch(error){throw fail("QUALIFICATION_CONFLICT",`qualification anchor compare-and-set failed: ${error.message}`);}
  return {identity,acceptedIdentityDigest:row.acceptedIdentityDigest,anchorOid:oid.trim(),sequence:row.sequence,replay:false};
}

export function loadQualificationPolicy(root) {
  const policy = parse(path.join(root, POLICY_PATH));
  if (policy.schemaVersion !== 3 || policy.maximumAgeSeconds !== 14400 || policy.identityBoundMaximumAgeSeconds !== 604800 || policy.identityBinding !== "release-engine-tree+registry+contracts+docs+policy+provider-credential-fingerprint-v1" || policy.observationOrigin !== "original-w287-recordedAt" || policy.replacement !== "complete-inventory" || policy.fixtureQualification !== "excluded" || policy.validationProfile!=="unchanged-w287-full-validator" || policy.successor!=="target-specific-monotonic-predecessor-bound" || policy.predecessorIdentity!=="AcceptedProviderQualificationIdentityV1" || policy.missingLineage!=="refuse") throw fail("SCHEMA_MISMATCH", "provider qualification policy is unsupported");
  return policy;
}

export function providerCredentialEnv(root){return {...loadEnv(root),...process.env};}
export function providerCredentialFingerprint({provider,env}={}){
  if(!provider||typeof provider.id!=="string"||!provider.id||(provider.keys!==undefined&&!Array.isArray(provider.keys)))throw fail("QUALIFICATION_INVALID","provider credential identity is unavailable");
  const names=[...new Set((provider.keys||[]).map(String))].sort();
  return qualificationDomainDigest(CREDENTIAL_DOMAIN,{providerId:provider.id,credentials:names.map(name=>{const value=credential(env||{},name);return [name,value?sha256(`${CREDENTIAL_VALUE_PREFIX}${value}`):null];})});
}
export function currentProviderCredentialFingerprints({root,registry=null,env=null}={}){
  const rows=(registry||parse(path.join(root,"build/config/provider_registry.json"))).providers;
  if(!Array.isArray(rows))throw fail("QUALIFICATION_INVALID","provider inventory or contracts are unavailable");
  const resolved=env||providerCredentialEnv(root);
  return new Map(rows.map(provider=>[provider.id,providerCredentialFingerprint({provider,env:resolved})]));
}
export function receiptIdentityFor({providerId,receiptBytes,receipt,credentialFingerprint}={}){
  if(typeof providerId!=="string"||!providerId||!Buffer.isBuffer(receiptBytes)||!hash(credentialFingerprint)||typeof receipt?.recordedAt!=="string")throw fail("QUALIFICATION_INVALID","receipt identity inputs are incomplete");
  return {schemaVersion:1,kind:"ProviderReceiptIdentityV1",providerId,receiptSha256:exactDigest(receiptBytes),credentialFingerprint,recordedAt:receipt.recordedAt};
}
export function receiptReuseWindow({receiptsDir,providerId,receiptBytes,receipt,currentCredentialFingerprint=null}={}){
  const legacy=reason=>({maxAgeMs:QUALIFICATION_LEGACY_MAX_AGE_MS,credentialFingerprint:null,reason});
  const file=path.join(receiptsDir,`${providerId}${RECEIPT_IDENTITY_SUFFIX}`);
  if(!fs.existsSync(file))return legacy("identity-absent");
  let identity;try{identity=JSON.parse(fs.readFileSync(file,"utf8"));}catch{return legacy("identity-unreadable");}
  if(!exactKeys(identity,["schemaVersion","kind","providerId","receiptSha256","credentialFingerprint","recordedAt"])||identity.schemaVersion!==1||identity.kind!=="ProviderReceiptIdentityV1"||identity.providerId!==providerId||!Buffer.isBuffer(receiptBytes)||identity.receiptSha256!==exactDigest(receiptBytes)||!hash(identity.credentialFingerprint)||identity.recordedAt!==receipt?.recordedAt)return legacy("identity-mismatch");
  if(identity.credentialFingerprint!==currentCredentialFingerprint)return {maxAgeMs:0,credentialFingerprint:null,reason:"credential-changed"};
  return {maxAgeMs:VALIDATE_ONCE_CEILING_MS,credentialFingerprint:identity.credentialFingerprint,reason:"identity-current"};
}

/** Record a release-adoption replay only after the caller has revalidated all current authority. */
export function recordAdoptionReplayReuse({root,releaseTag,engineTreeHash,qualificationProjectionDigest,targetChannel,targetEpisode,adoptionManifest,command,validatedEvidence=false}={}) {
  const validHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  if (!root || !releaseTag || !validHash(engineTreeHash) || !validHash(qualificationProjectionDigest) || !targetChannel || !/^EP\d{3}$/.test(targetEpisode || "") || !Array.isArray(command) || command.some(value => typeof value !== "string") || typeof validatedEvidence !== "boolean") throw fail("QUALIFICATION_INVALID", "adoption replay identity is incomplete");
  const manifestIdentity=adoptionManifest&&typeof adoptionManifest==="object"?Object.fromEntries(Object.entries(adoptionManifest).filter(([key])=>!new Set(["adoptedAt","anchorOid"]).has(key))):adoptionManifest;
  const components = reuseComponentDigests({releaseTag,engineTreeHash,qualificationProjectionDigest,targetChannel,targetEpisode,adoptionManifest:manifestIdentity,command});
  const identitySha256 = reuseIdentitySha256(components), ledgerPath = path.join(root,"build/runtime/reuse_ledger.jsonl"), unitId = `${targetChannel}-${targetEpisode}`;
  let previous = [];
  try { previous = readReuseLedger({ledgerPath}); } catch { previous = []; }
  const prior = [...previous].reverse().find(row => row.step === "adopt-replay" && row.unitId === unitId && row.identitySha256 === identitySha256 && ["ran","hit"].includes(row.outcome));
  const outcome = validatedEvidence ? (prior ? "hit" : "ran") : "miss";
  appendReuseLedgerRow({ledgerPath,row:{step:"adopt-replay",unitId,identitySha256,outcome,missReason:outcome === "miss" ? "no-record" : null,componentDigests:components}});
  return {identitySha256,outcome,missReason:outcome === "miss" ? "no-record" : null};
}
export function qualificationRowMaxAgeMs(row){return hash(row?.credentialFingerprint)?VALIDATE_ONCE_CEILING_MS:QUALIFICATION_LEGACY_MAX_AGE_MS;}
export function qualifiedRowUsable({row,now=Date.now(),currentCredentialFingerprint=null}={}){
  if(row?.status!=="qualified")return {usable:false,reason:"not-qualified"};
  if(!(Number(now)<Date.parse(row.expiresAt)))return {usable:false,reason:"expired"};
  if(hash(row.credentialFingerprint)&&row.credentialFingerprint!==currentCredentialFingerprint)return {usable:false,reason:"credential-changed"};
  return {usable:true,reason:"usable"};
}
export function protectedContextValidUntil({row,capability}={}){
  const expires=Date.parse(row?.expiresAt);
  return hash(row?.credentialFingerprint)?expires:Math.min(expires,Date.parse(capability?.observedAt)+QUALIFICATION_LEGACY_MAX_AGE_MS);
}

export function validateQualificationInventory(snapshot, registry, contracts) {
  if(!Array.isArray(registry?.providers)||!contracts?.providers||typeof contracts.providers!=="object"||Array.isArray(contracts.providers)) throw fail("QUALIFICATION_INVALID","provider inventory or contracts are unavailable");
  const ids=new Set();
  for(const provider of registry.providers){
    if(!provider||typeof provider.id!=="string"||!provider.id||ids.has(provider.id))throw fail("QUALIFICATION_INVALID","provider inventory has a missing or duplicate identity");
    ids.add(provider.id);
  }
  const expected=inventoryBindings(registry,contracts),rows=snapshot?.rows;
  if(!Array.isArray(rows)||rows.length!==expected.length)throw fail("QUALIFICATION_INVALID","snapshot does not contain the complete current provider inventory");
  const actual=new Map();
  for(const row of rows){if(!row||typeof row.providerId!=="string"||actual.has(row.providerId))throw fail("QUALIFICATION_INVALID","snapshot does not contain the complete current provider inventory");actual.set(row.providerId,row);}
  for(const binding of expected){
    const row=actual.get(binding.providerId);
    if(!row||row.contractHash!==binding.contractHash)throw fail("QUALIFICATION_INVALID","snapshot does not contain the complete current provider inventory");
    if(binding.contractHash===null&&(!exactKeys(row,["providerId","status","contractHash","reason"])||row.status!=="unqualified"||row.reason!=="contract-unavailable"))throw fail("QUALIFICATION_INVALID",`snapshot has an invalid unavailable-contract row for ${binding.providerId}`);
  }
  if(snapshot.inventoryHash!==sha256(expected)) throw fail("QUALIFICATION_INVALID","snapshot inventory hash is stale");
  return true;
}

export function inventoryBindings(registry, contracts) {
  const rows = [];
  if(!Array.isArray(registry?.providers)||!contracts?.providers||typeof contracts.providers!=="object"||Array.isArray(contracts.providers))throw fail("QUALIFICATION_INVALID","provider inventory or contracts are unavailable");
  const ids=new Set();
  for (const provider of registry.providers) {
    if(!provider||typeof provider.id!=="string"||!provider.id||ids.has(provider.id))throw fail("QUALIFICATION_INVALID","provider inventory has a missing or duplicate identity");
    ids.add(provider.id);
    if(!Object.hasOwn(contracts.providers,provider.id)){rows.push({providerId:provider.id,contractHash:null});continue;}
    const entry=contracts.providers[provider.id];
    if(!entry||typeof entry!=="object"||Array.isArray(entry))throw fail("QUALIFICATION_INVALID",`provider contract entry is malformed for ${provider.id}`);
    rows.push({providerId:provider.id,contractHash:Object.hasOwn(entry,"contract")?canonicalContractContentHash(entry.contract):null});
  }
  return rows.sort((a,b) => a.providerId.localeCompare(b.providerId));
}

export function validateProviderQualificationSnapshot(snapshot, {now = Date.now(), target = null, allowExpired = false} = {}) {
  const errors=[];
  const fields=["schemaVersion","sourceKind","target","generation","predecessor","inventoryHash","sourceHashes","policyHash","validatorEngineTreeHash","issuedAt","rows"];
  if (!snapshot || typeof snapshot!=="object" || Array.isArray(snapshot)) return {ok:false,errors:["snapshot must be object"]};
  if (Object.keys(snapshot).sort().join("|")!==fields.sort().join("|")) errors.push("snapshot fields are not exact");
  if (![2,3,4].includes(snapshot.schemaVersion) || snapshot.sourceKind!=="W287") errors.push("snapshot source or schema is invalid");
  if(snapshot.target&&Object.keys(snapshot.target).sort().join("|")!==["episodeId","slug"].sort().join("|")) errors.push("snapshot target fields are not exact");
  if (!snapshot.target || typeof snapshot.target.slug!=="string" || !snapshot.target.slug || !/^EP\d{3}$/.test(snapshot.target.episodeId||"")) errors.push("snapshot target is invalid");
  else {try{if(normalizeSlug(snapshot.target.slug)!==snapshot.target.slug)errors.push("snapshot target slug is not canonical");}catch{errors.push("snapshot target slug is invalid");}}
  if (
    target &&
    (
      !exactKeys(snapshot.target, ["slug", "episodeId"]) ||
      !exactKeys(target, ["slug", "episodeId"]) ||
      snapshot.target.slug !== target.slug ||
      snapshot.target.episodeId !== target.episodeId
    )
  ) errors.push("snapshot target does not match channel");
  if (!Number.isSafeInteger(snapshot.generation)||snapshot.generation<0) errors.push("snapshot generation is invalid");
  if (!snapshot.predecessor || Object.keys(snapshot.predecessor).sort().join("|")!==["generation","digest","adoptionDigest"].sort().join("|") || !(snapshot.predecessor.generation===null||Number.isSafeInteger(snapshot.predecessor.generation)&&snapshot.predecessor.generation>=0) || snapshot.predecessor.digest!==null&&!hash(snapshot.predecessor.digest) || snapshot.predecessor.adoptionDigest!==null&&!hash(snapshot.predecessor.adoptionDigest) || (snapshot.predecessor.generation===null&&(snapshot.predecessor.digest!==null||snapshot.predecessor.adoptionDigest!==null)) || (snapshot.predecessor.generation!==null&&(snapshot.predecessor.generation+1!==snapshot.generation||!hash(snapshot.predecessor.digest)||!hash(snapshot.predecessor.adoptionDigest)))) errors.push("snapshot predecessor is invalid");
  for(const key of ["inventoryHash","policyHash","validatorEngineTreeHash"]) if(!hash(snapshot[key])) errors.push(`${key} is invalid`);
  if(!snapshot.sourceHashes||Object.keys(snapshot.sourceHashes).sort().join("|")!==["registry","contracts","docs","receipts"].sort().join("|")||Object.values(snapshot.sourceHashes).some(value=>!hash(value))) errors.push("source hashes are invalid");
  if(!Number.isFinite(Date.parse(snapshot.issuedAt))) errors.push("issuedAt is invalid");
  if(!Array.isArray(snapshot.rows)) errors.push("rows must be an array");
  else {
    const ids=new Set();
    for(const row of snapshot.rows){
      if(!row||typeof row.providerId!=="string"||ids.has(row.providerId)){errors.push("provider rows are malformed or duplicated");continue;} ids.add(row.providerId);
      if(row.providerId==="fixture-local"&&row.status==="qualified") errors.push("fixture providers cannot be production-qualified");
      const qualifiedFields=["providerId","status","contractHash","receiptHash","docsHash","requestHash","responseHash","observedAt","expiresAt"],negativeFields=["providerId","status","contractHash","reason"];
      const allowedQualified=snapshot.schemaVersion===4?[...qualifiedFields,"protectedContext","credentialFingerprint"]:snapshot.schemaVersion===3?[...qualifiedFields,"protectedContext"]:qualifiedFields;
      if(Object.keys(row).sort().join("|")!== (row.status==="qualified"?allowedQualified:negativeFields).sort().join("|")) errors.push(`row fields are not exact for ${row.providerId}`);
      if(snapshot.schemaVersion===2&&Object.hasOwn(row,"protectedContext"))errors.push(`version-two row cannot carry protected capability for ${row.providerId}`);
      if([3,4].includes(snapshot.schemaVersion)&&row.status==="qualified"){
        if(!Object.hasOwn(row,"protectedContext"))errors.push(`version-three qualified row requires protectedContext for ${row.providerId}`);
        else if(row.protectedContext!==null){const cap=validateProtectedContextQualification(row.protectedContext,{providerId:row.providerId,contractHash:row.contractHash,now,production:true});if(!cap.ok)errors.push(`invalid protected capability for ${row.providerId}: ${cap.errors.join("; ")}`);}
      }
      if(snapshot.schemaVersion===4&&row.status==="qualified"&&!(row.credentialFingerprint===null||hash(row.credentialFingerprint)))errors.push(`credential fingerprint is invalid for ${row.providerId}`);
      if(!["qualified","absent","invalid","stale","unqualified"].includes(row.status)) errors.push(`row status invalid for ${row.providerId}`);
      if(row.contractHash===null){if(row.status!=="unqualified"||row.reason!=="contract-unavailable"||!exactKeys(row,["providerId","status","contractHash","reason"]))errors.push(`unavailable contract row is invalid for ${row.providerId}`);continue;}
      if(!hash(row.contractHash)) errors.push(`contract hash invalid for ${row.providerId}`);
      if(row.reason==="contract-unavailable")errors.push(`contract-unavailable reason requires a null contract hash for ${row.providerId}`);
      if(row.status==="qualified") {
        if(!hash(row.receiptHash)||!hash(row.contractHash)||!hash(row.docsHash)||!hash(row.requestHash)||!hash(row.responseHash)||!Number.isFinite(Date.parse(row.observedAt))||!Number.isFinite(Date.parse(row.expiresAt))) errors.push(`qualified row proof incomplete for ${row.providerId}`);
        else if(Date.parse(row.expiresAt)<=Date.parse(row.observedAt)||Date.parse(row.expiresAt)>Date.parse(row.observedAt)+qualificationRowMaxAgeMs(row)) errors.push(`qualification deadline invalid for ${row.providerId}`);
        else if(!allowExpired && now>=Date.parse(row.expiresAt)) errors.push(`qualification expired for ${row.providerId}`);
      } else {
        const reasonByStatus={absent:["missing"],invalid:["invalid","source-incomplete"],stale:["expired"],unqualified:["unqualified"]};
        if(!reasonByStatus[row.status]?.includes(row.reason)) errors.push(`negative row reason does not match status for ${row.providerId}`);
      }
    }
  }
  return {ok:errors.length===0,errors};
}

export function makeQualificationSuccessor({snapshot, predecessor, target}) {
  if(!predecessor)throw fail("QUALIFICATION_LINEAGE_MIGRATION_REQUIRED","a qualification successor requires an authenticated predecessor");
  const prev = predecessor;
  const body = {...snapshot,target,generation:prev.generation+1,predecessor:{generation:prev.generation,digest:prev.digest,adoptionDigest:prev.adoptionDigest}};
  return body;
}

export function snapshotBytes(snapshot) { return Buffer.from(`${JSON.stringify(snapshot,null,2)}\n`); }
export function qualificationBinding(snapshot, bytes=snapshotBytes(snapshot)) { return {target:snapshot.target,generation:snapshot.generation,projectionDigest:exactDigest(bytes),inventoryHash:snapshot.inventoryHash,policyHash:snapshot.policyHash,validatorEngineTreeHash:snapshot.validatorEngineTreeHash,predecessor:snapshot.predecessor}; }

export function compareQualificationSuccessor(candidate, current, {target}={}) {
  const checked=validateProviderQualificationSnapshot(candidate,{target,allowExpired:true}); if(!checked.ok) throw fail("QUALIFICATION_INVALID",checked.errors.join("; "));
  if(!current?.acceptedIdentity) throw fail("QUALIFICATION_LINEAGE_MIGRATION_REQUIRED","qualification lineage has no authenticated predecessor");
  const prior=current.acceptedIdentity;if(!canonicalQualificationBytes(prior.target).equals(canonicalQualificationBytes(candidate.target))) throw fail("QUALIFICATION_CONFLICT","qualification target changed within an adoption lineage");
  if(candidate.generation===prior.generation && current.qualificationBinding?.projectionDigest===qualificationBinding(candidate).projectionDigest) return "replay";
  if(candidate.generation!==prior.generation+1||candidate.predecessor.generation!==prior.generation||candidate.predecessor.digest!==prior.projectionDigest||candidate.predecessor.adoptionDigest!==current.acceptedIdentityDigest) throw fail("QUALIFICATION_CONFLICT","qualification predecessor is stale or generation is not the exact successor");
  return "successor";
}

// P04 admits every page and candidate through this reader; re-verifying the lineage (git spawns + release evidence) per
// call cost 479 of 522 s for two requirements (2026-10-12 profile). The verified lineage is reused within one process while
// every file it reads is unchanged (stat signature); anchor refs and HEAD move only during a ship,
// which restarts stage processes. Time- and credential-dependent checks below still run on every call.
const verifiedLineageMemo=new Map();
function lineageStatSignature(root,target){
  const files=[path.join(root,LINEAGE_BASE),path.join(root,PROJECTION_PATH),path.join(root,"build/config/provider_registry.json"),path.join(root,"build/config/provider_contracts.json"),path.join(root,"build/config/provider_docs_audit.json"),path.join(root,POLICY_PATH),path.join(root,"build/runtime/engine_release_adoption.json"),path.join(root,"build/channel_project.json"),path.join(root,"build/production_mode.json")];
  try{const local=path.join(root,".env"),project=parse(path.join(root,"build/channel_project.json"));files.push(fs.existsSync(local)?local:project.envFile||local);}catch{files.push(path.join(root,".env"));}
  let ledgerStats=[];try{ledgerStats=fs.readdirSync(path.join(root,LINEAGE_BASE),{recursive:true}).sort().map(name=>{const stat=fs.statSync(path.join(root,LINEAGE_BASE,String(name)));return [String(name),stat.size,stat.mtimeMs,stat.ctimeMs,stat.ino];});}catch{}
  return JSON.stringify([real(root),target,ledgerStats,files.map(file=>{try{const stat=fs.statSync(file);return [stat.size,stat.mtimeMs,stat.ctimeMs,stat.ino];}catch{return null;}})]);
}
function readVerifiedLineage(root,target,{cache="use"}={}){
  const key=lineageStatSignature(root,target),hit=verifiedLineageMemo.get(key);
  if(hit&&cache!=="bypass")return hit.lineage;
  const lineage=readQualificationLineage({root,target,cache});
  if(verifiedLineageMemo.size>=16)verifiedLineageMemo.clear();
  verifiedLineageMemo.set(key,{lineage});
  return lineage;
}
// The verified lineage and release are time-independent. Usability depends on exact caller time and current credentials,
// so derive it on every read rather than reusing a per-minute result (which could admit an expired row).
// EP001 P04 2026-10-12: the provider frontier admits every page through this reader; re-reading and re-verifying the lineage,
// projection, release evidence and credentials per page used ~73% of a core for 85+ minutes. The time-independent preparation
// (file bytes, lineage, release evidence, credential fingerprints) is reused while every bound input's stat signature is unchanged,
// re-checked at most every PREPARED_RECHECK_MS; usability at the exact caller time is still derived on every call.
const PREPARED_RECHECK_MS=5000;
const preparedQualificationMemo=new Map();
function preparedSignature(root,target){
  const extra=["build/runtime/engine_release_adoption.json",POLICY_PATH].map(relative=>{try{const stat=fs.statSync(path.join(root,relative));return [relative,stat.size,stat.mtimeMs,stat.ctimeMs,stat.ino];}catch{return [relative,null];}});
  return JSON.stringify([lineageStatSignature(root,target),extra]);
}
// Every call re-stats the identity files a deletion or swap touches (microseconds); the full signature (recursive ledger listing +
// every bound file) is re-checked on a monotonic clock that a caller or test cannot freeze.
const QUICK_BOUND_FILES=[LINEAGE_BASE,PROJECTION_PATH,"build/config/provider_registry.json","build/config/provider_contracts.json","build/config/provider_docs_audit.json",
  POLICY_PATH,"build/runtime/engine_release_adoption.json","build/channel_project.json","build/production_mode.json",".env"];
function quickSignature(root,target,releaseFile=null,ledgerFile=null){
  return JSON.stringify([...QUICK_BOUND_FILES,path.posix.join(LINEAGE_BASE,target.episodeId||""),...(releaseFile?[releaseFile]:[]),...(ledgerFile?[ledgerFile]:[])]
    .map(relative=>{try{const stat=fs.statSync(path.join(root,relative));return [stat.size,stat.mtimeMs,stat.ctimeMs,stat.ino];}catch{return null;}}));
}
export function readAdoptedProviderQualification({root, episodeId=null, now=Date.now(), cache="use"}={}) {
  if(cache==="bypass")return readAdoptedProviderQualificationUncached({root,episodeId,now,cache});
  const key=`${path.resolve(root)}\0${episodeId||""}`,hit=preparedQualificationMemo.get(key),clock=performance.now();
  let prepared=null;
  if(hit&&quickSignature(root,hit.target,hit.releaseFile,hit.ledgerFile)===hit.quick){
    if(clock-hit.checkedAt<PREPARED_RECHECK_MS)prepared=hit.prepared;
    else{try{if(preparedSignature(root,hit.target)===hit.signature){hit.checkedAt=clock;prepared=hit.prepared;}}catch{}}
  }
  if(!prepared){
    const result=readAdoptedProviderQualificationUncached({root,episodeId,now,cache,prepareOnly:true});
    if(preparedQualificationMemo.size>=8)preparedQualificationMemo.clear();
    const ledgerFile=(()=>{try{return resolveQualificationLineageLocation({root,target:result.target}).ledgerPath||null;}catch{return null;}})();
    preparedQualificationMemo.set(key,{prepared:result,target:result.target,releaseFile:result.tail?.releaseEvidence?.evidencePath||null,ledgerFile,quick:quickSignature(root,result.target,result.tail?.releaseEvidence?.evidencePath||null,ledgerFile),signature:preparedSignature(root,result.target),checkedAt:clock});
    prepared=result;
  }
  return finishAdoptedProviderQualification(prepared,now);
}
function readAdoptedProviderQualificationUncached({root, episodeId=null, now=Date.now(), cache="use", prepareOnly=false}={}) {
  try {
    const targetInfo=parse(path.join(root,"build/channel_project.json")),target={slug:normalizeSlug(targetInfo.slug),episodeId:episodeId||parse(path.join(root,"build/production_mode.json")).episode};
    if(!/^EP\d{3}$/.test(target.episodeId||""))throw fail("qualification-evidence-stale","current channel episode identity is invalid");
    const lineage=readVerifiedLineage(root,target,{cache}),tail=lineage.tail;if(tail.kind==="MigrationRootV1")throw fail("QUALIFICATION_LINEAGE_MIGRATION_REQUIRED","generation-zero migration root grants no provider qualification");
    const adoptionFile=path.join(root,"build/runtime/engine_release_adoption.json"),adoption=fs.existsSync(adoptionFile)?parse(adoptionFile):null;
    const projectionPath=path.resolve(root,PROJECTION_PATH),bytes=fs.readFileSync(projectionPath);
    if(exactDigest(bytes)!==tail.acceptedIdentity.projectionDigest) throw fail("qualification-evidence-stale","installed projection does not match authenticated lineage");
    const snapshot=JSON.parse(bytes.toString("utf8"));
    const registryPath=path.join(root,"build/config/provider_registry.json"),contractsPath=path.join(root,"build/config/provider_contracts.json"),docsPath=path.join(root,"build/config/provider_docs_audit.json"),policyPath=path.join(root,POLICY_PATH);
    const registryBytes=fs.readFileSync(registryPath),contractsBytes=fs.readFileSync(contractsPath),docsBytes=fs.readFileSync(docsPath),policyBytes=fs.readFileSync(policyPath);
    const registry=JSON.parse(registryBytes.toString("utf8")),contracts=JSON.parse(contractsBytes.toString("utf8"));
    validateQualificationInventory(snapshot,registry,contracts);
    if(snapshot.sourceHashes?.registry!==exactDigest(registryBytes)||snapshot.sourceHashes?.contracts!==exactDigest(contractsBytes)||snapshot.sourceHashes?.docs!==exactDigest(docsBytes)||snapshot.policyHash!==exactDigest(policyBytes))throw fail("qualification-evidence-stale","qualification source or policy inputs changed after export");
    for(const row of snapshot.rows)if(row.status==="qualified"&&row.docsHash!==exactDigest(docsBytes))throw fail("qualification-evidence-stale",`provider documentation evidence changed for ${row.providerId}`);
    const releaseFile=tail.releaseEvidence.evidencePath;
    const releaseKey=JSON.stringify([lineageStatSignature(root,target),releaseFile,(()=>{try{const stat=fs.statSync(path.join(root,releaseFile));return [stat.size,stat.mtimeMs,stat.ctimeMs,stat.ino];}catch{return null;}})(),tail.entryDigest]),releaseHit=verifiedLineageMemo.get(releaseKey);
    // The parsed release evidence is only read below, so the verified object is shared with its memo entry.
    let release=cache==="bypass"?null:releaseHit?.release||null;
    if(!release){
      release=parse(path.join(root,releaseFile));
      validateProtectedValidationEvidence(release,{root,engineTreeHash:tail.acceptedIdentity.engineTreeHash,requireReleaseRecord:true});
      verifyAnnotatedReleaseEvidence(root,release,{targetRef:"HEAD",requireAncestor:true,cache});
      verifiedLineageMemo.set(releaseKey,{release});
    }
    if(release.releaseIdentityHash!==tail.releaseEvidence.releaseIdentityHash||release.qualificationBinding?.projectionDigest!==tail.acceptedIdentity.projectionDigest) throw fail("qualification-evidence-stale","authenticated release evidence differs from lineage tail");
    if(JSON.stringify(qualificationBinding(snapshot,bytes))!==JSON.stringify(release.qualificationBinding)||!canonicalQualificationBytes(acceptedQualificationIdentity({binding:release.qualificationBinding,releaseEvidence:release})).equals(canonicalQualificationBytes(tail.acceptedIdentity))) throw fail("qualification-evidence-stale","installed projection does not match accepted lineage identity");
    if(adoption&&(adoption.qualificationBinding?.projectionDigest!==tail.acceptedIdentity.projectionDigest||adoption.releaseIdentityHash!==tail.acceptedIdentity.releaseIdentityHash||adoption.highestAcceptedQualificationGeneration!==tail.acceptedIdentity.generation)) throw fail("qualification-evidence-stale","runtime adoption cache differs from anchored lineage");
    const fingerprints=snapshot.schemaVersion===4?currentProviderCredentialFingerprints({root,registry}):new Map();
    const prepared={root,target,snapshot,tail,fingerprints,release,lineage};
    return prepareOnly?prepared:finishAdoptedProviderQualification(prepared,now);
  } catch(error) {
    if(error.code==="ENOENT") throw fail("qualification-evidence-stale","adopted provider qualification projection is missing");
    throw error;
  }
}
// Time-dependent usability, derived at the exact caller time on every read.
function finishAdoptedProviderQualification({root,snapshot,tail,fingerprints,release,lineage},now){
  try {
    const check=validateProviderQualificationSnapshot(snapshot,{now,target:tail.acceptedIdentity.target,allowExpired:true});
    if(!check.ok) throw fail("qualification-evidence-stale",check.errors.join("; "));
    const usable=row=>qualifiedRowUsable({row,now,currentCredentialFingerprint:fingerprints.get(row.providerId)??null});
    const protectedContextByProvider=Object.fromEntries(snapshot.schemaVersion>=3?snapshot.rows.filter(row=>usable(row).usable&&row.protectedContext&&now<protectedContextValidUntil({row,capability:row.protectedContext})&&validateProtectedContextQualification(row.protectedContext,{providerId:row.providerId,contractHash:row.contractHash,now,production:true}).ok).map(row=>[row.providerId,row.protectedContext]):[]);
    return {snapshot,eligibleProviderIds:snapshot.rows.filter(row=>usable(row).usable).map(row=>row.providerId),ineligibleProviderReasons:ineligibleReasonsForRows(snapshot.rows,usable),issuedAt:snapshot.issuedAt,protectedContextByProvider,binding:release.qualificationBinding,acceptedIdentity:tail.acceptedIdentity,acceptedIdentityDigest:tail.acceptedIdentityDigest,anchorOid:lineage.anchorOid};
  } catch(error) {
    if(error.code==="ENOENT") throw fail("qualification-evidence-stale","adopted provider qualification projection is missing");
    throw error;
  }
}

export function ineligibleReasonsForRows(rows, usable){
  const reasons={};
  for(const row of rows){
    if(row.status==="qualified"){
      const result=usable(row);
      if(!result.usable)reasons[row.providerId]=result.reason;
    }else reasons[row.providerId]=`qualification-${row.status}:${row.reason||row.status}`;
  }
  return reasons;
}
