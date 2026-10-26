import assert from "node:assert/strict";
import {finalizeVisualPlan,enforceSourcedQuoteOption} from "./lib/p03_visual_plan.mjs";
import {optionCoverageReport} from "./lib/p04_demand.mjs";
import {buildQueryVariants} from "./lib/query_builder.mjs";
import {loadProviderContract} from "./lib/provider_contracts.mjs";
import {planLadder,loadFallbackLadderPolicy} from "./lib/fallback_ladder.mjs";
import {loadTreatmentEditorialIntents,validateIntentSelection,validateIntentPair,findUnmappedQualifiedTreatments} from "./lib/treatment_editorial_intents.mjs";
import {planVisualMixRepair} from "./lib/p07_mix_repair.mjs";
import {validateBaseOverlayIntentPairs} from "./p07_overlay_resolution.mjs";
import {validateEditorialCheck,reviewAndRedecideOnce} from "./lib/p07_editorial_check.mjs";
import {validateCriticDefect} from "./lib/p12_critic_defect.mjs";

const root=process.cwd();
const makeOption=(rank,{role,subject,query,treatmentIntent,whyBest})=>({rank,sourceNeed:{role,subject,era:null,searchSet:{literal:query,location:null,action:null,era:null,generic:null}},treatmentIntent,whyBest});
const rawPlan={visualRole:"evidence",idealShot:"The original newspaper page with the quoted line clearly legible",subject:"The New York Times",place:null,era:null,mustShow:["newspaper masthead","quoted line"],mustAvoid:[],queries:{literal:"New York Times \"We have nothing to fear\" newspaper page",location:"New York Times newspaper archive",action:"newspaper quote close-up",era:null,generic:"archival newspaper page"},intent:"quote",options:[
  makeOption(1,{role:"document",subject:"The New York Times newspaper",query:"New York Times \"We have nothing to fear\" newspaper page",treatmentIntent:"document-highlight",whyBest:"Shows the exact cited words on their source page."}),
  makeOption(2,{role:"establishing",subject:"A filmed interview about the quote",query:"interview discussing the quoted words",treatmentIntent:"footage-establish",whyBest:"Provides a human context for the quotation."}),
]};
const basePlan=finalizeVisualPlan(rawPlan,{requireV2:true});
assert.equal(basePlan.schemaVersion,"VisualPlanV2");
const sourcedQuote={opportunityId:"quote-shot",query:"The New York Times quote",queryKind:"archival",purpose:"Show the line from the newspaper",context:{entities:[{name:"The New York Times"}],places:[],eras:[],sourceRefs:[{sourceRefId:"source-newspaper",type:"newspaper",title:"The New York Times"}],claims:[{text:"The article said \"We have nothing to fear\".",sourceRefIds:["source-newspaper"]}]},inventoryQuery:{protectedContext:{mode:"structured",exactQuery:null,entities:[],places:[],eras:[],exclusions:[]}},visualPlan:basePlan};
const visualPlan=enforceSourcedQuoteOption(basePlan,sourcedQuote);
assert.equal(visualPlan.options[0].rank,1);
assert.equal(visualPlan.options[0].treatmentIntent,"document-highlight");
assert.match(visualPlan.options[0].sourceNeed.searchSet.literal,/We have nothing to fear/);

const requirement={...sourcedQuote,visualPlan};
const contract=loadProviderContract(root,"fixture-local");
const plannedQueries=buildQueryVariants({requirement,providerId:"fixture-local",contract,protectedContext:requirement.inventoryQuery.protectedContext});
const documentQuery=plannedQueries.find(row=>row.query.includes("We have nothing to fear"));
assert.ok(documentQuery,"P04 builds a query from the first-ranked newspaper-document option");
const frontier={queryLedger:[{requirementId:requirement.opportunityId,queryVariantId:documentQuery.variantId,status:"completed"}],candidateLedger:[{requirementId:requirement.opportunityId,queryVariantId:documentQuery.variantId,candidateIds:["newspaper-page"]}]};
const optionCoverage=optionCoverageReport([requirement],plannedQueries,frontier);
assert.equal(optionCoverage.find(row=>row.optionRank===1)?.status,"sourced");
assert.ok(optionCoverage.some(row=>row.optionRank===2&&row.status!=="not-routed"),"coverage is reported separately for every ranked option");

