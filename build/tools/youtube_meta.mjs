#!/usr/bin/env node
// YouTube packaging — PRODUCTION_MASTER.md §9.
// Usage: EPISODE_ID=<EPxxx> npm run ytmeta  [-- --transcript build/th_audio.json]
// Emits videos/<EP>/YOUTUBE.md (chapter timestamps + Pexels attribution) and
// videos/<EP>/<EP>.srt from the attested AssemblyAI transcript (segments[]).
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import { buildTitleVariants } from "./lib/thumbnail_compose.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import { transcriptCandidates } from "./lib/transcript_path.mjs";
import { collectStoryboardClipUse } from "./lib/clip_credit_binding.mjs";
import { buildSourcesCreditsSection, writeDisputePacket } from "./lib/clip_credits.mjs";
import {flagValue,renameWithRetry} from "./lib/files.mjs";
verifyGateIntegrity("youtube_meta.mjs");

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const EP = process.env.EPISODE_ID || argv.find(a => !a.startsWith("--"));
if (!EP || !/^EP\d{3,4}$/i.test(EP)) { console.error("Set EPISODE_ID to a valid EPxxx episode id"); process.exit(2); }
const BASE = path.join(ROOT, "videos", EP);
const CH = path.join(BASE, "chapters");
const manifest = JSON.parse(fs.readFileSync(path.join(CH, "manifest.json"), "utf8"));
if (!Array.isArray(manifest) || !manifest.length) { console.error("HARD FAIL: chapters/manifest.json is empty or malformed"); process.exit(1); }
const storyboardFile = path.join(ROOT, "build", "storyboard", "final.json");
if (!fs.existsSync(storyboardFile)) throw new Error("locked storyboard final.json is required to package clip credits and dispute evidence");
const storyboard = JSON.parse(fs.readFileSync(storyboardFile, "utf8"));
if (String(storyboard.episode || "").toUpperCase() !== EP.toUpperCase()) throw new Error("locked storyboard belongs to a different episode");
const { records: clipUseRecords } = collectStoryboardClipUse({ storyboard });
const disputePacket = writeDisputePacket({ root: ROOT, episode: EP, records: clipUseRecords });

