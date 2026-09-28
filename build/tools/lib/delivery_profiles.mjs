import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const DELIVERY_PROFILE_PATH = "build/config/delivery_profiles.json";

export function loadDeliveryProfile(root = process.cwd(), profileId = null) {
  const file = path.join(root, DELIVERY_PROFILE_PATH);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error("delivery profile file is missing");
  const bytes = fs.readFileSync(file);
  let document;
  try { document = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); }
  catch (error) { throw new Error(`delivery profile JSON is invalid: ${error.message}`); }
  if (document.schemaVersion !== 1 || !document.profiles || typeof document.profiles !== "object") throw new Error("delivery profile schema is unsupported");
  const id = profileId || document.defaultProfileId;
  const profile = document.profiles[id];
  if (!profile || !/^[a-z0-9][a-z0-9-]{2,63}$/.test(id)) throw new Error(`delivery profile ${id || "(default)"} is missing or invalid`);
  validateProfile(profile, id);
  return {id, profile, path: DELIVERY_PROFILE_PATH, sha256: crypto.createHash("sha256").update(bytes).digest("hex")};
}

export function validateProfile(profile, id = "youtube-1080-sdr") {
  const v = profile?.video, a = profile?.audio, q = profile?.quality, u = profile?.uploadMaster;
  const positive = value => Number.isFinite(Number(value)) && Number(value) > 0;
  if (!v || v.codec !== "h264" || v.profile !== "High" || !positive(v.width) || !positive(v.height) ||
      v.pixelFormat !== "yuv420p" || v.colorSpace !== "bt709" || v.colorPrimaries !== "bt709" ||
      v.colorTransfer !== "bt709" || v.colorRange !== "tv" || !positive(v.frameRate) || !positive(v.bitRateKbps) ||
      !positive(v.maxRateKbps) || !positive(v.bufferSizeKbps)) throw new Error(`${id}: H.264/SDR/CFR video profile is incomplete`);
  if (!a || a.codec !== "aac" || a.profile !== "LC" || !positive(a.sampleRateHz) || a.channels !== 2 ||
      !positive(a.bitRateKbps) || !positive(a.bitRateToleranceKbps)) throw new Error(`${id}: AAC-LC audio profile is incomplete`);
  if (!q || !positive(q.maximumStreamStartDriftSeconds) || !positive(q.maximumAvDriftSeconds) ||
      !positive(q.maximumBlackRunSeconds) || !Number.isFinite(Number(q.freezeDetectionThresholdDb)) ||
      !positive(q.freezeDetectionMinimumSeconds) || !positive(q.maximumFreezeRunSeconds) ||
      !Number.isInteger(q.frameCountTolerance) || q.frameCountTolerance < 0) throw new Error(`${id}: final-file QA thresholds are incomplete`);
  if (!u || !positive(u.width) || !positive(u.height) || u.scaleFlags !== "lanczos" || !positive(u.videoBitRateKbps) || u.audioMode !== "copy") throw new Error(`${id}: 1440p upload-master profile is incomplete`);
  if (id !== "youtube-1080-sdr" || v.frameRate !== 30 || v.width !== 1920 || v.height !== 1080 || v.bitRateKbps !== 16000 || v.maxRateKbps !== 16000 || v.bufferSizeKbps !== 32000 ||
      a.sampleRateHz !== 48000 || a.bitRateKbps !== 320 || a.bitRateToleranceKbps !== 16 ||
      q.maximumStreamStartDriftSeconds !== 0.05 || q.maximumAvDriftSeconds !== 0.1 || q.maximumBlackRunSeconds !== 0.05 ||
      q.freezeDetectionThresholdDb !== -50 || q.freezeDetectionMinimumSeconds !== 1 || q.maximumFreezeRunSeconds !== 1 || q.frameCountTolerance !== 1 ||
      u.width !== 2560 || u.height !== 1440 || u.videoBitRateKbps !== 24000 || u.audioMode !== "copy") {
    throw new Error(`${id}: the approved YouTube delivery profile values were changed`);
  }
  return profile;
}

export function build1080MasterArgs({input, output, profile}) {
  validateProfile(profile);
  const v = profile.video, a = profile.audio;
  return [
    "-hide_banner", "-y", "-i", input, "-map", "0:v:0", "-map", "0:a:0",
    "-vf", `scale=${v.width}:${v.height}:flags=lanczos,setsar=1,fps=${v.frameRate}`,
    "-c:v", "libx264", "-profile:v", "high", "-pix_fmt", v.pixelFormat,
    "-r", String(v.frameRate), "-fps_mode", "cfr", "-b:v", `${v.bitRateKbps}k`,
    "-minrate:v", `${v.bitRateKbps}k`, "-maxrate:v", `${v.maxRateKbps}k`, "-bufsize:v", `${v.bufferSizeKbps}k`, "-x264-params", "nal-hrd=cbr:force-cfr=1",
    "-colorspace", v.colorSpace, "-color_primaries", v.colorPrimaries,
    "-color_trc", v.colorTransfer, "-color_range", v.colorRange,
    "-c:a", "aac", "-profile:a", "aac_low", "-ar", String(a.sampleRateHz),
    "-ac", String(a.channels), "-b:a", `${a.bitRateKbps}k`,
    "-map_metadata", "0", "-movflags", "+faststart", output,
  ];
}

