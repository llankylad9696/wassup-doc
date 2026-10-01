import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assessPresenterRisk } from "./lib/face_check.mjs";
import { buildSotCaptionTrack } from "./lib/sot_captions.mjs";
import { buildSotDownloadArgs, classifySotDownloadFailure, extractSotSection } from "./lib/sot_extract.mjs";
import { buildSotSearchQuery, buildCaptionFetchArgs, buildAssemblyAiNavigationOptions, buildAssemblyAiNavigationCliArgs, fetchYoutubeCaptions, locateSotQuoteAndExtract, matchTranscriptQuote, normalizeTranscriptTokens, parseJson3Captions, parseVttCaptions, transcribeArchiveWindow } from "./lib/transcript_match.mjs";
import { buildSotEvidenceManifest, evaluateSotSafety, orderSotSourceTiers } from "./lib/sot_safety.mjs";
import { resolveSotChannelPolicy, resolveYoutubeChannelPolicy, validateSotBeat } from "./lib/sot_plan.mjs";
import { detectLetterboxCrop, detectPersistentOverlays, chooseOverlayTreatment } from "./lib/media_enhance.mjs";

const root = process.cwd();
const beat = {
  id: "sot-caller-01",
  kind: "sot",
  purpose: "hook",
  quoteText: "We were told to leave before sunrise.",
  speakerRole: "caller",
  sourcePreference: ["public-domain-first", "credited-youtube"],
  maxSeconds: 10,
  captionStyle: "phone-call",
  narration: { leadIn: { required: false }, leadOut: { required: true } },
  sensitivityFlags: ["true-crime", "caller"],
};

const genericBeat = validateSotBeat(beat, { root, strategyId: "generic" });
assert.equal(genericBeat.ok, true);
const malformed = validateSotBeat({ ...beat, quoteText: "", maxSeconds: 99 }, { root, strategyId: "generic" });
assert.equal(malformed.ok, false);
assert.ok(malformed.errors.some(error => error.includes("quoteText")));
assert.ok(malformed.errors.some(error => error.includes("maxSeconds")));

const neutral = resolveYoutubeChannelPolicy({ root, strategyId: "generic" });
assert.ok(neutral.maximumSourceDurationSec > 0 && neutral.maximumSourceDurationSec <= 14400);
assert.ok(neutral.maximumClipSeconds > 0 && neutral.maximumClipSeconds <= 18);
assert.equal(neutral.sourceAudioDefault, "sot-only");
assert.ok(neutral.faceCheck.maxFaceAreaFraction > 0 && neutral.faceCheck.maxFaceAreaFraction <= 0.2);
const history = resolveYoutubeChannelPolicy({ root, strategyId: "landmark-history" });
assert.equal(history.maximumSourceDurationSec, 14400);
assert.equal(history.maximumClipSeconds, 18);
assert.ok(resolveSotChannelPolicy({ root, strategyId: "landmark-history" }).allowedSpeakerRoles.includes("caller"));
const engineering = resolveYoutubeChannelPolicy({ root, strategyId: "engineering-megaprojects" });
assert.equal(engineering.maximumSourceDurationSec, 7200, "engineering documentary sources may be long, while excerpts remain short");
assert.equal(engineering.maximumClipSeconds, 9, "engineering documentary excerpts keep the protected nine-second maximum");
assert.equal(engineering.maximumEpisodeRuntimeShare, 0.35, "domain share cannot exceed the protected global cap");
assert.equal(engineering.sourceAudioDefault, "muted");
assert.equal(engineering.faceCheck.mandatory, true);
assert.equal(engineering.sourceVariety.maxExcerptsPerSourceVideoPerEpisode, 2);
assert.equal(engineering.sourceVariety.maxCumulativeSecondsPerSourceVideoPerEpisode, 18);
assert.equal(engineering.sourceVariety.maxShareOfYoutubeExcerptRuntimePerSourceVideo, 0.2);
const youtubePolicy = JSON.parse(fs.readFileSync(path.join(root, "build/config/youtube_transformative_policy.json"), "utf8"));
assert.equal(youtubePolicy.creditOverlay.requiredForEntireExcerpt, true);
assert.equal(youtubePolicy.s30PackagingReport.required, true);
assert(youtubePolicy.s30PackagingReport.requiredFields.includes("creditShown"));
const domains = JSON.parse(fs.readFileSync(path.join(root, "build/config/domain_strategies.json"), "utf8"));
const engineeringSourcing = domains.strategies["engineering-megaprojects"].sourcing;
assert.deepEqual(engineeringSourcing.genericNarrativeBrollQueryPolicy.requiredComponents, ["contextually relevant subject, place type, era, activity"]);
assert.equal(engineeringSourcing.genericNarrativeBrollQueryPolicy.preferAllComponents, false);
assert.equal(engineeringSourcing.genericNarrativeBrollQueryPolicy.minimumSpecificComponents, 1);
assert.equal(engineeringSourcing.genericNarrativeBrollQueryPolicy.keepNarrativeBrollRelevanceFloor, true);
assert.deepEqual(engineeringSourcing.recommendedMixBandsPct.creditedRealSubjectFootage, {min: 20, max: 35});

