#!/usr/bin/env python3
"""W49 local competitor measurement wrapper. No production stage or paid vision."""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import subprocess
import sys
import time
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[3]
SAMPLE = Path(__file__).with_name("sample.json")
DEFAULT_CACHE = ROOT / ".tmp" / "engine_runs" / "W49-VISCOMP"
DEFAULT_OUTPUT = ROOT / "research" / "channels" / "engineering-megaprojects" / "visual_measurements.json"
SECTIONS = ("hook_0_30s", "build_30_120s", "body", "final_60s")
STOP_TEXT = re.compile(r"\b429\b|confirm you.?re not a bot|captcha|verify you are human|sign in to confirm", re.I)


def run(args: list[str], *, capture: bool = True, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(args, cwd=ROOT, text=True, capture_output=capture, check=check)


def quantiles(values: list[float]) -> dict | None:
    if not values:
        return None
    ordered = sorted(float(x) for x in values)
    # Same floor-index quartiles as study_competitor.mjs.
    at = lambda p: round(ordered[min(len(ordered) - 1, math.floor(p * len(ordered)))], 2)
    return {"p25": at(.25), "median": at(.5), "p75": at(.75), "n": len(ordered)}


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def metadata_from_printed(stdout: str) -> dict:
    # yt-dlp --print-json emits exactly one JSON object for this single-video call.
    match = re.search(r"\{.*\}\s*$", stdout, flags=re.S)
    if not match:
        raise RuntimeError("yt-dlp completed without a parseable --print-json object")
    raw = json.loads(match.group(0))
    return {
        "id": raw.get("id"), "title": raw.get("title"), "channel": raw.get("channel") or raw.get("uploader"),
        "durationSec": raw.get("duration"), "views": raw.get("view_count"),
        "uploadDate": raw.get("upload_date"), "width": raw.get("width"), "height": raw.get("height"),
        "fps": raw.get("fps"), "formatId": raw.get("format_id"), "ext": raw.get("ext"),
        "webpageUrl": raw.get("webpage_url") or raw.get("original_url"),
    }


def acquire(videos: list[dict], cache: Path, ytdlp: Path) -> dict[str, dict]:
    cache.mkdir(parents=True, exist_ok=True)
    probe = subprocess.run(["git", "check-ignore", "-q", str(cache / "write-probe.mp4")], cwd=ROOT)
    if probe.returncode != 0:
        raise RuntimeError(f"temporary media cache is not gitignored: {cache}")
    records: dict[str, dict] = {}
    checkpoint = cache / "acquisition.json"

    def save_checkpoint() -> None:
        temporary = checkpoint.with_suffix(".json.tmp")
        temporary.write_text(json.dumps(records, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temporary.replace(checkpoint)

    for index, row in enumerate(videos):
        target = cache / f"video_{row['id']}.mp4"
        if target.exists() and target.stat().st_size > 1_000_000:
            print(f"reuse current temporary file {index + 1}/{len(videos)}: {row['id']}", flush=True)
            # Existing files are only accepted when explicitly marked by this order.
            records[row["id"]] = {"cacheFile": str(target), "metadata": None, "reusedTemporary": True}
            save_checkpoint()
            continue
        url = f"https://www.youtube.com/watch?v={row['id']}"
        command = [
            str(ytdlp), "--ignore-config", "--no-warnings", "--no-playlist", "--no-progress",
            "--sleep-requests", "2", "--retries", "0", "--extractor-retries", "0", "--fragment-retries", "0",
            "--max-filesize", "300M", "--print-json", "--no-simulate",
            "-f", "b[height<=360][ext=mp4]/bv*[height<=360][ext=mp4]+ba[ext=m4a]/b[height<=360]",
            "--merge-output-format", "mp4", "-o", str(target), url,
        ]
        print(f"download start {index + 1}/{len(videos)} (<=360p, anonymous, no retry): {row['id']}", flush=True)
        proc = subprocess.run(command, cwd=ROOT, text=True, capture_output=True)
        combined = (proc.stdout or "") + "\n" + (proc.stderr or "")
        if proc.returncode != 0:
            if target.exists():
                target.unlink()
            reason = "challenge_or_rate_limit" if STOP_TEXT.search(combined) else "download_failed"
            print(json.dumps({"status": reason, "videoId": row["id"], "exitCode": proc.returncode,
                              "diagnostic": (proc.stderr or proc.stdout)[-900:]}, ensure_ascii=False), flush=True)
            # A YouTube 429/challenge is an explicit stop; never retry or bypass it.
            raise RuntimeError(f"acquisition stopped: {reason} for {row['id']}")
        if not target.exists() or target.stat().st_size < 1_000_000:
            raise RuntimeError(f"yt-dlp reported success but no usable low-resolution file exists for {row['id']}")
        meta = metadata_from_printed(proc.stdout or "")
        records[row["id"]] = {"cacheFile": str(target), "metadata": meta, "reusedTemporary": False}
        save_checkpoint()
        print(json.dumps({"status": "downloaded", "videoId": row["id"], "title": meta["title"],
                          "durationSec": meta["durationSec"], "views": meta["views"],
                          "height": meta["height"], "bytes": target.stat().st_size}, ensure_ascii=False), flush=True)
        if index < len(videos) - 1:
            time.sleep(4)  # provider-specific spacing between anonymous YouTube requests
    return records


def scene_times(path: Path, ffmpeg: Path) -> tuple[list[float], str]:
    command = [str(ffmpeg), "-hide_banner", "-i", str(path), "-vf", "select='gt(scene,0.30)',metadata=print",
               "-an", "-f", "null", "-"]
    proc = subprocess.run(command, cwd=ROOT, text=True, capture_output=True)
    text = (proc.stderr or "") + "\n" + (proc.stdout or "")
    # Keep the study tool's scene threshold and timestamp parsing contract.
    times = [float(x) for x in re.findall(r"pts_time:([0-9]+(?:\.[0-9]+)?)", text)]
    return sorted(set(times)), text[-500:] if proc.returncode else ""


def section_bounds(duration: float) -> dict[str, tuple[float, float]]:
    finale_start = max(120.0, duration - 60.0)
    return {
        "hook_0_30s": (0.0, min(30.0, duration)),
        "build_30_120s": (min(30.0, duration), min(120.0, duration)),
        "body": (min(120.0, duration), finale_start),
        "final_60s": (finale_start, duration),
    }


def frame_times(duration: float) -> list[float]:
    # Exactly 1 sample/2s over [0, 180), then 1/10s over [180, duration).
    dense = list(np.arange(0, min(180.0, duration), 2.0, dtype=float))
    sparse = list(np.arange(180.0, duration, 10.0, dtype=float)) if duration > 180 else []
    return [round(x, 3) for x in dense + sparse]


def frame_stats(frame: np.ndarray) -> dict:
    h, w = frame.shape[:2]
    hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    bottom = gray[int(h * .78):, :]
    edges = cv2.Canny(bottom, 60, 160)
    rgb_mean = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB).mean(axis=(0, 1))
    return {
        "brightness": round(float(np.median(gray)), 2),
        "contrast": round(float(np.std(gray)), 2),
        "saturation": round(float(np.mean(hsv[:, :, 1])), 2),
        "warmthRMinusB": round(float(rgb_mean[0] - rgb_mean[2]), 2),
        # A lower-band edge signal is only a text-overlay candidate, not OCR.
        "lowerBandEdgeDensity": round(float(np.count_nonzero(edges) / max(1, edges.size)), 4),
        "lowerBandTextCandidate": bool(np.count_nonzero(edges) / max(1, edges.size) > .055),
    }


def sample_frames(path: Path, duration: float, cache: Path, video_id: str) -> tuple[list[dict], list[Path]]:
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise RuntimeError(f"OpenCV could not open {path.name}")
    frames: list[dict] = []
    overview: list[tuple[float, np.ndarray]] = []
    hook: list[tuple[float, np.ndarray]] = []
    for sec in frame_times(duration):
        cap.set(cv2.CAP_PROP_POS_MSEC, sec * 1000.0)
        ok, frame = cap.read()
        if not ok or frame is None:
            continue
        h, w = frame.shape[:2]
        frames.append({"timeSec": sec, "width": w, "height": h, **frame_stats(frame)})
        small = cv2.resize(frame, (160, 90), interpolation=cv2.INTER_AREA)
        overview.append((sec, small))
        if sec < 30:
            hook.append((sec, cv2.resize(frame, (320, 180), interpolation=cv2.INTER_AREA)))
    cap.release()

    def sheet(rows: list[tuple[float, np.ndarray]], out: Path, cols: int, image_size: tuple[int, int], cell_h: int) -> None:
        tile_w = image_size[0]
        per_page = 80 if image_size[0] == 160 else 15
        for page, start in enumerate(range(0, len(rows), per_page), 1):
            part = rows[start:start + per_page]
            tiles = []
            for sec, im in part:
                label = np.zeros((cell_h, tile_w, 3), dtype=np.uint8)
                label[:] = (16, 25, 34)
                cv2.putText(label, f"{sec:06.1f}s", (5, cell_h - 5), cv2.FONT_HERSHEY_SIMPLEX,
                            .42 if tile_w == 160 else .65, (235, 242, 245), 1, cv2.LINE_AA)
                tiles.append(cv2.vconcat([im, label]))
            rows_of_tiles = []
            for i in range(0, len(tiles), cols):
                row_tiles = tiles[i:i + cols]
                while len(row_tiles) < cols:
                    row_tiles.append(np.zeros_like(tiles[0]))
                rows_of_tiles.append(cv2.hconcat(row_tiles))
            canvas = cv2.vconcat(rows_of_tiles)
            target = out if per_page >= len(rows) else out.with_name(f"{out.stem}_{page:02d}{out.suffix}")
            cv2.imwrite(str(target), canvas, [cv2.IMWRITE_JPEG_QUALITY, 90])

    cache.mkdir(parents=True, exist_ok=True)
    overview_base = cache / f"overview_{video_id}.jpg"
    hook_base = cache / f"hook_{video_id}.jpg"
    sheet(overview, overview_base, cols=10, image_size=(160, 90), cell_h=17)
    sheet(hook, hook_base, cols=5, image_size=(320, 180), cell_h=22)
    contact_paths = sorted(cache.glob(f"overview_{video_id}*.jpg")) + sorted(cache.glob(f"hook_{video_id}*.jpg"))
    return frames, contact_paths


def audio_envelope(path: Path, ffmpeg: Path) -> dict:
    # Stream 8-kHz mono PCM directly through a pipe; no extracted audio is retained.
    command = [str(ffmpeg), "-hide_banner", "-i", str(path), "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"]
    proc = subprocess.Popen(command, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    per_second = []
    assert proc.stdout is not None
    while True:
        block = proc.stdout.read(8000 * 2)
        if not block:
            break
        samples = np.frombuffer(block[:len(block) - (len(block) % 2)], dtype=np.int16).astype(np.float32)
        if len(samples):
            rms = float(np.sqrt(np.mean(np.square(samples)))) / 32768.0
            per_second.append(20.0 * math.log10(max(rms, 1e-8)))
    status = proc.wait()
    if status != 0 or not per_second:
        return {"status": "unavailable"}
    return {
        "status": "measured_from_mixed_audio_rms_envelope",
        "seconds": len(per_second),
        "rmsDbfs": quantiles(per_second),
        "belowMinus50dBSeconds": sum(x < -50 for x in per_second),
        "aboveMinus35dBSeconds": sum(x > -35 for x in per_second),
        "caveat": "RMS envelope cannot separate narration, music, or SFX; interpreted alongside frame-level review and transcript [music] cues.",
    }


def analyze_one(row: dict, acquired: dict, cache: Path, ffmpeg: Path) -> dict:
    path = Path(acquired["cacheFile"])
    cap = cv2.VideoCapture(str(path))
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 0)
    frame_count = float(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    cap.release()
    duration = frame_count / fps if fps > 0 and frame_count > 0 else float(acquired.get("metadata", {}).get("durationSec") or 0)
    if duration <= 0:
        raise RuntimeError(f"Could not determine duration for {row['id']}")
    cuts, ffmpeg_error = scene_times(path, ffmpeg)
    bounds = section_bounds(duration)
    sections = {}
    for name, (start, end) in bounds.items():
        in_section = [t for t in cuts if start <= t < end]
        gaps = [in_section[i + 1] - in_section[i] for i in range(len(in_section) - 1)]
        sections[name] = {
            "cuts": len(in_section),
            "cutsPerMinute": round((len(in_section) / (end - start)) * 60, 1) if end > start else None,
            "shotLen": quantiles(gaps),
        }
    frames, contacts = sample_frames(path, duration, cache, row["id"])
    stats = {k: [f[k] for f in frames] for k in ("brightness", "contrast", "saturation", "warmthRMinusB", "lowerBandEdgeDensity")}
    return {
        "id": row["id"], "channel": row["channel"], "title": row["title"],
        "url": f"https://www.youtube.com/watch?v={row['id']}",
        "reportedViewsAtSelection": row.get("reportedViews"),
        "metadata": acquired.get("metadata"),
        "durationSec": round(duration, 3), "fps": round(fps, 3),
        "downloadedHeight": acquired.get("metadata", {}).get("height"),
        "downloadBytes": path.stat().st_size, "downloadSha256": digest(path),
        "sectionBoundariesSec": {name: [round(a, 3), round(b, 3)] for name, (a, b) in bounds.items()},
        "sections": sections,
        "cutThreshold": "ffmpeg select='gt(scene,0.30)' (same threshold as study_competitor.mjs)",
        "sampleSchedule": "1 frame/2s in [0,180s), then 1 frame/10s in [180s,duration)",
        "sampledFrames": len(frames),
        "sampledFrameSignals": {key: quantiles(values) for key, values in stats.items()},
        "lowerBandTextCandidatePct": round(100 * sum(f["lowerBandTextCandidate"] for f in frames) / max(1, len(frames)), 1),
        "audioEnvelope": audio_envelope(path, ffmpeg),
        "contactSheetCount": len(contacts),
        "measurementWarnings": [ffmpeg_error] if ffmpeg_error else [],
    }


def aggregate(videos: list[dict]) -> dict:
    out = {}
    for name in SECTIONS:
        rates = [v["sections"][name]["cutsPerMinute"] for v in videos if v["sections"][name]["cutsPerMinute"] is not None]
        median_shot = [v["sections"][name]["shotLen"]["median"] for v in videos
                       if v["sections"][name]["shotLen"] is not None]
        pooled_shots = []
        for v in videos:
            stat = v["sections"][name]["shotLen"]
            # Per-video shot lengths are stored separately; cross-video median of video medians
            # avoids overweighting long videos when summarizing channel style.
            if stat:
                pooled_shots.append(stat["median"])
        out[name] = {
            "cutsPerMinute": quantiles(rates),
            "shotLenMedianAcrossVideosSec": quantiles(median_shot),
            "perVideoShotLenDistributions": {v["id"]: v["sections"][name]["shotLen"] for v in videos},
        }
    return out


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("acquire", "analyze"))
    parser.add_argument("--cache", type=Path, default=DEFAULT_CACHE)
    parser.add_argument("--input", type=Path, default=SAMPLE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--yt-dlp", type=Path, default=ROOT / "build" / "runtime" / "bin" / "yt-dlp.exe")
    parser.add_argument("--ffmpeg", type=Path, default=ROOT / "node_modules" / "ffmpeg-static" / "ffmpeg.exe")
    args = parser.parse_args()
    sample = json.loads(args.input.read_text(encoding="utf-8"))
    if args.action == "acquire":
        records = acquire(sample["videos"], args.cache.resolve(), args.yt_dlp.resolve())
        target = args.cache.resolve() / "acquisition.json"
        target.write_text(json.dumps(records, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"Acquisition metadata checkpoint: {target}")
        return 0
    acquired = json.loads((args.cache.resolve() / "acquisition.json").read_text(encoding="utf-8"))
    analyses = [analyze_one(row, acquired[row["id"]], args.cache.resolve(), args.ffmpeg.resolve())
                for row in sample["videos"] if row["id"] in acquired]
    result = {
        "schemaVersion": 1, "workOrder": "W49-VISCOMP",
        "method": "Local OpenCV/ffmpeg analysis; anonymous <=360p reference downloads; no paid vision.",
        "sampleSelection": sample["selection"], "videosStudied": len(analyses),
        "sections": list(SECTIONS), "aggregate": aggregate(analyses), "videos": analyses,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote aggregate analysis for {len(analyses)} videos: {args.output}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"W49_VISCOMP_ERROR: {exc}", file=sys.stderr)
        raise
