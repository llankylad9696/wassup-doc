import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {codexAccountIds,codexAccountHome,codexCooldownMarker} from "./lib/codex_accounts.mjs";
import {selectCodexAccounts} from "./lib/codex_text_client.mjs";

const login={auth_mode:"chatgpt",OPENAI_API_KEY:null,tokens:{access_token:"fixture-token"}};
const auth=(home,id)=>{const dir=codexAccountHome(id,{homeDir:home});fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,"auth.json"),JSON.stringify(login));};
test("registry selection skips logged-out homes and rotates all three valid logins",async()=>{
  const root=makeTestTempDir("codex-accounts"),home=path.join(root,"home");
  try{
    const ids=codexAccountIds();assert.deepEqual(ids,["codex-a","codex-b","codex-c"]);
    auth(home,ids[0]);auth(home,ids[2]);fs.mkdirSync(path.join(codexAccountHome(ids[1],{homeDir:home}),"sessions"),{recursive:true});
    let selected=await selectCodexAccounts({root,homeDir:home});assert.deepEqual(selected.map(row=>row.id),[ids[0],ids[2]]);
    auth(home,ids[1]);fs.rmSync(path.join(root,".tmp","codex_rr"));
    const first=[];for(let i=0;i<3;i++)first.push((await selectCodexAccounts({root,homeDir:home}))[0].id);
    assert.deepEqual(first,ids);
    fs.writeFileSync(path.join(root,".tmp","codex_homes"),`${codexAccountHome(ids[2],{homeDir:home})}\n`);
    assert.deepEqual((await selectCodexAccounts({root,homeDir:home})).map(row=>row.id).sort(),[ids[0],ids[2]]);
  }finally{removeTempDirSafe(root);}
});
test("cooldown markers are distinct for each registered account",async()=>{
  const root=makeTestTempDir("codex-cooldowns"),home=path.join(root,"home");
  try{
    const ids=codexAccountIds();for(const id of ids)auth(home,id);
    const markers=ids.map(id=>codexCooldownMarker(root,id,{homeDir:home}));assert.equal(new Set(markers).size,ids.length);
    fs.mkdirSync(path.dirname(markers[2]),{recursive:true});fs.writeFileSync(markers[2],new Date(Date.now()+60000).toISOString());
    const selection=await selectCodexAccounts({root,homeDir:home,detailed:true});assert.deepEqual(selection.accounts.map(row=>row.id),ids.slice(0,2));assert.deepEqual(selection.cooldownAccountIds,[ids[2]]);
  }finally{removeTempDirSafe(root);}
});
test("production account identities appear only in the registry and tests",()=>{
  const root=new URL("./",import.meta.url);
  const inspect=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(entry.isDirectory()){if(entry.name!=="fixtures")inspect(path.join(dir,entry.name));continue;}
    if(!entry.name.endsWith(".mjs")||entry.name.startsWith("test_")||entry.name.startsWith("shadow_")||entry.name==="codex_accounts.mjs")continue;
    const file=path.join(dir,entry.name);assert.doesNotMatch(fs.readFileSync(file,"utf8"),/codex-b|\.codex-b/,`${file} duplicates an account literal`);
  }};
  inspect(fileURLToPath(root));
});
