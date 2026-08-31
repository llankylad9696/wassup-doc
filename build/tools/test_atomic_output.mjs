#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {atomicWriteJson} from "./lib/atomic_output.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"wassup-atomic-output-")),file=path.join(root,"build","media_plan.json");
try {
  atomicWriteJson(file,{version:1});
  assert.deepEqual(JSON.parse(fs.readFileSync(file,"utf8")),{version:1});
  atomicWriteJson(file,{version:2,items:["complete"]});
  assert.deepEqual(JSON.parse(fs.readFileSync(file,"utf8")),{version:2,items:["complete"]});
  const cyclic={version:3};cyclic.self=cyclic;
  assert.throws(()=>atomicWriteJson(file,cyclic),/circular/i);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,"utf8")),{version:2,items:["complete"]},"serialization failure cannot replace current evidence");
  assert.equal(fs.readdirSync(path.dirname(file)).some(name=>name.endsWith(".tmp")),false,"atomic writer leaves no temporary evidence");
} finally { fs.rmSync(root,{recursive:true,force:true}); }
console.log("ATOMIC OUTPUT PASS");
