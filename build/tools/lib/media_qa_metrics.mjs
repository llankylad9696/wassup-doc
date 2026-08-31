const number = value => value === undefined ? null : Number(value);
const finite = value => Number.isFinite(value) ? value : null;

export function parseAudioDiagnostics(stderr) {
  const text = String(stderr || ""), integrated = [...text.matchAll(/\bI:\s*(-?[\d.]+)\s*LUFS/g)].at(-1), range = [...text.matchAll(/\bLRA:\s*([\d.]+)\s*LU/g)].at(-1), truePeak = [...text.matchAll(/\bPeak:\s*(-?[\d.]+)\s*dBFS/g)].at(-1), maxVolume = [...text.matchAll(/max_volume:\s*(-?[\d.]+)\s*dB/g)].at(-1);
  const silences = [...text.matchAll(/silence_(start|end):\s*([\d.]+)(?:\s*\|\s*silence_duration:\s*([\d.]+))?/g)].map(match => ({ event: match[1], atSeconds: Number(match[2]), ...(match[3] ? { durationSeconds: Number(match[3]) } : {}) }));
  const peakDbfs = finite(number(truePeak?.[1] ?? maxVolume?.[1]));
  return {
    integratedLufs: finite(number(integrated?.[1])), loudnessRangeLu: finite(number(range?.[1])), truePeakDbfs: peakDbfs,
    clippingRisk: peakDbfs !== null && peakDbfs > -0.1,
    silenceEvents: silences,
    longestDetectedSilenceSeconds: silences.reduce((max, row) => Math.max(max, row.durationSeconds || 0), 0),
  };
}

export function summarizeProbe(probe) {
  const streams = Array.isArray(probe?.streams) ? probe.streams : [], format = probe?.format || {}, video = streams.find(row => row.codec_type === "video"), audio = streams.find(row => row.codec_type === "audio"), durationSeconds = Number(format.duration);
  if (!video || !audio || !Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error("media QA requires positive duration plus video and audio streams");
  return {
    durationSeconds,
    format: format.format_name || null,
    bytes: Number(format.size) || null,
    video: { codec: video.codec_name || null, width: Number(video.width) || null, height: Number(video.height) || null, pixelFormat: video.pix_fmt || null, frameRate: video.avg_frame_rate || null },
    audio: { codec: audio.codec_name || null, sampleRate: Number(audio.sample_rate) || null, channels: Number(audio.channels) || null, channelLayout: audio.channel_layout || null },
  };
}
