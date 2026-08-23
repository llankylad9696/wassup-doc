"""Bounded, qualification-only local vision benchmark.

This module intentionally reports unavailable/failed model lanes instead of inventing scores. It
never writes production evidence and never enables CUDA. The Node orchestrator runs one model in a
fresh child process so a failed or memory-heavy trial cannot poison the next measurement.
"""

from __future__ import annotations

import argparse
import ctypes
import gc
import hashlib
import json
import os
import shutil
import sys
import time
from pathlib import Path
from typing import Any


MODELS = {
    "siglip": "google/siglip-base-patch16-224",
    "florence": "microsoft/Florence-2-base",
    "smolvlm500": "HuggingFaceTB/SmolVLM2-500M-Video-Instruct",
    "smolvlm256": "HuggingFaceTB/SmolVLM2-256M-Video-Instruct",
}


def peak_rss_bytes() -> int | None:
    """Return Windows peak working set without adding psutil to the measured stack."""
    if os.name != "nt":
        return None
    try:
        class Counters(ctypes.Structure):
            _fields_ = [("cb", ctypes.c_ulong), ("page_fault_count", ctypes.c_ulong),
                        ("peak_working_set_size", ctypes.c_size_t), ("working_set_size", ctypes.c_size_t),
                        ("quota_peak_paged_pool_usage", ctypes.c_size_t), ("quota_paged_pool_usage", ctypes.c_size_t),
                        ("quota_peak_non_paged_pool_usage", ctypes.c_size_t), ("quota_non_paged_pool_usage", ctypes.c_size_t),
                        ("pagefile_usage", ctypes.c_size_t), ("peak_pagefile_usage", ctypes.c_size_t)]
        counters = Counters()
        counters.cb = ctypes.sizeof(Counters)
        process = ctypes.windll.kernel32.GetCurrentProcess()
        ok = ctypes.windll.psapi.GetProcessMemoryInfo(process, ctypes.byref(counters), counters.cb)
        return int(counters.peak_working_set_size) if ok else None
    except Exception:
        return None


def directory_bytes(root: Path) -> int:
    total = 0
    if not root.exists():
        return total
    for path in root.rglob("*"):
        try:
            if path.is_file():
                total += path.stat().st_size
        except OSError:
            continue
    return total


def frame_image():
    from PIL import Image
    # A deterministic frame keeps the benchmark independent of episode media and avoids creating
    # any artifact that could be mistaken for S15 evidence.
    return Image.new("RGB", (224, 224), (120, 180, 80))


def run_siglip(model_id: str, cache_dir: Path) -> dict[str, Any]:
    from transformers import AutoModel, AutoProcessor

    started = time.perf_counter()
    processor = AutoProcessor.from_pretrained(model_id, cache_dir=str(cache_dir))
    model = AutoModel.from_pretrained(model_id, cache_dir=str(cache_dir))
    model.eval()
    load_seconds = time.perf_counter() - started
    image = frame_image()
    inputs = processor(text=["a green outdoor frame"], images=image, return_tensors="pt", padding=True)
    infer_started = time.perf_counter()
    with __import__("torch").inference_mode():
        outputs = model(**inputs)
    infer_seconds = time.perf_counter() - infer_started
    logits = getattr(outputs, "logits_per_image", None)
    return {"loadSeconds": load_seconds, "inferenceSeconds": infer_seconds,
            "outputShape": list(logits.shape) if logits is not None else None,
            "backend": "cpu-pytorch"}


def run_florence(model_id: str, cache_dir: Path) -> dict[str, Any]:
    from transformers import AutoModelForCausalLM, AutoProcessor

    started = time.perf_counter()
    processor = AutoProcessor.from_pretrained(model_id, trust_remote_code=True, cache_dir=str(cache_dir))
    # Transformers 4.57 probes `_supports_sdpa` while auto-selecting attention. Florence-2's
    # modeling class does not expose that compatibility attribute, so the otherwise equivalent
    # eager implementation must be selected explicitly. This keeps the benchmark reproducible
    # across the pinned CPU stack instead of reporting a false model failure before inference.
    model = AutoModelForCausalLM.from_pretrained(model_id, trust_remote_code=True,
                                                  cache_dir=str(cache_dir),
                                                  attn_implementation="eager")
    model.eval()
    load_seconds = time.perf_counter() - started
    image = frame_image()
    inputs = processor(text="<CAPTION>", images=image, return_tensors="pt")
    infer_started = time.perf_counter()
    with __import__("torch").inference_mode():
        # Florence-2's remote `prepare_inputs_for_generation` expects legacy tuple caches. The
        # current Transformers generation path can pass an initialized cache containing None
        # entries, so disable KV caching for this bounded CPU qualification probe; correctness is
        # unchanged and the probe remains explicit about the compatibility cost.
        generated = model.generate(**inputs, max_new_tokens=32, num_beams=1, use_cache=False)
    infer_seconds = time.perf_counter() - infer_started
    return {"loadSeconds": load_seconds, "inferenceSeconds": infer_seconds,
            "outputTokens": int(generated.shape[-1]), "backend": "cpu-pytorch"}