const ladderPolicy=loadFallbackLadderPolicy(root),v2Ladder=planLadder({visualPlan,claimLevel:"literal"},ladderPolicy),v1Ladder=planLadder({visualPlan:{...visualPlan,schemaVersion:"VisualPlanV1"},claimLevel:"literal"},ladderPolicy);
assert.deepEqual(v2Ladder.map(row=>({id:row.id,steps:row.steps})),v1Ladder.map(row=>({id:row.id,steps:row.steps})),"when no ranked option fits, P08 keeps its existing gap ladder");

const plan={schemaVersion:"VisualPlanV2",intent:"quote",options:[
  {rank:1,sourceNeed:{role:"document",subject:"newspaper page",searchSet:{literal:"newspaper page"}},treatmentIntent:"document-highlight",whyBest:"Presents the source words as legible evidence."},
  {rank:2,sourceNeed:{role:"establishing",subject:"interview footage",searchSet:{literal:"interview footage"}},treatmentIntent:"footage-establish",whyBest:"Shows the person discussing the quotation."},
]};
const intentMap={treatments:[
  {id:"document-highlight",family:"document-treatment",intents:["quote"],treatmentIntents:["document-highlight"],basis:"Registered treatment displays and emphasizes words on a cited document."},
  {id:"video",family:"footage-treatment",intents:["quote"],treatmentIntents:["footage-establish"],basis:"Registered moving footage establishes a person and their actions."},
],catalogItems:[],families:[],treatmentIntents:[
  {treatmentIntent:"document-highlight",treatmentIds:["document-highlight"],families:["document-treatment"],basis:"A document highlight serves a sourced quotation."},
  {treatmentIntent:"footage-establish",treatmentIds:["video"],families:["footage-treatment"],basis:"Establishing footage serves human context for a quotation."},
]};
const docCandidate={candidateId:"c-newspaper",candidateSummary:{mediaType:"image",kind:"document"},treatmentId:"document-highlight"};
const videoCandidate={candidateId:"c-interview",candidateSummary:{mediaType:"video",kind:"footage"},treatmentId:"video"};
const docDecision={candidateId:docCandidate.candidateId,treatmentId:docCandidate.treatmentId,intentServed:1,whyNotOthers:[]};
assert.equal(validateIntentSelection({decision:docDecision,shotPlan:plan,offeredOptions:[docCandidate,videoCandidate],map:intentMap}).ok,true,"the sourced document highlight is accepted");
const unsupportedVideoDecision={candidateId:videoCandidate.candidateId,treatmentId:videoCandidate.treatmentId,intentServed:2,whyNotOthers:[]};
assert.equal(validateIntentSelection({decision:unsupportedVideoDecision,shotPlan:plan,offeredOptions:[docCandidate,videoCandidate],map:intentMap}).ok,false,"a footage pick cannot pass over the available stronger document without a reason");
const explainedVideoDecision={...unsupportedVideoDecision,whyNotOthers:[{rank:1,reason:"The only reviewed newspaper scan is unreadable at the quoted sentence; the filmed interview is legible and directly attributes the wording."}]};
assert.equal(validateIntentSelection({decision:explainedVideoDecision,shotPlan:plan,offeredOptions:[docCandidate,videoCandidate],map:intentMap}).ok,true,"a concrete source limitation can justify the footage choice");
const pairedBase={...videoCandidate,pairedWithOverlay:true,pairedTreatmentIntent:"document-highlight"},pairedDecision={candidateId:videoCandidate.candidateId,treatmentId:videoCandidate.treatmentId,intentServed:1,pairedWithOverlay:true,pairedTreatmentIntent:"document-highlight",whyNotOthers:[]};
assert.equal(validateIntentSelection({decision:pairedDecision,shotPlan:plan,offeredOptions:[docCandidate,videoCandidate],map:intentMap}).ok,true,JSON.stringify(validateIntentSelection({decision:pairedDecision,shotPlan:plan,offeredOptions:[docCandidate,videoCandidate],map:intentMap})));
assert.equal(validateIntentPair({shotPlan:plan,intentServed:1,base:pairedBase,overlay:{candidateId:"overlay-newspaper",candidateSummary:{mediaType:"image",kind:"document"},treatmentId:"document-highlight"},map:intentMap}).ok,true,"footage with a document inset is assessed as one paired decision");
assert.equal(validateBaseOverlayIntentPairs({baseAllocation:{beats:[{beatId:"quote-beat",opportunityIds:["quote-shot"],candidateId:"c-interview",treatmentId:"video",wordStartMs:0,wordEndMs:1000,rationale:"interview choice [editorial intent option 1; paired overlay intent document-highlight]"}]},overlays:{overlays:[{beatId:"quote-beat",wordStartMs:200,wordEndMs:800,optionId:"inset-document"}]},options:[{optionId:"inset-document",selectedCandidateId:"overlay-newspaper",treatmentId:"document-highlight",kind:"document"}],requirements:[{opportunityId:"quote-shot",beatId:"quote-beat",visualPlan:plan}],map:intentMap}).ok,true,"P07 validates a base and inset as one paired editorial choice");