const query = buildSotSearchQuery({ quoteText: "We were told to leave before sunrise.", speaker: "archival caller", event: "county emergency evacuation" });
assert.match(query, /"We were told to leave before sunrise\."/);
assert.match(query, /archival caller/);
assert.match(query, /county emergency evacuation/);
const captionArgs = buildCaptionFetchArgs({ videoUrl: "https://www.youtube.com/watch?v=abc123", outputTemplate: "tmp/%(id)s.%(ext)s" });
assert.ok(captionArgs.includes("--skip-download"));
assert.ok(captionArgs.includes("--write-auto-subs"));
assert.ok(captionArgs.includes("--ignore-config"));
assert.equal(captionArgs.some(value => /cookies|po.?token/i.test(value)), false);
let archiveTranscriptionCall = null;
const archiveTranscription = await transcribeArchiveWindow({ file: "archive-window.wav", startSec: 2, endSec: 7, transcriber: async value => { archiveTranscriptionCall = value; return { text: "test", providerTranscriptId: "mock" }; } });
assert.equal(archiveTranscriptionCall.provider, "assemblyai-v2");
assert.equal(archiveTranscriptionCall.purpose, "sot-transcript-match");
assert.equal(archiveTranscriptionCall.endSec, 7);
assert.equal(archiveTranscription.providerTranscriptId, "mock");
const navOptions=buildAssemblyAiNavigationOptions({sourceType:"source-interview",speakerLabels:true,entityDetection:true,keyPhrases:true});
assert.deepEqual(navOptions,{speaker_labels:true,entity_detection:true,auto_highlights:true});
const navArgs=buildAssemblyAiNavigationCliArgs({file:"interview.wav",outputDir:"navigation-output",sourceType:"source-interview",navigationMetadata:{speakerLabels:true,keyPhrases:true}});
assert.deepEqual(navArgs,["interview.wav","--source-interview-navigation","--output_dir","navigation-output","--speaker-labels","--key-phrases"]);
assert.throws(()=>buildAssemblyAiNavigationCliArgs({file:"narration.wav",outputDir:"transcript-output",sourceType:"narration",navigationMetadata:{speakerLabels:true}}),/narration is excluded/);
let navigationTranscriptionCall=null;
await transcribeArchiveWindow({file:"interview-window.wav",startSec:3,endSec:9,sourceType:"source-interview",navigationMetadata:{speakerLabels:true,entityDetection:true,keyPhrases:true},transcriber:async value=>{navigationTranscriptionCall=value;return{text:"navigation fixture"};}});
assert.equal(navigationTranscriptionCall.metadataUse,"navigation-only");assert.equal(navigationTranscriptionCall.speaker_labels,true);assert.equal(navigationTranscriptionCall.entity_detection,true);assert.equal(navigationTranscriptionCall.auto_highlights,true);
const navTemp=fs.mkdtempSync(path.join(os.tmpdir(),"aai-navigation-mock-"));
try{
  const directNavigation=await transcribeArchiveWindow({file:"interview-window.wav",startSec:3,endSec:9,sourceType:"source-interview",navigationMetadata:{speakerLabels:true},outputDir:navTemp,runner:(_exe,args)=>{assert(args.includes("--source-interview-navigation"));fs.writeFileSync(path.join(navTemp,"interview-window.navigation.json"),JSON.stringify({kind:"source-audio-navigation-metadata",navigationOnly:true,utterances:[]}));return{status:0};}});
  assert.deepEqual(directNavigation.sourceWindow,{startSec:3,endSec:9});assert.equal(directNavigation.navigationOnly,true);
}finally{fs.rmSync(navTemp,{recursive:true,force:true});}
assert.throws(()=>buildAssemblyAiNavigationOptions({sourceType:"narration",speakerLabels:true}),/narration is excluded/);
await assert.rejects(transcribeArchiveWindow({ file: "archive-window.wav", startSec: 2, endSec: 7 }), error => error.code === "ARCHIVE_TRANSCRIBER_REQUIRED");
const captionTemp = fs.mkdtempSync(path.join(os.tmpdir(), "sot-caption-fetch-test-"));
try {
  let captionCooldown=null;
  await assert.rejects(fetchYoutubeCaptions({ videoUrl: "https://www.youtube.com/watch?v=challenge", outputDir: captionTemp, cooldownRecorder:async value=>{captionCooldown=value;}, runner: () => ({ status: 1, stderr: "Sign in to confirm you're not a bot" }) }), error => error.code === "YOUTUBE_COOLDOWN");
  assert.equal(captionCooldown.hostClass,"youtube");assert.equal(captionCooldown.reason,"youtube-challenge");
} finally { fs.rmSync(captionTemp, { recursive: true, force: true }); }

