#!/usr/bin/env python3
"""Deterministic CPU subject tracking for reviewed video clips.

The script intentionally emits only JSON on stdout so that the Node wrapper can
classify failures without scraping human-facing diagnostics.  OpenCV-contrib's
CSRT tracker is preferred, KCF is next, and a small deterministic template
matcher is used when a base OpenCV build exposes neither contrib tracker.  The
last path keeps the offline feature usable on the stock Python OpenCV package;
it does not use network, wall-clock state, or random numbers.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from typing import Any

try:
    import cv2
    import numpy as np
except Exception as exc:  # pragma: no cover - exercised by the wrapper's typed error
    print(json.dumps({"ok": False, "error": {"code": "PYTHON_OPENCV_MISSING", "message": str(exc)}}))
    raise SystemExit(2)


TRACKING_ALGORITHM = "w25-zero-phase-v2"


def finite(value: Any) -> bool:
    return isinstance(value, (int, float)) and math.isfinite(float(value))


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def parse_bbox(value: str) -> dict[str, float]:
    parsed = json.loads(value)
    if not isinstance(parsed, dict):
        raise ValueError("bbox must be an object")
    keys = ("x", "y", "w", "h")
    if any(not finite(parsed.get(key)) for key in keys):
        raise ValueError("bbox x/y/w/h must be finite numbers")
    bbox = {key: float(parsed[key]) for key in keys}
    if bbox["x"] < 0 or bbox["y"] < 0 or bbox["w"] <= 0 or bbox["h"] <= 0:
        raise ValueError("bbox must have positive normalized dimensions and non-negative origin")
    if bbox["x"] + bbox["w"] > 1 or bbox["y"] + bbox["h"] > 1:
        raise ValueError("bbox must stay inside normalized frame bounds")
    return bbox


def cv_provenance(backend: str | None = None) -> dict[str, Any]:
    """Return stable build/interpreter evidence for every successful result."""
    return {
        "interpreter": os.path.abspath(sys.executable),
        "pythonVersion": sys.version.split()[0],
        "opencv": str(getattr(cv2, "__version__", "unknown")),
        "numpy": str(getattr(np, "__version__", "unknown")),
        "contrib": bool(hasattr(cv2, "saliency") or hasattr(cv2, "legacy")),
        "backend": backend,
    }


def _factory(owner: Any, name: str) -> Any | None:
    if owner is None:
        return None
    for attribute in (f"Tracker{name}_create", f"Tracker{name}"):
        candidate = getattr(owner, attribute, None)
        if not callable(candidate):
            continue
        try:
            return candidate() if attribute.endswith("_create") else candidate.create()
        except Exception:
            continue
    return None


def make_tracker() -> tuple[Any | None, str]:
    """Return CSRT, then KCF, then the deterministic template fallback."""
    disable_contrib = os.environ.get("W23_CV_DISABLE_CONTRIB", "").strip().lower() in {"1", "true", "yes"}
    owners = [] if disable_contrib else [
        (cv2, "contrib"),
        (getattr(cv2, "legacy", None), "contrib-legacy"),
    ]
    factories = []
    for owner, prefix in owners:
        factories.extend(((owner, "CSRT", prefix), (owner, "KCF", prefix)))
    for owner, name, prefix in factories:
        tracker = _factory(owner, name)
        if tracker is not None:
            return tracker, f"{name.lower()}-{prefix}"
    return None, "template-match"


def iou(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    left, top = max(ax, bx), max(ay, by)
    right, bottom = min(ax + aw, bx + bw), min(ay + ah, by + bh)
    inter = max(0.0, right - left) * max(0.0, bottom - top)
    union = aw * ah + bw * bh - inter
    return inter / union if union > 0 else 0.0


def crop(frame: np.ndarray, rect: tuple[float, float, float, float]) -> np.ndarray | None:
    x, y, w, h = rect
    height, width = frame.shape[:2]
    left = int(round(clamp(x, 0, width - 1)))
    top = int(round(clamp(y, 0, height - 1)))
    right = int(round(clamp(x + w, left + 1, width)))
    bottom = int(round(clamp(y + h, top + 1, height)))
    if right <= left or bottom <= top:
        return None
    return frame[top:bottom, left:right]


def template_confidence(frame: np.ndarray, template: np.ndarray | None, rect: tuple[float, float, float, float]) -> float:
    if template is None or template.size == 0:
        return 0.0
    patch = crop(frame, rect)
    if patch is None or patch.size == 0:
        return 0.0
    target_size = (max(2, template.shape[1]), max(2, template.shape[0]))
    patch = cv2.resize(patch, target_size, interpolation=cv2.INTER_AREA)
    template_gray = cv2.cvtColor(template, cv2.COLOR_BGR2GRAY)
    patch_gray = cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY)
    colour_distance = float(np.mean(cv2.absdiff(template, patch))) / 255.0
    colour_score = clamp(1.0 - colour_distance * 2.0, 0.0, 1.0)
    # TM_CCOEFF_NORMED is undefined for a flat patch.  The colour score is
    # still useful for a flat subject, but is deliberately conservative.
    if float(np.std(template_gray)) < 8.0:
        return colour_score
    score = float(cv2.matchTemplate(patch_gray, template_gray, cv2.TM_CCOEFF_NORMED)[0, 0])
    texture_score = clamp((score + 1.0) / 2.0, 0.0, 1.0)
    return clamp(0.72 * texture_score + 0.28 * colour_score, 0.0, 1.0)


def template_track(
    frame: np.ndarray,
    template: np.ndarray | None,
    previous: tuple[float, float, float, float],
    predicted: tuple[float, float, float, float] | None = None,
) -> tuple[tuple[float, float, float, float], float]:
    """Search a deterministic multi-scale window around the predicted box."""
    if template is None or template.size == 0:
        return previous, 0.0
    height, width = frame.shape[:2]
    px, py, pw, ph = predicted or previous
    search = max(6.0, max(pw, ph) * 2.5)
    left = int(clamp(px - search, 0, max(0, width - 1)))
    top = int(clamp(py - search, 0, max(0, height - 1)))
    right = int(clamp(px + pw + search, left + 1, width))
    bottom = int(clamp(py + ph + search, top + 1, height))
    region = frame[top:bottom, left:right]
    if region.size == 0:
        return previous, 0.0
    template_gray = cv2.cvtColor(template, cv2.COLOR_BGR2GRAY)
    textured = float(np.std(template_gray)) >= 8.0
    best: tuple[tuple[float, float, float, float], float] | None = None
    for scale in (0.72, 0.84, 1.0, 1.18, 1.34):
        tw = max(3, int(round(template.shape[1] * scale)))
        th = max(3, int(round(template.shape[0] * scale)))
        if region.shape[1] < tw or region.shape[0] < th:
            continue
        scaled = cv2.resize(template, (tw, th), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
        if textured:
            result = cv2.matchTemplate(region, scaled, cv2.TM_CCOEFF_NORMED)
            _, score, _, location = cv2.minMaxLoc(result)
            confidence = clamp((float(score) + 1.0) / 2.0, 0.0, 1.0)
        else:
            result = cv2.matchTemplate(region, scaled, cv2.TM_SQDIFF_NORMED)
            score, _, location, _ = cv2.minMaxLoc(result)
            confidence = clamp(1.0 - float(score), 0.0, 1.0)
        candidate = (float(left + location[0]), float(top + location[1]), float(tw), float(th))
        if best is None or confidence > best[1]:
            best = (candidate, confidence)
    return best if best is not None else (previous, 0.0)


def colour_track(
    frame: np.ndarray,
    template: np.ndarray | None,
    previous: tuple[float, float, float, float],
    predicted: tuple[float, float, float, float],
) -> tuple[tuple[float, float, float, float], float] | None:
    """Find a flat-colour subject in a local ROI without relying on texture."""
    if template is None or template.size == 0 or float(np.std(cv2.cvtColor(template, cv2.COLOR_BGR2GRAY))) >= 8.0:
        return None
    height, width = frame.shape[:2]
    px, py, pw, ph = predicted
    margin = max(8.0, max(pw, ph) * 2.5)
    left = int(clamp(px - margin, 0, max(0, width - 1)))
    top = int(clamp(py - margin, 0, max(0, height - 1)))
    right = int(clamp(px + pw + margin, left + 1, width))
    bottom = int(clamp(py + ph + margin, top + 1, height))
    region = frame[top:bottom, left:right]
    if region.size == 0:
        return None
    reference = np.median(template.reshape(-1, 3), axis=0)
    tolerance = np.array([32.0, 32.0, 32.0])
    lower = np.uint8(np.clip(reference - tolerance, 0, 255))
    upper = np.uint8(np.clip(reference + tolerance, 0, 255))
    mask = cv2.inRange(region, lower, upper)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    count, _, stats, centroids = cv2.connectedComponentsWithStats(mask, 8)
    previous_area = max(1.0, previous[2] * previous[3])
    predicted_center = (px + pw / 2.0, py + ph / 2.0)
    best: tuple[tuple[float, float, float, float], float] | None = None
    for label in range(1, count):
        x, y, w, h, area = (float(value) for value in stats[label])
        if area < previous_area * 0.45 or area > previous_area * 2.0 or w < 3 or h < 3:
            continue
        center = (left + x + w / 2.0, top + y + h / 2.0)
        distance = math.hypot(center[0] - predicted_center[0], center[1] - predicted_center[1])
        proximity = clamp(1.0 - distance / max(1.0, max(pw, ph) * 2.5), 0.0, 1.0)
        patch = crop(frame, (left + x, top + y, w, h))
        appearance = template_confidence(frame, template, (left + x, top + y, w, h)) if patch is not None else 0.0
        confidence = clamp(0.72 * appearance + 0.28 * proximity, 0.0, 1.0)
        candidate = (left + x, top + y, w, h)
        if best is None or confidence > best[1]:
            best = (candidate, confidence)
    return best


def valid_rect(rect: tuple[float, float, float, float], width: int, height: int) -> bool:
    x, y, w, h = rect
    return all(finite(value) for value in rect) and w > 1 and h > 1 and x + w > 0 and y + h > 0 and x < width and y < height


def predicted_rect(previous: tuple[float, float, float, float], velocity: tuple[float, float, float, float]) -> tuple[float, float, float, float]:
    return tuple(float(previous[index] + velocity[index]) for index in range(4))


def zero_phase_smooth(values: list[float]) -> list[float]:
    """Five-tap centred Savitzky-Golay smoothing; no causal phase lag."""
    if len(values) < 5:
        return values[:]
    coefficients = (-3.0, 12.0, 17.0, 12.0, -3.0)
    result = values[:]
    for index in range(2, len(values) - 2):
        result[index] = sum(coefficients[offset] * values[index + offset - 2] for offset in range(5)) / 35.0
    return result


def smooth_rows(rows: list[dict[str, Any]], fps: float) -> list[dict[str, Any]]:
    """Interpolate only short lost gaps, then apply offline zero-phase smoothing."""
    if not rows:
        return rows
    result = [dict(row) for row in rows]
    index = 0
    max_gap = max(1, int(math.floor(0.3 * fps + 1e-9)))
    while index < len(result):
        if not result[index].get("lost"):
            index += 1
            continue
        start = index
        while index < len(result) and result[index].get("lost"):
            index += 1
        end = index
        gap_length = end - start
        if start > 0 and end < len(result) and gap_length <= max_gap:
            before = result[start - 1]["observedBoxPx"]
            after = result[end]["observedBoxPx"]
            for gap_index in range(start, end):
                amount = (gap_index - start + 1) / (gap_length + 1)
                interpolated = tuple(before[key] + (after[key] - before[key]) * amount for key in range(4))
                result[gap_index]["observedBoxPx"] = interpolated
                result[gap_index]["interpolated"] = True
    values = {key: [float(row["observedBoxPx"][index]) for row in result] for index, key in enumerate(("x", "y", "w", "h"))}
    smoothed = {key: zero_phase_smooth(value) for key, value in values.items()}
    for index, row in enumerate(result):
        box = tuple(smoothed[key][index] for key in ("x", "y", "w", "h"))
        row["smoothedBoxPx"] = box
        row["smoothing"] = "centred-savitzky-golay"
    return result


def run(args: argparse.Namespace) -> dict[str, Any]:
    if args.end_time <= args.start_time:
        raise ValueError("end-time must be greater than start-time")
    if args.fps <= 0 or args.fps > 240:
        raise ValueError("fps must be in the range (0, 240]")
    bbox = parse_bbox(args.bbox_json)
    capture = cv2.VideoCapture(args.video)
    if not capture.isOpened():
        raise ValueError(f"cannot open video: {args.video}")
    source_fps = float(capture.get(cv2.CAP_PROP_FPS) or 0.0)
    if not finite(source_fps) or source_fps <= 0:
        source_fps = float(args.fps)
    source_width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    source_height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    if source_width <= 0 or source_height <= 0:
        capture.release()
        raise ValueError("video has no readable frame dimensions")
    scale = min(1.0, 640.0 / max(source_width, source_height))
    width = max(2, int(round(source_width * scale)))
    height = max(2, int(round(source_height * scale)))
    start_frame = max(0, int(round(args.start_time * source_fps)))
    end_frame = max(start_frame + 1, int(math.ceil(args.end_time * source_fps)))
    capture.set(cv2.CAP_PROP_POS_FRAMES, start_frame)
    first_ok, first = capture.read()
    if not first_ok or first is None:
        capture.release()
        raise ValueError("cannot read the initial frame")
    first_track = cv2.resize(first, (width, height), interpolation=cv2.INTER_AREA) if scale < 1.0 else first
    initial = (bbox["x"] * width, bbox["y"] * height, bbox["w"] * width, bbox["h"] * height)
    template = crop(first_track, initial)
    initial_area = max(1.0, initial[2] * initial[3])
    tracker, tracker_name = make_tracker()
    if tracker is not None:
        try:
            tracker.init(first_track, tuple(int(round(v)) for v in initial))
        except Exception:
            tracker, tracker_name = None, "template-match"
    source_rows: list[dict[str, Any]] = []
    previous = initial
    velocity = (0.0, 0.0, 0.0, 0.0)
    last_good = initial
    frame_index = start_frame
    output_count = max(1, int(math.ceil((args.end_time - args.start_time) * args.fps)))
    output_frames = [min(end_frame - 1, max(start_frame, int(round((args.start_time + index / args.fps) * source_fps)))) for index in range(output_count)]
    raw_frames = 0
    reacquired_count = 0
    lost_count = 0
    try:
        frame = first
        while frame_index < end_frame:
            raw_frames += 1
            tracking_frame = cv2.resize(frame, (width, height), interpolation=cv2.INTER_AREA) if scale < 1.0 else frame
            if frame_index == start_frame:
                raw_candidate, tracker_signal = initial, 1.0
            elif tracker is not None:
                ok, raw = tracker.update(tracking_frame)
                raw_candidate = tuple(float(value) for value in raw) if ok else predicted_rect(previous, velocity)
                tracker_signal = 1.0 if ok else 0.0
            else:
                raw_candidate, tracker_signal = template_track(tracking_frame, template, previous, predicted_rect(previous, velocity))
            tracker_candidate = raw_candidate
            reacquire_candidate = None
            reacquire_score = 0.0
            predicted = predicted_rect(previous, velocity)
            template_candidate, template_score = (raw_candidate, tracker_signal) if tracker is None else (raw_candidate, 0.0)
            valid = valid_rect(raw_candidate, width, height)
            continuity = clamp(iou(previous, raw_candidate) * 2.0 + 0.25, 0.0, 1.0) if valid else 0.0
            appearance = template_confidence(tracking_frame, template, raw_candidate) if valid else 0.0
            confidence = clamp(0.60 * appearance + 0.25 * tracker_signal + 0.15 * continuity, 0.0, 1.0)
            flat_reacquisition = colour_track(tracking_frame, template, previous, predicted)
            if flat_reacquisition is not None and flat_reacquisition[1] >= 0.58:
                flat_box, flat_score = flat_reacquisition
                reacquire_candidate, reacquire_score = flat_box, flat_score
                flat_appearance = template_confidence(tracking_frame, template, flat_box)
                if (not valid) or flat_appearance >= appearance + 0.10 or math.hypot(flat_box[0] - predicted[0], flat_box[1] - predicted[1]) < math.hypot(raw_candidate[0] - predicted[0], raw_candidate[1] - predicted[1]):
                    raw_candidate = flat_box
                    valid = True
                    tracker_signal = max(tracker_signal, 0.5)
                    appearance = flat_appearance
                    continuity = clamp(iou(previous, raw_candidate) * 2.0 + 0.25, 0.0, 1.0)
                    confidence = clamp(0.65 * appearance + 0.20 * flat_score + 0.15 * continuity, 0.0, 1.0)
            jump = math.hypot(raw_candidate[0] - predicted[0], raw_candidate[1] - predicted[1]) if valid else float("inf")
            jump_limit = max(10.0, max(previous[2], previous[3]) * 2.8)
            area_ratio = (raw_candidate[2] * raw_candidate[3] / initial_area) if valid else 0.0
            lost = not valid or confidence < 0.43 or appearance < 0.70 or area_ratio < 0.35 or area_ratio > 3.2 or jump > jump_limit
            reacquired = False
            if lost:
                reacquired_candidate = colour_track(tracking_frame, template, previous, predicted) or template_track(tracking_frame, template, previous, predicted)
                reacquire_candidate, reacquire_score = reacquired_candidate
                template_candidate, template_score = reacquired_candidate
                reacquired_appearance = template_confidence(tracking_frame, template, reacquired_candidate[0]) if valid_rect(reacquired_candidate[0], width, height) else 0.0
                if reacquired_candidate[1] >= 0.58 and reacquired_appearance >= 0.50 and valid_rect(reacquired_candidate[0], width, height):
                    raw_candidate, confidence = reacquired_candidate
                    tracker_signal = max(tracker_signal, 0.5)
                    continuity = clamp(iou(previous, raw_candidate) * 2.0 + 0.25, 0.0, 1.0)
                    appearance = reacquired_appearance
                    confidence = clamp(0.65 * appearance + 0.20 * reacquired_candidate[1] + 0.15 * continuity, 0.0, 1.0)
                    lost = confidence < 0.50
                    reacquired = not lost
            if not valid_rect(raw_candidate, width, height):
                raw_candidate = predicted
            if lost:
                lost_count += 1
            else:
                delta = tuple(raw_candidate[index] - previous[index] for index in range(4))
                velocity = tuple(0.72 * velocity[index] + 0.28 * delta[index] for index in range(4))
                previous = raw_candidate
                last_good = raw_candidate
                if reacquired:
                    reacquired_count += 1
            def source_rect(rect: tuple[float, float, float, float]) -> tuple[float, float, float, float]:
                return tuple(float(value) / scale for value in rect)

            source_rows.append({
                    "t": round(float(frame_index / source_fps), 6),
                    "frameIndex": int(frame_index),
                    "sourceTime": round(float(frame_index / source_fps), 6),
                    "rawBoxPx": tuple(round(float(value), 4) for value in source_rect(raw_candidate)),
                    "trackerBoxPx": tuple(round(float(value), 4) for value in source_rect(tracker_candidate)),
                    "templateBoxPx": tuple(round(float(value), 4) for value in source_rect(template_candidate)),
                    "templateScore": round(float(template_score), 6),
                    "reacquireBoxPx": tuple(round(float(value), 4) for value in source_rect(reacquire_candidate)) if reacquire_candidate is not None else None,
                    "reacquireScore": round(float(reacquire_score), 6),
                    "observedBoxPx": tuple(round(float(value), 4) for value in source_rect(raw_candidate if not lost else last_good)),
                    "trackerConfidence": round(float(tracker_signal), 6),
                    "appearanceSimilarity": round(float(appearance), 6),
                    "confidence": round(float(confidence), 6),
                    "lost": bool(lost),
                    "reacquired": bool(reacquired),
                    "interpolated": False,
                })
            if frame_index + 1 < end_frame:
                ok, frame = capture.read()
                if not ok or frame is None:
                    break
            frame_index += 1
    finally:
        capture.release()
    if len(source_rows) < end_frame - start_frame:
        raise ValueError(f"decoded only {len(source_rows)} of {end_frame - start_frame} source frames in the requested window")
    rows = []
    for output_index, source_frame in enumerate(output_frames):
        row = dict(source_rows[source_frame - start_frame])
        row["t"] = round(float(args.start_time + output_index / args.fps), 6)
        rows.append(row)
    rows = smooth_rows(rows, args.fps)
    for row in rows:
        box = row["smoothedBoxPx"]
        row.update({
            "x": round(clamp(box[0] / source_width, 0.0, 1.0), 8),
            "y": round(clamp(box[1] / source_height, 0.0, 1.0), 8),
            "w": round(clamp(box[2] / source_width, 0.0, 1.0), 8),
            "h": round(clamp(box[3] / source_height, 0.0, 1.0), 8),
        })
    lost_count = sum(1 for row in rows if row.get("lost"))
    lost_fraction = lost_count / len(rows) if rows else 1.0
    return {
        "ok": True,
        "schemaVersion": 2,
        "algorithm": TRACKING_ALGORITHM,
        "tracker": tracker_name,
        "backend": tracker_name,
        "startTime": float(args.start_time),
        "endTime": float(args.end_time),
        "fps": float(args.fps),
        "frameWidth": source_width,
        "frameHeight": source_height,
        "trackingWidth": width,
        "trackingHeight": height,
        "trackingScale": round(float(scale), 8),
        "keyframes": rows,
        "lostTrack": bool(lost_fraction > 0.0),
        "lostFraction": round(float(lost_fraction), 8),
        "lostCount": lost_count,
        "reacquiredCount": reacquired_count,
        "decodedSourceFrames": raw_frames,
        "sourceFps": float(source_fps),
        "frameIndexing": "decode-every-source-frame; output=nearest-source-frame",
        "coordinateUnits": "pixel diagnostics; normalized top-left output",
        "smoothing": "centred-savitzky-golay; offline zero-phase",
        "provenance": cv_provenance(tracker_name),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video", required=True)
    parser.add_argument("--start-time", type=float, required=True)
    parser.add_argument("--end-time", type=float, required=True)
    parser.add_argument("--bbox-json", required=True)
    parser.add_argument("--fps", type=float, required=True)
    try:
        result = run(parser.parse_args())
        print(json.dumps(result, separators=(",", ":"), sort_keys=True))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": {"code": "TRACKING_FAILED", "message": str(exc)}}, separators=(",", ":")))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
