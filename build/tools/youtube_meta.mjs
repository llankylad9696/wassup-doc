#!/usr/bin/env node
// YouTube packaging — PRODUCTION_MASTER.md §9.
// Usage: EPISODE_ID=<EPxxx> npm run ytmeta  [-- --transcript build/th_audio.json]
// Emits SRT/VTT captions, rendered chapters, upload metadata, end-screen/card plans,
// thumbnail bindings, and a current rights packet for the exact final MP4.
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import { resolveLookProfile } from "./lib/creative_director.mjs";
import { loadPersistedAdaptiveContract } from "./lib/adaptive_contract.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import { transcriptCandidates } from "./lib/transcript_path.mjs";
import { collectStoryboardClipUse } from "./lib/clip_credit_binding.mjs";
import { buildSourcesCreditsSection, writeCreditsDocuments, writeDisputePacket } from "./lib/clip_credits.mjs";
import { buildCaptionPackage, buildDeliveryRightsPacket, buildEndScreenPlan, buildYouTubeChapters, buildYouTubeMetadata, formatDeliveryRightsMarkdown } from "./lib/youtube_packaging.mjs";
import { packagingPatternsRelativePath, validatePackagingPatterns, validatePatternBoundTitles } from "./lib/youtube_packaging.mjs";
import {flagValue, readJson, renameWithRetry} from "./lib/files.mjs";
import {loadNarrationTimingSource} from "./lib/narration_alignment.mjs";
verifyGateIntegrity("youtube_meta.mjs");
const ROOT = process.cwd();
const argv = process.argv.slice(2);
const EP = process.env.EPISODE_ID || argv.find(a => !a.startsWith("--"));
if (!EP || !/^EP\d{3,4}$/i.test(EP)) { console.error("Set EPISODE_ID to a valid EPxxx episode id"); process.exit(2); }
const BASE = path.join(ROOT, "videos", EP);
const CH = path.join(BASE, "chapters");
const manifest = readJson(path.join(CH, "manifest.json"));
if (!Array.isArray(manifest) || !manifest.length) { console.error("HARD FAIL: chapters/manifest.json is empty or malformed"); process.exit(1); }
const storyboardFile = path.join(ROOT, "build", "storyboard", "final.json");
if (!fs.existsSync(storyboardFile)) throw new Error("locked storyboard final.json is required to package clip credits and dispute evidence");
const storyboard = readJson(storyboardFile);
if (String(storyboard.episode || "").toUpperCase() !== EP.toUpperCase()) throw new Error("locked storyboard belongs to a different episode");
const { records: clipUseRecords } = collectStoryboardClipUse({ storyboard });
const disputePacket = writeDisputePacket({ root: ROOT, episode: EP, records: clipUseRecords });
const creditsDocuments = writeCreditsDocuments({ root: ROOT, episode: EP, records: clipUseRecords });

// Packaging authority: existing metadata drafts may supply five bounded title options.
// This is deterministic validation only; it never invents unsupported claims or calls a provider.
const metadataDraftFile = path.join(ROOT, "build", "drafts", "youtube_metadata_draft.json");
let titleVariants = [];
let metadataDraft = null;
const profileFile = path.join(ROOT, "build", "intelligence", "channel_profile.json");
if (!fs.existsSync(profileFile)) throw new Error("channel profile with a stable niche_id is required for proven packaging patterns");
const profile = readJson(profileFile);
const patternRelative = packagingPatternsRelativePath(profile);
const patternFile = path.resolve(ROOT, patternRelative);
const patternBase = path.resolve(ROOT);
if (!patternFile.startsWith(`${patternBase}${path.sep}`)) throw new Error("channel packaging pattern path escapes project root");
if (!fs.existsSync(patternFile)) throw new Error(`channel measured packaging patterns are required: ${patternRelative}`);
const packagingPatterns = readJson(patternFile);
validatePackagingPatterns(packagingPatterns, { nicheId: profile.niche_id });
const patternSha256 = crypto.createHash("sha256").update(fs.readFileSync(patternFile)).digest("hex");
if (fs.existsSync(metadataDraftFile)) {
  metadataDraft = readJson(metadataDraftFile);
  titleVariants = validatePatternBoundTitles(metadataDraft.titleVariants, packagingPatterns);
  metadataDraft = { ...metadataDraft, titleVariants, packagingPatterns };
}

