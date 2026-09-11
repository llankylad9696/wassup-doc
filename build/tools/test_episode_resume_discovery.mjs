import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { episodeFrom } from "./lib/stage_journal.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"wassup-resume-discovery-"));
const write=(relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value));};
try {
  write("production/jobs/job-a/job.json",{jobId:"job-a",episode:"EP321",state:{status:"ready"}});
  assert.equal(episodeFrom(root),"EP321");
  write("build/intake/current_input_binding.json",{schemaVersion:1,episode:"EP321",jobId:"job-a"});
  assert.equal(episodeFrom(root),"EP321");
  assert.equal(episodeFrom(root,"ep999"),"EP999");

  write("production/jobs/job-b/job.json",{jobId:"job-b",episode:"EP322",state:{status:"ready"}});
  assert.throws(()=>episodeFrom(root),/persisted state conflicts/);
  fs.rmSync(path.join(root,"production","jobs","job-b"),{recursive:true,force:true});

  fs.writeFileSync(path.join(root,"production","jobs","job-a","job.json"),"{bad json");
  assert.throws(()=>episodeFrom(root),/job\.json is malformed/);
  console.log("episode resume discovery tests PASS");
} finally {
  fs.rmSync(root,{recursive:true,force:true});
}
