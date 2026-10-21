#!/usr/bin/env node
// Safe episode reset. Default keeps ONLY videos/<EP>/<EP>_FINAL.mp4 from the episode.
// Episode inputs, API downloads, generated media, review artifacts, renders, logs, and authoring
// state are removed. No local archive is created. There are no purge-final or keep-input modes.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {invalidateHistorySourcing} from "./lib/history_sourcing_invalidation.mjs";
import {requeueHistorySourcingFromReceipt} from "./lib/history_sourcing_requeue.mjs";
// TERMINAL_RESET_STAGE is the sentinel stage name this tool writes and stage_runner.mjs reads to
// recognise a deliberately-wiped journal. It used to be an independent string literal in each file
// (2026-08-06).
import {TERMINAL_RESET_STAGE} from "./lib/stage_journal.mjs";
import {episodeClearKeepPaths, removeEpisodeTarget, requireResetAuthorization} from "./lib/episode_clear_gate.mjs";

const ROOT=process.cwd(),args=process.argv.slice(2),EP=(args.find(value=>/^(?:EP|Ep)\d{3,4}$/.test(value))||"").toUpperCase();
const HISTORY_INVALIDATION_HELPER_SHA256="8b6e1b0f96d9e3f6a826db6692d6c49e711b886ef87aeca2778ab3f1f9ba618f";
verifyGateIntegrity("reset_episode.mjs");
if(args.includes("--sourcing-invalidation")){
  const helper=path.join(ROOT,"build","tools","lib","history_sourcing_invalidation.mjs");
  const helperSha=crypto.createHash("sha256").update(fs.readFileSync(helper)).digest("hex");
  if(helperSha!==HISTORY_INVALIDATION_HELPER_SHA256)throw new Error("S12-S15 sourcing invalidation helper identity is not approved by reset_episode.mjs");
  const options={};
  for(let index=0;index<args.length;index++){
    const key=args[index];
    if(key==="--sourcing-invalidation")continue;
    if(!["--episode","--reason","--requeue-from-receipt"].includes(key)||options[key]!==undefined)throw new Error("usage: npm.cmd run history:invalidate -- --episode EP### --reason \"verbatim reason\" | --requeue-from-receipt <path|latest> [--episode EP###]");
    const value=args[index+1];
    if(typeof value!=="string"||value.startsWith("--"))throw new Error("usage: npm.cmd run history:invalidate -- --episode EP### --reason \"verbatim reason\" | --requeue-from-receipt <path|latest> [--episode EP###]");
    options[key]=value;
    index++;
  }
  if(options["--requeue-from-receipt"]!==undefined){
    if(options["--reason"]!==undefined)throw new Error("--reason cannot be combined with --requeue-from-receipt");
    if(options["--episode"]&&!/^(?:EP|Ep)\d{3,4}$/.test(options["--episode"]))throw new Error("--episode must be EP### when requeueing from a receipt");
    try{
      console.log(JSON.stringify(await requeueHistorySourcingFromReceipt({root:ROOT,receiptReference:options["--requeue-from-receipt"],episode:options["--episode"]||null})));
    }catch(error){
      console.error("history sourcing requeue failed: "+error.message);
      process.exitCode=1;
    }
    if(process.exitCode)process.exit(1);
    process.exit(0);
  }
  if(!options["--episode"]||options["--reason"]===undefined)throw new Error("usage: npm.cmd run history:invalidate -- --episode EP### --reason \"verbatim reason\"");
  try{
    const invalidation=invalidateHistorySourcing({root:ROOT,episode:options["--episode"],reason:options["--reason"]});
    const requeue=await requeueHistorySourcingFromReceipt({root:ROOT,receiptReference:invalidation.receiptPath,episode:invalidation.episode,expectedReceiptSha256:invalidation.receiptSha256});
    console.log(JSON.stringify({...invalidation,requeue}));
  }catch(error){
    console.error("history sourcing invalidation failed: "+error.message);
    process.exitCode=1;
  }
  if(process.exitCode)process.exit(1);
  process.exit(0);
}
const DRY=args.includes("--dry"),QUIET=args.includes("--quiet"),KEEP_INPUTS=false,PURGE_FINAL=false,CLEAR=args.includes("--clear-authorized");
const planArg=args.find(value=>value.startsWith("--json-plan="));
const planFile=planArg?path.resolve(ROOT,planArg.slice("--json-plan=".length)):null;
const authorization=String(process.env.PIPELINE_RESET_TOKEN||"");
const unknown=args.filter(value=>!(/^(?:EP|Ep)\d{3,4}$/.test(value)||["--dry","--quiet","--clear-authorized"].includes(value)||value.startsWith("--json-plan=")));
if(!EP||unknown.length){console.error("usage: reset_episode.mjs EPxxx [--dry] [--quiet] [--json-plan=<path>] (destructive execution is acceptance-tool-only)");process.exit(2);}
const authFile=path.join(ROOT,"build","reset_authorization.json");
if(!DRY){
  requireResetAuthorization({root:ROOT,episode:EP});
  if(!CLEAR){
  let grant=null;try{grant=JSON.parse(fs.readFileSync(authFile,"utf8"));}catch{}
  const actual=authorization?crypto.createHash("sha256").update(authorization).digest("hex"):"",expected=String(grant?.tokenHash||"");
  const tokenValid=/^[a-f0-9]{64}$/i.test(actual)&&/^[a-f0-9]{64}$/i.test(expected)&&crypto.timingSafeEqual(Buffer.from(actual,"hex"),Buffer.from(expected,"hex"));
  if(!tokenValid||grant?.schemaVersion!==2||grant?.stageRunId!==String(process.env.STAGE_RUN_ID||"")||grant?.episode!==EP||grant?.purpose!=="accepted-final-no-archive-reset"||Date.now()>Number(grant?.expiresAtMs||0)){console.error("RESET REFUSED: destructive reset requires a current hash-only, stage-bound grant from final_acceptance.mjs after both user confirmations");process.exit(1);}
  fs.rmSync(authFile,{force:true});
  }
}
const finalFile=path.join(ROOT,"videos",EP,`${EP}_FINAL.mp4`),removed=[],epKey=EP.toLowerCase();
const keepRelative=episodeClearKeepPaths(ROOT,EP);
const kept=new Set(keepRelative.map(relative=>path.resolve(ROOT,relative)));
const manifestRelatives=["assets/stock/stock_manifest.json","assets/archive/archive_manifest.json","assets/history/history_manifest.json","assets/library/library_manifest.json","assets/openmedia/openmedia_manifest.json","assets/sfx/sfx_manifest.json","assets/generated/generated_image_manifest.json"];
for(const relative of manifestRelatives){const file=path.join(ROOT,relative);if(!fs.existsSync(file))continue;let doc;try{doc=JSON.parse(fs.readFileSync(file,"utf8"));}catch(error){throw new Error(`reset preflight: unreadable manifest ${relative}: ${error.message}`);}if(!Array.isArray(doc)&&!Array.isArray(doc.assets))throw new Error(`reset preflight: unsupported manifest shape ${relative}`);}
const inside=target=>{const value=path.resolve(target);if(value===path.resolve(ROOT)||!value.startsWith(`${path.resolve(ROOT)}${path.sep}`))throw new Error(`unsafe reset target: ${target}`);return value;};
const rm=(target,reason)=>removeEpisodeTarget({root:ROOT,target,keepPaths:keepRelative,dryRun:DRY,reason,removed});
const walkFiles=(dir,visit)=>{if(!fs.existsSync(dir))return;for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const target=path.join(dir,entry.name);if(entry.isDirectory())walkFiles(target,visit);else if(entry.isFile())visit(target,entry);}};

