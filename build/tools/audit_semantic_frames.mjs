#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {renameWithRetry} from "./lib/files.mjs";
import {readItemStructure} from "./lib/item_structure.mjs";
import {loadChannelStandards, auditEpisodeStandards} from "./lib/channel_standards.mjs";
import {
  SEMANTIC_FRAME_EXTRACTION_CONTRACT,
  reusableSemanticFrameRow,
  semanticFrameExtractionIdentity,
} from "./lib/semantic_frame_cache.mjs";

verifyGateIntegrity("audit_semantic_frames.mjs");

const ROOT = process.cwd();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.join(HERE, "audit_semantic_frames_core.mjs");
const CORE_GIT_BLOB_SHA = "66e666fce5029aeb0e65a42d9801ef1330573f6f";
const argv = process.argv.slice(2);
const EP = (argv.find(value => /^EP\d{3}$/i.test(value)) || process.env.EPISODE_ID || "").toUpperCase();
const QA_DIR = EP ? path.join(ROOT, "build", "semantic_qa", EP) : null;
const SHEET = QA_DIR ? path.join(QA_DIR, "review_sheet.json") : null;

const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const gitBlobSha = file => {
  const bytes = fs.readFileSync(file);
  return crypto.createHash("sha1").update(Buffer.from(`blob ${bytes.length}\0`)).update(bytes).digest("hex");
};
const inside = file => {
  const base = path.resolve(ROOT);
  const target = path.resolve(file);
  return target !== base && target.startsWith(`${base}${path.sep}`);
};
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const atomicJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameWithRetry(temp, file, {removeSourceOnFailure: true});
};

function assertCore() {
  if (!fs.existsSync(CORE) || !fs.statSync(CORE).isFile()) throw new Error("semantic frame core implementation is missing");
  const observed = gitBlobSha(CORE);
  if (observed !== CORE_GIT_BLOB_SHA) throw new Error(`semantic frame core implementation drifted (${observed})`);
}

function runCore() {
  const child = spawnSync(process.execPath, [CORE, ...argv], {
    cwd: ROOT,
    env: process.env,
    stdio: "inherit",
    shell: false,
  });
  if (child.error) throw child.error;
  return Number.isInteger(child.status) ? child.status : 1;
}

function currentLineage() {
  const scriptFile = path.join(ROOT, "scripts", EP, "beats.json");
  const storyboardFile = path.join(ROOT, "build", "storyboard", "final.json");
  if (!inside(scriptFile) || !inside(storyboardFile) || !fs.existsSync(scriptFile) || !fs.existsSync(storyboardFile)) {
    throw new Error("semantic frame cache cannot bind current script/storyboard lineage");
  }
  const scriptDoc = readJson(scriptFile);
  const storyboardDoc = readJson(storyboardFile);
  const source = `scripts/${EP}/beats.json`;
  const structure = readItemStructure({
    beats: Array.isArray(scriptDoc) ? scriptDoc : scriptDoc?.beats,
    source,
  });
  const byBeatId = new Map((Array.isArray(storyboardDoc?.beats) ? storyboardDoc.beats : [])
    .map(beat => [String(beat?.id || ""), beat])
    .filter(([beatId]) => beatId));
  if (!byBeatId.size) throw new Error("semantic frame cache cannot bind an empty storyboard");
  return {structure, byBeatId};
}

function currentSourceHashesMatch(sheet) {
  const entries = Object.entries(sheet?.sourceHashes || {});
  if (!entries.length) return false;
  return entries.every(([relative, expected]) => {
    const file = path.resolve(ROOT, String(relative || ""));
    return inside(file) && fs.existsSync(file) && fs.statSync(file).isFile() && /^[a-f0-9]{64}$/i.test(String(expected || "")) && sha256(file) === String(expected).toLowerCase();
  });
}

