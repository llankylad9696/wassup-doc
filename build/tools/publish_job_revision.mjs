#!/usr/bin/env node
import {publishJobRevision} from "./lib/job_revision.mjs";

const args=process.argv.slice(2),value=key=>{const index=args.indexOf(key);return index<0?"":args[index+1]||"";};
const required=["--job-id","--episode","--revision","--reason","--audio","--script","--transcript"];
for(const key of required)if(!value(key))throw new Error(`Usage requires ${key}`);
const result=publishJobRevision({root:process.cwd(),jobId:value("--job-id"),episode:value("--episode"),revision:Number(value("--revision")),reason:value("--reason"),audio:value("--audio"),script:value("--script"),transcript:value("--transcript"),sot:value("--sot")||null,structure:value("--structure")||null});
console.log(`JOB REVISION PUBLISHED: ${result.directory} (${(result.validation.alignment.score*100).toFixed(2)}% script/audio alignment)`);
