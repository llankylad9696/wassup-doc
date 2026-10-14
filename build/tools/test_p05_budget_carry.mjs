import assert from "node:assert/strict";
import {createP05WallBudget} from "./lib/p05_demand.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const root=makeTestTempDir("p05-budget-carry-");
try{
  const runId="run-v1-"+"a".repeat(64),inputHashes={requirements:"sha256:"+"b".repeat(64)};
  let tick=1000;
  const options={root,runId,inputHashes,budgetMs:50,clock:()=>tick};
  const first=createP05WallBudget(options);
  assert.equal(first.priorSpentMs,0);
  tick+=30;assert.equal(first.remaining(),20);assert.equal(first.close(),30);
  const second=createP05WallBudget(options);
  assert.equal(second.priorSpentMs,30);
  tick+=20;assert.equal(second.expired(),true);assert.equal(second.close(),50);
  const third=createP05WallBudget(options);
  assert.equal(third.priorSpentMs,50);tick+=100;assert.equal(third.close(),50,"an exhausted run cannot buy another wall budget");
  const changed=createP05WallBudget({...options,inputHashes:{requirements:"sha256:"+"c".repeat(64)}});
  assert.equal(changed.priorSpentMs,0,"changed inputs start a distinct budget identity");changed.close();
  console.log("P05 budget carry tests passed");
}finally{removeTempDirSafe(root);}
