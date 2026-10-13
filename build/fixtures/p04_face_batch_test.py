"""Verify page-sized face detection preserves the single-image verdicts."""
import contextlib
import importlib.util
import io
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
script = ROOT / "build/tools/lib/detect_faces.py"
spec = importlib.util.spec_from_file_location("detect_faces", script)
detector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(detector)
paths = [str(ROOT / "assets/fixtures/corpus/a-shopper-reaching-for.jpg"),
         str(ROOT / "assets/fixtures/corpus/tuna-tin.jpg")]
individual = [detector.detect(item) for item in paths]
saved_argv = sys.argv
try:
    sys.argv = [str(script), *paths]
    output = io.StringIO()
    with contextlib.redirect_stdout(output):
        detector.main()
finally:
    sys.argv = saved_argv
batched = json.loads(output.getvalue())["results"]
assert batched == individual, "batched detector verdicts differ from individual checks"
assert [row["hasFace"] for row in batched] == [True, False]
print("P04 face batch verdicts: PASS (face and no-face fixtures)")