// Capture current fetch-plan names before deleting build plans.
// FAIL-CLOSED (2026-07-26): episode media is NOT uniformly episode-prefixed — assets/history holds
// names like hook_1_stock.jpg / item01_shot003_stock.jpg, so the epKey prefix test below misses them
// and the plan is the ONLY enumeration of what to delete. Losing the plan first therefore used to let
// hundreds of files survive a "clean" reset and contaminate the next episode. A reset that cannot
// enumerate what it must delete must refuse, not silently under-delete.
const pulledNames=new Set();
let planFileCount=0;
for(const file of fs.existsSync(path.join(ROOT,"build"))?fs.readdirSync(path.join(ROOT,"build")):[]){
  if(!/^(?:(?:stock|archive|openmedia|nasa|sfx)_plan.*|media_plan|music_plan|sfx_generation_plan)\.json$/i.test(file))continue;
  let plan;try{plan=JSON.parse(fs.readFileSync(path.join(ROOT,"build",file),"utf8"));}catch(error){throw new Error(`reset preflight: unreadable media plan build/${file}: ${error.message}`);}
  if(CLEAR&&String(plan.episode||"").toUpperCase()!==EP)continue;
  planFileCount++;
  for(const item of plan.items||[])if(item.name)pulledNames.add(String(item.name).toLowerCase());
  // Audio plans name their outputs differently: sfx cues by `name` (soft-whoosh.mp3), music cues by
  // `id` (ep001_main.mp3). Without these, generated cues survived every reset.
  for(const cue of plan.cues||[])for(const key of [cue.name,cue.id])if(key)pulledNames.add(String(key).toLowerCase());
}
// P-stage runs keep their selected media paths in run JSON instead of historical media plans.
const pMediaPaths=new Set(),pRunRoot=path.join(ROOT,"build/runtime/pipeline",EP);
if(fs.existsSync(pRunRoot)){
  const runStat=fs.lstatSync(pRunRoot);if(!runStat.isDirectory()||runStat.isSymbolicLink())throw new Error("unsafe P-stage run root for clear");
  const mediaExtension=/\.(?:mp4|mov|mkv|webm|mp3|wav|m4a|ogg|flac|png|jpe?g|webp|avif|gif)$/i;
  const collect=(value,key="")=>{
    if(Array.isArray(value)){for(const item of value)collect(item,key);return;}
    if(value&&typeof value==="object"){for(const [childKey,child]of Object.entries(value))collect(child,childKey);return;}
    if(typeof value!=="string"||!/^(?:path|file|localPath|mediaPath|artifactPath|outputFile|previewFile|stripFile|sourcePath|localPreview|localStrip)$/i.test(key)||!mediaExtension.test(value))return;
    const relative=path.isAbsolute(value)?path.relative(ROOT,value):value;
    if(relative.startsWith("..")||path.isAbsolute(relative))throw new Error(`unsafe P-stage media reference: ${value}`);
    const normalized=relative.replaceAll("\\","/");
    if(normalized.startsWith("assets/")||normalized.startsWith(`videos/${EP}/`)||normalized.startsWith(`build/runtime/episode-media/${EP}/`))pMediaPaths.add(normalized);
  };
  walkFiles(pRunRoot,target=>{if(!target.endsWith(".json"))return;let doc;try{doc=JSON.parse(fs.readFileSync(target,"utf8"));}catch(error){throw new Error(`cannot enumerate P-stage media from ${target}: ${error.message}`);}collect(doc);});
  if([...pMediaPaths].some(relative=>!kept.has(path.resolve(ROOT,relative))))planFileCount++;
}

