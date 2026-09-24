#!/usr/bin/env python3
"""Local ONNX dialogue isolation wrapper for SOT audio.

Uses the MIT HT-Demucs FT vocals ONNX export and its reference inference module,
then applies only deterministic FFmpeg cleanup and loudness normalization.
"""
import argparse
import json
import math
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf


def rms(values):
    data = np.asarray(values, dtype=np.float64)
    return float(np.sqrt(np.mean(data * data))) if data.size else 0.0


def tone_level(values, sample_rate, frequency):
    data = np.asarray(values, dtype=np.float64)
    if data.ndim == 2:
        data = data.mean(axis=1)
    if data.size < 2:
        return 0.0
    time = np.arange(data.size, dtype=np.float64) / float(sample_rate)
    cosine = np.cos(2 * np.pi * frequency * time)
    sine = np.sin(2 * np.pi * frequency * time)
    return float(math.sqrt(np.mean(data * cosine) ** 2 + np.mean(data * sine) ** 2) * 2)


def speech_band_rms(values, sample_rate, low=100.0, high=4000.0):
    data = np.asarray(values, dtype=np.float64)
    if data.ndim == 2:
        data = data.mean(axis=1)
    if data.size < 2:
        return 0.0
    spectrum = np.fft.rfft(data)
    frequencies = np.fft.rfftfreq(data.size, 1.0 / float(sample_rate))
    selected = np.abs(spectrum[(frequencies >= low) & (frequencies <= high)])
    return float(np.sqrt(np.mean(selected * selected)) / data.size) if selected.size else 0.0


def measure_lufs(ffmpeg, file):
    result = subprocess.run([ffmpeg, "-hide_banner", "-nostats", "-i", str(file), "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=False)
    if result.returncode:
        raise RuntimeError("ffmpeg loudness measurement failed: " + result.stderr[-800:])
    matches = re.findall(r"I:\s*(-?(?:\d+(?:\.\d+)?|inf))\s+LUFS", result.stderr)
    if not matches or matches[-1].lower() == "-inf":
        raise RuntimeError("ffmpeg returned no integrated loudness")
    return float(matches[-1])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--style", choices=["standard", "phone-call", "archival"], default="standard")
    parser.add_argument("--target-lufs", type=float, default=-18)
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--work-dir")
    parser.add_argument("--reference-music-hz", type=float)
    args = parser.parse_args()
    source = Path(args.input).resolve()
    output = Path(args.output).resolve()
    model = Path(args.model).resolve()
    inference = model.parent / "infer.py"
    if not source.is_file() or not model.is_file() or not inference.is_file():
        raise RuntimeError("input, pinned ONNX model, or its inference module is missing")
    if args.work_dir:
        Path(args.work_dir).mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="sot-vocals-", dir=args.work_dir) as temporary:
        temporary = Path(temporary)
        normalized_source = temporary / "source-44100-stereo.wav"
        prepared = subprocess.run([args.ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(source), "-vn", "-ac", "2", "-ar", "44100", "-c:a", "pcm_s16le", str(normalized_source)], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=False)
        if prepared.returncode or not normalized_source.is_file():
            raise RuntimeError("FFmpeg could not prepare SOT source audio: " + prepared.stderr[-1000:])
        original, sample_rate = sf.read(str(normalized_source), dtype="float32", always_2d=True)
        if sample_rate != 44100 or original.shape[1] != 2:
            raise RuntimeError("HT-Demucs FT helper requires a 44.1 kHz stereo source window")
        separated_dir = Path(temporary)
        separated_dir = separated_dir / "separated"
        separated_dir.mkdir()
        cmd = [sys.executable, str(inference), str(normalized_source), str(separated_dir)]
        process = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=False, timeout=25 * 60)
        separated = separated_dir / "vocals.wav"
        if process.returncode or not separated.is_file():
            raise RuntimeError("ONNX vocal separation failed: " + (process.stderr or process.stdout)[-1000:])
        filters = ["highpass=f=90", "afftdn=nf=-25", "loudnorm=I=" + str(args.target_lufs) + ":TP=-1.0:LRA=8"]
        if args.style == "phone-call":
            filters = ["highpass=f=300", "lowpass=f=3400", "acompressor=threshold=0.125:ratio=2:attack=12:release=90", "afftdn=nf=-25", "loudnorm=I=" + str(args.target_lufs) + ":TP=-1.0:LRA=8"]
        rendered = subprocess.run([args.ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(separated), "-af", ",".join(filters), "-ar", "44100", "-ac", "2", str(output)], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=False)
        if rendered.returncode or not output.is_file():
            raise RuntimeError("FFmpeg dialogue cleanup failed: " + rendered.stderr[-1000:])
    measured = measure_lufs(args.ffmpeg, output)
    reduction = None
    method = None
    if args.reference_music_hz is not None:
        output_samples, output_rate = sf.read(str(output), dtype="float32", always_2d=True)
        before = tone_level(original, sample_rate, args.reference_music_hz)
        after = tone_level(output_samples, output_rate, args.reference_music_hz)
        reduction = 20 * math.log10(max(after, 1e-12) / max(before, 1e-12))
        method = "known-synthetic-music-tone-projection"
    else:
        output_samples, output_rate = sf.read(str(output), dtype="float32", always_2d=True)
    retention = 20 * math.log10(max(speech_band_rms(output_samples, output_rate), 1e-12) / max(speech_band_rms(original, sample_rate), 1e-12))
    print(json.dumps({"measuredLufs": measured, "musicReductionDb": reduction, "musicReductionMethod": method, "speechBandRetentionDb": retention}, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        sys.stderr.write(str(error) + "\n")
        sys.exit(1)
