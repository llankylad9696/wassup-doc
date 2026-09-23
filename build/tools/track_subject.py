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
    template_gray = cv2.cvtColor(template, cv2.COLOR_BGR2GRAY)
    patch_gray = cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY)
    target_size = (max(2, template_gray.shape[1]), max(2, template_gray.shape[0]))
    patch_gray = cv2.resize(patch_gray, target_size, interpolation=cv2.INTER_AREA)
    # TM_CCOEFF_NORMED is undefined for a flat patch.  A small colour/edge
    # distance then provides a conservative confidence instead of a false hit.
    if float(np.std(template_gray)) < 1e-6 or float(np.std(patch_gray)) < 1e-6:
        distance = float(np.mean(cv2.absdiff(template_gray, patch_gray))) / 255.0
        return clamp(1.0 - distance * 2.0, 0.0, 1.0)
    score = float(cv2.matchTemplate(patch_gray, template_gray, cv2.TM_CCOEFF_NORMED)[0, 0])
    return clamp((score + 1.0) / 2.0, 0.0, 1.0)


def template_track(frame: np.ndarray, template: np.ndarray | None, previous: tuple[float, float, float, float]) -> tuple[tuple[float, float, float, float], float]:
    """Search a deterministic window around the prior box with matchTemplate."""
    if template is None or template.size == 0:
        return previous, 0.0
    height, width = frame.shape[:2]
    px, py, pw, ph = previous
    search = max(3.0, max(pw, ph) * 2.5)
    left = int(clamp(px - search, 0, max(0, width - 1)))
    top = int(clamp(py - search, 0, max(0, height - 1)))
    right = int(clamp(px + pw + search, left + 1, width))
    bottom = int(clamp(py + ph + search, top + 1, height))
    region = frame[top:bottom, left:right]
    tw, th = max(2, template.shape[1]), max(2, template.shape[0])
    if region.shape[1] < tw or region.shape[0] < th:
        return previous, 0.0
    result = cv2.matchTemplate(region, template, cv2.TM_CCOEFF_NORMED)
    _, score, _, location = cv2.minMaxLoc(result)
    x, y = float(left + location[0]), float(top + location[1])
    confidence = clamp((float(score) + 1.0) / 2.0, 0.0, 1.0)
    return (x, y, float(tw), float(th)), confidence


def smooth(rows: list[dict[str, Any]], alpha: float = 0.42) -> list[dict[str, Any]]:
    if not rows:
        return rows
    result: list[dict[str, Any]] = []
    state = {key: float(rows[0][key]) for key in ("x", "y", "w", "h")}
    for row in rows:
        for key in state:
            state[key] = alpha * float(row[key]) + (1.0 - alpha) * state[key]
        result.append({**row, **{key: round(state[key], 8) for key in state}})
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
    width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    if width <= 0 or height <= 0:
        capture.release()
        raise ValueError("video has no readable frame dimensions")
    start_frame = max(0, int(round(args.start_time * source_fps)))
    end_frame = max(start_frame + 1, int(math.ceil(args.end_time * source_fps)))
    capture.set(cv2.CAP_PROP_POS_FRAMES, start_frame)
    first_ok, first = capture.read()
    if not first_ok or first is None:
        capture.release()
        raise ValueError("cannot read the initial frame")
    initial = (bbox["x"] * width, bbox["y"] * height, bbox["w"] * width, bbox["h"] * height)
    template = crop(first, initial)
    tracker, tracker_name = make_tracker()
    if tracker is not None:
        try:
            tracker.init(first, tuple(int(round(v)) for v in initial))
        except Exception:
            tracker, tracker_name = None, "template-match"
    rows: list[dict[str, Any]] = []
    previous = initial
    frame_index = start_frame
    output_count = max(1, int(math.ceil((args.end_time - args.start_time) * args.fps)))
    next_output = 0
    lost_count = 0
    try:
        while frame_index < end_frame and next_output < output_count:
            if frame_index > start_frame:
                ok, frame = capture.read()
                if not ok or frame is None:
                    break
            else:
                frame = first
            current_time = frame_index / source_fps
            desired_time = args.start_time + next_output / args.fps
            if current_time + (0.5 / source_fps) < desired_time:
                frame_index += 1
                continue
            if frame_index == start_frame:
                candidate, tracker_signal = initial, 1.0
            elif tracker is not None:
                ok, raw = tracker.update(frame)
                candidate = tuple(float(value) for value in raw) if ok else previous
                tracker_signal = 1.0 if ok else 0.0
            else:
                candidate, tracker_signal = template_track(frame, template, previous)
            x, y, w, h = candidate
            valid = all(finite(v) for v in candidate) and w > 1 and h > 1 and x + w > 0 and y + h > 0 and x < width and y < height
            if not valid:
                candidate = previous
                tracker_signal = 0.0
            continuity = clamp(iou(previous, candidate) * 2.0 + 0.25, 0.0, 1.0)
            appearance = template_confidence(frame, template, candidate)
            confidence = clamp(0.58 * appearance + 0.30 * tracker_signal + 0.12 * continuity, 0.0, 1.0)
            # A tracker that leaps to a large part of the frame or loses the
            # appearance template is considered lost for this keyframe.
            lost = not valid or confidence < 0.43
            if lost:
                lost_count += 1
            else:
                previous = candidate
            rows.append({
                "t": round(float(desired_time), 6),
                "x": round(clamp(candidate[0] / width, 0.0, 1.0), 8),
                "y": round(clamp(candidate[1] / height, 0.0, 1.0), 8),
                "w": round(clamp(candidate[2] / width, 0.0, 1.0), 8),
                "h": round(clamp(candidate[3] / height, 0.0, 1.0), 8),
                "confidence": round(float(confidence), 6),
                "lost": bool(lost),
            })
            next_output += 1
            frame_index += 1
    finally:
        capture.release()
    rows = smooth(rows)
    lost_count = sum(1 for row in rows if row.get("lost"))
    lost_fraction = lost_count / len(rows) if rows else 1.0
    return {
        "ok": True,
        "schemaVersion": 1,
        "tracker": tracker_name,
        "backend": tracker_name,
        "startTime": float(args.start_time),
        "endTime": float(args.end_time),
        "fps": float(args.fps),
        "frameWidth": width,
        "frameHeight": height,
        "keyframes": rows,
        "lostTrack": bool(lost_fraction > 0.0),
        "lostFraction": round(float(lost_fraction), 8),
        "lostCount": lost_count,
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