// Root/source inputs.
const inputPattern=/^TH(_Converted)?\.(mp4|mp3|bak|wav|json)$|^TH_RECOVERED\.mp4$|^captions\.srt$|^transcript\.json$/i;
for(const entry of fs.readdirSync(ROOT,{withFileTypes:true})){
  if(!entry.isFile())continue;const target=path.join(ROOT,entry.name);
  if(inputPattern.test(entry.name)&&!KEEP_INPUTS)rm(target,"episode input");
  else if(new RegExp(`${EP}.*script|script.*${EP}`,"i").test(entry.name)&&/\.(md|txt|docx)$/i.test(entry.name)&&!KEEP_INPUTS)rm(target,"episode script");
  // Any episode-scoped image-prompt markdown at the repo root, not one hardcoded generator's file
  // name (2026-08-06). This used to match only "nanobanana_prompts_<ep>.md", so a channel whose
  // prompt sheet is named for a different image model left that file behind on every reset -- and
  // the literal had to be hand-edited to ship such a channel. Still episode-scoped (the name must
  // contain this episode's id) and still limited to .md at the root, so nothing unrelated matches.
  else if((/prompts?[_-]/i.test(entry.name)&&/\.md$/i.test(entry.name)&&entry.name.toLowerCase().includes(epKey))||(/\.(log|tmp)$/i.test(entry.name)&&(!CLEAR||entry.name.toLowerCase().includes(epKey))))rm(target,"episode prompt/log");
}
for(const entry of fs.existsSync(path.join(ROOT,"assets"))?fs.readdirSync(path.join(ROOT,"assets"),{withFileTypes:true}):[])if(entry.isFile()&&inputPattern.test(entry.name)&&!KEEP_INPUTS)rm(path.join(ROOT,"assets",entry.name),"episode input in assets");

// Episode directory: exact final only. Redo mode keeps reusable transcript build but purges final.
const epDir=path.join(ROOT,"videos",EP);
if(fs.existsSync(epDir))for(const entry of fs.readdirSync(epDir,{withFileTypes:true})){
  const target=path.join(epDir,entry.name);
  if(kept.has(path.resolve(target)))continue;
  if(KEEP_INPUTS&&entry.isDirectory()&&entry.name==="build")continue;
  rm(target,"episode render/input/packaging artifact");
}