const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:05.000\nWe shall fight on the beaches\n";
let extractedWindow=null;
const located=await locateSotQuoteAndExtract({videoUrl:"https://www.youtube.com/watch?v=source",quoteText:"We shall fight on the beaches",captionDir:"fixture-caption-dir",cooldownRecorder:async()=>{},captionFetcher:async()=>({status:"captions",json3:null,vtt}),extractor:async options=>{extractedWindow=options;return{file:"fixture-section.mp4",startSec:options.startSec,endSec:options.endSec};}});
assert.equal(located.status,"located-and-extracted");assert.equal(located.selection.ytDlpOption,"--download-sections");assert.equal(extractedWindow.startSec,located.match.startSec);assert.equal(extractedWindow.endSec,located.match.endSec);
const vttWords = parseVttCaptions(vtt);
assert.equal(vttWords.length, 6);
assert.equal(vttWords[0].start, 1);
assert.equal(vttWords[0].timing, "estimated-within-vtt-cue");
const fuzzy = matchTranscriptQuote({ quoteText: "We shall fight on beaches", words: vttWords, minimumScore: 0.78, paddingSeconds: 0.25 });
assert.equal(fuzzy.status, "matched");
assert.ok(fuzzy.score >= 0.78);
assert.equal(fuzzy.startSec, 0.75);
assert.ok(fuzzy.endSec > 5);
const exact = matchTranscriptQuote({ quoteText: "We shall fight on the beaches", words: vttWords, paddingSeconds: 0.25 });
assert.equal(exact.status, "matched");
const json3 = { events: [{ tStartMs: 500, dDurationMs: 900, segs: [
  { utf8: "We", tOffsetMs: 0, dDurationMs: 180 }, { utf8: " shall", tOffsetMs: 180, dDurationMs: 180 },
  { utf8: " leave", tOffsetMs: 360, dDurationMs: 240 }, { utf8: " now.", tOffsetMs: 600, dDurationMs: 300 },
] }] };
const jsonWords = parseJson3Captions(json3);
assert.equal(jsonWords[2].word, "leave");
assert.equal(jsonWords[2].start, 0.86);
assert.ok(jsonWords[2].end > jsonWords[2].start);
const json3OffsetOnly = { events: [{ tStartMs: 164000, dDurationMs: 4100, segs: [
  { utf8: "one", tOffsetMs: 0 }, { utf8: "small", tOffsetMs: 420 }, { utf8: "step", tOffsetMs: 660 },
  { utf8: "for", tOffsetMs: 960 }, { utf8: "man", tOffsetMs: 1319 }, { utf8: "one", tOffsetMs: 1560 },
  { utf8: "giant", tOffsetMs: 2220 }, { utf8: "leap", tOffsetMs: 2640 },
  { utf8: "for", tOffsetMs: 3000 }, { utf8: "mankind", tOffsetMs: 3240 },
] }] };
const offsetWords = parseJson3Captions(json3OffsetOnly);
const offsetMatch = matchTranscriptQuote({ quoteText: "one small step for man one giant leap for mankind", words: offsetWords, minimumScore: 0.98, paddingSeconds: 0.25 });
assert.equal(offsetMatch.status, "matched");
assert.ok(offsetMatch.endSec - offsetMatch.startSec < 5, "JSON3 offset-only word cues must not stretch to the full event on every word");
assert.equal(offsetWords[0].timing, "caption-word-start-inferred-end");
const overlappingJson3 = { events: [
  { tStartMs: 163700, dDurationMs: 5679, segs: [{utf8:"that's",tOffsetMs:0},{utf8:"one",tOffsetMs:1000},{utf8:"small",tOffsetMs:1420},{utf8:"step",tOffsetMs:1660},{utf8:"for",tOffsetMs:1960},{utf8:"man",tOffsetMs:2319},{utf8:"one",tOffsetMs:2560},{utf8:"giant",tOffsetMs:3220}] },
  { tStartMs: 167340, dDurationMs: 5520, segs: [{utf8:"leap",tOffsetMs:0},{utf8:"for",tOffsetMs:360},{utf8:"mankind",tOffsetMs:600}] },
  { tStartMs: 169379, dDurationMs: 5521, segs: [{utf8:"the",tOffsetMs:0}] },
] };
const overlappingWords = parseJson3Captions(overlappingJson3);
const mankind = overlappingWords.find((row, index) => row.word === "mankind" && overlappingWords[index - 1]?.word === "for");
assert.ok(mankind.end <= 169.379, "an event end must not overlap the next event's first word");
assert.deepEqual(normalizeTranscriptTokens("We can’t stop"), ["we", "can't", "stop"]);
const track = buildSotCaptionTrack({ sotId: "sot-1", match: exact, quoteText: "We shall fight on the beaches", style: "phone-call" });
assert.equal(track.words.length, 6);
assert.equal(track.labelSlot.text, "CALL RECORDING");
assert.equal(track.waveform.enabled, true);

