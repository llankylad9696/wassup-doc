import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {materializeDesignedBeat} from "./lib/p_designed_assets.mjs";
import {loadTreatmentRegistry, validateTreatmentParams} from "./lib/treatment_registry.mjs";
import {lockAndCompileStoryboard} from "./p10_lock_compile.mjs";
import {computeRegistryHash} from "./lib/capability_registry.mjs";
import {renderGraphHash, validateRenderGraph} from "./lib/render_graph.mjs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {validateParams as validateLocator} from "../treatments/map-locator.mjs";
import {validateParams as validateRoute} from "../treatments/map-route.mjs";
import {bindAndMaterializeAllocation} from "./p10_lock_compile.mjs";
import {buildInventorySummary} from "./lib/inventory_summary.mjs";
import {buildCandidateCheckContext} from "./lib/candidate_checks.mjs";
import {sealDataValueRow, sealDataValueSet} from "./lib/p_data_values.mjs";
import {assessAllocationVisualMix} from "./lib/media_role_policy.mjs";
import {adaptS16SelectedAssets} from "./lib/p_media_adapters.mjs";
import {isDesignedCandidateId} from "./lib/designed_candidate.mjs";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const episodeId=assertFixtureEpisode("EP901","designed asset fixture"),runId=`run-v1-${"a".repeat(64)}`;
const registry=loadTreatmentRegistry(ROOT),mini=JSON.parse(fs.readFileSync(path.join(ROOT,"build/fixtures/geodata/natural-earth-mini.json"),"utf8"));
fs.mkdirSync(path.join(ROOT,".tmp"),{recursive:true});
const root=fs.mkdtempSync(path.join(ROOT,".tmp","w626-designed-"));
const value=(id,label,lon,lat)=>({valueId:id,value:{label,lon,lat},provenance:{sourceUrl:`https://www.wikidata.org/entity/${id}`},rights:{license:"CC0",attribution:"Wikidata",commercialUse:true,evidenceRef:"https://www.wikidata.org/wiki/Wikidata:Licensing"}});
const values={dataValueSetHash:"b".repeat(64),values:[value("dv-a","Hoover Dam",-114.7378,36.0161),value("dv-b","Las Vegas",-115.1398,36.1699)]};
const fixture={landGeoJson:mini,adminGeoJson:mini,fetchTile:async row=>Buffer.from([0xff,0xd8,row.z,row.x,row.y,0xff,0xd9]),fontBytes:Buffer.from("fixture font")};
const params=(name,value)=>({name,value});
const candidate=id=>`designed:${id.repeat(24)}`;
const inventory={usable:["map-locator","map-route"].map((treatmentId,index)=>({candidateId:candidate(index?"b":"a"),kind:"designed",provenance:"project-designed",treatmentOptions:[treatmentId]}))};
const makeBeat=(treatmentId,identity,points)=>({beatId:`beat-${treatmentId}`,candidateId:identity,treatmentId,wordStartMs:0,wordEndMs:1200,opportunityIds:[`op-${treatmentId}`],parameterOptions:[params("coordinateCrs","OGC:CRS84"),params("dataValueBinding",{dataValueSetHash:values.dataValueSetHash,valueIds:points.map(row=>row.valueId)}),...(treatmentId==="map-locator"?[params("label","Hoover Dam"),params("targetCamera",{center:[-114.7378,36.0161]})]:[params("coordinates",points.map(row=>[row.value.lon,row.value.lat])),params("startLabel","Hoover Dam"),params("endLabel","Las Vegas")])]});
try {
  const locator=await materializeDesignedBeat({root,episodeId,runId,beat:makeBeat("map-locator",candidate("a"),values.values.slice(0,1)),inventory,dataValues:values,registry,geodataOptions:fixture});
  const route=await materializeDesignedBeat({root,episodeId,runId,beat:makeBeat("map-route",candidate("b"),values.values),inventory,dataValues:values,registry,geodataOptions:fixture});
  for(const [item,treatment,validator] of [[locator,"map-locator",validateLocator],[route,"map-route",validateRoute]]){
    const bound=Object.fromEntries(item.beat.parameterOptions.map(row=>[row.name,row.value]));
    assert.deepEqual(validateTreatmentParams(registry.treatments.find(row=>row.id===treatment),bound),[]);
    assert.equal(validator(bound).valid,true,`${treatment} passes module validation`);
    assert.equal(item.asset.kind,"designed");
    assert.equal(item.asset.lifetime,"selected-asset");
    assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(root,item.asset.path))).digest("hex"),item.asset.sourceHash);
  }
  const reused=await materializeDesignedBeat({root,episodeId,runId,beat:makeBeat("map-locator",candidate("a"),values.values.slice(0,1)),inventory,dataValues:values,registry,geodataOptions:{...fixture,fetchTile:async()=>{throw new Error("matching map bundle must be reused");}}});
  assert.equal(reused.asset.sourceHash,locator.asset.sourceHash);
  const allocation={schemaVersion:"StoryboardAllocationV1",episodeId,allocationId:"designed-fixture",beats:[locator.beat]};
  const overlays={schemaVersion:"OverlayResolutionV1",episodeId,baseAllocationHash:renderGraphHash(allocation),overlays:[]};
  const manifest={schemaVersion:"AssetMaterializationManifestV1",episodeId,runId,assets:[locator.asset]};
  const capabilitySnapshot={schemaVersion:"CapabilitySnapshotV1",registryHash:computeRegistryHash(JSON.parse(fs.readFileSync(path.join(ROOT,"build/config/treatment_registry.json"),"utf8"))),engineCommit:"a".repeat(40),profileId:"fixture",treatments:[{id:"map-locator",status:"qualified",qualificationRefs:["1".repeat(64)],requiredDataKinds:["coordinates"],rendererDependencies:[],fallbackTreatmentIds:[]}]};
  const h="f".repeat(64),census={schemaVersion:3,episode:episodeId,status:"ready",plan:"plan",planSha256:h,registry:"registry",registrySha256:h,contracts:"contracts",contractsSha256:h,providerPreflight:"preflight",providerPreflightSha256:h,providerDocsAudit:"docs",providerDocsAuditSha256:h,allocations:[{allocationId:locator.beat.beatId,beatId:locator.beat.beatId,candidateId:locator.asset.candidateId,status:"ready",selectedFileSha256:locator.asset.sourceHash,rightsReceipt:locator.asset.rightsReceiptHash,geometry:locator.asset.geometry}]};census.censusHash=crypto.createHash("sha256").update(JSON.stringify(census)).digest("hex");
  const compiled=lockAndCompileStoryboard({allocation,overlays,audio:{music:{schemaVersion:"MusicPlanV2",allocationHash:renderGraphHash(allocation),cues:[]}},census,capabilitySnapshot,assetManifest:manifest,root:ROOT});
  assert.equal(validateRenderGraph(compiled.renderGraph).ok,true,"render graph accepts the designed asset");
  // P06 -> P10 chain on sealed P04 values: the inventory emits the designed row, P10 binds + materializes it, the mix gate classifies it.
  const hash=text=>crypto.createHash("sha256").update(text).digest("hex");
  const mapOp={opportunityId:"op-chain-map",kind:"data",requiredness:"MANDATORY",candidateTreatmentIds:["map-locator","map-route"],dataRefs:[{kind:"coordinates",refIds:["place-a","place-b"]}]};
  const chartOp={opportunityId:"op-chain-footage",kind:"base",requiredness:"MANDATORY",candidateTreatmentIds:["push-in"],dataRefs:[]};
  const sealed=(refId,label,lon,lat)=>sealDataValueRow({opportunityId:mapOp.opportunityId,dataKind:"coordinates",refId,query:{label,contextTerms:[]},status:"RESOLVED",sourceId:"wikidata",value:{type:"coordinate-point",crs:"OGC:CRS84",lon,lat,label,externalId:"Q"+refId.length},provenance:{sourceUrl:`https://www.wikidata.org/entity/${refId}`,adapter:"wikidata-p625-v1",contractRef:{file:"build/config/provider_contracts.json",path:"geodataProviders.wikidata"},transport:"synthetic",exchanges:[{url:"https://www.wikidata.org/w/api.php",sha256:hash("exchange-"+refId)}],disambiguation:{method:"exact-unique-label",matchedTerms:[]},retrievedAt:"2026-10-08T00:00:00.000Z"},rights:{license:"CC0",attribution:"Wikidata",commercialUse:true,evidenceRef:"https://www.wikidata.org/wiki/Wikidata:Licensing"},attempts:[{sourceId:"wikidata",rank:1,status:"resolved",code:null,message:null,cached:false,nextEligibleAt:null,exchanges:[{url:"https://www.wikidata.org/w/api.php",sha256:hash("exchange-"+refId)}]}],code:null});
  const sealedValues=sealDataValueSet({episodeId,runId,registryHash:hash("w626-registry"),values:[sealed("place-a","Hoover Dam",-114.7378,36.0161),sealed("place-b","Las Vegas",-115.1398,36.1699)]});
  const registryHash=computeRegistryHash(JSON.parse(fs.readFileSync(path.join(ROOT,"build/config/treatment_registry.json"),"utf8")));
  const snapshot={schemaVersion:"CapabilitySnapshotV1",registryHash,engineCommit:"a".repeat(40),profileId:"fixture",treatments:["map-locator","map-route","push-in"].map(id=>({id,status:"qualified",qualificationRefs:["1".repeat(64)],requiredDataKinds:id==="push-in"?null:["coordinates"],rendererDependencies:[],fallbackTreatmentIds:[]}))};
  const summary=buildInventorySummary({candidates:[],checks:[],opportunities:[mapOp,chartOp],capabilitySnapshot:snapshot,checkContexts:[mapOp,chartOp].map(requirement=>buildCandidateCheckContext({requirement,rubric:{minimumScore:50,minimumCoverage:0.5}})),dataValues:sealedValues});
  const designedRows=summary.usable.filter(row=>row.kind==="designed");
  assert.equal(designedRows.length,1,"a designed row is emitted only for the data-fed opportunity");
  assert.equal(designedRows[0].opportunityId,mapOp.opportunityId);
  assert.equal(isDesignedCandidateId(designedRows[0].candidateId),true);
  assert.deepEqual(designedRows[0].treatmentOptions,["map-locator","map-route"]);
  const chainBeat={beatId:"beat-chain",candidateId:designedRows[0].candidateId,treatmentId:"map-route",wordStartMs:0,wordEndMs:1500,opportunityIds:[mapOp.opportunityId],rationale:"fixture",fallbackChain:[],parameterOptions:[]};
  const chainAllocation={schemaVersion:"StoryboardAllocationV1",episodeId,allocationId:"alloc-v1-chain",beats:[chainBeat]};
  const chainContext={root,episode:episodeId,runId,capabilitySnapshot:snapshot};
  const bound=await bindAndMaterializeAllocation({context:chainContext,allocation:chainAllocation,opportunities:[mapOp,chartOp],inventory:summary,registry,dataValuesFor:()=>sealedValues,geodataOptions:fixture});
  assert.equal(bound.designedAssets.length,1,"the selected designed beat becomes one asset row");
  const chainAsset=bound.designedAssets[0];
  assert.equal(chainAsset.path.startsWith(`videos/${episodeId}/_work/${runId}/designed/`),true,"designed media lives in the run-owned work area that P13 purges");
  assert.equal(chainAsset.assetId,chainBeat.candidateId);
  const finalParams=Object.fromEntries(bound.treatmentFallbacks.allocation.beats[0].parameterOptions.map(row=>[row.name,row.value]));
  assert.deepEqual(validateTreatmentParams(registry.treatments.find(row=>row.id==="map-route"),finalParams),[],"bound P10 params pass the registry schema");
  assert.equal(bound.treatmentFallbacks.receipt.rows[0].final.treatmentId,"map-route");
  // a designed beat whose treatment is not one of the row's options is refused, not silently materialized
  await assert.rejects(()=>materializeDesignedBeat({root,episodeId,runId,beat:{...chainBeat,treatmentId:"push-in"},inventory:summary,dataValues:sealedValues,registry}),/absent or unqualified/);
  // the visual-mix gate classifies a designed beat without a P05 candidate row; P08 selects no media for it
  const mix=assessAllocationVisualMix({allocation:{beats:[chainBeat]},candidates:[],overlays:[],registry,targets:{minimumRealVisualShare:0,minimumMovingFootageShare:0,maximumDesignedShare:1,maximumGeneratedShare:0}});
  assert.equal(mix.rows[0].visualClass,"designed");
  assert.deepEqual(adaptS16SelectedAssets({context:{episode:episodeId,root,runId},allocation:{episodeId,beats:[chainBeat]},overlays:{overlays:[]},sourceManifest:{assets:[]}}).assets,[]);
  console.log("DESIGNED ASSETS PASS: recorded maps, params, reuse, and render graph");
} finally {fs.rmSync(root,{recursive:true,force:true});}