// Review staging is per-current-episode and never survives reset.
// assets/audio/** (music, sfx, narration) added 2026-07-26: it was absent from BOTH this purge and
// mediaRoots, so an episode's music/sfx review_attestation.json survived reset and could satisfy the
// NEXT episode's verify_music_review / verify_sfx_review gates. That is the exact leak
// EXECUTION_MAP.json's episodeIsolation.mustResetBetweenEpisodes names as forbidden.
for(const mediaRoot of ["assets/stock","assets/archive","assets/history","assets/openmedia","assets/nasa","assets/sfx","assets/generated","assets/audio","assets/audio/music","assets/audio/sfx","assets/audio/narration"]){const dir=path.join(ROOT,mediaRoot);if(fs.existsSync(dir))for(const entry of fs.readdirSync(dir,{withFileTypes:true}))if(entry.isDirectory()&&/^_review/i.test(entry.name)){
  const reviewDir=path.join(dir,entry.name);
  if(!CLEAR)rm(reviewDir,"episode candidate/review staging");
  else walkFiles(reviewDir,target=>{
    if(path.basename(target).toUpperCase().includes(EP)){rm(target,"episode candidate/review staging");return;}
    if(path.extname(target).toLowerCase()!==".json")return;
    let doc;try{doc=JSON.parse(fs.readFileSync(target,"utf8"));}catch{return;}
    if(String(doc?.episode||doc?.episodeId||"").toUpperCase()===EP)rm(target,"episode candidate/review staging");
  });
}}
if(!CLEAR)rm(path.join(ROOT,"assets","nano"),"episode candidate/review staging");
// Reviewed-audio artifacts are per-episode evidence, never cross-episode library content.
for(const relative of ["assets/audio/music/music_manifest.json","assets/audio/sfx/generated_sfx_manifest.json","assets/audio/sfx/generated_sfx_review_attestation.json"]){
  const file=path.join(ROOT,relative);if(!fs.existsSync(file))continue;
  if(CLEAR){let doc;try{doc=JSON.parse(fs.readFileSync(file,"utf8"));}catch(error){throw new Error(`cannot classify audio manifest ${relative}: ${error.message}`);}if(String(doc.episode||doc.episodeId||"").toUpperCase()!==EP)continue;}
  rm(file,"episode audio manifest/attestation");
}

// Remove all episode-fetched/generated media, including selected API outputs.
const mediaRoots=["assets/stock","assets/archive","assets/history","assets/openmedia","assets/generated","assets/cutouts","assets/sfx","assets/bgm","assets/audio"];
// OWNED SFX LIBRARY (2026-08-06). assets/sfx is swept as a media root, but a few cues in it are NOT
// episode media -- gen.mjs names them in its own source (soft-whoosh, evidence-tick) and cannot
// render without them. Deleting them on reset broke the next episode's very first render. The
// library file is the single source of truth for which files are exempt, so adding a cue there
// protects it here automatically rather than needing a second list to be kept in sync.
const ownedSfxFiles=(()=>{
  const file=path.join(ROOT,"production","OWNED_SFX_LIBRARY.json");
  if(!fs.existsSync(file))throw new Error(`RESET REFUSED: production/OWNED_SFX_LIBRARY.json is missing, so the permanent SFX cues gen.mjs depends on cannot be identified and would be deleted as episode media.`);
  let doc;try{doc=JSON.parse(fs.readFileSync(file,"utf8"));}catch(e){throw new Error(`RESET REFUSED: production/OWNED_SFX_LIBRARY.json is unreadable (${e.message}); refusing to sweep assets/sfx without knowing which cues are permanent.`);}
  return new Set((doc.cues||[]).map(c=>path.resolve(ROOT,String(c.file||"").replaceAll("\\","/"))));
})();
const isOwnedSfx=(target)=>ownedSfxFiles.has(path.resolve(target));
// Snapshot the permanent cross-episode artifacts BEFORE any sweep runs, so the survival check at the
// end can tell "this sweep deleted it" from "it was never here" (a brand-new channel has no authored
// channel_profile.json yet, and that is a valid state briefing.mjs handles by writing a template).
const permanentRelatives=[
  ...[...ownedSfxFiles].map(abs=>path.relative(ROOT,abs).replaceAll("\\","/")),
  "build/intelligence/channel_profile.json",
  // A gate-manifest target: deleting it makes test_architecture_regressions.mjs fail outright.
  "build/approved_designed_assets.json",
].filter(relative=>fs.existsSync(path.join(ROOT,relative)));
const deletedMediaNames=new Set();
// FAIL-CLOSED: with no plan on disk the sweep below can only match the epKey prefix, which misses the
// majority of episode media (assets/history uses hook_*/item*_shot* names). Refuse rather than report a
// clean reset that silently left the next episode contaminated.
if(!planFileCount){
  const preservedRelatives=new Set([...manifestRelatives,"assets/stock/ATTRIBUTION.md"].map(relative=>path.resolve(ROOT,relative)));
  const stranded=[];
  // isOwnedSfx: a permanent cue is not "stranded episode media", and flagging it here would make
  // every no-plan reset refuse outright.
  for(const relative of mediaRoots)walkFiles(path.join(ROOT,relative),target=>{const base=path.basename(target).toLowerCase();if(!base.startsWith(epKey)&&!/^\.gitkeep$/.test(base)&&!isOwnedSfx(target)&&!preservedRelatives.has(path.resolve(target)))stranded.push(path.relative(ROOT,target));});
  if(stranded.length)throw new Error(`RESET REFUSED: no media/audio plan remains in build/, so ${stranded.length} non-episode-prefixed media file(s) cannot be enumerated for deletion (e.g. ${stranded.slice(0,3).join(", ")}). Restore the episode's media_plan.json/music_plan.json/sfx_generation_plan.json before resetting, or the next episode inherits this media.`);
}
for(const relative of mediaRoots){
  const dir=path.join(ROOT,relative);
  // `.task.json` sidecars sit beside each generated cue (soft-whoosh.mp3.task.json); match on the cue
  // name so provenance sidecars never outlive the media they describe.
  walkFiles(dir,target=>{if(isOwnedSfx(target))return;const base=path.basename(target).toLowerCase(),stem=path.parse(base).name,cueStem=base.replace(/\.(?:mp3|wav|m4a|json)$/,"").replace(/\.task$/,"").replace(/\.(?:mp3|wav|m4a)$/,"");if(base.startsWith(epKey)||pulledNames.has(base)||pulledNames.has(stem)||pulledNames.has(cueStem)){deletedMediaNames.add(base);rm(target,"episode-fetched/generated media");}});
}