const probe = (f) => {
  try {
    // execFileSync with shell:false passes each argv element verbatim — no shell quoting needed
    // or wanted (a manually-added quote character would become part of the literal filename).
    return parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], { shell: false }).toString());
  } catch { return null; }
};
const hhmmss = (t) => {
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
  return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(s).padStart(2, "0")}`;
};
const humanize = (id) => (manifest.find(c => c.id === id)?.title) ||
  id.replace(/^ch\d+_?/, "").replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase()) || id;

// Chapter boundaries come only from the measured rendered files, never from planned durations.
let t = 0;
const renderedChapters = [];
for (let i = 0; i < manifest.length; i++) {
  // both render layouts: chapters/<id>_rendered.mp4 and chapters/<id>/render.mp4
  const rendered = [path.join(CH, `${manifest[i].id}_rendered.mp4`), path.join(CH, manifest[i].id, "render.mp4")]
    .find(f => fs.existsSync(f));
  if(!rendered){console.error(`HARD FAIL: no rendered file for ${manifest[i].id}`);process.exit(1);}
  const d=probe(rendered);if(!Number.isFinite(d)||d<=0){console.error(`HARD FAIL: rendered file for ${manifest[i].id} is unprobeable`);process.exit(1);}
  renderedChapters.push({ id: manifest[i].id, title: humanize(manifest[i].id) || manifest[i].id, durationSec: d });
  t += d;
}
const chaptersPackage = buildYouTubeChapters({ renderedChapters });
const lines = chaptersPackage.chapters.map(row => `${row.timestamp} ${row.title}`);
// ACTUAL-USAGE FILTER (2026-07-12 fix, LESSONS.md Ep012 bug): manifests are cumulative
// growing libraries (stock_manifest.json/openmedia_manifest.json persist across episodes,
// per §13 hygiene), so crediting every record unconditionally attaches PRIOR episodes' credits
// to THIS episode's description — caught when Herzchild Ep013's YOUTUBE.md credited
// heart-anatomy diagrams from an unrelated episode that never appear in any Ep013 chapter.
// Grep the actual rendered chapter HTML for each candidate filename before crediting it;
// provenance, not trust. All 3 projects.
const chapterHtml = fs.existsSync(CH)
  ? fs.readdirSync(CH).filter(d => fs.existsSync(path.join(CH, d, "index.html")))
      .map(d => fs.readFileSync(path.join(CH, d, "index.html"), "utf8")).join("\n")
  : "";
const isReferenced = (filename) => !!filename && chapterHtml.includes(filename);

// attribution
let attrib = "";
// PATH FIX (2026-07-12): assets/stock/ lives at project ROOT (persistent library, §13), not
// under videos/<EP>/ — the BASE-relative path here never resolved for any past episode, so
// this credit block silently emitted nothing while episodes shipped with real Pexels/Pixabay
// footage uncredited. Caught while fixing the sibling openmedia over-crediting bug. All 3 projects.
const stockManifest = path.join(ROOT, "assets", "stock", "stock_manifest.json");
if (fs.existsSync(stockManifest)) {
  const sm = readJson(stockManifest)
    .filter(m => m.status !== "UNRESOLVED")
    .filter(m => isReferenced(m.name));
  if (sm.length) attrib = "\n## Stock footage credits (Pexels/Pixabay)\n" + sm.map(m => `${m.creator || m.photographer || m.source || "Unknown creator"} — ${m.sourceUrl || m.pexelsUrl || m.recordUrl}`).join("\n") + "\n";
}
// open-license media credits (Tier 4b — openmedia_manifest carries license+author per file)
for (const om of [path.join(BASE, "assets", "openmedia", "openmedia_manifest.json"),
                  path.join(ROOT, "assets", "openmedia", "openmedia_manifest.json")]) {
  if (!fs.existsSync(om)) continue;
  const list = readJson(om).filter(m => m.name).filter(m => isReferenced(m.name));
  if (list.length) attrib += "\n## Open-license media credits\n" +
    list.map(m => `${m.author || "Unknown"} — ${m.license} — ${m.source_url}`).join("\n") + "\n";
  break;
}
// Historical/open archive media uses the immutable schema-v2 history manifest.
const historyManifest=path.join(ROOT,"assets","history","history_manifest.json");
if(fs.existsSync(historyManifest)){
  const doc=readJson(historyManifest);
  if(!Array.isArray(doc.assets))throw new Error("history_manifest.json has an unsupported shape");
  const used=doc.assets.filter(m=>isReferenced(path.basename(String(m.file||""))));
  if(used.length)attrib+="\n## Historical and archival media credits\n"+used.map(m=>`${m.creator||"Unknown creator"} — ${m.title||m.name} — ${m.license||m.rightsVerdict||"rights recorded in manifest"} — ${m.sourceUrl||m.recordUrl||"source recorded in manifest"}`).join("\n")+"\n";
}
const fullSourceCredits = buildSourcesCreditsSection(clipUseRecords);
fs.writeFileSync(path.join(BASE, "YOUTUBE.md"),
  `# ${EP} — YouTube packaging\n\n${titleVariants.length ? `## Proven title variants (Test & Compare)\n${titleVariants.map((title, index) => `${index + 1}. ${title.text} — formula ${title.formulaId} (${title.patternId}; sources ${title.sourceVideoIds.join(", ")})`).join("\n")}\n\n` : ""}## Chapters (paste into description)\n${lines.join("\n")}\n${attrib}`);
