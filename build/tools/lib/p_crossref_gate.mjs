// P11 cross-reference of rendered text against the chapter's retained words and bound data.
const SMALL = {zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19,twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90};
const SCALE={hundred:100,thousand:1e3,million:1e6,billion:1e9};
const ORDINAL={first:"one",third:"three",fourth:"four",fifth:"five",sixth:"six",seventh:"seven",eighth:"eight",ninth:"nine",tenth:"ten",eleventh:"eleven",twelfth:"twelve",thirteenth:"thirteen",fourteenth:"fourteen",fifteenth:"fifteen",sixteenth:"sixteen",seventeenth:"seventeen",eighteenth:"eighteen",nineteenth:"nineteen",twentieth:"twenty",thirtieth:"thirty",fortieth:"forty",fiftieth:"fifty",sixtieth:"sixty",seventieth:"seventy",eightieth:"eighty",ninetieth:"ninety",hundredth:"hundred",thousandth:"thousand",millionth:"million"};
const numberWord=w=>Object.hasOwn(SMALL,w)||Object.hasOwn(SCALE,w)||w==="and"||w==="point";

export function numericTokens(visibleText) {
  const out=[];
  const pattern=/(?<![\p{L}\p{N}])(?:[$£€]\s*)?\d[\d,]*(?:\.\d+)?\s*(?:%|percent|million|billion|[MBK](?![\p{L}])|ft\b)?/giu;
  for(const hit of String(visibleText??"").matchAll(pattern)){
    const raw=hit[0].trim(),number=raw.match(/\d[\d,]*(?:\.\d+)?/);
    if(!number)continue;
    const base=Number(number[0].replaceAll(",",""));
    const suffix=raw.slice(raw.indexOf(number[0])+number[0].length).trim().toLowerCase();
    const multiplier=suffix==="m"||suffix==="million"?1e6:suffix==="b"||suffix==="billion"?1e9:suffix==="k"?1e3:1;
    const value=base*multiplier;
    if(Number.isFinite(value))out.push({raw,value,precision:(number[0].split(".")[1]||"").length,multiplier});
  }
  return out;
}

function parseWords(tokens,start){
  let total=0,group=0,i=start,used=false;
  for(;i<tokens.length;i++){
    const w=tokens[i];
    if(w==="and"&&used&&i+1<tokens.length&&numberWord(tokens[i+1]))continue;
    if(w==="point"&&used){let digits="";while(i+1<tokens.length&&Object.hasOwn(SMALL,tokens[i+1])&&SMALL[tokens[i+1]]<10)digits+=SMALL[tokens[++i]];if(digits){const scale=SCALE[tokens[i+1]]&&tokens[i+1]!=="hundred"?SCALE[tokens[++i]]:1;return {value:total+(group+Number(`0.${digits}`))*scale,end:i+1};}break;}
    if(Object.hasOwn(SMALL,w)){group+=SMALL[w];used=true;continue;}
    if(w==="hundred"&&used){group*=100;continue;}
    if(Object.hasOwn(SCALE,w)&&w!=="hundred"&&used){total+=group*SCALE[w];group=0;continue;}
    break;
  }
  return used?{value:total+group,end:i}:null;
}

export function spokenNumbers(words){
  if(!Array.isArray(words))return [];
  // Ordinals read as their cardinal ("the twenty first" backs an on-screen "21st"); "second" only after "the" (it is usually a time unit).
  const tokens=words.flatMap(row=>String(typeof row==="string"?row:row?.text??"").toLowerCase().replace(/[‐‑–—-]/g," ").match(/[a-z]+/g)||[])
    .map((word,index,all)=>word==="second"?(all[index-1]==="the"?"two":word):ORDINAL[word]||word)
    // a bare scale word ("its hundredth", "a thousand") counts one of it
    .flatMap((word,index,all)=>Object.hasOwn(SCALE,word)&&!(index&&(Object.hasOwn(SMALL,all[index-1])||Object.hasOwn(SCALE,all[index-1])||all[index-1]==="and"))?["one",word]:[word]);
  const out=[];
  for(let i=0;i<tokens.length;){
    const first=tokens[i];if(!Object.hasOwn(SMALL,first)){i++;continue;}
    // English year form: nineteen thirty one / nineteen thirty-one.
    if(SMALL[first]>=10&&SMALL[first]<=20&&i+1<tokens.length&&Object.hasOwn(SMALL,tokens[i+1])&&SMALL[tokens[i+1]]>=20&&SMALL[tokens[i+1]]<=90){
      const head=SMALL[first]*100,tail=SMALL[tokens[i+1]],ones=Object.hasOwn(SMALL,tokens[i+2])&&SMALL[tokens[i+2]]<10?SMALL[tokens[i+2]]:0;
      out.push(head+tail+ones);i+=ones?3:2;continue;
    }
    const parsed=parseWords(tokens,i);if(parsed){out.push(parsed.value);i=Math.max(i+1,parsed.end);}else i++;
  }
  return out;
}

function visibleText(html){
  const chunks=[],stack=[];
  for(const match of String(html??"").matchAll(/<[^>]*>|[^<]+/g)){
    const part=match[0];
    if(part.startsWith("<!--"))continue;
    if(part.startsWith("</")){stack.pop();continue;}
    if(part.startsWith("<")){
      const name=part.match(/^<([\w:-]+)/)?.[1]?.toLowerCase();if(!name||part.endsWith("/>")||["br","hr","img","input","meta","link","source"].includes(name))continue;
      const credit=/\bdata-source-credit=["']true["']/.test(part)&&/\bdata-credit-position=["']bottom-left["']/.test(part);
      const citation=/\bdata-source-citation=["']true["']/.test(part)||/\bclass=["'][^"']*\bsource-citation\b/.test(part);
      stack.push({name,skip:credit||citation||["script","style","template"].includes(name)||stack.at(-1)?.skip});continue;
    }
    if(stack.at(-1)?.skip)continue;
    const decoded=part.replace(/&#x([\da-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))).replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&(?:nbsp|amp|lt|gt|quot);/g," ").trim();
    if(!/^(?:SOURCE|CITATION)\s*(?:[|·:])\s*\S/i.test(decoded))chunks.push(decoded);
  }
  return chunks.join(" ");
}

function dataNumbers(row){
  if(row?.status!=="RESOLVED"||!row.sourceId||!row.provenance?.sourceUrl||!row.value)return [];
  const out=[];const visit=value=>{if(typeof value==="number"&&Number.isFinite(value))out.push(value);else if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==="object")Object.values(value).forEach(visit);};
  visit(row.value);return out;
}

export function checkPCrossref({html,chapterId,narrationWords,boundDataValues=[]}={}){
  if(!Array.isArray(narrationWords)||!narrationWords.length)return [`cross-reference: narration words unavailable for chapter ${chapterId||"unknown"}`];
  const spoken=spokenNumbers(narrationWords),sourced=Array.isArray(boundDataValues)?boundDataValues.flatMap(dataNumbers):[];
  const findings=[];
  for(const token of numericTokens(visibleText(html))){
    const year=/^\d{4}$/.test(token.raw)&&token.value>=1000&&token.value<=2999;
    const matches=value=>year?value===token.value:Math.abs(value-token.value)<=Math.max(1e-9,0.5*10**(-token.precision)*token.multiplier);
    if(![...spoken,...sourced].some(matches))findings.push(`cross-reference: on-screen ${token.raw} is not spoken in chapter ${chapterId||"unknown"} and is not a bound data value`);
  }
  return [...new Set(findings)];
}