function runChannelStandardsAudit() {
  const profileFile=path.join(ROOT,"build","intelligence","channel_profile.json");
  const profile=fs.existsSync(profileFile)?readJson(profileFile):{};
  const standards=loadChannelStandards(ROOT,profile,{required:Boolean(profile.channel_id)});
  if(!standards)return 0;
  const files={
    script:`scripts/${EP}/script.md`,narration:`scripts/${EP}/narration.txt`,beats:`scripts/${EP}/beats.json`,
    sources:`scripts/${EP}/sources.json`,plan:"build/media_plan.json",storyboard:"build/storyboard/final.json",
    review:"build/semantic_qa_pass.json",sheet:`build/semantic_qa/${EP}/review_sheet.json`,
    metadataDraft:"build/drafts/youtube_metadata_draft.json",chapterManifest:`videos/${EP}/chapters/manifest.json`,
  };
  const absolute=Object.fromEntries(Object.entries(files).map(([key,relative])=>[key,path.resolve(ROOT,relative)]));
  for(const [key,file] of Object.entries(absolute))if(!inside(file)||!fs.existsSync(file))throw new Error(`channel standards audit requires current ${key}: ${files[key]}`);
  const readRelative=key=>readJson(absolute[key]);
  const scriptText=fs.readFileSync(absolute.script,"utf8"),narrationText=fs.readFileSync(absolute.narration,"utf8"),beats=readRelative("beats"),sources=readRelative("sources");
  const plan=readRelative("plan"),storyboard=readRelative("storyboard"),reviewPass=readRelative("review"),draft=readRelative("metadataDraft"),chapters=readRelative("chapterManifest");
  const titles=draft.titleOptions||draft.titleVariants||[],thumbnailCopy=draft.thumbnailCopy||draft.thumbnailTexts||[];
  const thumbnailCoverage=Math.min(1,new Set(thumbnailCopy.map(value=>String(value).trim().toLowerCase()).filter(Boolean)).size/3);
  const chapterCoverage=Array.isArray(chapters)&&chapters.length?1:0;
  const beatsWithPackaging={...beats,channelStandards:{...(beats.channelStandards||{}),packaging:{...(beats.channelStandards?.packaging||{}),thumbnailConceptCoverage:thumbnailCoverage,chaptersCoverage:chapterCoverage}}};
  const title=String(titles[0]||draft.title||"");
  if(!reviewPass||reviewPass.episode!==EP)throw new Error("channel standards audit cannot bind a current semantic review pass");
  const inputHashes=Object.fromEntries(Object.entries(absolute).map(([key,file])=>[files[key],sha256(file)]));
  inputHashes[standards.__file]=standards.__sha256;
  const report=auditEpisodeStandards({root:ROOT,episode:EP,standards,scriptText,narrationText,beatsDoc:beatsWithPackaging,sourcesDoc:sources,title,plan,storyboard,reviewPass,inputHashes});
  report.semanticReview={reviewerRunId:reviewPass.reviewerRunId,reviewSheetSha256:reviewPass.reviewSheetSha256,status:"PASS"};
  const output=`videos/${EP}/standards_audit.json`;
  atomicJson(path.join(ROOT,output),report);
  console.log(`CHANNEL STANDARDS ${report.status} ${EP} -> ${output}`);
  if(report.status!=="PASS")throw new Error("channel standards S27 rubric failed: "+report.errors.join("; "));
  return 0;
}

function exactCacheHit() {
  if (!EP || !SHEET || !fs.existsSync(SHEET)) return null;
  let sheet, lineage;
  try {
    sheet = readJson(SHEET);
    lineage = currentLineage();
  } catch { return null; }
  if (sheet.schemaVersion !== 3 || sheet.episode !== EP || !String(sheet.producerRunId || "").trim() ||
      sheet.extractionContract !== SEMANTIC_FRAME_EXTRACTION_CONTRACT || !currentSourceHashesMatch(sheet) ||
      !Array.isArray(sheet.frames) || !sheet.frames.length) return null;
  for (const row of sheet.frames) {
    const frameFile = path.resolve(ROOT, String(row?.frame || ""));
    const renderFile = path.join(ROOT, "videos", EP, "chapters", String(row?.chapter || ""), "render.mp4");
    const storyboardBeat = lineage.byBeatId.get(String(row?.beat || ""));
    const scriptBeatId = String(storyboardBeat?.scriptBeatId || "");
    if (!scriptBeatId || String(row?.scriptBeatId || "") !== scriptBeatId) return null;
    if (!inside(frameFile) || !inside(renderFile) || !fs.existsSync(frameFile) || !fs.existsSync(renderFile)) return null;
    const currentFrameSha256 = sha256(frameFile);
    const currentRenderSha256 = sha256(renderFile);
    if (currentRenderSha256 !== String(row.chapterRenderSha256 || "").toLowerCase()) return null;
    let extractionInputSha256;
    try {
      extractionInputSha256 = semanticFrameExtractionIdentity({
        beat: row.beat,
        frame: row.frame,
        chapter: row.chapter,
        chapterRenderSha256: currentRenderSha256,
        window: row.window,
        midpoint: row.midpoint,
        localTimestamp: row.localTimestamp,
        intent: row.intent,
      });
    } catch { return null; }
    if (!reusableSemanticFrameRow({
      priorRow: row,
      expectedRow: {...row, extractionInputSha256},
      currentFrameSha256,
    })) return null;
  }
  return sheet;
}

