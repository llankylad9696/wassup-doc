import fs from "node:fs";
import path from "node:path";
import {FINAL_WATCHTHROUGH_DIRECTORY, finalWatchthroughSheetPath, safeProjectFile, sha256File} from "./final_watchthrough.mjs";

export function createFinalWatchthroughSheet({root = process.cwd(), episode, producerRunId, finalRelative, semanticRelative, semanticSheet, storyboardRelative, storyboard, scriptBeatsRelative, scriptBeats, probeFinal, extractFrame} = {}) {
  const ep = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(ep) || !producerRunId) throw new Error("final watch-through extraction requires episode and stage-run identities");
  const finalFile = safeProjectFile(root, finalRelative, "assembled final MP4");
  const semanticFile = safeProjectFile(root, semanticRelative, "semantic review sheet");
  const storyboardFile = safeProjectFile(root, storyboardRelative, "locked storyboard");
  const scriptBeatsFile = safeProjectFile(root, scriptBeatsRelative, "script beat package");
  for (const [label, file] of [["assembled final MP4", finalFile], ["semantic review sheet", semanticFile], ["locked storyboard", storyboardFile], ["script beat package", scriptBeatsFile]]) {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`${label} is missing`);
  }
  if (semanticSheet?.schemaVersion !== 3 || semanticSheet.episode !== ep || !Array.isArray(semanticSheet.frames) || !semanticSheet.frames.length) throw new Error("final watch-through requires a current schema-v3 per-beat semantic sheet");
  const duration = Number(probeFinal(finalFile));
  if (!(duration > 0) || !Number.isFinite(duration)) throw new Error("assembled final MP4 duration cannot be verified");
  const storyboardBeats = Array.isArray(storyboard?.beats) ? storyboard.beats : [];
  const storyboardById = new Map(storyboardBeats.map(row => [String(row?.id || ""), row]));
  const scriptRows = Array.isArray(scriptBeats) ? scriptBeats : scriptBeats?.beats;
  const scriptById = new Map((Array.isArray(scriptRows) ? scriptRows : []).map(row => [String(row?.id || ""), row]));
  if (!storyboardById.size || !scriptById.size) throw new Error("final watch-through cannot bind locked storyboard beats to spoken script beats");
  const framesRootRelative = `videos/${ep}/${FINAL_WATCHTHROUGH_DIRECTORY}`;
  const framesRoot = safeProjectFile(root, framesRootRelative, "transient final watch-through folder");
  fs.mkdirSync(framesRoot, {recursive: true});
  const finalSha256 = sha256File(finalFile), seen = new Set(), samples = [];
  const sourceHashes = Object.fromEntries([finalRelative, semanticRelative, storyboardRelative, scriptBeatsRelative, "build/semantic_qa_pass.json"].map(relative => {
    const file = safeProjectFile(root, relative, "final watch-through source");
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`final watch-through source missing: ${relative}`);
    return [relative, sha256File(file)];
  }));
  for (let index = 0; index < semanticSheet.frames.length; index += 1) {
    const row = semanticSheet.frames[index], beat = String(row?.beat || ""), storyboardBeat = storyboardById.get(beat);
    const scriptBeatId = String(row?.scriptBeatId || storyboardBeat?.scriptBeatId || ""), scriptBeat = scriptById.get(scriptBeatId);
    if (!beat || seen.has(beat) || !scriptBeatId || !scriptBeat || typeof scriptBeat.narration !== "string" || !scriptBeat.narration.trim()) throw new Error(`final watch-through cannot bind unique spoken narration for storyboard beat ${beat || "unknown"}`);
    seen.add(beat);
    const window = row.window;
    if (!Array.isArray(window) || window.length !== 2 || Number(window[0]) < 0 || Number(window[1]) <= Number(window[0]) || Number(window[1]) > duration + 0.05) throw new Error(`final watch-through beat window is invalid or outside the final file: ${beat}`);
    const span = Number(window[1]) - Number(window[0]), offsets = span >= 0.15 ? [0.2, 0.5, 0.8] : [0.5];
    const times = [...new Set(offsets.map(offset => Number((Number(window[0]) + span * offset).toFixed(3))))];
    const sampledFrames = [];
    for (let frameIndex = 0; frameIndex < times.length; frameIndex += 1) {
      const relative = `${framesRootRelative}/sample-${String(index + 1).padStart(4, "0")}-${frameIndex + 1}.png`;
      const output = safeProjectFile(root, relative, "final watch-through frame");
      extractFrame({input: finalFile, output, timestampSeconds: times[frameIndex]});
      if (!fs.existsSync(output) || !fs.statSync(output).isFile() || fs.statSync(output).size < 64) throw new Error(`final watch-through frame could not be extracted: ${relative}`);
      sampledFrames.push({path: relative, sha256: sha256File(output), timestampSeconds: times[frameIndex]});
    }
    samples.push({beat, scriptBeatId, narration: scriptBeat.narration.trim(), window: [Number(window[0]), Number(window[1])], intent: row.intent || {}, frames: sampledFrames});
  }
  return {
    schemaVersion: 1,
    episode: ep,
    generatedAt: new Date().toISOString(),
    producerRunId: String(producerRunId),
    final: finalRelative,
    finalSha256,
    durationSeconds: duration,
    sourceHashes,
    samples,
  };
}
