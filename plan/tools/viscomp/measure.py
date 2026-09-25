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


def acquire(videos: list[dict], cache: Path, ytdlp: Path, ffmpeg: Path) -> dict[str, dict]:
    cache.mkdir(parents=True, exist_ok=True)
    probe = subprocess.run(["git", "check-ignore", "-q", str(cache / "write-probe.mp4")], cwd=ROOT)
    if probe.returncode != 0:
        raise RuntimeError(f"temporary media cache is not gitignored: {cache}")
    checkpoint = cache / "acquisition.json"
    records: dict[str, dict] = json.loads(checkpoint.read_text(encoding="utf-8")) if checkpoint.exists() else {}

    def save_checkpoint() -> None:
        temporary = checkpoint.with_suffix(".json.tmp")
        temporary.write_text(json.dumps(records, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temporary.replace(checkpoint)

    for index, row in enumerate(videos):
        prior = records.get(row["id"], {})
        if prior.get("status") == "incomplete":
            print(f"skip previously failed video {row['id']} (no automatic retry)", flush=True)
            continue
        expected_segments = {"hook", "build", "body_early", "body_middle", "body_late", "finale"}
        prior_segments = prior.get("segments", {})
        if expected_segments.issubset(prior_segments) and all(
            Path(prior_segments[name].get("cacheFile", "")).exists()
            and Path(prior_segments[name]["cacheFile"]).stat().st_size > 50_000
            for name in expected_segments
        ):
            prior["status"] = "complete"
            save_checkpoint()
            print(f"reuse complete checkpoint {index + 1}/{len(videos)}: {row['id']}", flush=True)
            continue
        url = f"https://www.youtube.com/watch?v={row['id']}"
        metadata_command = [
            str(ytdlp), "--ignore-config", "--no-warnings", "--no-playlist", "--no-progress",
            "--sleep-requests", "2", "--retries", "0", "--extractor-retries", "0",
            "--socket-timeout", "30", "-S", "res:360,vcodec:h264,acodec:aac",
            "--dump-single-json", "--skip-download", url,
        ]
        metadata_proc = subprocess.run(metadata_command, cwd=ROOT, text=True, capture_output=True)
        metadata_text = (metadata_proc.stdout or "") + "\n" + (metadata_proc.stderr or "")
        if STOP_TEXT.search(metadata_text):
            print(json.dumps({"status": "challenge_or_rate_limit", "videoId": row["id"],
                              "exitCode": metadata_proc.returncode,
                              "diagnostic": (metadata_proc.stderr or metadata_proc.stdout)[-900:]}, ensure_ascii=False), flush=True)
            raise RuntimeError(f"metadata lookup stopped: challenge_or_rate_limit for {row['id']}")
        if metadata_proc.returncode != 0:
            print(json.dumps({"status": "metadata_lookup_failed", "videoId": row["id"],
                              "exitCode": metadata_proc.returncode,
                              "diagnostic": (metadata_proc.stderr or metadata_proc.stdout)[-900:]}, ensure_ascii=False), flush=True)
            records[row["id"]] = {"status": "incomplete", "failure": {
                "reason": "metadata_lookup_failed", "exitCode": metadata_proc.returncode,
                "diagnostic": (metadata_proc.stderr or metadata_proc.stdout)[-900:],
                "automaticRetry": False,
            }}
            save_checkpoint()
            continue
        source_meta = metadata_from_printed(metadata_proc.stdout or "")
        duration = float(source_meta.get("durationSec") or 0)
        if duration <= 0:
            raise RuntimeError(f"metadata did not include a usable duration for {row['id']}")
        bounds = section_bounds(duration)
        body_end = bounds["body"][1]
        midpoint = (bounds["body"][0] + body_end) / 2
        sample_segments = {
            "hook_0_30s": [("hook", *bounds["hook_0_30s"])],
            "build_30_120s": [("build", *bounds["build_30_120s"])],
            "body": [
                ("body_early", 120.0, min(180.0, body_end)),
                ("body_middle", max(120.0, midpoint - 15.0), min(body_end, midpoint + 15.0)),
                ("body_late", max(120.0, body_end - 30.0), body_end),
            ],
            "final_60s": [("finale", *bounds["final_60s"])],
        }
        video_record = records.setdefault(row["id"], {"metadata": source_meta, "durationSec": duration, "segments": {}})
        video_record["metadata"] = source_meta
        video_record["durationSec"] = duration
        video_record["status"] = "acquiring"
        failed = False
        for section_name, items in sample_segments.items():
            for window_name, start, end in items:
                if end <= start:
                    continue
                key = window_name
                target = cache / f"video_{row['id']}_{window_name}.mp4"
                previous = video_record["segments"].get(key, {})
                current_path = Path(previous.get("cacheFile", "")) if previous.get("cacheFile") else None
                if current_path and current_path.exists() and current_path.stat().st_size > 50_000:
                    print(f"reuse measured segment {index + 1}/{len(videos)} {row['id']} {window_name}", flush=True)
                    continue
                if target.exists() and target.stat().st_size > 50_000:
                    video_record["segments"][key] = {
                        "metadata": {"id": row["id"], "durationSec": round(end - start, 3),
                                     "height": 360, "formatId": source_meta.get("formatId")},
                        "cacheFile": str(target), "startSec": round(start, 3), "endSec": round(end, 3),
                        "section": section_name, "bytes": target.stat().st_size,
                        "sha256": digest(target), "reusedTemporary": True,
                    }
                    save_checkpoint()
                    continue
                command = [
                    str(ytdlp), "--ignore-config", "--no-warnings", "--no-playlist", "--no-progress",
                    "--sleep-requests", "2", "--sleep-interval", "3",
                    "--retries", "0", "--extractor-retries", "0", "--fragment-retries", "0",
                    "--socket-timeout", "30", "--max-filesize", "300M", "--print-json", "--no-simulate",
                    "--ffmpeg-location", str(ffmpeg), "-S", "res:360,vcodec:h264,acodec:aac",
                    "--download-sections", f"*{start:.3f}-{end:.3f}", "--force-keyframes-at-cuts",
                    "--merge-output-format", "mp4", "-o", str(target), url,
                ]
                print(f"download {index + 1}/{len(videos)} {row['id']} {window_name} ({start:.1f}-{end:.1f}s)", flush=True)
                proc = subprocess.run(command, cwd=ROOT, text=True, capture_output=True)
                combined = (proc.stdout or "") + "\n" + (proc.stderr or "")
                if STOP_TEXT.search(combined):
                    for partial in cache.glob(f"{target.name}*"):
                        if partial.is_file():
                            partial.unlink()
                    print(json.dumps({"status": "challenge_or_rate_limit", "videoId": row["id"],
                                      "segment": window_name, "exitCode": proc.returncode,
                                      "diagnostic": (proc.stderr or proc.stdout)[-900:]}, ensure_ascii=False), flush=True)
                    raise RuntimeError(f"acquisition stopped: challenge_or_rate_limit for {row['id']} {window_name}")
                if proc.returncode != 0:
                    for partial in cache.glob(f"{target.name}*"):
                        if partial.is_file():
                            partial.unlink()
                    print(json.dumps({"status": "download_failed", "videoId": row["id"],
                                      "segment": window_name, "exitCode": proc.returncode,
                                      "diagnostic": (proc.stderr or proc.stdout)[-900:]}, ensure_ascii=False), flush=True)
                    video_record["status"] = "incomplete"
                    video_record["failure"] = {
                        "reason": "download_failed", "segment": window_name,
                        "exitCode": proc.returncode, "diagnostic": (proc.stderr or proc.stdout)[-900:],
                        "automaticRetry": False,
                    }
                    save_checkpoint()
                    failed = True
                    break
                if not target.exists() or target.stat().st_size < 50_000:
                    raise RuntimeError(f"yt-dlp reported success but no usable segment exists for {row['id']} {window_name}")
                segment_meta = metadata_from_printed(proc.stdout or "")
                video_record["segments"][key] = {
                    "cacheFile": str(target), "metadata": segment_meta,
                    "startSec": round(start, 3), "endSec": round(end, 3),
                    "section": section_name, "bytes": target.stat().st_size,
                    "sha256": digest(target), "reusedTemporary": False,
                }
                save_checkpoint()
                print(json.dumps({"status": "downloaded", "videoId": row["id"], "segment": window_name,
                                  "durationSec": round(end - start, 3), "height": segment_meta.get("height"),
                                  "bytes": target.stat().st_size}, ensure_ascii=False), flush=True)
            if failed:
                break
        if failed:
            continue
        video_record["status"] = "complete"
        save_checkpoint()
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


def sample_frames(path: Path, duration: float, cache: Path, video_id: str,
                  section_name: str, window_name: str, source_start: float) -> tuple[list[dict], list[Path]]:
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise RuntimeError(f"OpenCV could not open {path.name}")
    frames: list[dict] = []
    overview: list[tuple[float, np.ndarray]] = []
    hook: list[tuple[float, np.ndarray]] = []
    interval = 2.0 if source_start < 180.0 else 10.0
    for sec in np.arange(0.0, duration, interval, dtype=float):
        sec = round(float(sec), 3)
        cap.set(cv2.CAP_PROP_POS_MSEC, sec * 1000.0)
        ok, frame = cap.read()
        if not ok or frame is None:
            continue
        h, w = frame.shape[:2]
        source_time = round(source_start + sec, 3)
        frames.append({"timeSec": source_time, "sourceSection": section_name,
                       "sampleWindow": window_name, "width": w, "height": h, **frame_stats(frame)})
        small = cv2.resize(frame, (160, 90), interpolation=cv2.INTER_AREA)
        overview.append((source_time, small))
        if section_name == "hook_0_30s" and source_time < 30:
            hook.append((source_time, cv2.resize(frame, (320, 180), interpolation=cv2.INTER_AREA)))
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
    overview_base = cache / f"overview_{video_id}_{window_name}.jpg"
    hook_base = cache / f"hook_{video_id}_{window_name}.jpg"
    sheet(overview, overview_base, cols=10, image_size=(160, 90), cell_h=17)
    if hook:
        sheet(hook, hook_base, cols=5, image_size=(320, 180), cell_h=22)
    contact_paths = sorted(cache.glob(f"overview_{video_id}_{window_name}*.jpg"))
    if hook:
        contact_paths += sorted(cache.glob(f"hook_{video_id}_{window_name}*.jpg"))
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
    duration = float(acquired.get("durationSec") or acquired.get("metadata", {}).get("durationSec") or 0)
    if duration <= 0:
        raise RuntimeError(f"Could not determine source duration for {row['id']}")
    bounds = section_bounds(duration)
    segment_groups = {
        "hook_0_30s": ["hook"],
        "build_30_120s": ["build"],
        "body": ["body_early", "body_middle", "body_late"],
        "final_60s": ["finale"],
    }
    sections = {}
    section_windows = {}
    audio_by_section = {}
    downloads = {}
    all_frames: list[dict] = []
    contacts: list[Path] = []
    ffmpeg_warnings: list[str] = []
    fps_values = []
    heights = []
    total_download_bytes = 0
    for name, segment_names in segment_groups.items():
        all_cuts = []
        all_gaps = []
        measured_seconds = 0.0
        section_windows[name] = []
        audio_by_section[name] = []
        for window_name in segment_names:
            segment = acquired.get("segments", {}).get(window_name)
            if not segment:
                continue
            path = Path(segment["cacheFile"])
            cap = cv2.VideoCapture(str(path))
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 0)
            frame_count = float(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            cap.release()
            clip_duration = frame_count / fps if fps > 0 and frame_count > 0 else float(segment["endSec"]) - float(segment["startSec"])
            if clip_duration <= 0:
                raise RuntimeError(f"Could not determine duration for {row['id']} {window_name}")
            cuts, ffmpeg_error = scene_times(path, ffmpeg)
            if ffmpeg_error:
                ffmpeg_warnings.append(f"{window_name}: {ffmpeg_error}")
            gaps = [cuts[i + 1] - cuts[i] for i in range(len(cuts) - 1)]
            all_cuts.extend(cuts)
            all_gaps.extend(gaps)
            measured_seconds += clip_duration
            start = float(segment["startSec"])
            end = float(segment["endSec"])
            section_windows[name].append({"window": window_name, "sourceSec": [round(start, 3), round(end, 3)],
                                          "sampledDurationSec": round(clip_duration, 3), "cuts": len(cuts)})
            frames, contact_paths = sample_frames(path, clip_duration, cache, row["id"], name, window_name, start)
            all_frames.extend(frames)
            contacts.extend(contact_paths)
            audio_by_section[name].append({"window": window_name, "sourceSec": [round(start, 3), round(end, 3)],
                                           "envelope": audio_envelope(path, ffmpeg)})
            metadata = segment.get("metadata") or {}
            downloads[window_name] = {
                "startSec": round(start, 3), "endSec": round(end, 3),
                "durationSec": round(clip_duration, 3), "bytes": path.stat().st_size,
                "sha256": segment.get("sha256") or digest(path),
                "height": metadata.get("height"), "formatId": metadata.get("formatId"),
            }
            total_download_bytes += path.stat().st_size
            if metadata.get("height"):
                heights.append(float(metadata["height"]))
            if fps:
                fps_values.append(fps)
        sections[name] = {
            "cuts": len(all_cuts),
            "cutsPerMinute": round((len(all_cuts) / measured_seconds) * 60, 1) if measured_seconds > 0 else None,
            "shotLen": quantiles(all_gaps),
            "sampledSeconds": round(measured_seconds, 3),
        }
    stats = {k: [f[k] for f in all_frames] for k in ("brightness", "contrast", "saturation", "warmthRMinusB", "lowerBandEdgeDensity")}
    source_meta = acquired.get("metadata") or {}
    return {
        "id": row["id"], "channel": row["channel"], "title": row["title"],
        "url": f"https://www.youtube.com/watch?v={row['id']}",
        "reportedViewsAtSelection": row.get("reportedViews"),
        "metadata": source_meta,
        "durationSec": round(duration, 3), "fps": round(float(np.median(fps_values)), 3) if fps_values else None,
        "downloadedHeight": int(max(heights)) if heights else None,
        "downloadBytes": total_download_bytes, "downloads": downloads,
        "sectionBoundariesSec": {name: [round(a, 3), round(b, 3)] for name, (a, b) in bounds.items()},
        "sectionSampleWindowsSec": section_windows, "sections": sections,
        "cutThreshold": "ffmpeg select='gt(scene,0.30)' (same threshold as study_competitor.mjs)",
        "sampleSchedule": "1 frame/2s over source [0,180s); 1 frame/10s in three 30s body windows and final 60s",
        "sampledFrames": len(all_frames),
        "sampledFrameSignals": {key: quantiles(values) for key, values in stats.items()},
        "lowerBandTextCandidatePct": round(100 * sum(f["lowerBandTextCandidate"] for f in all_frames) / max(1, len(all_frames)), 1),
        "audioEnvelopeBySection": audio_by_section,
        "contactSheetCount": len(contacts),
        "measurementWarnings": ffmpeg_warnings,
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
        records = acquire(sample["videos"], args.cache.resolve(), args.yt_dlp.resolve(), args.ffmpeg.resolve())
        target = args.cache.resolve() / "acquisition.json"
        target.write_text(json.dumps(records, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"Acquisition metadata checkpoint: {target}")
        return 0
    acquired = json.loads((args.cache.resolve() / "acquisition.json").read_text(encoding="utf-8"))
    complete_rows = [row for row in sample["videos"]
                     if row["id"] in acquired and acquired[row["id"]].get("status") == "complete"]
    analyses = []
    for index, row in enumerate(complete_rows, 1):
        print(f"analyze {index}/{len(complete_rows)} {row['id']}", flush=True)
        analyses.append(analyze_one(row, acquired[row["id"]], args.cache.resolve(), args.ffmpeg.resolve()))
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