export function build1440UploadMasterArgs({input, output, profile}) {
  validateProfile(profile);
  const v = profile.video, u = profile.uploadMaster;
  return [
    "-hide_banner", "-y", "-i", input, "-map", "0:v:0", "-map", "0:a:0",
    "-vf", `scale=${u.width}:${u.height}:flags=${u.scaleFlags},setsar=1,fps=${v.frameRate}`,
    "-c:v", "libx264", "-profile:v", "high", "-pix_fmt", v.pixelFormat,
    "-r", String(v.frameRate), "-fps_mode", "cfr", "-b:v", `${u.videoBitRateKbps}k`,
    "-minrate:v", `${u.videoBitRateKbps}k`, "-maxrate:v", `${u.videoBitRateKbps}k`, "-bufsize:v", `${u.videoBitRateKbps * 2}k`, "-x264-params", "nal-hrd=cbr:force-cfr=1",
    "-colorspace", v.colorSpace, "-color_primaries", v.colorPrimaries,
    "-color_trc", v.colorTransfer, "-color_range", v.colorRange,
    "-c:a", "copy", "-map_metadata", "0", "-movflags", "+faststart", output,
  ];
}

export function rateValue(value) {
  const match = String(value || "").match(/^(\d+)\/(\d+)$/);
  if (match) return Number(match[2]) ? Number(match[1]) / Number(match[2]) : NaN;
  return Number(value);
}

export function inspectProfileProbe(info, profile, {uploadMaster = false} = {}) {
  validateProfile(profile);
  const v = profile.video, a = profile.audio, issues = [];
  const streams = Array.isArray(info?.streams) ? info.streams : [info?.video, info?.audio].filter(Boolean);
  const video = streams.find(stream => stream.codec_type === "video" || stream === info?.video);
  const audio = streams.find(stream => stream.codec_type === "audio" || stream === info?.audio);
  const expectedWidth = uploadMaster ? profile.uploadMaster.width : v.width;
  const expectedHeight = uploadMaster ? profile.uploadMaster.height : v.height;
  if (!video) issues.push("video stream is missing");
  else {
    if (video.codec_name !== "h264" || video.profile !== "High") issues.push(`video codec/profile must be H.264 High; got ${video.codec_name || "none"} ${video.profile || "none"}`);
    if (Number(video.width) !== expectedWidth || Number(video.height) !== expectedHeight) issues.push(`video dimensions must be ${expectedWidth}x${expectedHeight}`);
    if (video.pix_fmt !== "yuv420p") issues.push(`pixel format must be yuv420p; got ${video.pix_fmt || "none"}`);
    if (video.color_space !== "bt709" || video.color_primaries !== "bt709" || video.color_transfer !== "bt709" || video.color_range !== "tv") issues.push("video must carry limited-range BT.709 color tags");
    const avg = rateValue(video.avg_frame_rate), nominal = rateValue(video.r_frame_rate);
    if (!Number.isFinite(avg) || !Number.isFinite(nominal) || Math.abs(avg - v.frameRate) > 1e-6 || Math.abs(nominal - v.frameRate) > 1e-6) issues.push(`video must be constant ${v.frameRate} fps; got avg=${video.avg_frame_rate || "missing"}, nominal=${video.r_frame_rate || "missing"}`);
    const duration = Number(video.duration || info?.format?.duration || 0), frames = Number(video.nb_read_frames || 0);
    const expectedFrames = Math.round(duration * v.frameRate);
    if (!Number.isFinite(frames) || frames < 1 || Math.abs(frames - expectedFrames) > profile.quality.frameCountTolerance) issues.push(`video frame count ${frames || "missing"} does not match ${v.frameRate} fps duration (${expectedFrames} expected)`);
    const targetVideoBitrate = uploadMaster ? profile.uploadMaster.videoBitRateKbps : v.bitRateKbps;
    const observedVideoBitrate = Number(video.bit_rate || 0) / 1000;
    if (!(observedVideoBitrate >= targetVideoBitrate * 0.8 && observedVideoBitrate <= targetVideoBitrate * 1.2)) issues.push(`video bitrate must be near ${targetVideoBitrate} kb/s; got ${observedVideoBitrate || "missing"}`);
  }
  if (!audio) issues.push("audio stream is missing");
  else if (!uploadMaster) {
    if (audio.codec_name !== "aac" || audio.profile !== "LC") issues.push(`audio must be AAC-LC; got ${audio.codec_name || "none"} ${audio.profile || "none"}`);
    if (Number(audio.sample_rate) !== a.sampleRateHz || Number(audio.channels) !== a.channels) issues.push(`audio must be ${a.sampleRateHz} Hz stereo`);
    const bitrate = Number(audio.bit_rate || 0) / 1000;
    if (!(bitrate > 0) || Math.abs(bitrate - a.bitRateKbps) > a.bitRateToleranceKbps) issues.push(`audio bitrate must be ${a.bitRateKbps} kb/s ±${a.bitRateToleranceKbps}; got ${bitrate || "missing"}`);
  } else {
    if (audio.codec_name !== "aac" || audio.profile !== "LC" || Number(audio.sample_rate) !== a.sampleRateHz || Number(audio.channels) !== a.channels) issues.push("upload-master audio must preserve the profile's AAC-LC 48 kHz stereo stream");
    const bitrate = Number(audio.bit_rate || 0) / 1000;
    if (!(bitrate > 0) || Math.abs(bitrate - a.bitRateKbps) > a.bitRateToleranceKbps) issues.push(`upload-master audio must preserve ${a.bitRateKbps} kb/s AAC-LC audio; got ${bitrate || "missing"}`);
  }
  const duration = Number(info?.format?.duration || 0);
  if (!(duration > 0) || !Number.isFinite(duration)) issues.push("container duration is missing or invalid");
  const startVideo = Number(video?.start_time || 0), startAudio = Number(audio?.start_time || 0);
  const audioDuration = Number(audio?.duration || 0), videoDuration = Number(video?.duration || 0);
  if (video && audio && (Math.abs(startVideo) > profile.quality.maximumStreamStartDriftSeconds ||
      Math.abs(startAudio) > profile.quality.maximumStreamStartDriftSeconds ||
      Math.abs(startVideo - startAudio) > profile.quality.maximumStreamStartDriftSeconds ||
      (audioDuration > 0 && videoDuration > 0 && Math.abs(audioDuration - videoDuration) > profile.quality.maximumAvDriftSeconds))) {
    issues.push(`audio/video start or duration drift exceeds ${profile.quality.maximumAvDriftSeconds}s`);
  }
  return {ok: issues.length === 0, issues, durationSeconds: duration, video: video || null, audio: audio || null};
}

