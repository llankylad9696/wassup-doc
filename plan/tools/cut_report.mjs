#!/usr/bin/env node
// W711 item 11 (2026-10-23): a one-page editorial view of an episode's cuts for human review. Reads the channel's current P-run
// artifacts (P07 or P08 allocation, P03 requirements, P06 candidates, P01 script) through their receipts (bytes must match),
// rebuilds the editorial shots with the engine's lib/editorial_shots.mjs (the same hold/cut definition P07 and P10 use) and writes:
//   videos/<EP>/_review/cut_report.md      every shot: time, length, media, treatment, beats covered, why it cut, flags
//   videos/<EP>/_review/contact_sheet_N.jpg one frame per shot (mid-shot) from the final render, when it exists
// Deterministic flags only (no model call): brief shots, designed shots too short to read, stills held past the hold table,
// quick callbacks of the same media, cut rate per chapter. Read-only for production state; review files live with the episode's
// media and are purged with it at P13.
// Usage: node plan/tools/cut_report.mjs ../channels/<slug> --episode EP001 [--stage P08|P07] [--no-sheet]
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";

const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const {buildEditorialShots, buildHoldContext} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/editorial_shots.mjs")).href);
export const CUT_FLAGS = Object.freeze({briefMs: 1500, designedReadMs: 4000, stillHoldMs: 6000, callbackMs: 60000});

const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const clock = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}.${Math.floor((ms % 1000) / 100)}`;

/** One artifact through its stage receipt; refuses bytes that no longer match the receipt. */
export function readStageArtifact(channelRoot, episode, stageId, role) {
  const receiptFile = path.join(channelRoot, "build/runtime/pipeline", episode, "receipts", `${stageId}.json`);
  if (!fs.existsSync(receiptFile)) return null;
  const row = JSON.parse(fs.readFileSync(receiptFile, "utf8")).outputs?.find(output => output.role === role);
  if (!row) return null;
  const file = path.join(channelRoot, row.path);
  if (sha256(file) !== String(row.sha256).replace(/^sha256:/, "")) throw new Error(`${stageId} ${role} bytes no longer match its receipt`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
const itemsOf = value => value?.items ?? value ?? [];

/** Shots plus deterministic review flags and per-chapter cut rates (pure; the CLI and the test share it). */
export function buildCutReport({allocation, requirements, candidates, chapters = []}) {
  const holds = buildHoldContext({candidates, requirements});
  const shots = buildEditorialShots(allocation.beats || [], holds);
  const media = holds.media, lastSeen = new Map();
  const rows = shots.map((shot, index) => {
    const ms = shot.timelineEndMs - shot.timelineStartMs, kind = shot.candidateId.startsWith("designed:") ? "designed" : media[shot.candidateId]?.mediaType || "unknown";
    const flags = [];
    if (ms < CUT_FLAGS.briefMs) flags.push("BRIEF");
    if (kind === "designed" && ms < CUT_FLAGS.designedReadMs) flags.push("READ_TIME");
    if (["image", "open-photo", "still"].includes(kind) && ms > CUT_FLAGS.stillHoldMs) flags.push("STILL_LONG");
    const prior = lastSeen.get(shot.candidateId);
    if (prior !== undefined && shot.timelineStartMs - prior < CUT_FLAGS.callbackMs) flags.push("QUICK_CALLBACK");
    lastSeen.set(shot.candidateId, shot.timelineEndMs);
    return {n: index + 1, ...shot, ms, kind, flags};
  });
  const chapterRates = chapters.map(chapter => {
    const inside = rows.filter(row => row.timelineStartMs >= chapter.startMs && row.timelineStartMs < chapter.endMs);
    const minutes = Math.max(1e-9, (chapter.endMs - chapter.startMs) / 60000);
    return {chapterId: chapter.chapterId, shots: inside.length, cutsPerMinute: Number((inside.length / minutes).toFixed(1)), held: inside.filter(row => row.coveredBeatIds.length > 1).length};
  });
  const reasons = {};
  for (const row of rows) reasons[row.cutReason] = (reasons[row.cutReason] || 0) + 1;
  // W711: the SELECTED timeline's mix by screen time (P06 only projects what the inventory could support).
  const totalMs = rows.reduce((sum, row) => sum + row.ms, 0), share = predicate => totalMs ? Number((rows.filter(predicate).reduce((sum, row) => sum + row.ms, 0) / totalMs).toFixed(4)) : 0;
  const selectedMix = {totalMs, real: share(row => ["video", "open-video", "image", "open-photo", "still", "document"].includes(row.kind)), moving: share(row => ["video", "open-video"].includes(row.kind)), designed: share(row => row.kind === "designed")};
  return {rows, chapterRates, reasons, selectedMix, units: (allocation.beats || []).length};
}

export function renderCutReport(report, {episode, stageId, sheets = []}) {
  const flagged = report.rows.filter(row => row.flags.length);
  const lines = [`# ${episode} cut report (${stageId} allocation)`, "",
    `${report.units} allocation units -> ${report.rows.length} shots; held shots (one shot over several beats): ${report.rows.filter(row => row.coveredBeatIds.length > 1).length}.`,
    `Cut reasons: ${Object.entries(report.reasons).map(([key, value]) => `${key} ${value}`).join(", ")}.`,
    `Selected mix by screen time: real ${report.selectedMix.real}, moving footage ${report.selectedMix.moving}, designed ${report.selectedMix.designed} (of ${(report.selectedMix.totalMs / 1000).toFixed(0)} s). Designed shots carrying real footage underneath count as designed here.`,
    `Flagged shots: ${flagged.length} (BRIEF < ${CUT_FLAGS.briefMs / 1000} s, READ_TIME designed < ${CUT_FLAGS.designedReadMs / 1000} s, STILL_LONG > ${CUT_FLAGS.stillHoldMs / 1000} s, QUICK_CALLBACK same media within ${CUT_FLAGS.callbackMs / 1000} s).`,
    ...(sheets.length ? ["", `Contact sheets (one mid-shot frame per shot, in shot order): ${sheets.join(", ")}`] : []),
    "", "## Cut rate by chapter", "", "| Chapter | Shots | Cuts/min | Held shots |", "|---|---|---|---|",
    ...report.chapterRates.map(row => `| ${row.chapterId} | ${row.shots} | ${row.cutsPerMinute} | ${row.held} |`),
    "", "## Shots", "", "| # | In | Length | Media | Treatment | Beats | Cut reason | Flags |", "|---|---|---|---|---|---|---|---|",
    ...report.rows.map(row => `| ${row.n} | ${clock(row.timelineStartMs)} | ${(row.ms / 1000).toFixed(1)} s | ${row.kind} ${row.candidateId.slice(0, 18)} | ${row.treatmentId} | ${row.coveredBeatIds.length} | ${row.cutReason} | ${row.flags.join(" ")} |`)];
  return lines.join("\n") + "\n";
}