const mixRegistry={treatments:[{id:"designed-scene",category:"designed",varietyExempt:true},{id:"still-motion",category:"other",varietyExempt:true}]};
const mixCandidates=[{candidateId:"mix-still",mediaType:"image"}],mixBeats=Array.from({length:6},(_,index)=>({beatId:`mix-${index}`,wordStartMs:index*1000,wordEndMs:index*1000+900,candidateId:"mix-still",treatmentId:index<4?"designed-scene":"still-motion",opportunityIds:[`mix-op-${index}`]}));
const mixOptions=new Map(mixBeats.map((beat,index)=>[`${beat.beatId}@${beat.wordStartMs}`,[
  {candidateId:"mix-still",treatmentId:beat.treatmentId,intentFit:{score:index<4?90:20}},
  {candidateId:"mix-still",treatmentId:index<4?"still-motion":"designed-scene",intentFit:{score:index<4?20:90}},
]]));
const mixPlan=planVisualMixRepair({allocation:{beats:mixBeats},unitOptions:mixOptions,candidates:mixCandidates,registry:mixRegistry,targets:{minimumRealVisualShare:0,minimumMovingFootageShare:0,maximumDesignedShare:0.5,maximumGeneratedShare:1},comparableFitBand:12});
assert.equal(mixPlan.swaps.length,0,"mix repair refuses an editorially incomparable swap");
assert.ok(mixPlan.misses.some(row=>row.code==="OUTSIDE_COMPARABLE_INTENT_BAND"&&row.reason.length>=32),"the refused repair records a concrete reason");

const checked=validateEditorialCheck({flags:[{beatId:"quote-beat",optionRank:1,note:"The legible newspaper scan shows the exact attributed words in their original publication."}]},{expectedBeatIds:["quote-beat"]});
assert.equal(checked.ok,true);
let checks=0,redecisions=0;
const initial={beats:[{beatId:"quote-beat",candidateId:"footage",treatmentId:"video"},{beatId:"context-beat",candidateId:"city",treatmentId:"still-motion"}]};
const revisited=await reviewAndRedecideOnce({allocation:initial,check:async()=>{checks++;return {flags:[{beatId:"quote-beat",optionRank:1,note:"The newspaper scan directly shows the source words and has a clear readable line."}]};},redecide:async request=>{redecisions++;assert.deepEqual(request.flaggedBeatIds,["quote-beat"]);return {beats:[{beatId:"quote-beat",candidateId:"newspaper",treatmentId:"document-highlight"},initial.beats[1]]};}});
assert.deepEqual({checks,redecisions,flagged:revisited.redecidedBeatIds},{checks:1,redecisions:1,flagged:["quote-beat"]},"the flagged beat is re-decided exactly once");

const fullMap=loadTreatmentEditorialIntents(root);
assert.deepEqual(findUnmappedQualifiedTreatments({treatments:[{id:"unknown-qualified-treatment",family:"unknown-family",status:"qualified"}],map:fullMap}),[{id:"unknown-qualified-treatment",family:"unknown-family"}],"runtime qualification reports unmapped treatments");
const strongerDefect={problem:"The cut misses a stronger reviewed document option.",severity:"major",class:"stronger-option-missed",cause:"continuity",recommendedAction:"next-shortlist",beatId:"quote-beat",chapterId:"quote-chapter",timestamp:1,timestampEnd:2};
assert.deepEqual(validateCriticDefect(strongerDefect,{verdict:"FAIL",beat:"quote-beat",sample:{chapterId:"quote-chapter",window:[0,3]}}),[],"P12 accepts the stronger-option-missed defect route");

console.log("test_w770_intent_selection: PASS");
