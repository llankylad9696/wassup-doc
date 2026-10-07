import {qualifyGeminiPAudio} from "./lib/gemini_p_audio_qualification.mjs";
const get=(name,fallback=null)=>{const index=process.argv.indexOf(name);return index>=0?process.argv[index+1]??fallback:fallback;};
const result=await qualifyGeminiPAudio({root:get("--root",process.cwd()),manifestPath:get("--manifest"),spendAuthorityPath:get("--spend-authority","build/config/standing_user_authorizations.json"),maxRequests:Number(get("--max-requests",8)),maxUsd:Number(get("--max-usd",0)),live:process.argv.includes("--live")});
process.stdout.write(`${JSON.stringify(result)}\n`);process.exitCode=result.exitCode;