/** ffmpeg: FFMPEG_PATH (the stage runner exports it) or the engine checkout's pinned ffmpeg-static. */
export const ffmpegPath = () => process.env.FFMPEG_PATH || path.join(engineRoot, "node_modules/ffmpeg-static", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");

export function contactSheets({finalFile, rows, outDir, ffmpeg}) {
  const frameDir = path.join(outDir, "frames");
  fs.rmSync(frameDir, {recursive: true, force: true});
  fs.mkdirSync(frameDir, {recursive: true});
  rows.forEach((row, index) => {
    const at = ((row.timelineStartMs + row.timelineEndMs) / 2000).toFixed(3), out = path.join(frameDir, `f${String(index + 1).padStart(4, "0")}.jpg`);
    const result = spawnSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-ss", at, "-i", finalFile, "-frames:v", "1", "-vf", "scale=320:180", "-q:v", "4", out], {windowsHide: true, shell: false});
    if (result.status !== 0) throw new Error(`frame extraction failed for shot ${row.n}: ${String(result.stderr || "").slice(0, 200)}`);
  });
  const perSheet = 48, sheets = [];
  for (let start = 0; start < rows.length; start += perSheet) {
    const name = `contact_sheet_${String(sheets.length + 1).padStart(2, "0")}.jpg`;
    const result = spawnSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-start_number", String(start + 1), "-i", path.join(frameDir, "f%04d.jpg"), "-frames:v", "1", "-vf", "tile=8x6:padding=4:color=black", "-q:v", "3", path.join(outDir, name)], {windowsHide: true, shell: false});
    if (result.status !== 0) throw new Error(`contact sheet failed: ${String(result.stderr || "").slice(0, 200)}`);
    sheets.push(name);
  }
  fs.rmSync(frameDir, {recursive: true, force: true});
  return sheets;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), value = name => {const index = args.indexOf(name); return index >= 0 ? args[index + 1] : null;};
  const channelRoot = path.resolve(args[0] || ""), episode = value("--episode") || "EP001", stageId = value("--stage") || "P08";
  const allocation = readStageArtifact(channelRoot, episode, stageId, "allocation");
  if (!allocation) { console.error(`CUT_REPORT_UNAVAILABLE ${stageId} allocation is not written yet`); process.exit(2); }
  const requirements = itemsOf(readStageArtifact(channelRoot, episode, "P03", "opportunities"));
  const candidates = itemsOf(readStageArtifact(channelRoot, episode, "P06", "candidates"));
  const script = readStageArtifact(channelRoot, episode, "P01", "script-package");
  const starts = new Map();
  for (const requirement of requirements) { const id = requirement.chapterId, start = requirement.timing?.startMs, end = requirement.timing?.endMs; if (!id || !Number.isFinite(start)) continue; const row = starts.get(id) || {chapterId: id, startMs: start, endMs: end}; row.startMs = Math.min(row.startMs, start); row.endMs = Math.max(row.endMs, end); starts.set(id, row); }
  const order = (script?.chapters || []).map(chapter => chapter.chapterId);
  const chapters = [...starts.values()].sort((a, b) => (order.indexOf(a.chapterId) - order.indexOf(b.chapterId)) || a.startMs - b.startMs);
  const report = buildCutReport({allocation, requirements, candidates, chapters});
  const outDir = path.join(channelRoot, "videos", episode, "_review");
  fs.mkdirSync(outDir, {recursive: true});
  const finalFile = path.join(channelRoot, "videos", episode, `${episode}_FINAL.mp4`);
  const ffmpeg = ffmpegPath();
  const sheets = !args.includes("--no-sheet") && fs.existsSync(finalFile) ? contactSheets({finalFile, rows: report.rows, outDir, ffmpeg}) : [];
  fs.writeFileSync(path.join(outDir, "cut_report.md"), renderCutReport(report, {episode, stageId, sheets}));
  console.log(`CUT_REPORT ${path.join(outDir, "cut_report.md")} units=${report.units} shots=${report.rows.length} flagged=${report.rows.filter(row => row.flags.length).length} sheets=${sheets.length}`);
}