console.log(`YOUTUBE.md written (${lines.length} chapters, total ${hhmmss(t)})`);

// SRT from the attested AssemblyAI transcript
const tPathArg = flagValue(argv, "--transcript", null);
// CANDIDATE SELECTION vs ATTESTATION (2026-08-06). This used to take the FIRST candidate path that
// merely EXISTS and then hard-fail if it did not attest engine=assemblyai-v2 -- so a stale
// non-AssemblyAI file earlier in the list (e.g. a leftover build/th_audio.wav.json from the retired
// local-transcription path) shadowed a perfectly good AssemblyAI transcript further down and killed
// the run. Pick the first candidate that actually SATISFIES the attestation; the attestation itself
// is unchanged and still mandatory, and the per-candidate reasons are reported when none qualifies.
// 2026-08-07: the per-episode entries were hand-built with TH_Converted.json first -- a name the
// producer never writes -- ahead of the real audio.json. Sourced from the shared resolver now,
// which always orders canonical before legacy. See lib/transcript_path.mjs.
const tCandidates = [tPathArg, path.join(ROOT, "build", "th_audio.json"),
  path.join(ROOT, "build", "th_audio.wav.json"), path.join(BASE, "transcript.json"),
  ...transcriptCandidates(ROOT, EP)]
  .filter(Boolean).filter(p => fs.existsSync(p));