const args = buildSotDownloadArgs({
  sourceUrl: "https://www.youtube.com/watch?v=abc123", startSec: 1.25, endSec: 8.75, outputTemplate: "tmp/source.%(ext)s",
  ffmpegPath: "tools/ffmpeg.exe",
});
assert.ok(args.includes("--download-sections"));
assert.ok(args.includes("*1.250-8.750"));
assert.ok(args.includes("--force-keyframes-at-cuts"));
assert.ok(args.includes("--format-sort"));
assert.ok(args.includes("--ffmpeg-location"));
assert.ok(args.includes("tools/ffmpeg.exe"));
assert.equal(args[args.indexOf("--sleep-requests") + 1], "1");
assert.ok(args.includes("--retry-sleep"));
assert.ok(args.join(" ").includes("vcodec^=avc1"));
assert.ok(args.join(" ").includes("acodec^=mp4a"));
assert.equal(args.some(value => /cookies|po.?token/i.test(value)), false);
const audioArgs = buildSotDownloadArgs({ sourceUrl: "https://archive.org/details/test", startSec: 0, endSec: 4, outputTemplate: "tmp/speech.%(ext)s", audioOnly: true });
assert.ok(audioArgs.includes("--extract-audio"));
assert.ok(audioArgs.includes("wav"));

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sot-cooldown-test-"));
let cooldown = null, runnerCalls = 0;
try {
  fs.mkdirSync(path.join(tempRoot, "build", "config"), { recursive: true });
  fs.copyFileSync(path.join(root, "build", "config", "sot_policy.json"), path.join(tempRoot, "build", "config", "sot_policy.json"));
  await assert.rejects(extractSotSection({
    root: tempRoot,
    sourceUrl: "https://www.youtube.com/watch?v=challenge",
    startSec: 0, endSec: 2, expectedBytes: 1, maxAttempts: 3,
    runner: () => { runnerCalls++; return { status: 1, stderr: "Sign in to confirm you’re not a bot" }; },
    cooldownRecorder: async value => { cooldown = value; },
    sleep: async () => assert.fail("challenge must stop without retry"),
  }), error => error.code === "YOUTUBE_COOLDOWN");
  assert.equal(runnerCalls, 1);
  assert.equal(cooldown.hostClass, "youtube");
  assert.equal(cooldown.reason, "youtube-challenge");
} finally { fs.rmSync(tempRoot, { recursive: true, force: true }); }
assert.equal(classifySotDownloadFailure({ code: "YOUTUBE_COOLDOWN" }).type, "provider-cooldown");

