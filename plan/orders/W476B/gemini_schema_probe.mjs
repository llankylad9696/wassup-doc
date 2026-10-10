// Bisect which part of the P09 audio response schema Gemini rejects. Text-only, free tier, keys never printed.
import fs from "node:fs"; import path from "node:path";
const root = process.argv[2];
const keys = fs.readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/).filter(l => /^GEMINI_API_KEY(_[0-9]+)?=./.test(l)).map(l => l.split("=").slice(1).join("=").trim());
let ki = 3;
const {GEMINI_P_AUDIO_RESPONSE_SCHEMAS: S} = await import(new URL(`file:///${root.replaceAll("\\", "/")}/build/tools/lib/gemini_p_audio_audition.mjs`));
const walk = (v, f) => Array.isArray(v) ? v.map(x => walk(x, f)) : v && typeof v === "object" ? f(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "enum" || k === "required" ? x : walk(x, f)]))) : v;
const drop = names => s => walk(s, o => { const c = {...o}; for (const k of names) delete c[k]; return c; });
async function probe(label, schema) {
  for (let i = 0; i < 4; i++) {
    const body = {contents: [{parts: [{text: "Return a JSON object for an empty test. requestId must be \"probe\"."}]}], generationConfig: {responseMimeType: "application/json", maxOutputTokens: 1024, responseJsonSchema: schema}};
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent", {method: "POST", headers: {"content-type": "application/json", "x-goog-api-key": keys[(ki++) % keys.length]}, body: JSON.stringify(body)});
    if (res.status === 429) continue;
    console.log(label.padEnd(26), res.status); return;
  }
  console.log(label.padEnd(26), "429 x4");
}
const O = S.OBSERVER, clone = x => JSON.parse(JSON.stringify(x));






const {GEMINI_P_AUDIO_ANSWER_ENUMS: E} = await import(new URL(`file:///${root.replaceAll("\\", "/")}/build/tools/lib/gemini_p_audio_audition.mjs`));
for (const role of ["OBSERVER", "REVIEWER"]) {
  const o = clone(S[role]);
  o.properties.answers = {type: "object", additionalProperties: false, required: Object.keys(E), properties: Object.fromEntries(Object.entries(E).map(([k, v]) => [k, {type: "object", additionalProperties: false, required: ["answer"], properties: {answer: {type: "string", enum: [...v]}, detail: {type: "string", maxLength: 2048}}}]))};
  await probe(`object-answers ${role}`, o);
}