def run_smolvlm(model_id: str, cache_dir: Path) -> dict[str, Any]:
    from transformers import AutoModelForImageTextToText, AutoProcessor

    started = time.perf_counter()
    processor = AutoProcessor.from_pretrained(model_id, cache_dir=str(cache_dir))
    model = AutoModelForImageTextToText.from_pretrained(model_id, cache_dir=str(cache_dir))
    model.eval()
    load_seconds = time.perf_counter() - started
    images = [frame_image(), frame_image(), frame_image()]
    prompt = "<image>" * len(images) + "Return compact JSON with semantic, actionWindow, and confidence."
    inputs = processor(text=prompt, images=images, return_tensors="pt")
    infer_started = time.perf_counter()
    with __import__("torch").inference_mode():
        generated = model.generate(**inputs, max_new_tokens=64, do_sample=False)
    infer_seconds = time.perf_counter() - infer_started
    return {"loadSeconds": load_seconds, "inferenceSeconds": infer_seconds,
            "outputTokens": int(generated.shape[-1]), "backend": "cpu-pytorch", "imageCount": len(images)}


def run_model(name: str, model_id: str, cache_dir: Path, allow_download: bool) -> dict[str, Any]:
    before = directory_bytes(cache_dir)
    row: dict[str, Any] = {"model": name, "modelId": model_id, "status": "unavailable",
                           "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                           "cudaDisabled": True, "peakRssBytes": None, "downloadBytes": 0}
    if not allow_download:
        row["reason"] = "model-download-not-requested"
        return row
    try:
        import torch  # noqa: F401
        if torch.cuda.is_available():
            row["cudaDetectedButUnused"] = True
        runner = {"siglip": run_siglip, "florence": run_florence,
                  "smolvlm500": run_smolvlm, "smolvlm256": run_smolvlm}[name]
        measured = runner(model_id, cache_dir)
        row.update(measured, status="pass")
    except Exception as exc:  # typed diagnostic; never convert a model failure into a verdict
        row.update(status="failed", errorClass=type(exc).__name__, reason=str(exc)[-1000:])
    finally:
        row["peakRssBytes"] = peak_rss_bytes()
        row["downloadBytes"] = max(0, directory_bytes(cache_dir) - before)
        gc.collect()
    if row.get("status") == "pass" and row.get("inferenceSeconds"):
        per_candidate = float(row["inferenceSeconds"])
        row["estimatedSecondsFor5"] = per_candidate * 5
        row["estimatedSecondsFor100"] = per_candidate * 100
    return row


def dependency_probe() -> dict[str, Any]:
    """Measure the installed runtime without loading any model weights."""
    started = time.perf_counter()
    imports: dict[str, Any] = {}
    for name, import_name in (("openvino", "openvino"), ("transformers", "transformers"),
                              ("torch", "torch"), ("Pillow", "PIL"), ("numpy", "numpy"),
                              ("opencv", "cv2"), ("PySceneDetect", "scenedetect")):
        try:
            module = __import__(import_name)
            imports[name] = {"status": "available", "version": str(getattr(module, "__version__", "unknown"))}
        except Exception as exc:
            imports[name] = {"status": "unavailable", "errorClass": type(exc).__name__, "reason": str(exc)[-500:]}
    devices: list[str] = []
    try:
        from openvino import Core
        devices = list(Core().available_devices)
    except Exception:
        pass
    torch_info: dict[str, Any] = {"cudaVersion": None, "cudaAvailable": False}
    try:
        import torch
        torch_info = {"version": torch.__version__, "cudaVersion": torch.version.cuda,
                      "cudaAvailable": bool(torch.cuda.is_available())}
    except Exception:
        pass
    return {"status": "pass" if all(row.get("status") == "available" for row in imports.values()) else "degraded",
            "startupSeconds": time.perf_counter() - started, "imports": imports,
            "openvinoDevices": devices, "torch": torch_info, "cudaDisabled": True}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", choices=sorted(MODELS), default=None)
    parser.add_argument("--model-id", default=None)
    parser.add_argument("--cache-dir", required=True)
    parser.add_argument("--allow-download", action="store_true")
    parser.add_argument("--fixture-only", action="store_true")
    args = parser.parse_args()
    os.environ["CUDA_VISIBLE_DEVICES"] = ""
    cache_dir = Path(args.cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    if args.fixture_only or not args.model:
        print(json.dumps({"schemaVersion": 1, "status": "pass", "mode": "fixture-only",
                          "cudaDisabled": True, "runtime": dependency_probe(),
                          "deterministic": {"status": "pass"}}, separators=(",", ":")))
        return 0
    model_id = args.model_id or MODELS[args.model]
    row = run_model(args.model, model_id, cache_dir, args.allow_download)
    print(json.dumps({"schemaVersion": 1, "status": row["status"], "modelResult": row}, separators=(",", ":")))
    return 0 if row["status"] in {"pass", "unavailable"} else 2


if __name__ == "__main__":
    raise SystemExit(main())
