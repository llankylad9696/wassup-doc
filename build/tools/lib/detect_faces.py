#!/usr/bin/env python3
"""Conservative face detector for the youtube-transformative sourcing lane.

Mandatory "no faces" rule covers both a real photographed/filmed face AND an illustrated
face on branding/packaging/mascot artwork (e.g. a logo character) -- both count as "hasFace".
A false reject (skipping a usable face-free candidate) is cheap, a false accept (letting a
face through) is not, so the threshold below is calibrated toward recall.

Detector: OpenCV's YuNet DNN model (build/models/face_detection_yunet_2023mar.onnx). Haar
cascades were empirically tested first and confirmed to miss a real partially-occluded
(masked) face outright at every tested parameter set across all 5 bundled cascade variants,
so they are not used. YuNet was calibrated against real test images: a real masked-face photo
scores 0.737 confidence and a branded-mascot illustrated face scores 0.73-0.85, while bread-
crumb macro-texture pareidolia false positives top out at 0.58-0.60. SCORE_THRESHOLD=0.6 keeps
every real/illustrated face found in calibration while rejecting the texture false positives.

Usage: python detect_faces.py <imagePath> [<imagePath> ...]
Prints JSON to stdout: {"results": [{"file": "...", "faceCount": N, "hasFace": bool}, ...]}
"""
import os
import sys
import json

import cv2

MODEL_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "models", "face_detection_yunet_2023mar.onnx")
SCORE_THRESHOLD = 0.6
NMS_THRESHOLD = 0.3
TOP_K = 5000


def detect(path):
    image = cv2.imread(path)
    if image is None:
        return {"file": path, "faceCount": 0, "hasFace": False, "error": "unreadable image"}
    height, width = image.shape[:2]
    detector = cv2.FaceDetectorYN_create(MODEL_PATH, "", (width, height), SCORE_THRESHOLD, NMS_THRESHOLD, TOP_K)
    detector.setInputSize((width, height))
    _, faces = detector.detect(image)
    count = 0 if faces is None else len(faces)
    return {"file": path, "faceCount": int(count), "hasFace": count > 0}


def main():
    paths = sys.argv[1:]
    if not paths:
        sys.stderr.write("usage: detect_faces.py <imagePath> [<imagePath> ...]\n")
        sys.exit(2)
    if not os.path.isfile(MODEL_PATH):
        sys.stderr.write("model not found: %s\n" % MODEL_PATH)
        sys.exit(2)
    results = [detect(path) for path in paths]
    print(json.dumps({"results": results}))


if __name__ == "__main__":
    main()
