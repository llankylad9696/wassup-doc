#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {loadBoundP00Context} from "../../build/tools/lib/p00_context.mjs";
import {readPArtifact} from "../../build/tools/lib/p_stage_runtime.mjs";
import {buildP04Model3dVariants,qualifyProviderRoutes,supportsModel3dRequirement,variantContextMatchesRequirement} from "../../build/tools/lib/p_media_adapters.mjs";
import {buildQueryVariants,validateQueryVariant} from "../../build/tools/lib/query_builder.mjs";
import {loadProviderContract,contractHash} from "../../build/tools/lib/provider_contracts.mjs";
import {checkProviderQueryAdmission} from "../../build/tools/lib/provider_frontier.mjs";
import {readAdoptedProviderQualification} from "../../build/tools/lib/provider_qualification_release.mjs";
import {selectPProviderRoutes,p03PlannerFields,resolvePProviderRequest} from "../../build/tools/lib/p_provider_requests.mjs";
import {planQueryValues} from "../../build/tools/lib/query_builders/shared.mjs";
import {contentClassFor} from "../../build/tools/lib/sourcing_query_planner.mjs";
import {providerAdapterFingerprint} from "../../build/tools/lib/provider_clients.mjs";

function parseArgs(argv){
  const out={};
  for(let i=0;i<argv.length;i++){
    if(argv[i]==="--channel"||argv[i]==="--episode"||argv[i]==="--run")out[argv[i].slice(2)]=argv[++i];
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  if(!out.channel||!out.episode)throw new Error("usage: node plan/tools/p04_admission_preview.mjs --channel <root> --episode <EP> [--run <runId>]");
  out.channel=path.resolve(out.channel);out.episode=String(out.episode).toUpperCase();
  if(!/^EP\d{3}$/.test(out.episode))throw new Error("episode must match EP###");
  return out;
}

export async function previewP04Admission({root,episode,runId=null}={}){
  const channel=path.resolve(root);
  const pipeline=path.join(channel,"build/runtime/pipeline",episode);
  if(!runId){
    const latest=path.join(pipeline,"latest_run.json");
    if(!fs.existsSync(latest))throw new Error(`P04 run identity is missing: ${latest}`);
    runId=JSON.parse(fs.readFileSync(latest,"utf8")).runId;
  }
  const bound=loadBoundP00Context({root:channel,episode,runId});
  const context={root:channel,episode,episodeId:episode,runId,jobId:bound.retainedBoundary.sourceJobId,profile:bound.profile,capabilitySnapshot:bound.capabilitySnapshot,paths:{receipts:path.join(pipeline,"receipts")}};
  const requirements=readPArtifact({context,stageId:"P03",role:"requirements",schema:"VisualRequirementSetV1"});
  const opportunities=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  if(!Array.isArray(requirements.requirements)||!Array.isArray(opportunities))throw new Error("P03 requirements/opportunities artifacts are malformed");

  const registry=JSON.parse(fs.readFileSync(path.join(channel,"build/config/provider_registry.json"),"utf8"));
  const contracts=JSON.parse(fs.readFileSync(path.join(channel,"build/config/provider_contracts.json"),"utf8"));
  const qualification=qualifyProviderRoutes({context});
  const eligible=new Set(qualification.eligibleProviderIds||[]), plannedByProvider=new Map(), requirementsWithVariants=new Set();
  const search=()=>{throw new Error("offline admission preview forbids provider search");};
  const providers=Object.fromEntries((qualification.allProviderIds||[]).map(id=>[id,{search,searchPage:search}]));
  const adopted=readAdoptedProviderQualification({root:channel,episodeId:episode});
  const planned=[];

  for(const providerId of qualification.allProviderIds||[]){
    if(!eligible.has(providerId))continue;
    const provider=registry.providers?.find(row=>row.id===providerId);
    const contract=contracts.providers?.[providerId]?.contract;
    if(!provider||!contract)continue;
    const supported=new Set(contract.mediaTypes||contract.supportedMediaTypes||provider.mediaTypes||[]);
    for(const requirement of opportunities){
      const protectedContext=requirement.inventoryQuery?.protectedContext||requirement.protectedContext||{};
      const kind=requirement.inventoryQuery?.mediaKind||requirement.mediaKind;
      const model3dView=supportsModel3dRequirement({root:channel,requirement,provider,contract});
      if(kind&&supported.size&&!supported.has(kind)&&!supported.has(({video:"open-video",image:"still"})[kind]||kind)&&!model3dView)continue;
      const selected=selectPProviderRoutes({root:channel,requirement,qualifiedProviderIds:[...eligible],fillProviders:false}).selected;
      if(!selected.some(row=>row.providerId===providerId)&&!model3dView)continue;
      if(protectedContext.mode!=="exact-query"){
        const capability=qualification.protectedContextByProvider?.[providerId];
        if(capability&&capability.adapterFingerprint!==providerAdapterFingerprint(providerId))continue;
      }
      const variants=buildQueryVariants({requirement,providerId,contract,profile:context.profile,protectedContext});
      const supplied=variants.filter(variant=>{
        const valid=validateQueryVariant(variant);
        return valid.ok&&variant.contractHash===contractHash(contract)&&variantContextMatchesRequirement(variant.protectedContext,protectedContext,planQueryValues(requirement));
      });
      const rows=supplied.map(queryVariant=>({queryVariant,resolvedRequest:resolvePProviderRequest({root:channel,requirement,variant:queryVariant,contract,profile:context.profile,env:process.env})}));
      if(model3dView){
        for(const {queryVariant,modelEntity} of buildP04Model3dVariants({root:channel,requirement,providerId,provider,contract,profile:context.profile})){
          const modelRequirement={...requirement,mediaType:"model3d",requestedMediaType:"model3d",queryKind:"model3d"};
          rows.push({queryVariant,resolvedRequest:resolvePProviderRequest({root:channel,requirement:modelRequirement,variant:queryVariant,contract,profile:context.profile,env:process.env}),mediaType:"model3d",modelEntity});
        }
      }
      if(rows.length){requirementsWithVariants.add(requirement.opportunityId);for(const row of rows)planned.push({providerId,requirement,query:row.queryVariant});}
    }
  }

  for(const row of planned){
    // The sentinel transport is intentionally never invoked; admission itself is the only operation below.
    let entry=plannedByProvider.get(row.providerId);
    if(!entry)plannedByProvider.set(row.providerId,entry={planned:0,admitted:0,refused:0,refusedByMessage:{}});
    entry.planned++;
    const checked=checkProviderQueryAdmission({root:channel,episodeId:episode,requirement:row.requirement,query:row.query,providers,qualification:adopted});
    if(checked.admitted)entry.admitted++;
    else{
      entry.refused++;
      const message=String(checked.error.message||"").replace(/\s+/g," ").trim();
      entry.refusedByMessage[message]=(entry.refusedByMessage[message]||0)+1;
    }
  }
  const without={};
  for(const requirement of opportunities){
    if(requirementsWithVariants.has(requirement.opportunityId))continue;
    const projected={...p03PlannerFields(requirement),...requirement,visualRole:requirement.visualRole||requirement.visualPlan?.visualRole};
    const key=`${contentClassFor(projected)}/${contentClassFor(projected)}`;
    without[key]=(without[key]||0)+1;
  }
  return {providers:Object.fromEntries([...plannedByProvider.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([id,value])=>[id,value])),requirementsWithoutVariants:without};
}

async function main(argv=process.argv.slice(2)){
  const args=parseArgs(argv),result=await previewP04Admission({root:args.channel,episode:args.episode,runId:args.run||null});
  process.stdout.write(`${JSON.stringify(result,null,2)}\n`);
}
if(process.argv[1]&&path.resolve(fileURLToPath(import.meta.url))===path.resolve(process.argv[1]))main().catch(error=>{console.error(error.message);process.exitCode=1;});
