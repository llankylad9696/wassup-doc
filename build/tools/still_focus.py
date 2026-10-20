#!/usr/bin/env python3
"""Deterministic still-image focus analysis for the still-motion treatment.

The script deliberately uses only the base OpenCV package and numpy.  It emits one
JSON object on stdout; diagnostics are emitted as a typed JSON error on stdout so
the Node adapter can preserve the failure reason without scraping prose.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import cv2
import numpy as np


def fail(code: str, message: str, **details: object) -> int:
    print(json.dumps({"ok": False, "error": {"code": code, "message": message, **details}}, separators=(",", ":")))
    return 1


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, float(value)))


def bbox_from_xyxy(x1: int, y1: int, x2: int, y2: int, width: int, height: int) -> dict[str, float]:
    x1, y1 = max(0, x1), max(0, y1)
    x2, y2 = min(width, max(x1 + 1, x2)), min(height, max(y1 + 1, y2))
    return {"x": round(x1 / width, 6), "y": round(y1 / height, 6), "w": round((x2 - x1) / width, 6), "h": round((y2 - y1) / height, 6)}


def expand_box(box: dict[str, float], width: int, height: int, pad_x: float = 0.30, pad_y: float = 0.30) -> dict[str, float]:
    x, y, w, h = box["x"], box["y"], box["w"], box["h"]
    cx, cy = x + w / 2.0, y + h / 2.0
    nw, nh = min(1.0, w * (1.0 + pad_x)), min(1.0, h * (1.0 + pad_y))
    nx, ny = clamp(cx - nw / 2.0, 0, 1 - nw), clamp(cy - nh / 2.0, 0, 1 - nh)
    # Keep a useful minimum window for a tiny face or salient detail.
    min_w, min_h = min(0.72, max(0.18, 360.0 / width)), min(0.72, max(0.18, 240.0 / height))
    nw, nh = max(nw, min_w), max(nh, min_h)
    nx, ny = clamp(cx - nw / 2.0, 0, 1 - nw), clamp(cy - nh / 2.0, 0, 1 - nh)
    return {"x": round(nx, 6), "y": round(ny, 6), "w": round(nw, 6), "h": round(nh, 6)}


def detect_faces(image: np.ndarray) -> list[dict[str, float]]:
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    gray = cv2.equalizeHist(gray)
    cascade_dir = Path(cv2.data.haarcascades)
    # The contrib wheel omits Haar XML data; missing cascades are a normal
    # typed no-face result, not a process failure or stderr contract violation.
    detections: list[tuple[int, int, int, int]] = []
    for filename, mirrored in (("haarcascade_frontalface_default.xml", False), ("haarcascade_profileface.xml", False), ("haarcascade_profileface.xml", True)):
        cascade_file = cascade_dir / filename
        if not cascade_file.is_file():
            continue
        cascade = cv2.CascadeClassifier(str(cascade_file))
        if cascade.empty():
            continue
        source = cv2.flip(gray, 1) if mirrored else gray
        rows = cascade.detectMultiScale(source, scaleFactor=1.1, minNeighbors=5, minSize=(max(20, min(image.shape[:2]) // 24),) * 2)
        for x, y, w, h in rows:
            if mirrored:
                x = image.shape[1] - x - w
            candidate = (int(x), int(y), int(w), int(h))
            if not any(abs(candidate[0] - old[0]) < max(8, candidate[2] * 0.15) and abs(candidate[1] - old[1]) < max(8, candidate[3] * 0.15) for old in detections):
                detections.append(candidate)
    detections.sort(key=lambda row: (-row[2] * row[3], row[1], row[0]))
    width, height = image.shape[1], image.shape[0]
    return [{**bbox_from_xyxy(x, y, x + w, y + h, width, height), "confidence": round(min(0.98, 0.76 + (w * h) / (width * height) * 2.0), 4)} for x, y, w, h in detections]


FLAT_IMAGE_STD = 4.0


def is_flat(image: np.ndarray) -> bool:
    """True when every colour channel is nearly constant (std over all values would count a solid colour as varied)."""
    channels = image.reshape(-1, image.shape[2]) if image.ndim == 3 else image.reshape(-1, 1)
    return float(np.std(channels.astype(np.float32), axis=0).max()) < FLAT_IMAGE_STD


def normalize_map(value: np.ndarray) -> np.ndarray:
    value = np.nan_to_num(value.astype(np.float32), nan=0.0, posinf=0.0, neginf=0.0)
    lo, hi = float(value.min()), float(value.max())
    if hi - lo < 1e-7:
        return np.zeros_like(value)
    return (value - lo) / (hi - lo)


def opencv_saliency_map(image: np.ndarray) -> tuple[np.ndarray | None, str]:
    """Use contrib saliency when healthy; retain the deterministic numpy path."""
    if os.environ.get("W23_CV_DISABLE_CONTRIB", "").strip().lower() in {"1", "true", "yes"}:
        return None, "numpy-spectral-residual"
    module = getattr(cv2, "saliency", None)
    if module is None:
        return None, "numpy-spectral-residual"
    factories = (("StaticSaliencySpectralResidual", "spectral-residual"), ("StaticSaliencyFineGrained", "fine-grained"))
    for class_name, label in factories:
        factory = getattr(module, f"{class_name}_create", None)
        if not callable(factory):
            continue
        try:
            detector = factory()
            ok, saliency = detector.computeSaliency(image)
            if ok and saliency is not None and np.size(saliency):
                return normalize_map(np.asarray(saliency, dtype=np.float32)), f"opencv-{label}"
        except Exception:
            continue
    return None, "numpy-spectral-residual"


def saliency_proxy(image: np.ndarray) -> tuple[dict[str, float], float, str]:
    height, width = image.shape[:2]
    scale = min(1.0, 512.0 / max(width, height))
    small_w, small_h = max(32, int(round(width * scale))), max(32, int(round(height * scale)))
    small = cv2.resize(image, (small_w, small_h), interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255.0
    contrib_map, saliency_backend = opencv_saliency_map(small)

    # Spectral residual saliency (Hou & Zhang), with fixed kernels and no RNG.
    spectrum = np.fft.fft2(gray)
    magnitude = np.maximum(np.abs(spectrum), 1e-7)
    phase = np.angle(spectrum)
    log_amplitude = np.log(magnitude)
    average = cv2.blur(log_amplitude, (3, 3))
    residual = log_amplitude - average
    spectral = np.abs(np.fft.ifft2(np.exp(residual + 1j * phase))) ** 2
    spectral = cv2.GaussianBlur(normalize_map(spectral), (0, 0), 2.0)

    # Colour contrast catches a saturated or bright subject on a flat background.
    lab = cv2.cvtColor(small, cv2.COLOR_BGR2LAB).astype(np.float32)
    local = cv2.GaussianBlur(lab, (0, 0), 7.0)
    contrast = np.sqrt(np.sum((lab - local) ** 2, axis=2))
    contrast = cv2.GaussianBlur(normalize_map(contrast), (0, 0), 2.0)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    edges = cv2.GaussianBlur(normalize_map(cv2.magnitude(gx, gy)), (0, 0), 2.0)
    if contrib_map is not None:
        saliency = normalize_map(cv2.resize(contrib_map, (small_w, small_h), interpolation=cv2.INTER_AREA))
    else:
        saliency_backend = "numpy-spectral-residual"
        saliency = normalize_map(0.55 * contrast + 0.30 * spectral + 0.15 * edges)
    # Avoid a one-pixel boundary winning solely because of resize artefacts.
    margin = max(2, int(round(min(small_w, small_h) * 0.025)))
    saliency[:margin, :] *= 0.72
    saliency[-margin:, :] *= 0.72
    saliency[:, :margin] *= 0.72
    saliency[:, -margin:] *= 0.72
    _, peak, _, location = cv2.minMaxLoc(saliency)
    px, py = location
    threshold = max(0.42, float(peak) * 0.55)
    binary = np.uint8(saliency >= threshold) * 255
    binary = cv2.morphologyEx(binary, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    binary = cv2.morphologyEx(binary, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(binary, 8)
    selected = None
    for index in range(1, count):
        x, y, w, h, area = stats[index]
        if x <= px < x + w and y <= py < y + h:
            selected = (int(x), int(y), int(w), int(h), int(area))
            break
    if selected is None or selected[4] < max(12, int(small_w * small_h * 0.002)):
        radius_x, radius_y = max(10, int(small_w * 0.13)), max(10, int(small_h * 0.13))
        selected = (max(0, px - radius_x), max(0, py - radius_y), min(small_w, radius_x * 2), min(small_h, radius_y * 2), radius_x * radius_y * 4)
    x, y, w, h, _ = selected
    box = bbox_from_xyxy(int(x / scale), int(y / scale), int((x + w) / scale), int((y + h) / scale), width, height)
    confidence = clamp(0.42 + float(peak) * 0.44 + min(0.12, selected[4] / (small_w * small_h) * 1.5), 0.40, 0.86)
    return expand_box(box, width, height), round(confidence, 4), saliency_backend


def face_focus(faces: list[dict[str, float]], width: int, height: int) -> dict[str, float]:
    # The largest face anchors the crop; include nearby faces without allowing a
    # distant crowd to consume the entire frame.
    anchor = faces[0]
    nearby = [face for face in faces if abs((face["x"] + face["w"] / 2) - (anchor["x"] + anchor["w"] / 2)) < 0.45 and abs((face["y"] + face["h"] / 2) - (anchor["y"] + anchor["h"] / 2)) < 0.45]
    x1 = min(face["x"] for face in nearby)
    y1 = min(face["y"] for face in nearby)
    x2 = max(face["x"] + face["w"] for face in nearby)
    y2 = max(face["y"] + face["h"] for face in nearby)
    return expand_box({"x": x1, "y": y1, "w": x2 - x1, "h": y2 - y1}, width, height, 0.85, 0.70)


def write_grabcut_mask(image: np.ndarray, focus: dict[str, float], output: Path) -> bool:
    height, width = image.shape[:2]
    x1, y1 = int(focus["x"] * width), int(focus["y"] * height)
    x2, y2 = min(width, int((focus["x"] + focus["w"]) * width)), min(height, int((focus["y"] + focus["h"]) * height))
    if x2 - x1 < 12 or y2 - y1 < 12:
        return False
    mask = np.full((height, width), cv2.GC_BGD, np.uint8)
    mask[max(0, y1 - (y2 - y1) // 3):min(height, y2 + (y2 - y1) // 3), max(0, x1 - (x2 - x1) // 3):min(width, x2 + (x2 - x1) // 3)] = cv2.GC_PR_BGD
    inset_x, inset_y = max(2, (x2 - x1) // 6), max(2, (y2 - y1) // 6)
    mask[y1 + inset_y:y2 - inset_y, x1 + inset_x:x2 - inset_x] = cv2.GC_PR_FGD
    rect = (x1, y1, max(1, x2 - x1), max(1, y2 - y1))
    try:
        background = np.zeros((1, 65), np.float64)
        foreground = np.zeros((1, 65), np.float64)
        cv2.grabCut(image, mask, rect, background, foreground, 3, cv2.GC_INIT_WITH_MASK)
        alpha = np.where((mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
        if int(np.count_nonzero(alpha)) < max(24, width * height // 500):
            return False
        rgba = cv2.cvtColor(image, cv2.COLOR_BGR2BGRA)
        rgba[:, :, 3] = alpha
        output.parent.mkdir(parents=True, exist_ok=True)
        # Keep the real image suffix: OpenCV chooses its encoder from the
        # extension and refuses an opaque `.tmp` suffix.
        temp = output.with_name(f"{output.stem}.{os.getpid()}.tmp{output.suffix}")
        if not cv2.imwrite(str(temp), rgba):
            return False
        os.replace(temp, output)
        return True
    except cv2.error:
        return False


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", required=True)
    parser.add_argument("--parallax", action="store_true")
    parser.add_argument("--mask-output")
    args = parser.parse_args()
    image_path = Path(args.image).expanduser().resolve()
    if not image_path.is_file():
        return fail("IMAGE_UNREADABLE", f"Reviewed still does not exist: {image_path}", image=str(image_path))
    image = cv2.imread(str(image_path), cv2.IMREAD_COLOR)
    if image is None or image.size == 0:
        return fail("IMAGE_UNREADABLE", f"OpenCV could not decode reviewed still: {image_path}", image=str(image_path))
    height, width = image.shape[:2]
    faces = detect_faces(image)
    if faces:
        focus = face_focus(faces, width, height)
        method, confidence = "haar-face", round(min(0.98, max(face["confidence"] for face in faces)), 4)
    else:
        focus, confidence, saliency_backend = saliency_proxy(image)
        # Keep the public method label stable for existing treatment consumers;
        # the precise implementation is recorded in backend/provenance.
        method = "spectral-residual-colour-contrast"
    output: dict[str, object] = {
        "ok": True,
        "focus": focus,
        "faces": faces,
        "method": method,
        "backend": saliency_backend if not faces else method,
        "confidence": confidence,
        "image": {"width": width, "height": height},
        "provenance": {
            "interpreter": os.path.abspath(sys.executable),
            "pythonVersion": sys.version.split()[0],
            "opencv": str(getattr(cv2, "__version__", "unknown")),
            "numpy": str(getattr(np, "__version__", "unknown")),
            "contrib": bool(getattr(cv2, "saliency", None) is not None),
            "backend": saliency_backend if not faces else method,
        },
        "safeFrame": {"x": 0.08, "y": 0.10, "w": 0.84, "h": 0.80, "ruleOfThirds": [[0.333333, 0.333333], [0.666667, 0.333333], [0.333333, 0.666667], [0.666667, 0.666667]]},
    }
    # GrabCut never returns on a featureless image (measured 2026-10-20: >200 s on a solid 1280x720 PNG, 0 s skipped);
    # a flat image has no subject to cut out, so no mask is written.
    if args.parallax and args.mask_output and float(confidence) >= 0.55 and not is_flat(image):
        mask_path = Path(args.mask_output).expanduser().resolve()
        if write_grabcut_mask(image, focus, mask_path):
            output["mask"] = {"file": str(mask_path), "kind": "grabcut-alpha"}
        else:
            output["mask"] = None
    print(json.dumps(output, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:  # preserve typed transport for adapter callers
        raise SystemExit(fail("FOCUS_FAILED", str(error)))
