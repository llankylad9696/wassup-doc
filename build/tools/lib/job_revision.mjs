import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {probeDurationMs} from "./media_duration.mjs";
import {toSpokenText, validateSpokenText} from "./spoken_text.mjs";
import {normalizeToken} from "./lexical_normalization.mjs";
import {normalizeSpokenWhitespace, spokenScriptParagraphs} from "./script_spoken_content.mjs";
import {validateSotManifest} from "./sot_phase_b.mjs";

export const JOB_REVISION_ALIGNMENT_FLOOR = 0.98;
const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
export function revisionSpeechConfig(root) {
  try {
    const profile=JSON.parse(fs.readFileSync(path.join(root,"build","intelligence","channel_profile.json"),"utf8").replace(/^\uFEFF/,""));
    return {locale:profile.locale||profile.audience?.locale||profile.audience?.language||profile.language||"en-US",abbreviations:profile.spokenTextAbbreviations||profile.spokenText?.abbreviations};
  } catch { return {locale:"en-US",abbreviations:undefined}; }
}
const safeRelative = value => typeof value === "string" && !!value && !value.includes("\0") && !path.isAbsolute(value) && !path.win32.isAbsolute(value) && !/^[a-z]:/i.test(value) && value.split(/[\\/]+/).every(part => part && part !== "." && part !== "..");

export function extractAsrText(doc) {
  if (typeof doc === "string") return doc.trim();
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("ASR transcript must be a text or JSON transcript document");
  for (const key of ["text", "transcript", "utterance", "fullText"]) if (typeof doc[key] === "string" && doc[key].trim()) return doc[key].trim();
  const rows = Array.isArray(doc.segments) ? doc.segments : Array.isArray(doc.words) ? doc.words : Array.isArray(doc.utterances) ? doc.utterances : null;
  if (!rows) throw new Error("ASR transcript JSON needs text/transcript or segments[]/words[]");
  const text = rows.map(row => String(row?.text ?? row?.word ?? "").trim()).filter(Boolean).join(" ");
  if (!text) throw new Error("ASR transcript contains no recognized speech");
  return text;
}

function asrTokens(text, locale, abbreviations = []) {
  const spoken = toSpokenText(String(text || ""), {locale,abbreviations});
  return spoken.toLocaleLowerCase(locale || "en-US").match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.map(token => normalizeToken(token.replaceAll("’", "'"), {language: locale || "en"})) || [];
}

function editDistance(a, b) {
  let prior = Array.from({length: b.length + 1}, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, prior[j] + 1, prior[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prior = next;
  }
  return prior[b.length];
}

export function validateScriptAudioAlignment({scriptText, transcriptText, locale = "en-US", abbreviations} = {}) {
  const speech = normalizeSpokenWhitespace(spokenScriptParagraphs(scriptText).join(" "));
  if (!speech) throw new Error("script has no spoken paragraphs to align");
  const spokenFindings = validateSpokenText(speech, {locale, abbreviations});
  if (spokenFindings.length) throw new Error(`script spoken text is invalid: ${spokenFindings.map(row => `${row.type} '${row.token}'`).join(", ")}`);
  const expected = asrTokens(speech, locale, abbreviations), actual = asrTokens(transcriptText, locale, abbreviations);
  if (!expected.length || !actual.length) throw new Error("script/audio alignment requires non-empty spoken text and ASR words");
  const errors = editDistance(expected, actual), denominator = Math.max(expected.length, actual.length, 1), score = Math.max(0, 1 - errors / denominator);
  return {score, threshold: JOB_REVISION_ALIGNMENT_FLOOR, expectedWords: expected.length, asrWords: actual.length, editErrors: errors, passed: score >= JOB_REVISION_ALIGNMENT_FLOOR};
}

export function validateTranscriptAudioBinding(document, {audioSha256, transcriptSha256, requireAudioBinding = false} = {}) {
  if (!document || typeof document !== "object" || Array.isArray(document)) throw new Error("revision ASR transcript must be a JSON document carrying its audio binding");
  const boundAudio=document.audioSha256||document.audio?.sha256||document.sourceAudioSha256||document.source?.audioSha256,
    boundTranscript=document.transcriptSha256||document.transcript?.sha256||null;
  if(requireAudioBinding&&!boundAudio)throw new Error("revision ASR transcript must bind to the exact revision audio SHA-256");
  if(boundAudio&&boundAudio!==audioSha256)throw new Error("revision ASR transcript is not hash-bound to the exact revision audio");
  if(boundTranscript&&boundTranscript!==transcriptSha256)throw new Error("revision ASR transcript self-hash does not match the published transcript bytes");
  return {audioSha256,transcriptSha256};
}

export function validateStructureBindsToScript(declaration, scriptText) {
  const paragraphs=spokenScriptParagraphs(scriptText).map(text=>text.toLocaleLowerCase("en-GB").replace(/[’]/g,"'").match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu)||[]);
  const anchors=[
    ["hook physical contradiction",declaration?.hook?.physicalContradictionPhrase],
    ["hook stake",declaration?.hook?.stakePhrase],
    ["hook promise",declaration?.hook?.promisePhrase],
    ["first mechanism payoff",declaration?.firstMechanismPayoff?.anchor],
    ...(Array.isArray(declaration?.rehooks)?declaration.rehooks.map((row,index)=>[`re-hook ${index+1}`,row?.anchor]):[]),
    ...(Array.isArray(declaration?.openLoops)?declaration.openLoops.flatMap((row,index)=>[[`open loop ${index+1} opening`,row?.open],[`open loop ${index+1} payoff`,row?.payoff]]):[]),
  ];
  for(const [label,anchor] of anchors){
    const wanted=String(anchor||"").toLocaleLowerCase("en-GB").replace(/[’]/g,"'").match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu)||[];
    if(!wanted.length)throw new Error(`director structure ${label} anchor is empty`);
    let matches=0;
    for(const tokens of paragraphs)for(let index=0;index+wanted.length<=tokens.length;index++)if(wanted.every((token,offset)=>tokens[index+offset]===token))matches++;
    if(matches!==1)throw new Error(`director structure ${label} anchor must bind to exactly one authored narration span; found ${matches}: ${anchor}`);
  }
  return {anchors:anchors.length,paragraphs:paragraphs.length};
}

