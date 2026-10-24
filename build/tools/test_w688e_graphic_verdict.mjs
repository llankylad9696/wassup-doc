import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {createP05ClaudeBatchJudge,createP05JudgementCache,parseP05JudgeAnswer,P05_GEMINI_ANSWER_SCHEMA,P05_GEMINI_JUDGE_MODEL,P05_JUDGE_FLAGS,P05_JUDGE_MODEL} from "./lib/p05_claude_judge.mjs";
import {BORROW_HARD_FLAGS} from "./lib/section_borrow.mjs";

const root=fs.realpathSync(makeTestTempDir("w688e-graphic-verdict")),episode="EP688";
try{
  fs.mkdirSync(path.join(root,"build/config"),{recursive:true});
  fs.writeFileSync(path.join(root,"build/config/llm_routing.json"),JSON.stringify({claudeDesktop:{maxInputTokensPerRequest:90000}}));
  const sheetPath=path.join(root,"candidate.jpg");fs.writeFileSync(sheetPath,Buffer.from("fixture image"));
  const requirement={opportunityId:"graphic-content-test",purpose:"show the historical event"};
  const candidate={candidateId:"graphic-candidate",providerId:"fixture"};
  const sheet={path:sheetPath,sha256:"a".repeat(64),width:1,height:1,layout:"still",sceneIndexes:null};
  const items=[{candidateId:candidate.candidateId,candidateHash:"b".repeat(64),sheet}];
  const makeAnswer=overrides=>JSON.stringify({verdicts:[{candidateId:candidate.candidateId,grade:"IDEAL",score:92,graphic:"none",nonFocal:true,flags:[],reason:"a relevant historical image",...overrides}]});
  const parse=text=>parseP05JudgeAnswer({text,requirement,items})[0];

  const graphic=parse(makeAnswer({graphic:"graphic",nonFocal:false}));
  assert.equal(graphic.status,"VALUE");
  assert.equal(graphic.grade,"REJECT");
  assert(graphic.flags.includes("graphic-content"));

  const mild=parse(makeAnswer({grade:"SUBSTITUTE",score:78,graphic:"mild",nonFocal:true}));
  assert.equal(mild.grade,"SUBSTITUTE");
  assert(!mild.flags.includes("graphic-content-focal"));

  const missingGraphicAnswer=JSON.parse(makeAnswer({}));delete missingGraphicAnswer.verdicts[0].graphic;
  const missingGraphic=parse(JSON.stringify(missingGraphicAnswer));
  assert.equal(missingGraphic.status,"UNKNOWN");
  assert.match(missingGraphic.reason,/missing or malformed/);

  const baseRow={candidate,requirement,sheet,judgementKey:"w688e-gemini-graphic"};
  const context={root,episode,runId:"run-w688e-graphic"};
  const claude=createP05ClaudeBatchJudge({
    context,
    cache:createP05JudgementCache({root,episode}),
    transport:async()=>({text:makeAnswer({graphic:"graphic",nonFocal:false}),requestId:"claude-graphic"}),
    geminiTransport:null,
    estimate:()=>1000,
  });
  const [claudeAssessment]=await claude([{...baseRow,judgementKey:"w688e-claude-graphic"}]);
  assert.equal(claudeAssessment.model,P05_JUDGE_MODEL);
  assert.equal(claudeAssessment.grade,"REJECT");
  assert(claudeAssessment.flags.includes("graphic-content"));
  // EP001 P05 2026-10-24: a graphic REJECT failed PipelineArtifactSetV1 because the schema enum lacked the judge's graphic flags.
  const flagEnum=JSON.parse(fs.readFileSync(new URL("../schemas/CandidateCheckV1.schema.json",import.meta.url),"utf8")).properties.visualAssessment.properties.flags.items.enum;
  for(const flag of P05_JUDGE_FLAGS)assert(flagEnum.includes(flag),`CandidateCheckV1 visualAssessment.flags must admit judge flag ${flag}`);
  for(const flag of claudeAssessment.flags)assert(flagEnum.includes(flag),flag);
  assert(BORROW_HARD_FLAGS.has("graphic-content")&&BORROW_HARD_FLAGS.has("graphic-content-focal"),"a graphic reject is never section-borrowed");

  assert(P05_GEMINI_ANSWER_SCHEMA.properties.verdicts.items.required.includes("graphic"));
  assert(P05_GEMINI_ANSWER_SCHEMA.properties.verdicts.items.required.includes("nonFocal"));
  const gemini=createP05ClaudeBatchJudge({
    context,
    cache:createP05JudgementCache({root,episode}),
    transport:async()=>{throw new Error("Gemini verdict should not call Haiku");},
    geminiTransport:async input=>{
      assert.equal(input.responseJsonSchema,P05_GEMINI_ANSWER_SCHEMA);
      return {text:JSON.stringify({verdicts:[{index:1,candidateId:candidate.candidateId,grade:"IDEAL",score:92,graphic:"graphic",nonFocal:false,flags:[],reason:"focal graphic imagery"}]}),routeProvenance:{requestId:"gemini-graphic"}};
    },
    estimate:()=>1000,
  });
  const [geminiAssessment]=await gemini([baseRow]);
  assert.equal(geminiAssessment.model,P05_GEMINI_JUDGE_MODEL);
  assert.equal(geminiAssessment.grade,"REJECT");
  assert(geminiAssessment.flags.includes("graphic-content"));
  console.log("W688e graphic verdict tests passed");
}finally{removeTempDirSafe(root);}
