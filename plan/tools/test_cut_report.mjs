#!/usr/bin/env node
import assert from "node:assert/strict";
import {buildCutReport, renderCutReport} from "./cut_report.mjs";

const requirement = (id, startMs, endMs, extra = {}) => ({opportunityId: id, chapterId: "ch-1", timing: {startMs, endMs}, visualPlan: {visualRole: "archival", era: {fromYear: 1931}}, context: {entities: [{name: "Hoover Dam"}]}, ...extra});
const unit = (beatId, wordStartMs, wordEndMs, candidateId, treatmentId = "video") => ({beatId, wordStartMs, wordEndMs, candidateId, treatmentId, opportunityIds: [`op-${beatId}`], parameterOptions: []});
const requirements = ["a", "b", "c", "d", "e", "f"].map((id, index) => requirement(`op-${id}`, [0, 3000, 6000, 7000, 10000, 17000][index], [3000, 6000, 7000, 10000, 17000, 20000][index]));
const candidates = [
  {candidateId: "film", mediaType: "video", technical: {durationMs: 60000}, rights: {license: "public-domain"}},
  {candidateId: "photo", mediaType: "image", technical: {}, rights: {license: "public-domain"}},
];
const allocation = {beats: [unit("a", 0, 3000, "film"), unit("b", 3000, 6000, "film"), unit("c", 6000, 7000, "photo", "still-motion"),
  unit("d", 7000, 10000, "designed:chart", "chart-bar"), unit("e", 10000, 17000, "photo", "still-motion"), unit("f", 17000, 20000, "film")]};
const report = buildCutReport({allocation, requirements, candidates, chapters: [{chapterId: "ch-1", startMs: 0, endMs: 60000}]});

assert.equal(report.units, 6);
assert.equal(report.rows.length, 5, "the film held over beats a and b is one shot");
assert.deepEqual(report.rows[0].coveredBeatIds, ["a", "b"]);
assert.deepEqual(report.rows.map(row => row.flags.join(" ")), ["", "BRIEF", "READ_TIME", "STILL_LONG QUICK_CALLBACK", "QUICK_CALLBACK"]);
assert.deepEqual(report.chapterRates, [{chapterId: "ch-1", shots: 5, cutsPerMinute: 5, held: 1}]);
assert.deepEqual(report.selectedMix, {totalMs: 20000, real: 0.85, moving: 0.45, designed: 0.15}, "screen time of the selected shots, not inventory");
const text = renderCutReport(report, {episode: "EP000", stageId: "P08"});
assert.match(text, /6 allocation units -> 5 shots; held shots \(one shot over several beats\): 1\./);
assert.match(text, /\| 1 \| 0:00\.0 \| 6\.0 s \| video film \| video \| 2 \| first-shot \|  \|/);
console.log("test_cut_report: PASS");

// Contact sheet from a real (generated) render: one mid-shot frame per shot, tiled 8x6.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {contactSheets, ffmpegPath} from "./cut_report.mjs";
const ffmpeg = ffmpegPath();
if (!fs.existsSync(ffmpeg)) console.log(`test_cut_report contact sheet: SKIPPED (no ffmpeg at ${ffmpeg}; set FFMPEG_PATH)`);
else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cut-report-")), finalFile = path.join(dir, "final.mp4");
  try {
    assert.equal(spawnSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=duration=20:size=640x360:rate=10", "-pix_fmt", "yuv420p", finalFile], {windowsHide: true, shell: false}).status, 0);
    const sheets = contactSheets({finalFile, rows: report.rows, outDir: dir, ffmpeg});
    assert.deepEqual(sheets, ["contact_sheet_01.jpg"]);
    assert.ok(fs.statSync(path.join(dir, sheets[0])).size > 1000);
    assert.equal(fs.existsSync(path.join(dir, "frames")), false, "per-shot frames are removed after tiling");
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  console.log("test_cut_report contact sheet: PASS");
}