let tPath = null, tDoc = null;
const tRejections = [];
for (const candidate of tCandidates) {
  let doc;
  try { doc = readJson(candidate); }
  catch (error) { tRejections.push(`${path.relative(ROOT, candidate)}: unreadable (${error.message})`); continue; }
  if (doc.engine !== "assemblyai-v2") { tRejections.push(`${path.relative(ROOT, candidate)}: engine=${doc.engine || "(none)"} , not assemblyai-v2`); continue; }
  if (!Array.isArray(doc.segments) || !doc.segments.length) { tRejections.push(`${path.relative(ROOT, candidate)}: no non-empty segments[]`); continue; }
  tPath = candidate; tDoc = doc; break;
}
if (!tPath) {
  // NO SILENT DEGRADATION (master §14): the SRT is a deliverable and the transcript is mandatory
  // at §2.2. An existing stale EP.srt is NOT a substitute -- it may describe different audio.
  console.error(`✘ HARD FAIL: no attested AssemblyAI transcript for SRT generation. Run: npm run transcribe${tRejections.length ? `\n  candidates rejected:\n   - ${tRejections.join("\n   - ")}` : ""}`);
  process.exit(1);
}
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),finalFile=path.join(BASE,`${EP}_FINAL.mp4`),youtubeFile=path.join(BASE,"YOUTUBE.md"),srtFile=path.join(BASE,`${EP}.srt`),vttFile=path.join(BASE,`${EP}.vtt`);
if(!fs.existsSync(finalFile)){console.error("HARD FAIL: final MP4 must exist before packaging can pass");process.exit(1);}
const narrationFile=path.join(ROOT,"scripts",EP,"narration.txt");
if(!fs.existsSync(narrationFile))throw new Error(`canonical narration is required for caption accuracy: ${path.relative(ROOT,narrationFile)}`);
const timingSource=loadNarrationTimingSource({root:ROOT,episodeId:EP});
const captionPackage=buildCaptionPackage({alignment:timingSource,scriptText:fs.readFileSync(narrationFile,"utf8")});
fs.writeFileSync(srtFile,captionPackage.srt);
fs.writeFileSync(vttFile,captionPackage.vtt);
console.log(`${EP}.srt and ${EP}.vtt written (${captionPackage.cueCount} word-timed cues; accuracy ${captionPackage.accuracy.score})`);
const disputeJsonFile=path.join(disputePacket.directory,"dispute_packet.json"),disputeMarkdownFile=path.join(disputePacket.directory,"dispute_packet.md");
const finalSha256=sha(finalFile),finalDuration=probe(finalFile);
if(!Number.isFinite(finalDuration)||finalDuration<20)throw new Error("current final MP4 must be probeable and at least twenty seconds for end-screen delivery");
if(Math.abs(finalDuration-chaptersPackage.totalDurationSec)>0.5)throw new Error("rendered chapter durations do not reconcile with the current final MP4");
const insideRoot=file=>{const resolved=path.resolve(ROOT,file),relative=path.relative(ROOT,resolved);if(!relative||relative.startsWith("..")||path.isAbsolute(relative))throw new Error(`packaging artifact escapes project root: ${file}`);return resolved;};
const writeJson=(file,doc)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`${JSON.stringify(doc,null,2)}\n`);};
const bindFile=file=>({path:path.relative(ROOT,file).replaceAll("\\","/"),sha256:sha(file)});
const loadBoundJson=(relative,expectedSha,label)=>{const file=insideRoot(relative);if(!fs.existsSync(file))throw new Error(`${label} is missing: ${relative}`);const actual=sha(file);if(actual!==expectedSha)throw new Error(`${label} changed after final_media_pass bound it`);return{file,doc:readJson(file),binding:{path:path.relative(ROOT,file).replaceAll("\\","/"),sha256:actual}};};
const finalMediaPassFile=path.join(ROOT,"build","final_media_pass.json");
if(!fs.existsSync(finalMediaPassFile))throw new Error("current final_media_pass.json is required to bind delivery rights and packaging");
const finalMediaPass=readJson(finalMediaPassFile);
if(finalMediaPass.episode!==EP||finalMediaPass.finalSha256!==finalSha256)throw new Error("final_media_pass does not bind the current episode and final MP4");
const audio=finalMediaPass.audio||{};
const musicBound=loadBoundJson(audio.musicManifest,audio.musicManifestSha256,"music manifest");
const sfxBound=loadBoundJson(audio.sfxManifest,audio.sfxManifestSha256,"SFX manifest");
const mixBound=loadBoundJson(audio.mixAttestation,audio.mixAttestationSha256,"audio mix attestation");
const manifestBindings=[bindFile(finalMediaPassFile),musicBound.binding,sfxBound.binding,mixBound.binding];
const thumbnailFile=insideRoot(path.join("videos",EP,"thumbnails","package.json"));
if(!fs.existsSync(thumbnailFile))throw new Error("three reviewed thumbnail concepts are required before final packaging");
const thumbnailManifest=readJson(thumbnailFile);
if(thumbnailManifest.episode!==EP||!Array.isArray(thumbnailManifest.thumbnails)||thumbnailManifest.thumbnails.length!==3||new Set(thumbnailManifest.thumbnails.map(row=>row.path)).size!==3)throw new Error("thumbnail package must bind three distinct current-episode variants");
for(const variant of thumbnailManifest.thumbnails){const image=insideRoot(variant.path);if(!fs.existsSync(image)||sha(image)!==variant.sha256)throw new Error(`thumbnail variant is missing or stale: ${variant.path}`);}
const chaptersFile=path.join(BASE,"chapters.json"),chaptersDoc={...chaptersPackage,episode:EP,finalSha256};
const endScreenFile=path.join(BASE,"end_screen.json"),endScreenDoc=buildEndScreenPlan({episode:EP,finalSha256,durationSec:finalDuration,chapters:chaptersPackage.chapters});
const cardsFile=path.join(BASE,"cards.json"),cardsDoc={schemaVersion:1,episode:EP,finalSha256,...endScreenDoc.cardsPlan};
const adaptiveContract=loadPersistedAdaptiveContract(ROOT,{required:false});
const fullCaptionSections=Object.values(adaptiveContract?.values?.sections||{}).some(section=>section?.text?.fullCaptions===true);
const profileCaptionSetting=profile.captionPolicy?.burnedInCaptions??profile.captions?.burnedInCaptions;
const captionStyle=resolveLookProfile(ROOT,profile).captionStyle;
const youtubeMetadata=buildYouTubeMetadata({episode:EP,finalSha256,draft:{...metadataDraft,titleVariants},locale:profile.locale||profile.language||profile.languageCode,chapters:chaptersPackage,thumbnailManifest,credits:attrib,sourceRecords:clipUseRecords,burnedInCaptions:typeof profileCaptionSetting==="boolean"?profileCaptionSetting:fullCaptionSections,keyTermEmphasis:captionStyle});
youtubeMetadata.packagingPatterns={path:patternRelative,sha256:patternSha256,nicheId:profile.niche_id};
const youtubeMetadataFile=path.join(BASE,"youtube_metadata.json");
const rightsPacket=buildDeliveryRightsPacket({episode:EP,finalSha256,clipRecords:clipUseRecords,musicManifest:musicBound.doc,sfxManifest:sfxBound.doc,mixAttestation:mixBound.doc,manifestBindings});
const rightsJsonFile=path.join(disputePacket.directory,"rights_packet.json"),rightsMarkdownFile=path.join(disputePacket.directory,"rights_packet.md");
const rightsMarkdown=formatDeliveryRightsMarkdown(rightsPacket);
writeJson(chaptersFile,chaptersDoc);writeJson(endScreenFile,endScreenDoc);writeJson(cardsFile,cardsDoc);writeJson(youtubeMetadataFile,youtubeMetadata);
writeJson(rightsJsonFile,rightsPacket);fs.writeFileSync(rightsMarkdownFile,rightsMarkdown);
const pinnedCommentFile=path.join(creditsDocuments.directory,"pinned_comment_draft.md");
fs.writeFileSync(pinnedCommentFile,youtubeMetadata.sourceCredits.pinnedCommentDraft||"No source credits overflow the YouTube description limit.\n");
fs.writeFileSync(youtubeFile,[
  `# ${EP} — YouTube packaging`,
  "",
  "## Title variants (Test & Compare)",
  ...youtubeMetadata.titleVariants.map((title,index)=>`${index+1}. ${title.text} — formula ${title.formulaId} (${title.patternId}; sources ${title.sourceVideoIds.join(", ")})`),
  "",
  "## Description (paste into YouTube)",
  youtubeMetadata.description,
  "",
  "## Hashtags",
  youtubeMetadata.hashtags.join(" "),
  "",
  "## Tags",
  youtubeMetadata.tags.join(", "),
  "",
  "## Chapters",
  ...lines,
  "",
  "## End screen",
  `Reserved window: ${endScreenDoc.window.startSec.toFixed(3)}–${endScreenDoc.window.endSec.toFixed(3)} seconds (last twenty seconds).`,
  "Visual safe-zone review is required; bind the destination elements in YouTube Studio.",
  "",
  "## Cards",
  cardsDoc.recommended.length?cardsDoc.recommended.map(row=>`- ${row.atSec.toFixed(3)}s after “${row.anchorChapter}”: bind a related video or playlist destination.`).join("\n"):"No chapter anchor qualifies; add destinations only after an editor selects a relevant target.",
  "",
  "## Caption delivery",
  `SRT and VTT sidecars are attached. Burned-in full captions: ${youtubeMetadata.captionDelivery.burnedInCaptions?"ON by channel profile":"OFF by default"}.`,
  "On-screen key-term emphasis uses the technical lower third.",
  "",
  "## Rights packet",
  `Status: ${rightsPacket.status}; publishability from recorded rights: ${rightsPacket.publishable?"yes":"human review required"}.`,
  `See ${path.relative(ROOT,rightsMarkdownFile).replaceAll("\\","/")} and its hash-bound JSON ledger.`,
  attrib,
  fullSourceCredits,
  "",
].join("\n"));
const pass={schemaVersion:2,episode:EP,finalSha256,transcript:path.relative(ROOT,tPath).replaceAll("\\","/"),transcriptSha256:sha(tPath),youtubeSha256:sha(youtubeFile),srtSha256:sha(srtFile),vttSha256:sha(vttFile),disputePacket:{json:bindFile(disputeJsonFile),markdown:bindFile(disputeMarkdownFile),clipCount:disputePacket.json.clips.length},packaging:{schemaVersion:1,packagingPatterns:{path:patternRelative,sha256:patternSha256,nicheId:profile.niche_id},captions:{srt:bindFile(srtFile),vtt:bindFile(vttFile),accuracy:captionPackage.accuracy,cueCount:captionPackage.cueCount,averageCps:captionPackage.averageCps,burnedIn:youtubeMetadata.captionDelivery.burnedInCaptions},chapters:bindFile(chaptersFile),endScreen:bindFile(endScreenFile),cards:bindFile(cardsFile),youtubeMetadata:bindFile(youtubeMetadataFile),thumbnailPackage:bindFile(thumbnailFile),creditsDocuments:{markdown:bindFile(creditsDocuments.markdown),docx:bindFile(creditsDocuments.docx),pinnedCommentDraft:bindFile(pinnedCommentFile),clipCount:creditsDocuments.clips,inDescription:youtubeMetadata.sourceCredits.includedCount,inPinnedComment:youtubeMetadata.sourceCredits.overflowCount},rightsPacket:{json:bindFile(rightsJsonFile),markdown:bindFile(rightsMarkdownFile),assetCount:rightsPacket.assets.length,status:rightsPacket.status,publishable:rightsPacket.publishable}},createdAt:new Date().toISOString()};
pass.runId=String(process.env.STAGE_RUN_ID||"");pass.stageRunId=pass.runId;pass.pipelineRunId=String(process.env.PIPELINE_RUN_ID||"");
if(!pass.runId||!/^run-v1-[a-f0-9]{64}$/.test(pass.pipelineRunId))throw new Error("YouTube metadata packaging requires current P12 stage and pipeline identities");
pass.status="PASS";
const passFile=path.join(ROOT,"build","youtube_meta_pass.json"),passTemp=`${passFile}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(passTemp,`${JSON.stringify(pass,null,2)}\n`,{flag:"wx"});renameWithRetry(passTemp,passFile,{removeSourceOnFailure:true});
// auto-record in pipeline state and fail if the state write itself fails
const stateResult=spawnSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), "state.mjs"),
  "step", `ytmeta ${EP}`, "--status", "done", "--auto"],
  { shell: false, stdio: "pipe",env:{...process.env,PIPELINE_INTERNAL_CALL:"1"} });
if(stateResult.status!==0){console.error(`HARD FAIL: pipeline state rejected ytmeta completion: ${String(stateResult.stderr||stateResult.stdout).trim()}`);process.exit(1);}