export function validateJobRevisionInputs({jobDir, inputs, scriptText: suppliedScriptText = null, locale = "en-US", abbreviations, requireTranscript = true} = {}) {
  if (!inputs || typeof inputs !== "object" || Array.isArray(inputs)) throw new Error("revision inputs are required");
  const allowedInputs=new Set(["audio","script","transcript","sot","structure"]);
  for(const key of Object.keys(inputs))if(!allowedInputs.has(key))throw new Error(`revision inputs.${key} is not supported`);
  for (const key of ["audio", "script", ...(requireTranscript ? ["transcript"] : [])]) {
    if (!safeRelative(inputs[key])) throw new Error(`revision inputs.${key} must be a safe relative file inside its revision directory`);
    const file = path.resolve(jobDir, inputs[key]);
    if (!file.startsWith(`${path.resolve(jobDir)}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`revision inputs.${key} is missing or escapes its revision directory: ${inputs[key]}`);
  }
  for (const key of ["sot", "structure"]) if (inputs[key] !== undefined) {
    if (!safeRelative(inputs[key])) throw new Error(`revision inputs.${key} must be a safe relative file inside its revision directory`);
    const file = path.resolve(jobDir, inputs[key]);
    if (!file.startsWith(`${path.resolve(jobDir)}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`revision inputs.${key} is missing or escapes its revision directory: ${inputs[key]}`);
  }
  const audio = path.resolve(jobDir, inputs.audio), script = path.resolve(jobDir, inputs.script);
  if (path.extname(audio).toLowerCase() !== ".mp3") throw new Error("revision audio must be a final MP3");
  const scriptExt = path.extname(script).toLowerCase();
  if (![".md", ".txt"].includes(scriptExt)) throw new Error("revision script must be Markdown (.md) or plain text (.txt)");
  const scriptText = suppliedScriptText ?? fs.readFileSync(script, "utf8").trim();
  if (scriptText.length < 500) throw new Error(`script is too short to be a final long-form package (${scriptText.length} characters)`);
  if (/\[(?:placeholder|host to fill|insert)[^\]]*\]|\b(?:TBD|TODO)\b|<[^>\r\n]{2,80}>/i.test(scriptText)) throw new Error("script contains unresolved placeholders; final intake must be production-ready");
  const transcript = inputs.transcript ? path.resolve(jobDir, inputs.transcript) : null;
  const durationMs = probeDurationMs(audio);
  let alignment = null;
  if (transcript) {
    let doc;
    try { doc = JSON.parse(fs.readFileSync(transcript, "utf8").replace(/^\uFEFF/, "")); }
    catch { doc = fs.readFileSync(transcript, "utf8"); }
    validateTranscriptAudioBinding(doc,{audioSha256:sha256File(audio),transcriptSha256:sha256File(transcript)});
    const alignmentResult = validateScriptAudioAlignment({scriptText, transcriptText: extractAsrText(doc), locale, abbreviations});
    if (!alignmentResult.passed) throw new Error(`script/audio alignment is ${(alignmentResult.score * 100).toFixed(2)}%; at least 98.00% is required`);
    alignment = {...alignmentResult, audioSha256: sha256File(audio), transcriptSha256: sha256File(transcript)};
  } else if (requireTranscript) throw new Error("revision requires inputs.transcript ASR evidence for script/audio alignment");
  return {audioSha256: sha256File(audio), scriptSha256: sha256File(script), sotSha256: inputs.sot ? sha256File(path.resolve(jobDir, inputs.sot)) : null, structureSha256: inputs.structure ? sha256File(path.resolve(jobDir, inputs.structure)) : null, transcriptSha256: transcript ? sha256File(transcript) : null, durationMs, alignment};
}

