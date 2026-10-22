import path from "node:path";
import {pathToFileURL} from "node:url";
import fs from "node:fs";
import crypto from "node:crypto";
import {runPStage} from "./lib/p_stage_runtime.mjs";
import {readRetainedS05,adaptRetainedS05,validateNarrationAlignment,writeNarrationAlignmentArtifact,assertNarrationTimingSource} from "./lib/narration_alignment.mjs";
import {readCurrentInputBinding} from "./lib/episode_intake.mjs";
import {canonicalJson} from "./lib/p00_context.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {rereadMismatchedParagraphs} from "./lib/narration_reread.mjs";

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const wordsOf = value => String(value || "").toLocaleLowerCase("en-GB").match(/[\p{L}\p{N}]+(?:[.,][\p{N}]+)?(?:['’][\p{L}\p{N}]+)*/gu) || [];
const NUMBER_WORDS = new Map([...Object.entries({zero:0,oh:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90,hundred:100,thousand:1000,million:1000000,billion:1000000000,first:1,second:2,third:3,fourth:4,fifth:5,sixth:6,seventh:7,eighth:8,ninth:9,tenth:10,eleventh:11,twelfth:12,thirteenth:13,fourteenth:14,fifteenth:15,sixteenth:16,seventeenth:17,eighteenth:18,nineteenth:19,twentieth:20,thirtieth:30,fortieth:40,fiftieth:50,sixtieth:60,seventieth:70,eightieth:80,ninetieth:90}), ...Array.from({length:10},(_,digit)=>[String(digit),digit])]);
const ORDINAL_WORDS = new Set(["first","second","third","fourth","fifth","sixth","seventh","eighth","ninth","tenth","eleventh","twelfth","thirteenth","fourteenth","fifteenth","sixteenth","seventeenth","eighteenth","nineteenth","twentieth","thirtieth","fortieth","fiftieth","sixtieth","seventieth","eightieth","ninetieth"]);
const isNumberToken = value => NUMBER_WORDS.has(value) || /^\d+(?:\.\d+)?$/u.test(value);
const isNumericLiteral = value => /^\d+(?:\.\d+)?$/u.test(value);
const isYearJoiner = (tokens,index) => [19,20].includes(NUMBER_WORDS.get(tokens[index-3]?.value))
  && NUMBER_WORDS.get(tokens[index-2]?.value)>=20 && NUMBER_WORDS.get(tokens[index-2]?.value)<100
  && NUMBER_WORDS.get(tokens[index-1]?.value)<10 && [19,20].includes(NUMBER_WORDS.get(tokens[index+1]?.value));
const NUMBER_BREAK = "qqnumberbreakqq", DECADE_DIGITS = {twenties: 2, thirties: 3, forties: 4, fifties: 5, sixties: 6, seventies: 7, eighties: 8, nineties: 9};
const fractionDigits = words => words.trim().split(/\s+/u).map(word => NUMBER_WORDS.get(word.toLowerCase())).join("");
export function comparableWords(rows) {
  const raw = rows.flatMap((row, rowIndex) => wordsOf(String(row.text || "")
    .replace(/\$([\d,]+(?:\.\d{1,2})?)/gu, (_match, amount) => `${amount}${/\b(?:million|billion|trillion)\b/iu.test(String(rows[rowIndex + 1]?.text || "")) ? "" : " dollars"}`)
    // Every fraction digit counts: "one point zero four billion" is 1.04 billion (EP001 2026-10-22 parsed it as 5 billion).
    .replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety) (zero|one|two|three|four|five|six|seven|eight|nine) point((?: (?:zero|one|two|three|four|five|six|seven|eight|nine))+)\b/giu, (_match, tens, units, fraction) => `${NUMBER_WORDS.get(tens.toLowerCase()) + NUMBER_WORDS.get(units.toLowerCase())}.${fractionDigits(fraction)}`)
    .replace(/\b(\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety) point((?: (?:zero|one|two|three|four|five|six|seven|eight|nine))+)\b/giu, (_match, whole, fraction) => `${NUMBER_WORDS.get(whole.toLowerCase()) ?? whole}.${fractionDigits(fraction)}`)
    // "the nineteen thirties" is what a recogniser writes as "1930s".
    .replace(/\b(eighteen|nineteen|twenty) (twenties|thirties|forties|fifties|sixties|seventies|eighties|nineties)\b/giu, (_match, century, decade) => `${NUMBER_WORDS.get(century.toLowerCase())}${DECADE_DIGITS[decade.toLowerCase()]}0s`)
    .replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten) and a quarter\b/giu, (_match, whole) => `${NUMBER_WORDS.get(whole.toLowerCase())}.25`)
    .replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten) and a half\b/giu, (_match, whole) => `${NUMBER_WORDS.get(whole.toLowerCase())}.5`)
    .replace(/\b(\d+)(?:st|nd|rd|th)\b/gu, "$1")
    .replace(/(?<=\d),(?=\d{3}\b)/gu, "")
    // Spoken punctuation ends a number: "June nineteen thirty-four, five thousand two hundred eighteen" is 1934 then 5218 (one group gave 3059).
    .replace(/[,;:!?]+(?=\s|$)|\.(?=\s|$)/gu, ` ${NUMBER_BREAK} `)
    .replace(/(?<=\d)(?=\p{L})|(?<=\p{L})(?=\d)/gu, " ").replace(/%/gu, " percent ")).flatMap(sourceWord => {
    const source = sourceWord.replace(/['’]/gu, "");
    const normalizedSource = ({center:"centre", centers:"centres", centered:"centred", centering:"centring", color:"colour", colors:"colours", colored:"coloured", coloring:"colouring", honor:"honour", honored:"honoured", honoring:"honouring", labor:"labour", traveled:"travelled", traveling:"travelling", theater:"theatre", theaters:"theatres", ton:"tonne", tons:"tonnes", crow:"crowe", powerplant:"power plant", nonindustrial:"non industrial", storey:"story", storeys:"stories", authorized:"authorised", authorizes:"authorises", authorization:"authorisation"})[source] || source;
    const normalized = normalizedSource.split(/\s+/u).map(word => /^\d+(?:st|nd|rd|th)$/u.test(word) ? word.replace(/(?:st|nd|rd|th)$/u, "") : word);
    return normalized.map(value => ({value, rowIndex}));
  }));
  const normalized = [];
  for (let index = 0; index < raw.length;) {
    if (raw[index].value === NUMBER_BREAK) { index++; continue; }
    if (raw[index].value === "and" && isNumberToken(raw[index - 1]?.value) && isNumberToken(raw[index + 1]?.value)
      && !(isNumericLiteral(raw[index - 1].value) && isNumericLiteral(raw[index + 1].value)) && !isYearJoiner(raw,index)) { index++; continue; }
    if (!isNumberToken(raw[index].value)) { normalized.push({value:raw[index].value,startIndex:raw[index].rowIndex,endIndex:raw[index].rowIndex}); index++; continue; }
    if (ORDINAL_WORDS.has(raw[index].value)) { normalized.push({value:String(NUMBER_WORDS.get(raw[index].value)),startIndex:raw[index].rowIndex,endIndex:raw[index].rowIndex}); index++; continue; }
    const group = [];
    const groupStart = index;
    const startIndex = raw[index].rowIndex;
    while (index < raw.length && (isNumberToken(raw[index].value) || raw[index].value === "and" && isNumberToken(raw[index - 1]?.value) && isNumberToken(raw[index + 1]?.value)
      && !(isNumericLiteral(raw[index - 1].value) && isNumericLiteral(raw[index + 1].value)) && !isYearJoiner(raw,index)
      // A comma after a scale word continues the number: "forty-eight million, eight hundred ninety thousand, ..." is one amount.
      || raw[index].value === NUMBER_BREAK && ["thousand", "million", "billion"].includes(raw[index - 1]?.value) && isNumberToken(raw[index + 1]?.value || ""))) {
      const prior = raw[index - 1];
      if (group.length > 0 && /^\d+$/u.test(raw[index].value) && /^\d+$/u.test(prior?.value || "") && raw[index].rowIndex !== prior.rowIndex) break;
      if (raw[index].value !== "and" && raw[index].value !== NUMBER_BREAK) group.push(NUMBER_WORDS.get(raw[index].value) ?? Number(raw[index].value));
      index++;
    }
    if (raw[groupStart - 1]?.value === "minute" && group.length === 3) {
      normalized.push({value:`${group[0]}${group[1] + group[2]}`,startIndex,endIndex:raw[index - 1].rowIndex});
    } else if (group.length >= 2 && group[0] >= 10 && group[0] <= 20 && (group[1] >= 20 && group[1] < 100 || group[1] === 0)) {
      normalized.push({value:String(group[0] * 100 + group.slice(1).reduce((sum, value) => sum + value, 0)),startIndex,endIndex:raw[index - 1].rowIndex});
    } else {
      let total = 0, current = 0;
      for (const value of group) {
        if (value === 100) current = Math.max(1, current) * 100;
        else if (value >= 1000) { total += Math.max(1, current) * value; current = 0; }
        else if (value >= 20) current += value;
        else if (value < 10 && current >= 20) current += value;
        else if (value >= 10) { total += current; current = value; }
        else current += value;
      }
      normalized.push({value:String(total + current),startIndex,endIndex:raw[index - 1].rowIndex});
    }
  }
  const merged=[];
  for(const row of normalized){
    const prior=merged.at(-1);
    if(rows.length>1&&prior?.endIndex===row.startIndex&&/^\d+$/u.test(prior.value)&&/^\d+$/u.test(row.value)){prior.value+=row.value;prior.endIndex=row.endIndex;}
    else merged.push(row);
  }
  return merged;
}
function sameNarrationWord(actual, expected) {
  if (actual === expected) return true;
  const stem = value => value.replace(/(?:ing|ed|es|s)$/u, "");
  return stem(actual) === stem(expected) && stem(actual).length >= 4;
}
function audioChannels(bytes) {
  for (let index=0; index+4<bytes.length; index++) {
    if (bytes[index]!==0xff || (bytes[index+1]&0xe0)!==0xe0) continue;
    const version=(bytes[index+1]>>3)&3, layer=(bytes[index+1]>>1)&3, mode=(bytes[index+3]>>6)&3;
    if (version===1 || layer===0) continue;
    return mode===3?1:2;
  }
  return null;
}
function matchBeatAt(byText,expected,start){
  let inputIndex=start,expectedIndex=0;
  while(inputIndex<byText.length&&expectedIndex<expected.length){
    if(sameNarrationWord(byText[inputIndex].value,expected[expectedIndex])){inputIndex++;expectedIndex++;continue;}
    const value=byText[inputIndex].value;
    if(expected[expectedIndex]==="dollars"&&isNumberToken(expected[expectedIndex-1]||"")){expectedIndex++;continue;}
    if(["a","an","the"].includes(value)&&(byText[inputIndex+1]?.value===value||value===expected[expectedIndex-1])){inputIndex++;continue;}
    break;
  }
  return {inputIndex,expectedIndex};
}
// ASR tolerance (EP001 2026-10-22: nine false mismatches sent P02 into futile AI33 re-reads of unchanged audio; the number parser
// fixes above removed six, "damsite" heard "dam site" and "wait" heard "weight" remained). Used only when the exact ordered match
// fails: a numeric run matches only an equal run or one with the same total ("15946" heard "15000 946"), so a wrong number still
// fails; a compound may match two heard words; and at most floor(6%) other word errors per beat, never more than two in a row, are
// accepted (a short beat gets none). A wrong, missing or extra sentence still fails (long error runs, unassigned words).
const NUMERIC_TOKEN=/^\d+(?:\.\d+)?$/u;
export const ASR_TOLERANCE=Object.freeze({errorRate:0.06,maxConsecutiveErrors:2,searchStarts:8});
function collapseNumericRuns(values){
  const out=[];
  values.forEach((value,index)=>{const num=NUMERIC_TOKEN.test(value),prior=out.at(-1);if(num&&prior?.num&&prior.to===index-1){prior.to=index;prior.value+=` ${value}`;}else out.push({value,num,from:index,to:index});});
  return out;
}
function alignBeatTolerant(heard,expected,start){
  const m=expected.length,n=Math.min(heard.length-start,Math.ceil(m*1.25)+6);
  if(m===0||n<=0)return null;
  const total=run=>run.value.split(" ").reduce((sum,value)=>sum+Number(value),0);
  const same=(h,e)=>h.num&&e.num?h.value===e.value||Math.abs(total(h)-total(e))<1e-9:!h.num&&!e.num&&sameNarrationWord(h.value,e.value);
  const INF=Number.POSITIVE_INFINITY,cost=Array.from({length:m+1},()=>new Array(n+1).fill(INF)),move=Array.from({length:m+1},()=>new Array(n+1).fill(null));
  cost[0][0]=0;
  for(let i=0;i<=m;i++)for(let j=0;j<=n;j++){
    const here=cost[i][j];if(here===INF)continue;
    const relax=(ni,nj,add,op)=>{if(ni<=m&&nj<=n&&here+add<cost[ni][nj]){cost[ni][nj]=here+add;move[ni][nj]={i,j,op};}};
    // A number is never a tolerated error: no numeric substitution, deletion or insertion (a wrong year still fails).
    if(i<m&&j<n){const matched=same(heard[start+j],expected[i]);if(matched||!(heard[start+j].num&&expected[i].num))relax(i+1,j+1,matched?0:1,matched?"match":"sub");}
    if(i<m&&j+1<n&&!expected[i].num&&!heard[start+j].num&&!heard[start+j+1].num&&`${heard[start+j].value}${heard[start+j+1].value}`===expected[i].value)relax(i+1,j+2,0,"compound");
    if(i<m&&j>0&&!expected[i].num)relax(i+1,j,1,"del");
    if(j<n&&i>0&&!heard[start+j].num)relax(i,j+1,1,"ins");
  }
  const budget=Math.floor(m*ASR_TOLERANCE.errorRate);let best=null;
  for(let j=1;j<=n;j++)if(cost[m][j]<=budget&&(!best||cost[m][j]<best.cost))best={cost:cost[m][j],end:j};
  if(!best)return null;
  const ops=[];for(let i=m,j=best.end;i>0||j>0;){const step=move[i][j];if(!step)return null;ops.unshift({op:step.op,expected:step.i<i?expected[step.i]:null,heard:step.j<j?heard[start+step.j]:null});i=step.i;j=step.j;}
  let run=0,maxRun=0;for(const row of ops){run=["sub","del","ins"].includes(row.op)?run+1:0;maxRun=Math.max(maxRun,run);}
  if(maxRun>ASR_TOLERANCE.maxConsecutiveErrors)return null;
  if(ops[0]?.op!=="match"&&ops[0]?.op!=="compound")return null;
  const differences=ops.filter(row=>row.op!=="match"||row.expected?.num&&row.heard?.num&&row.expected.value!==row.heard.value).map(row=>({op:row.op,expected:row.expected?.value??null,heard:row.heard?.value??null}));
  return {endRun:start+best.end-1,cost:best.cost,differences};
}
export function mapBeatSpans(pkg, alignment, {onTolerated=row=>process.stderr.write(`P02_ASR_TOLERATED ${JSON.stringify(row)}\n`)}={}) {
  const byText=comparableWords(alignment.words),heardRuns=collapseNumericRuns(byText.map(row=>row.value));
  const spans=[],mismatches=[];let cursor=0;
  for (const beat of pkg.beats) {
    const expected=comparableWords([{text:beat.narration}]).map(row=>row.value);
    if (!expected.length) throw Object.assign(new Error(`beat ${beat.beatId} has no matchable narration words`),{code:"MISSING_FIELD"});
    let found=-1,foundEnd=-1,best={matched:-1,inputIndex:-1};
    for(let start=0;start<byText.length;start++) {
      if(byText[start].startIndex<cursor) continue;
      const match=matchBeatAt(byText,expected,start);
      if(match.expectedIndex===expected.length){found=start;foundEnd=match.inputIndex-1;break;}
      if(match.expectedIndex>best.matched)best={matched:match.expectedIndex,inputIndex:match.inputIndex};
    }
    if(found<0){
      const firstRun=heardRuns.findIndex(run=>byText[run.from].startIndex>=cursor),expectedRuns=collapseNumericRuns(expected);
      for(let run=Math.max(0,firstRun);firstRun>=0&&run<Math.min(heardRuns.length,firstRun+ASR_TOLERANCE.searchStarts);run++){
        const tolerant=alignBeatTolerant(heardRuns,expectedRuns,run);
        if(tolerant){found=heardRuns[run].from;foundEnd=heardRuns[tolerant.endRun].to;onTolerated({beatId:beat.beatId,cost:tolerant.cost,differences:tolerant.differences});break;}
      }
    }
    if(found<0){const heard=best.inputIndex>=0?byText[best.inputIndex]:undefined,index=Math.max(0,best.matched);mismatches.push({beatId:beat.beatId,expectedWordIndex:index,expectedWord:expected[index]??null,heardWord:heard?.value??null,heardAtMs:heard?alignment.words[heard.startIndex].startMs:null,narration:String(beat.narration??"")});continue;}
    const start=alignment.words[byText[found].startIndex],end=alignment.words[byText[foundEnd].endIndex];
    spans.push({beatId:beat.beatId,startWordId:start.wordId,endWordId:end.wordId,startMs:start.startMs,endMs:end.endMs});
    cursor=byText[foundEnd].endIndex+1;
  }
  if(mismatches.length){const first=mismatches[0];throw Object.assign(new Error(`P02 narration differs from the script (no ordered narration word mapping) in ${mismatches.length} beat(s); first: beat ${first.beatId} script word ${first.expectedWordIndex+1} "${first.expectedWord}" was heard as ${first.heardWord===null?"nothing":`"${first.heardWord}"`}${first.heardAtMs===null?"":` at ${first.heardAtMs} ms`}`),{code:"COVERAGE_BLOCK",narrationMismatches:mismatches,matchedBeatSpans:spans});}
  const assigned=new Set();for(const span of spans){const start=Number(span.startWordId.slice(2))-1,end=Number(span.endWordId.slice(2))-1;for(let index=start;index<=end;index++)assigned.add(index);}
  const unassignedWordRanges=[];for(let index=0;index<alignment.words.length;){if(assigned.has(index)){index++;continue;}const start=index;while(index+1<alignment.words.length&&!assigned.has(index+1))index++;const end=index;unassignedWordRanges.push({startWordId:alignment.words[start].wordId,endWordId:alignment.words[end].wordId,count:end-start+1});index++;}
  if(unassignedWordRanges.length)throw Object.assign(new Error(`P02 narration alignment contains unassigned transcript word ranges: ${JSON.stringify(unassignedWordRanges)}`),{code:"COVERAGE_BLOCK",unassignedWordRanges});
  return spans;
}
export function writeNarrationQaReport({root,episode,runId,audioSha256,mismatches}={}){
  const relative=`build/runtime/pipeline/${episode}/runs/${runId}/narration_qa.json`,file=path.join(root,relative);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,`${JSON.stringify({schemaVersion:"NarrationQaReportV1",episodeId:episode,runId,status:"MISMATCH",audioSha256,mismatchCount:mismatches.length,mismatches},null,2)}\n`);
  return relative;
}
function deriveChapterSpans(pkg, beatWordSpans) {
  const byBeat=new Map(beatWordSpans.map(row=>[row.beatId,row]));
  if(!Array.isArray(pkg.chapters)||!pkg.chapters.length) throw Object.assign(new Error("P02 requires retained script chapters"),{code:"COVERAGE_BLOCK"});
  return pkg.chapters.map(chapter=>{
    const rows=chapter.beatIds.map(id=>byBeat.get(id));
    if(!rows.length||rows.some(row=>!row)) throw Object.assign(new Error(`chapter ${chapter.chapterId} has an unmapped beat`),{code:"COVERAGE_BLOCK"});
    return {chapterId:chapter.chapterId,startWordId:rows[0].startWordId,endWordId:rows.at(-1).endWordId,startMs:rows[0].startMs,endMs:rows.at(-1).endMs};
  });
}
export async function produceP02(context){
  const retained=readRetainedS05({root:context.root,episode:context.episode});
  const scriptPackage=JSON.parse(fs.readFileSync(path.join(context.root,"scripts",context.episode,"script_package.v2.json"),"utf8"));
  const preliminary=adaptRetainedS05({transcript:retained.transcript,audio:retained.audio,chapters:[],episodeId:context.episode,engineCommit:context.runConfig.engineCommit});
  let beatWordSpans;
  try{beatWordSpans=mapBeatSpans(scriptPackage,preliminary);}
  catch(error){
    if(!Array.isArray(error?.narrationMismatches))throw error;
    writeNarrationQaReport({root:context.root,episode:context.episode,runId:context.runId,audioSha256:retained.audio.sha256,mismatches:error.narrationMismatches});
    const reread=await (context.services?.narrationReread||rereadMismatchedParagraphs)({context,scriptPackage,retained,error,comparableWords,mapBeatSpans});
    if(reread?.status==="PUBLISHED")throw Object.assign(new Error(`P02 narration re-read of ${reread.paragraphCount} paragraph(s) was verified by AssemblyAI and published as job revision ${reread.revision.number} (${reread.revision.directory}); the episode resumes after the supervisor adopts the revision`),{code:"COVERAGE_BLOCK",narrationMismatches:error.narrationMismatches,narrationReread:reread});
    error.narrationReread=reread;throw error;
  }
  const chapterWordSpans=deriveChapterSpans(scriptPackage,beatWordSpans);
  const chapters=chapterWordSpans.map(({chapterId,startMs,endMs,startWordId,endWordId})=>({chapterId,startMs,endMs,startWordId,endWordId}));
  const artifact=adaptRetainedS05({transcript:retained.transcript,audio:retained.audio,chapters,episodeId:context.episode,engineCommit:context.runConfig.engineCommit});
  const validation=validateNarrationAlignment(artifact,{episodeId:context.episode,expectedAudioHash:retained.audio.sha256});if(!validation.valid)throw new Error(`retained alignment invalid: ${validation.errors.join("; ")}`);
  const binding=readCurrentInputBinding(context.root),episodeIntake=JSON.parse(fs.readFileSync(path.join(context.root,"build","intake",`${context.episode}.json`),"utf8"));
  const audioPath=episodeIntake.inputs?.audio?.file,audioFile=path.resolve(context.root,audioPath),audioBytes=fs.readFileSync(audioFile);
  if(!binding||binding.episode!==context.episode||audioPath!==binding.audio?.path||binding.audio?.sha256!==sha256(audioBytes)||retained.audioFile!==audioFile)throw Object.assign(new Error("P02 retained audio does not match the current intake binding"),{code:"NARRATION_ALIGNMENT_AUDIO_MISMATCH"});
  const channels=retained.transcript.channels??retained.transcript.audio?.channels??audioChannels(audioBytes);
  if(!Number.isSafeInteger(channels)||channels<1)throw Object.assign(new Error("P02 cannot establish the retained audio channel count"),{code:"MISSING_FIELD"});
  const audioInput={audioPath,audioSha256:sha256(audioBytes),sampleRateHz:retained.audio.sampleRateHz,channels,durationMs:retained.audio.durationMs,
    bindingHash:sha256(Buffer.from(canonicalJson({episode:binding.episode,jobId:binding.jobId,audio:binding.audio,transcriptSha256:sha256(fs.readFileSync(path.join(context.root,"videos",context.episode,"build","transcript","audio.json")))}),"utf8"))};
  const envelope={schemaVersion:"P02NarrationAlignmentV1",audioInput,beatWordSpans,chapterWordSpans};
  const envelopeSchema=JSON.parse(fs.readFileSync(new URL("../schemas/P02NarrationAlignmentV1.schema.json",import.meta.url),"utf8"));
  const envelopeErrors=validateSchema(envelope,envelopeSchema);if(envelopeErrors.length)throw Object.assign(new Error(`P02 retained-audio binding failed schema validation: ${envelopeErrors.join("; ")}`),{code:"SCHEMA_MISMATCH"});
  const outputPath=writeNarrationAlignmentArtifact({root:context.root,episode:context.episode,artifact});assertNarrationTimingSource({root:context.root,episode:context.episode,expectedAudioHash:retained.audio.sha256});const rel=path.relative(context.root,outputPath).replaceAll("\\","/");
  const words=artifact.words;const requirement={schemaVersion:1,episodeId:context.episode,alignmentHash:artifact.provenance.inputFingerprint,inputFingerprint:artifact.provenance.inputFingerprint,wordFrontier:{firstWordId:words[0]?.wordId,lastWordId:words.at(-1)?.wordId,wordCount:words.length}};
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}`;
  return {outputs:[{role:"narration-alignment",relativePath:rel,payload:artifact,schema:"NarrationAlignmentV1"},{role:"alignment-binding",relativePath:`${base}/alignment_binding.json`,payload:envelope,schema:"P02NarrationAlignmentV1"},{role:"alignment-receipt",relativePath:`${base}/alignment_receipt.json`,payload:requirement,schema:"RequirementDerivationReceiptV1"}],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const r=await runPStage({stageId:"P02",argv,produce:produceP02});return r.status==="COMPLETE"?0:r.status==="DEFERRED"||r.status==="BACKOFF"?75:1;}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