for(const relative of pMediaPaths)rm(path.join(ROOT,relative),"P-stage episode media reference");

// Prune shared manifests/attribution rows that pointed at removed episode media.
if(!DRY&&!CLEAR){
  for(const relative of manifestRelatives){
    const file=path.join(ROOT,relative);if(!fs.existsSync(file))continue;
    let doc;try{doc=JSON.parse(fs.readFileSync(file,"utf8"));}catch(error){throw new Error(`cannot safely prune unreadable manifest ${relative}: ${error.message}`);}
    const keep=row=>{const name=path.basename(String(row?.name||row?.file||"")).toLowerCase();return name&&!deletedMediaNames.has(name)&&!name.startsWith(epKey)&&!pulledNames.has(path.parse(name).name);};
    const next=Array.isArray(doc)?doc.filter(keep):Array.isArray(doc.assets)?{...doc,assets:doc.assets.filter(keep)}:null;if(next==null)throw new Error(`cannot safely prune unsupported manifest shape: ${relative}`);
    const temp=`${file}.${process.pid}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(next,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,file);
  }
  const attribution=path.join(ROOT,"assets","stock","ATTRIBUTION.md");
  if(fs.existsSync(attribution)){const lines=fs.readFileSync(attribution,"utf8").split(/\r?\n/).filter(line=>![...deletedMediaNames].some(name=>line.toLowerCase().includes(name)));const temp=`${attribution}.${process.pid}.tmp`;fs.writeFileSync(temp,lines.join("\n"),{flag:"wx"});fs.renameSync(temp,attribution);}
}

// Per-episode build products. Tools/config and cross-episode lessons/ledger remain.
// NOTE (2026-07-26): audit_contrast.json and audit_geometry.json were REMOVED from this list. They are
// project-level gate DATA describing the card types gen.mjs emits — not episode state. Deleting them on
// reset re-created the exact failure they were authored to fix: preflight hard-fails on their absence,
// and an empty/regenerated stub makes five gates (readability, dwell, max-one-readable, TEXT OVERFLOW,
// contrast) silently skip every card and report PASS. They change only when gen.mjs's card set changes.
  const buildTargets=["data.mjs","media_plan.json","storyboard","storyboard_lock.json","storyboard_cycle_lock.json","storyboard_compiled.json","snap_report.json","media_preflight_pass.json","media_census.json","audit_pass.json","render_plan.json","semantic_qa_pass.json","visual_qa_pass.json","final_media_pass.json","youtube_meta_pass.json","RUN_SUMMARY.md","production_mode.json","BLOCKED.md","snapshot_probe",
  // Added 2026-07-26 — every one of these survived reset and carried episode state into the next run.
  "episode_cursor.json","music_plan.json","sfx_generation_plan.json","slice_manifest.json","th_audio.json","th_audio.wav.json","final_acceptance_pending.json","reset_plan_preview.json","timing_correction_report.json","history_candidates_process.json","plan_supersessions.json","plan_supersessions","intake","image_prompts","analytics/episode_metrics.json",
  // REMOVED 2026-08-06: "approved_designed_assets.json". It is a USER-ONLY allowlist, HARDCODED in
  // gate_integrity.mjs and asserted as HARDCODED by audit_gate_security.mjs, precisely so an agent
  // cannot self-approve a designed asset (storyboard.mjs: "agents cannot self-approve (that file is
  // integrity-pinned)"). Deleting it on reset removed a gate-manifest target, so test_architecture_
  // regressions.mjs hard-failed on "gate manifest target missing" after every reset. It is also not
  // reset's file to rewrite: clearing it automatically would be the pipeline mutating a user approval
  // record, which is the exact thing the pinning forbids. If approvals should be cleared between
  // episodes, the USER edits it and reapproves -- the same two-key discipline used everywhere else.
  // Stale entries are harmless in the meantime: they name specific files, and the media they point at
  // is deleted by this very reset, so media_census/storyboard reject them on provenance anyway.
  // Added 2026-07-27 (P2f) — new S02/S07 real evidence stamps; must not survive into the next episode's run either.
  "preflight_pass.json","briefing_ack.json",
  // Added 2026-08-06 — measured per-asset framing and the poster stills cut for contained clips.
  // Both are bound to THIS episode's asset set; carrying them forward would let gen.mjs frame a
  // new episode's media against a previous episode's measurements, which is the same stale-artifact
  // class this whole list exists to close.
  "media_geometry.json","framing_posters",
  ];
for(const relative of buildTargets)rm(path.join(ROOT,"build",relative),"episode build state");
if(CLEAR){
  for(const relative of [`build/runtime/pipeline/${EP}`,`build/runtime/episode-media/${EP}`,`build/runtime/audio-stems/${EP}`,`build/runtime/episode-media-retention/${EP}.json`,`build/runtime/production/${EP}`,`build/retention/receipts/${EP}.json`])rm(path.join(ROOT,relative),"episode runtime/cache");
  const mediaCache=path.join(ROOT,"build/runtime/media-cache");
  const sweepEpisodeNames=dir=>{if(!fs.existsSync(dir))return;for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    const target=path.join(dir,entry.name);
    if(entry.isSymbolicLink())throw new Error(`unsafe episode cache link: ${target}`);
    if(entry.name.toUpperCase()===EP||entry.name.toUpperCase().startsWith(`${EP}_`)||entry.name.toUpperCase().startsWith(`${EP}-`))rm(target,"episode runtime cache");
    else if(entry.isDirectory())sweepEpisodeNames(target);
  }};
  sweepEpisodeNames(mediaCache);
  for(const relative of ["production/jobs","production/completed","production/inbox","production/reservations"]){const dir=path.join(ROOT,relative);if(!fs.existsSync(dir))continue;
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      if(!entry.isDirectory())continue;const target=path.join(dir,entry.name);
      const file=path.join(target,"job.json");let job=null;
      if(fs.existsSync(file)){if(fs.lstatSync(file).isSymbolicLink())throw new Error(`unsafe episode job link: ${file}`);try{job=JSON.parse(fs.readFileSync(file,"utf8"));}catch(error){throw new Error(`cannot classify episode job ${file}: ${error.message}`);}}
      if(entry.name.toUpperCase()===EP||String(job?.episode||"").toUpperCase()===EP)rm(target,"episode job state");
    }
  }
}

// build/intelligence/ (2026-08-06) is MIXED scope, so it is swept per-file rather than removed
// wholesale. It holds episode-measured artifacts (script_shape.json, structure_plan.json — derived
// from THIS episode's beats; carrying them forward would plan a new episode's structure against a
// previous script's turns) alongside channel_profile.json, the channel's permanent weighted
// audience model: git-tracked, hard-required by storyboard.mjs, and NOT regenerable by the pipeline
// — briefing.mjs only writes an empty template when it is absent, so deleting it costs a
// hand-authored profile AND hard-fails the next episode's storyboard draft. Listing the directory
// in buildTargets did exactly that; it is the same permanent-artifact-swept-as-episode-state defect
// that OWNED_SFX_LIBRARY.json was created to fix, in a second location.
// FAIL-CLOSED: the keep-set is an explicit allow-list, so any FUTURE file written here is treated
// as episode state and deleted. A new cross-episode artifact must be added below deliberately;
// forgetting leaks nothing into the next episode, which is the safe direction to be wrong in.
const INTELLIGENCE_KEEP=new Set(["channel_profile.json","channel_profile.json.template"]);
const intelligenceDir=path.join(ROOT,"build","intelligence");
if(fs.existsSync(intelligenceDir))for(const entry of fs.readdirSync(intelligenceDir,{withFileTypes:true})){
  if(INTELLIGENCE_KEEP.has(entry.name))continue;
  rm(path.join(intelligenceDir,entry.name),"episode-measured intelligence artifact");
}
rm(path.join(ROOT,"build","semantic_qa",EP),"episode semantic frame evidence");
for(const entry of fs.existsSync(path.join(ROOT,"build"))?fs.readdirSync(path.join(ROOT,"build"),{withFileTypes:true}):[]){
  if(!entry.isFile())continue;const lower=entry.name.toLowerCase();
  // image_brief_*.json added 2026-08-06: these are per-shot generated-image briefs, episode-scoped by
  // construction (each carries an "episode" field), but named for the BEAT -- image_brief_hook_shot011_stock.json
  // -- so the epKey test above never matched them and 17 survived a full clear, ready to be picked up
  // as this episode's briefs by the next run.
  if(lower.includes(epKey)||(!CLEAR&&(/\.log$/i.test(entry.name)||/\.pid$/i.test(entry.name)||/^RUN_LOG_/i.test(entry.name)||/^_gen_/i.test(entry.name)||/^(?:stock|archive|openmedia|nasa|sfx)_plan.*\.json$/i.test(entry.name)||/^stock-(?:apply|candidates|strips)/i.test(entry.name)||/^image_brief_.*\.json$/i.test(entry.name))))rm(path.join(ROOT,"build",entry.name),"episode log/generated helper");
}
// build/task_cache/ (added 2026-08-06) is a DURABLE provider-response cache, deliberately kept across
// episodes so an identical request is not paid for twice -- but its per-episode entries are named
// EP001_hook_shot011_stock.jpg.task.json, and the loop above only reads build/'s TOP LEVEL, so nothing
// ever swept them. They can never be cache-hit again (the episode id is in the key), so they are pure
// stale state carrying old prompts and provider payloads forward. Cross-episode entries (llm/ digests
// keyed by content hash) are genuinely reusable and are left alone -- only names bearing THIS episode's
// id are removed, which is the same rule the top-level loop applies.
walkFiles(path.join(ROOT,"build","task_cache"),target=>{
  if(path.basename(target).toLowerCase().includes(epKey))rm(target,"episode-scoped provider task cache");
});
const archiveDir=path.join(ROOT,"build","_archive");
if(fs.existsSync(archiveDir))rm(archiveDir,"old local episode archive (archives forbidden)");

if(!DRY){
  const resetAt=new Date().toISOString(),journalFile=path.join(ROOT,"build","stage_journal.json"),statusFile=path.join(ROOT,"build","STAGE_STATUS.md");
  const priorJournal=CLEAR?JSON.parse(fs.readFileSync(journalFile,"utf8")):null;
  const activeRun=CLEAR?priorJournal?.active?.[process.env.STAGE_RUN_ID||""]:null;
  if(CLEAR&&!activeRun)throw new Error("episode clear lost its stage wrapper capability");
  const journal={schemaVersion:1,project:path.basename(ROOT),episode:null,updatedAt:resetAt,lastCompleted:{stage:TERMINAL_RESET_STAGE,status:"completed",agent:process.env.PRODUCTION_AGENT||"user-shell",episode:EP,completedAt:resetAt,next:"declare production mode for the next episode"},active:CLEAR?{[activeRun.runId]:activeRun}:{},terminalIndex:{},history:[]};
  const journalTemp=`${journalFile}.${process.pid}.tmp`;fs.writeFileSync(journalTemp,`${JSON.stringify(journal,null,2)}\n`,{flag:"wx"});fs.renameSync(journalTemp,journalFile);
  const status=`# STAGE STATUS — ${path.basename(ROOT)}\nUpdated: ${resetAt}\n\n## Last completed\n- ${TERMINAL_RESET_STAGE} by ${process.env.PRODUCTION_AGENT||"user-shell"} at ${resetAt}\n- Next: declare production mode for the next episode\n\n## Active or interrupted work\n- none\n`;
  const statusTemp=`${statusFile}.${process.pid}.tmp`;fs.writeFileSync(statusTemp,status,{flag:"wx"});fs.renameSync(statusTemp,statusFile);
  const stateFile=path.join(ROOT,"PIPELINE_STATE.md");
  fs.writeFileSync(stateFile,`# PIPELINE_STATE — ${path.basename(ROOT)}\nLast updated: ${new Date().toISOString()}\n\n## Episode in flight: ${KEEP_INPUTS?`${EP} — redo inputs retained`:"idle — awaiting next episode"}\n\n## Live log (machine-appended)\n- [${new Date().toISOString()}] RESET [${process.env.PRODUCTION_AGENT||"user-shell"}]: ${EP} cleared; exact final ${PURGE_FINAL?"purged":"preserved"}; fetched/generated media removed; no local archive retained.\n`);
  const remaining=removed.filter(item=>fs.existsSync(path.resolve(ROOT,item.path)));if(remaining.length)throw new Error(`reset incomplete; ${remaining.length} planned artifact(s) remain`);
  const remainingEpisode=fs.existsSync(epDir)?fs.readdirSync(epDir).filter(name=>![...kept].some(file=>file===path.resolve(epDir,name)||file.startsWith(`${path.resolve(epDir,name)}${path.sep}`))):[];if(remainingEpisode.length)throw new Error(`reset incomplete; episode directory still contains: ${remainingEpisode.join(", ")}`);
}

// PERMANENT-ARTIFACT SURVIVAL CHECK (2026-08-06). Twice now a cross-episode artifact has been swept
// as episode state and only surfaced at the NEXT episode's render/storyboard: the owned SFX cues
// gen.mjs names in its own source, and channel_profile.json. Both failures were silent at reset time
// and loud much later, which is the worst possible ordering. This asserts the outcome directly
// rather than trusting each sweep's own exemption logic, and it runs in DRY mode too, so a
// `npm run reset` preview catches a regression before anyone runs the destructive path.
{
  // Ancestor-aware: rm() records a DIRECTORY when a whole tree is swept, so an exact-path test would
  // miss "build/intelligence" taking channel_profile.json down with it -- which is precisely how the
  // defect this check exists to catch was written in the first place.
  const plannedRemoval=new Set(removed.map(item=>item.path.replaceAll("\\","/")));
  const sweptBy=(relative)=>{
    let cursor=relative;
    while(cursor&&cursor!=="."){ if(plannedRemoval.has(cursor))return cursor; cursor=path.posix.dirname(cursor); }
    return null;
  };
  const casualties=permanentRelatives
    .map(relative=>({relative,via:sweptBy(relative)}))
    .filter(({relative,via})=>via||(!DRY&&!fs.existsSync(path.join(ROOT,relative))))
    .map(({relative,via})=>via&&via!==relative?`${relative} (via ${via}/)`:relative);
  if(casualties.length)throw new Error(`RESET BUG: ${casualties.length} permanent cross-episode artifact(s) were swept as episode state: ${casualties.join(", ")}. These are channel-level assets the next episode hard-requires and the pipeline cannot regenerate. Fix the sweep's exemption rather than restoring the files by hand.`);
}

const bytes=removed.reduce((sum,item)=>sum+item.bytes,0);
const plan={schemaVersion:1,episode:EP,dryRun:DRY,keepInputs:KEEP_INPUTS,purgeFinal:PURGE_FINAL,protectedFinal:!PURGE_FINAL?path.relative(ROOT,finalFile):null,keptPaths:keepRelative,itemCount:removed.length,directFileBytes:bytes,noArchive:true,items:removed};
if(planFile){inside(planFile);fs.mkdirSync(path.dirname(planFile),{recursive:true});fs.writeFileSync(planFile,`${JSON.stringify(plan,null,2)}\n`);}
console.log(`${DRY?"[DRY RUN] would remove":"removed"} ${removed.length} item(s), at least ${(bytes/1e9).toFixed(2)} GB of directly counted files; no archive created.`);
if(!QUIET)for(const item of removed)console.log(`  - ${item.path} (${item.reason})`);
if(!PURGE_FINAL)console.log(`PRESERVED FINAL ONLY: ${path.relative(ROOT,finalFile)}`);
console.log("Pipeline idle and ready for the next episode mode declaration.");