export function analyzeFramePresentationTimes(values, {frameRate, durationSeconds, frameCountTolerance = 0, timestampToleranceSeconds = 0.002} = {}) {
  const issues = [], times = Array.isArray(values) ? values.map(Number) : [];
  if (!Number.isFinite(Number(frameRate)) || Number(frameRate) <= 0 || !Number.isFinite(Number(durationSeconds)) || Number(durationSeconds) <= 0) {
    return {ok: false, issues: ["frame timestamp analysis lacks a valid rate or duration"], frameCount: times.length, droppedIntervals: 0, duplicateIntervals: 0, timestamps: times};
  }
  if (!times.length || times.some(value => !Number.isFinite(value))) issues.push("video packet presentation timestamps are missing or invalid");
  const ordered = [...times].sort((a, b) => a - b), frameDuration = 1 / Number(frameRate), expectedCount = Math.round(Number(durationSeconds) * Number(frameRate));
  const droppedIntervals = [], duplicateIntervals = [], irregularIntervals = [];
  for (let index = 1; index < ordered.length; index += 1) {
    const delta = ordered[index] - ordered[index - 1];
    if (delta <= 0) duplicateIntervals.push({index, deltaSeconds: delta});
    else if (delta > frameDuration + timestampToleranceSeconds) droppedIntervals.push({index, deltaSeconds: delta, missingFrames: Math.max(1, Math.round(delta / frameDuration) - 1)});
    else if (delta < frameDuration - timestampToleranceSeconds) irregularIntervals.push({index, deltaSeconds: delta});
  }
  if (ordered.length && Math.abs(ordered.length - expectedCount) > frameCountTolerance) issues.push(`video packet count ${ordered.length} does not match the ${expectedCount} frames expected from the profile duration`);
  if (droppedIntervals.length) issues.push(`video presentation timestamps contain ${droppedIntervals.length} dropped-frame interval(s)`);
  if (duplicateIntervals.length || irregularIntervals.length) issues.push(`video presentation timestamps contain ${duplicateIntervals.length + irregularIntervals.length} duplicate or irregular interval(s)`);
  if (ordered.length > 1 && Math.abs(ordered[0]) > 0.05) issues.push(`first video presentation timestamp ${ordered[0]}s is outside the 50 ms start tolerance`);
  return {ok: issues.length === 0, issues, frameCount: ordered.length, expectedFrameCount: expectedCount, frameDurationSeconds: frameDuration,
    droppedIntervals, duplicateIntervals: [...duplicateIntervals, ...irregularIntervals], timestamps: ordered};
}

export function parsePresentationTimestamps(stdout) {
  const lines = String(stdout || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return lines.map((line, index) => {
    const token = line.split(",")[0].trim(), value = Number(token);
    if (!Number.isFinite(value)) throw new Error(`video packet ${index + 1} has no valid presentation timestamp`);
    return value;
  });
}

export function parseDetectedRuns(stderr, kind) {
  const token = kind === "black" ? "black_duration" : "freeze_duration";
  return [...String(stderr || "").matchAll(new RegExp(`${token}:\\s*([0-9]+(?:\\.[0-9]+)?)`, "g"))]
    .map(match => Number(match[1])).filter(Number.isFinite);
}