const publicSot = { ...beat, maxSeconds: 8 };
const publicSource = {
  provider: "nara", sourceUrl: "https://catalog.archives.gov/id/123", recordUrl: "https://catalog.archives.gov/id/123",
  rightsEvidence: "NARA catalog public-domain release", recordingStatus: "officially-released",
};
const publicSafety = evaluateSotSafety(publicSot, publicSource, { runtimeSeconds: 900, sotSecondsAlreadyPlanned: 20 }, { root, strategyId: "landmark-history" });
assert.equal(publicSafety.decision, "allow");
assert.deepEqual(orderSotSourceTiers(beat, resolveSotChannelPolicy({ root, strategyId: "landmark-history" })).slice(0, 5), ["nara", "internet-archive", "nasa", "loc-labs", "federal-release"]);
assert.ok(evaluateSotSafety(publicSot, { ...publicSource, rightsEvidence: null, publicDomainEvidence: null }, { runtimeSeconds: 900 }, { root, strategyId: "landmark-history" }).reasons.includes("public-domain-rights-evidence-missing"));
assert.ok(evaluateSotSafety(publicSot, { ...publicSource, recordUrl: null, sourceUrl: null }, { runtimeSeconds: 900 }, { root, strategyId: "landmark-history" }).reasons.includes("source-url-missing"));
const youtubeSafety = evaluateSotSafety(
  { ...beat, speakerRole: "interviewee", maxSeconds: 7, sensitivityFlags: [] },
  { provider: "youtube", sourceUrl: "https://www.youtube.com/watch?v=abc123", rightsBasis: "transformative-commentary-use", creditText: "Source: Public Archive Channel", commentaryText: "The statement came hours before the evacuation." },
  { runtimeSeconds: 900, sotSecondsAlreadyPlanned: 20, youtubeSecondsAlreadyPlanned: 0 },
  { root, strategyId: "generic" },
);
assert.equal(youtubeSafety.decision, "allow");
const musicRisk = evaluateSotSafety(publicSot, { ...publicSource, musicAfterSeparation: true }, { runtimeSeconds: 900 }, { root, strategyId: "landmark-history" });
assert.equal(musicRisk.decision, "reject");
assert.ok(musicRisk.reasons.includes("content-id-music-residual"));
const networkLogoRisk = evaluateSotSafety({ ...publicSot, maxSeconds: 8 }, { ...publicSource, networkNewsLogo: true }, { runtimeSeconds: 900 }, { root, strategyId: "landmark-history" });
assert.ok(networkLogoRisk.riskFlags.includes("network-news-logo"));
assert.ok(networkLogoRisk.reasons.includes("network-news-logo-risk-window-too-long"));
const privateFamilyRisk = evaluateSotSafety({ ...publicSot, sensitivityFlags: ["true-crime", "private-victim-family"] }, publicSource, { runtimeSeconds: 900 }, { root, strategyId: "landmark-history" });
assert.ok(privateFamilyRisk.reasons.includes("private-victim-family-audio-not-publicly-released"));
const graphicRisk = evaluateSotSafety({ ...publicSot, sensitivityFlags: ["true-crime", "graphic"] }, { ...publicSource, graphic: true, withinPlatformGraphicPolicy: false }, { runtimeSeconds: 900 }, { root, strategyId: "landmark-history" });
assert.ok(graphicRisk.reasons.includes("graphic-content-exceeds-platform-policy"));
const minorRisk = evaluateSotSafety({ ...publicSot, sensitivityFlags: ["true-crime", "minor"] }, publicSource, { runtimeSeconds: 900 }, { root, strategyId: "landmark-history" });
assert.ok(minorRisk.reasons.includes("identifiable-minor-audio-or-identity"));
const evidence = buildSotEvidenceManifest({ sot: publicSot, source: publicSource, match: exact, safety: publicSafety, captions: track });
assert.equal(evidence.safety.typedStatus, "SOT_ALLOW_PUBLIC_DOMAIN");
assert.equal(evidence.captions.wordCount, 6);
assert.equal(evidence.beat.quoteText, publicSot.quoteText);
assert.equal(evidence.captions.track.words.length, 6);