function augmentCurrentSheet() {
  const sheet = readJson(SHEET);
  const lineage = currentLineage();
  const dataFile = path.join(ROOT, "build", "data.mjs");
  const data = fs.readFileSync(dataFile, "utf8");
  const chapterStarts = new Map([...data.matchAll(/id:\s*['"](ch[^'"]+)['"],\s*start:\s*([\d.]+),\s*end:\s*([\d.]+)/g)]
    .map(match => [match[1], Number(match[2])]));
  const frames = (sheet.frames || []).map(row => {
    const chapter = String(row?.chapter || "");
    const chapterStart = chapterStarts.get(chapter);
    const renderFile = path.join(ROOT, "videos", EP, "chapters", chapter, "render.mp4");
    const storyboardBeat = lineage.byBeatId.get(String(row?.beat || ""));
    const scriptBeatId = String(storyboardBeat?.scriptBeatId || "");
    if (!scriptBeatId) throw new Error(`semantic frame cache cannot bind scriptBeatId for ${row?.beat || "unknown beat"}`);
    if (!Number.isFinite(chapterStart) || !inside(renderFile) || !fs.existsSync(renderFile)) {
      throw new Error(`semantic frame cache cannot bind chapter render: ${chapter || "unknown"}`);
    }
    const chapterRenderSha256 = sha256(renderFile);
    const localTimestamp = Number(row.midpoint) - chapterStart;
    const extractionInputSha256 = semanticFrameExtractionIdentity({
      beat: row.beat,
      frame: row.frame,
      chapter,
      chapterRenderSha256,
      window: row.window,
      midpoint: row.midpoint,
      localTimestamp,
      intent: row.intent,
    });
    const item = lineage.structure.byBeatId.get(scriptBeatId);
    return {
      ...row,
      scriptBeatId,
      ...(item ? {itemGroup: item.itemGroup, displayRank: item.displayRank} : {}),
      chapterRenderSha256,
      localTimestamp,
      extractionInputSha256,
    };
  });
  const next = {
    ...sheet,
    schemaVersion: 3,
    extractionContract: SEMANTIC_FRAME_EXTRACTION_CONTRACT,
    extractionCachedAt: new Date().toISOString(),
    frames,
  };
  atomicJson(SHEET, next);
  return next;
}

try {
  assertCore();
  if (!EP || !SHEET) {
    process.exitCode = runCore();
  } else if (argv.includes("--verify")) {
    // The pinned core owns freshness verification and rejects a semantic_qa_pass.json that is
    // OLDER than review_sheet.json; this wrapper deliberately delegates rather than duplicating it.
    const status = runCore();
    process.exitCode = status === 0 ? runChannelStandardsAudit() : status;
  } else {
    const cached = exactCacheHit();
    if (cached) {
      console.log(`✓ semantic frame extraction cache: ${cached.frames.length} exact frame(s) reused; review sheet bytes preserved`);
      process.exitCode = 0;
    } else {
      const status = runCore();
      if (status !== 0) process.exitCode = status;
      else {
        const sheet = augmentCurrentSheet();
        console.log(`✓ semantic frame extraction cache sealed: ${sheet.frames.length} frame(s), reviewSheetSha256=${sha256(SHEET)}`);
        process.exitCode = 0;
      }
    }
  }
} catch (error) {
  console.error(`audit_semantic_frames: ${error.message}`);
  process.exitCode = 1;
}
