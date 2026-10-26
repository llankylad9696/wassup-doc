"""Modal worker for chapter render shards. Deploy the same source to each workspace."""
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

import modal

APP_NAME = "wassup-render-worker"
NODE_VERSION = "22"
VOLUME_NAME = os.environ.get("RENDER_VOLUME_NAME", "wassup-render-runs")
VOLUME_PATH = "/mnt/wassup-render-runs"
MODULE_STARTED = time.monotonic()
ENGINE_ROOT = Path(__file__).resolve().parents[2]
with open(ENGINE_ROOT / "package.json", encoding="utf-8") as package_handle:
    _engine_package = json.load(package_handle)
HYPERFRAMES_VERSION = _engine_package.get("devDependencies", {}).get("hyperframes") or _engine_package.get("dependencies", {}).get("hyperframes")
if not HYPERFRAMES_VERSION:
    raise RuntimeError("engine package.json does not pin HyperFrames")

app = modal.App(APP_NAME)
volume = modal.Volume.from_name(VOLUME_NAME, create_if_missing=True)
image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("npm", "ffmpeg", "fonts-liberation", "fonts-noto-color-emoji", "libnss3", "libatk1.0-0", "libatk-bridge2.0-0", "libcups2", "libdrm2", "libxkbcommon0", "libxcomposite1", "libxdamage1", "libxfixes3", "libxrandr2", "libgbm1", "libasound2")
    .run_commands(f"npm install --global node@{NODE_VERSION}")
    .add_local_dir(str(ENGINE_ROOT), "/engine", copy=True, ignore=[
        ".git", ".git/**", ".codex/**", ".agents/**", ".env", ".env.*", "node_modules/**", ".worktrees/**", ".tmp/**",
        "assets/**", "videos/**", "scripts/**", "research/**", "channels/**", "production/jobs/**",
        "production/inbox/**", "production/reservations/**", "production/completed/**", "build/runtime/**",
        "build/episode_cursor.json", "build/stage_journal.json", "build/STAGE_STATUS.md", "plan/**",
        "**/*.mp4", "**/*.mov", "**/*.mp3", "**/*.wav", "**/*.png", "**/*.jpg", "**/*.jpeg",
    ])
    .run_commands("cd /engine && npm ci --ignore-scripts")
)


def _sha256(file_path):
    digest = hashlib.sha256()
    with open(file_path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


@app.function(image=image, volumes={VOLUME_PATH: volume}, cpu=2, memory=4096, min_containers=0, max_containers=100, scaledown_window=0, timeout=3600)
def render_shard(manifest):
    """Render one chapter from the input tree uploaded once for this run."""
    required = ("videoId", "renderRunId", "shardId", "inputRoot", "chapterPath", "inputFiles", "frameRange", "frameRate", "rendererGitSha", "renderContractSha", "assetManifestSha")
    missing = [key for key in required if key not in manifest]
    if missing:
        raise ValueError("shard manifest missing required fields: " + ", ".join(missing))
    volume_root = Path(VOLUME_PATH).resolve()
    run_id = str(manifest["renderRunId"])
    if not run_id or any(ch not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_" for ch in run_id):
        raise ValueError("invalid render run id")
    source_root = (volume_root / manifest["inputRoot"]).resolve()
    if source_root.parent != volume_root / "inputs" or source_root.name != run_id:
        raise ValueError("render input root escapes mounted Modal Volume")
    if not isinstance(manifest["inputFiles"], list) or not manifest["inputFiles"]:
        raise ValueError("shard must declare its input file list")
    shard_started = time.monotonic()
    started = time.monotonic()
    work_root = Path(tempfile.mkdtemp(prefix="wassup-render-"))
    try:
        local_root = work_root / "project"
        shutil.copytree("/engine", local_root, symlinks=False)
        for relative in manifest["inputFiles"]:
            rel = Path(relative)
            if rel.is_absolute() or ".." in rel.parts:
                raise ValueError("input file path escapes run root")
            source = (source_root / rel).resolve()
            if source_root not in source.parents or not source.is_file():
                raise ValueError("declared input file is missing or escapes run root")
            destination = local_root / rel
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, destination)
        chapter_prefix = Path(manifest["chapterPath"]).as_posix().rstrip("/") + "/"
        if not any(Path(item).as_posix().startswith(chapter_prefix) for item in manifest["inputFiles"]):
            raise ValueError("input file list does not include the chapter directory")
        chapter = (local_root / manifest["chapterPath"]).resolve()
        if local_root not in chapter.parents or not (chapter / "index.html").is_file():
            raise ValueError("chapter path escapes copied project or lacks index.html")
        output = chapter / "render.mp4"
        command = ["node", str(local_root / "build/tools/hyperframes_render_cli.mjs"), "--project", str(chapter), "--output", str(output), "--quality", "delivery", "--fps", str(manifest["frameRate"]), "--gpu"]
        render_started = time.monotonic()
        result = subprocess.run(command, cwd=local_root, check=False, capture_output=True, text=True, timeout=3500)
        render_ms = int((time.monotonic() - render_started) * 1000)
        if result.returncode:
            raise RuntimeError("render failed: " + (result.stderr or result.stdout)[-4000:])
        if not output.is_file():
            raise RuntimeError("render completed without canonical render.mp4")
        digest = _sha256(output)
        out_dir = volume_root / "outputs" / run_id
        out_dir.mkdir(parents=True, exist_ok=True)
        remote_output = out_dir / (manifest["shardId"] + ".mp4")
        shutil.copy2(output, remote_output)
        volume.commit()
        start_frame, end_frame = manifest["frameRange"]
        try:
            gpu = bool(subprocess.run(["nvidia-smi"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False).returncode == 0)
        except OSError:
            gpu = False
        return {
            "videoId": manifest["videoId"], "renderRunId": manifest["renderRunId"], "shardId": manifest["shardId"],
            "frameRange": [start_frame, end_frame], "frameCount": end_frame - start_frame + 1,
            "workspaceId": manifest["workspaceId"],
            "rendererGitSha": manifest["rendererGitSha"], "renderContractSha": manifest["renderContractSha"],
            "assetManifestSha": manifest["assetManifestSha"], "segmentSha256": digest,
            "renderMs": render_ms, "perFrameMs": render_ms / max(1, end_frame - start_frame + 1),
            "startupMs": int((shard_started - MODULE_STARTED) * 1000),
            "totalWorkerMs": int((time.monotonic() - started) * 1000), "gpu": "available" if gpu else "unavailable",
            "outputPath": str(remote_output.relative_to(volume_root)),
        }
    finally:
        shutil.rmtree(work_root, ignore_errors=True)