const facePolicy = history.faceCheck;
const anchorFace = { hasFace: true, maxFaceAreaFraction: 0.18, faceBoxes: [{ areaFraction: 0.18, centerXFraction: 0.5, centerYFraction: 0.5 }] };
assert.equal(assessPresenterRisk({ faceFrames: [anchorFace], title: "Evening news live read", channel: "Public Broadcaster", purpose: "sot", facePolicy }).rejected, false);
assert.equal(assessPresenterRisk({ faceFrames: [anchorFace], title: "My Review of the case", channel: "Daily Vlog", purpose: "sot", facePolicy }).rejected, true);
assert.equal(assessPresenterRisk({ faceFrames: [anchorFace, anchorFace, anchorFace], purpose: "b-roll", facePolicy }).reason, "persistent-centered-presenter");
assert.equal(assessPresenterRisk({ faceFrames: [], purpose: "sot", facePolicy }).reason, "presenter-screen-unavailable");

const width = 100, height = 60;
const bars = new Uint8Array(width * height).fill(90);
for (let y = 0; y < 10; y++) for (let x = 0; x < width; x++) bars[y * width + x] = 0;
for (let y = 50; y < height; y++) for (let x = 0; x < width; x++) bars[y * width + x] = 0;
const crop = detectLetterboxCrop([bars, bars], width, height);
assert.equal(crop.detected, true);
assert.equal(crop.crop.y, 10);
const overlayFrames = [];
for (let frameIndex = 0; frameIndex < 3; frameIndex++) {
  const frame = new Uint8Array(width * height).fill(80);
  for (let y = 2; y < 12; y++) for (let x = 2; x < 18; x++) frame[y * width + x] = 240;
  frame[(35 + frameIndex) * width + 70] = 120;
  overlayFrames.push(frame);
}
const overlays = detectPersistentOverlays(overlayFrames, width, height);
assert.ok(overlays.some(overlay => overlay.type === "corner-logo" && overlay.corner === "top-left"));
assert.equal(chooseOverlayTreatment(overlays.find(overlay => overlay.corner === "top-left"), { crop: { x: 0, y: 0, width, height, cropFraction: 0 } }).action, "blur");

console.log("test_sot_phase_a: all assertions passed");