// Packaging authority: existing metadata drafts may supply five bounded title options.
// This is deterministic validation only; it never invents unsupported claims or calls a provider.
const metadataDraftFile = path.join(ROOT, "build", "drafts", "youtube_metadata_draft.json");
let titleVariants = [];
if (fs.existsSync(metadataDraftFile)) {
  const metadataDraft = JSON.parse(fs.readFileSync(metadataDraftFile, "utf8"));
  titleVariants = buildTitleVariants({ titleOptions: metadataDraft.titleOptions || [], description: metadataDraft.description });
  if (titleVariants.length < 5) throw new Error("YouTube metadata draft must yield five supported title variants at <=60 characters");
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

// Chapter timestamps come only from exact rendered files; planned durations are not proof.
let t = 0;
const lines = ["0:00 " + humanize(manifest[0].id).replace(/^$/, "Intro")];
for (let i = 0; i < manifest.length; i++) {
  // both render layouts: chapters/<id>_rendered.mp4 and chapters/<id>/render.mp4
  const rendered = [path.join(CH, `${manifest[i].id}_rendered.mp4`), path.join(CH, manifest[i].id, "render.mp4")]
    .find(f => fs.existsSync(f));
  if(!rendered){console.error(`HARD FAIL: no rendered file for ${manifest[i].id}`);process.exit(1);}
  const d=probe(rendered);if(!Number.isFinite(d)||d<=0){console.error(`HARD FAIL: rendered file for ${manifest[i].id} is unprobeable`);process.exit(1);}
  if (i > 0) lines.push(`${hhmmss(t)} ${humanize(manifest[i].id) || manifest[i].id}`);
  t += d;
}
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
  const sm = JSON.parse(fs.readFileSync(stockManifest, "utf8"))
    .filter(m => m.status !== "UNRESOLVED")
    .filter(m => isReferenced(m.name));
  if (sm.length) attrib = "\n## Stock footage credits (Pexels/Pixabay)\n" + sm.map(m => `${m.creator || m.photographer || m.source || "Unknown creator"} — ${m.sourceUrl || m.pexelsUrl || m.recordUrl}`).join("\n") + "\n";
}
// open-license media credits (Tier 4b — openmedia_manifest carries license+author per file)
for (const om of [path.join(BASE, "assets", "openmedia", "openmedia_manifest.json"),
                  path.join(ROOT, "assets", "openmedia", "openmedia_manifest.json")]) {
  if (!fs.existsSync(om)) continue;
  const list = JSON.parse(fs.readFileSync(om, "utf8")).filter(m => m.name).filter(m => isReferenced(m.name));
  if (list.length) attrib += "\n## Open-license media credits\n" +
    list.map(m => `${m.author || "Unknown"} — ${m.license} — ${m.source_url}`).join("\n") + "\n";
  break;
}
// Historical/open archive media uses the immutable schema-v2 history manifest.
const historyManifest=path.join(ROOT,"assets","history","history_manifest.json");
if(fs.existsSync(historyManifest)){
  const doc=JSON.parse(fs.readFileSync(historyManifest,"utf8"));
  if(!Array.isArray(doc.assets))throw new Error("history_manifest.json has an unsupported shape");
  const used=doc.assets.filter(m=>isReferenced(path.basename(String(m.file||""))));
  if(used.length)attrib+="\n## Historical and archival media credits\n"+used.map(m=>`${m.creator||"Unknown creator"} — ${m.title||m.name} — ${m.license||m.rightsVerdict||"rights recorded in manifest"} — ${m.sourceUrl||m.recordUrl||"source recorded in manifest"}`).join("\n")+"\n";
}
attrib += buildSourcesCreditsSection(clipUseRecords);
fs.writeFileSync(path.join(BASE, "YOUTUBE.md"),
  `# ${EP} — YouTube packaging\n\n${titleVariants.length ? `## Title variants (Test & Compare)\n${titleVariants.map((title, index) => `${index + 1}. ${title}`).join("\n")}\n\n` : ""}## Chapters (paste into description)\n${lines.join("\n")}\n${attrib}`);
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
  try { doc = JSON.parse(fs.readFileSync(candidate, "utf8")); }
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
{
  const tr = tDoc;
  // segments[] is guaranteed non-empty by the attestation above, so the whisper.cpp
  // transcription[]/chunks[] adapter that used to sit here -- and the "no segments[], SRT skipped"
  // branch that followed it -- were both unreachable: any whisper-format file is rejected as a
  // candidate before reaching this point. Removed rather than left as decorative dead shims for a
  // format this pipeline retired (2026-08-06).
  const segs = tr.segments;
  {
    const srtTime = (x) => {
      const ms = Math.round((x % 1) * 1000);
      const h = Math.floor(x / 3600), m = Math.floor((x % 3600) / 60), s = Math.floor(x % 60);
      return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
    };
    const srt = segs.map((s, i) => {
      const st = s.start ?? s.timestamp?.[0] ?? 0, en = s.end ?? s.timestamp?.[1] ?? st + 2;
      return `${i + 1}\n${srtTime(st)} --> ${srtTime(en)}\n${(s.text || "").trim()}\n`;
    }).join("\n");
    fs.writeFileSync(path.join(BASE, `${EP}.srt`), srt);
    console.log(`${EP}.srt written (${segs.length} segments) from ${path.basename(tPath)}`);
  }
}

const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),finalFile=path.join(BASE,`${EP}_FINAL.mp4`),youtubeFile=path.join(BASE,"YOUTUBE.md"),srtFile=path.join(BASE,`${EP}.srt`);
if(!fs.existsSync(finalFile)||!fs.existsSync(youtubeFile)||!fs.existsSync(srtFile)){console.error("HARD FAIL: final MP4, YOUTUBE.md, and SRT must all exist before packaging can pass");process.exit(1);}
const disputeJsonFile=path.join(disputePacket.directory,"dispute_packet.json"),disputeMarkdownFile=path.join(disputePacket.directory,"dispute_packet.md");
const pass={schemaVersion:1,episode:EP,finalSha256:sha(finalFile),transcript:path.relative(ROOT,tPath),transcriptSha256:sha(tPath),youtubeSha256:sha(youtubeFile),srtSha256:sha(srtFile),disputePacket:{json:{path:path.relative(ROOT,disputeJsonFile).replaceAll("\\","/"),sha256:sha(disputeJsonFile)},markdown:{path:path.relative(ROOT,disputeMarkdownFile).replaceAll("\\","/"),sha256:sha(disputeMarkdownFile)},clipCount:disputePacket.json.clips.length},createdAt:new Date().toISOString()};
const passFile=path.join(ROOT,"build","youtube_meta_pass.json"),passTemp=`${passFile}.${process.pid}.tmp`;fs.writeFileSync(passTemp,`${JSON.stringify(pass,null,2)}\n`,{flag:"wx"});renameWithRetry(passTemp,passFile,{removeSourceOnFailure:true});
// auto-record in pipeline state and fail if the state write itself fails
const stateResult=spawnSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), "state.mjs"),
  "step", `ytmeta ${EP}`, "--status", "done", "--auto"],
  { shell: false, stdio: "pipe",env:{...process.env,PIPELINE_INTERNAL_CALL:"1"} });
if(stateResult.status!==0){console.error(`HARD FAIL: pipeline state rejected ytmeta completion: ${String(stateResult.stderr||stateResult.stdout).trim()}`);process.exit(1);}
