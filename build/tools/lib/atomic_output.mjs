import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export function atomicWriteText(file, text) {
  const bytes=String(text);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  let temp=`${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temp,bytes,{encoding:"utf8",flag:"wx"});
    fs.renameSync(temp,file);
    temp=null;
  } finally {
    if(temp)try{fs.rmSync(temp,{force:true});}catch{}
  }
}

export function atomicWriteJson(file, value) {
  atomicWriteText(file,`${JSON.stringify(value,null,2)}\n`);
}