export function validateStructureDeclarationFile(file, scriptText = null) {
  let declaration;
  try { declaration = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
  catch (error) { throw new Error(`director structure declaration is not valid JSON: ${error.message}`); }
  if (!declaration?.hook?.physicalContradictionPhrase || !declaration?.hook?.stakePhrase || !declaration?.hook?.promisePhrase || !declaration?.firstMechanismPayoff?.anchor || !Array.isArray(declaration.rehooks) || !Array.isArray(declaration.openLoops)) throw new Error("director structure declaration has an invalid W81 shape");
  if(scriptText!==null)validateStructureBindsToScript(declaration,scriptText);
  return declaration;
}

export function publishJobRevision({root = process.cwd(), jobId, episode, revision, reason, audio, script, transcript, sot = null, structure = null, now = () => new Date().toISOString()} = {}) {
  if (!/^[a-z0-9][a-z0-9_-]{2,80}$/i.test(String(jobId || ""))) throw new Error("jobId must be a stable filesystem-safe identifier");
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("revision must be a positive integer");
  if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 1000) throw new Error("revision reason is required (maximum 1000 characters)");
  // A job directory may be named differently from its manifest jobId (inbox contract); find it by jobId.
  const jobs = path.join(root, "production", "jobs");
  const matches = fs.existsSync(jobs) ? fs.readdirSync(jobs, {withFileTypes: true}).filter(entry => entry.isDirectory() && !entry.name.startsWith(".")).map(entry => path.join(jobs, entry.name)).filter(dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, "job.json"), "utf8")).jobId === jobId; } catch { return false; } }) : [];
  if (matches.length > 1) throw new Error(`more than one active job directory claims jobId ${jobId}`);
  const active = matches[0] || path.join(jobs, jobId), activeFile = path.join(active, "job.json");
  if (!fs.existsSync(activeFile)) throw new Error(`active job does not exist: ${jobId}`);
  const current = JSON.parse(fs.readFileSync(activeFile, "utf8"));
  if (current.jobId !== jobId || !episode || !current.episode || String(episode).toUpperCase() !== String(current.episode).toUpperCase() || current.state?.status === "completed") throw new Error("revision target must be the matching in-flight active job and episode");
  const expectedRevision = Number(current.revision || 0) + 1;
  if (revision !== expectedRevision) throw new Error(`revision must be monotonically next (${expectedRevision}); got ${revision}`);
  if (path.extname(String(audio || "")).toLowerCase() !== ".mp3") throw new Error("revision audio source must be an MP3 file");
  if (!new Set([".md", ".txt"]).has(path.extname(String(script || "")).toLowerCase())) throw new Error("revision script source must be Markdown (.md) or plain text (.txt)");
  const inbox = path.join(root, "production", "inbox"), finalName = `${jobId}.rev-${revision}`, finalDir = path.join(inbox, finalName);
  if (fs.existsSync(finalDir)) throw new Error(`revision is already published: ${finalName}`);
  const stagedName = `.incoming-rev-${jobId}-${revision}-${crypto.randomBytes(6).toString("hex")}`, stagedDir = path.join(inbox, stagedName);
  fs.mkdirSync(stagedDir, {recursive: true});
  try {
    const copyInput = (source, target) => {
      if (!source) return undefined;
      const resolved = path.resolve(source);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) throw new Error(`revision source file is missing: ${source}`);
      const stagingReal=fs.realpathSync.native(stagedDir),sourceReal=fs.realpathSync.native(resolved);
      if(sourceReal===stagingReal||sourceReal.startsWith(`${stagingReal}${path.sep}`))throw new Error("revision source file cannot be inside the inbox staging directory");
      fs.copyFileSync(resolved, path.join(stagedDir, target), fs.constants.COPYFILE_EXCL);
      return target;
    };
    const inputs = {audio: copyInput(audio, "narration.mp3"), script: copyInput(script, path.extname(String(script || "")).toLowerCase() === ".txt" ? "script.txt" : "script.md"), transcript: copyInput(transcript, "narration.transcript.json")};
    if (sot) {
      const sotTarget = copyInput(sot, "sot.json"), sourceBase = path.dirname(path.resolve(sot)), doc = JSON.parse(fs.readFileSync(path.resolve(sot), "utf8"));
      if (!Array.isArray(doc.clips)) throw new Error("SOT revision input requires clips[]");
      const ids = new Set();
      for (const clip of doc.clips) {
        const id = String(clip?.id || "");
        if (!/^[a-z0-9][a-z0-9._-]{1,79}$/i.test(id) || ids.has(id)) throw new Error("SOT revision has an invalid or duplicate clip id");
        ids.add(id);
        if (!safeRelative(clip?.file)) throw new Error(`SOT revision clip ${id} requires a safe source-relative file`);
        const mediaPath = path.resolve(sourceBase, clip.file);
        if (!mediaPath.startsWith(`${sourceBase}${path.sep}`) || !fs.existsSync(mediaPath) || !fs.statSync(mediaPath).isFile()) throw new Error(`SOT revision clip media is missing or escapes its source directory: ${clip.file}`);
        const media = fs.realpathSync.native(mediaPath), realBase = fs.realpathSync.native(sourceBase);
        if (!media.startsWith(`${realBase}${path.sep}`)) throw new Error(`SOT revision clip media follows a link outside its source directory: ${clip.file}`);
        const target = `sot-media/${id}${path.extname(media).toLowerCase() || ".bin"}`;
        fs.mkdirSync(path.dirname(path.join(stagedDir, target)), {recursive:true});
        fs.copyFileSync(media, path.join(stagedDir, target), fs.constants.COPYFILE_EXCL);
        clip.file = target;
      }
      validateSotManifest(doc,{root,episode:current.episode,sourceRoot:stagedDir});
      fs.writeFileSync(path.join(stagedDir, sotTarget), `${JSON.stringify(doc, null, 2)}\n`);
      inputs.sot = sotTarget;
    }
    if (structure) inputs.structure = copyInput(structure, "structure.json");
    if (!inputs.audio || !inputs.script || !inputs.transcript) throw new Error("audio, script and ASR transcript are required revision inputs");
    const transcriptFile=path.join(stagedDir,inputs.transcript),transcriptDoc=JSON.parse(fs.readFileSync(transcriptFile,"utf8").replace(/^\uFEFF/,"")),audioSha256=sha256File(path.join(stagedDir,inputs.audio)),transcriptSha256=sha256File(transcriptFile);
    validateTranscriptAudioBinding(transcriptDoc,{audioSha256,transcriptSha256});
    const {locale,abbreviations}=revisionSpeechConfig(root),identity=validateJobRevisionInputs({jobDir:stagedDir,inputs,locale,abbreviations,requireTranscript:true}),scriptText=fs.readFileSync(path.join(stagedDir,inputs.script),"utf8");
    if(inputs.structure)validateStructureDeclarationFile(path.join(stagedDir,inputs.structure),scriptText);
    const manifest = {jobId, episode: String(current.episode).toUpperCase(), revision, reason: reason.trim(), inputs, publishedAt: now(), validation:{alignment:identity.alignment,sourceHashes:{audio:identity.audioSha256,script:identity.scriptSha256,transcript:identity.transcriptSha256,...(identity.sotSha256?{sot:identity.sotSha256}:{}),...(identity.structureSha256?{structure:identity.structureSha256}:{})}}};
    fs.writeFileSync(path.join(stagedDir, "job.json"), `${JSON.stringify(manifest, null, 2)}\n`, {flag: "wx"});
    fs.renameSync(stagedDir, finalDir);
    return {directory: path.relative(root, finalDir).replaceAll("\\", "/"), manifest, validation: identity};
  } catch (error) {
    try { fs.rmSync(stagedDir, {recursive: true, force: true}); } catch {}
    throw error;
  }
}
