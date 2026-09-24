#!/usr/bin/env python3
"""Face detector for the youtube-transformative sourcing lane.

The rule this feeds is NOT "reject any face" -- faces are generally allowed (a person in a
commercial/ad/article, a shopper in b-roll, an illustrated mascot on packaging). What's
disallowed is specifically a YouTuber/reviewer presenting to camera: a face framed large and
close, the way a talking-head/vlog shot works. maxFaceAreaFraction (largest detected face's
bounding-box area / total frame area) is the proxy for that: a presenter's face fills a
meaningfully larger fraction of frame than an incidental person in a wider commercial/b-roll
shot. Calibrated against real images: a masked shopper in a medium editorial stock shot
(clearly not a presenter) measures ~0.05; a close talking-head framing runs well above that.
Callers apply their own threshold (see build/config/youtube_transformative_policy.json
faceCheck.maxFaceAreaFraction) rather than this script hard-coding the accept/reject line.

Detector: OpenCV's YuNet DNN model (build/models/face_detection_yunet_2023mar.onnx). Haar
cascades were empirically tested first and confirmed to miss a real partially-occluded
(masked) face outright at every tested parameter set across all 5 bundled cascade variants,
so they are not used. YuNet was calibrated against real test images: a real masked-face photo
scores 0.737 confidence and a branded-mascot illustrated face scores 0.73-0.85, while bread-
crumb macro-texture pareidolia false positives top out at 0.58-0.60. SCORE_THRESHOLD=0.6 keeps
every real/illustrated face found in calibration while rejecting the texture false positives.

Usage: python detect_faces.py <imagePath> [<imagePath> ...]
Prints JSON to stdout:
{"results": [{"file": "...", "faceCount": N, "hasFace": bool, "maxFaceAreaFraction": F}, ...]}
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
        return {"file": path, "faceCount": 0, "hasFace": False, "maxFaceAreaFraction": 0.0, "error": "unreadable image"}
    height, width = image.shape[:2]
    detector = cv2.FaceDetectorYN_create(MODEL_PATH, "", (width, height), SCORE_THRESHOLD, NMS_THRESHOLD, TOP_K)
    detector.setInputSize((width, height))
    _, faces = detector.detect(image)
    count = 0 if faces is None else len(faces)
    frameArea = float(width * height) or 1.0
    maxAreaFraction = 0.0
    boxes = []
    if faces is not None:
        for face in faces:
            x, y, faceWidth, faceHeight = [float(value) for value in face[:4]]
            faceArea = faceWidth * faceHeight
            maxAreaFraction = max(maxAreaFraction, faceArea / frameArea)
            boxes.append({
                "x": round(x, 2), "y": round(y, 2), "width": round(faceWidth, 2), "height": round(faceHeight, 2),
                "areaFraction": round(faceArea / frameArea, 4),
                "centerXFraction": round((x + faceWidth / 2) / width, 4),
                "centerYFraction": round((y + faceHeight / 2) / height, 4),
            })
    return {"file": path, "frameWidth": int(width), "frameHeight": int(height), "faceCount": int(count), "hasFace": count > 0, "maxFaceAreaFraction": round(maxAreaFraction, 4), "faceBoxes": boxes}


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
