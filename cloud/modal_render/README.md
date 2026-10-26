# Modal chapter render worker

The `wassup-render-worker` app runs in every discovered Modal workspace. Its image includes the released engine tree with secrets, episode media, and runtime state excluded. Each render run gets a `wassup-render-<renderRunId>` Volume. The caller uploads only declared chapter files and local assets referenced by each chapter's `index.html`. Workers copy only files needed by their shard into a temporary engine tree and invoke `build/tools/hyperframes_render_cli.mjs`, which checks the composition, applies the network-isolated CLI patch, and renders with `--gpu`. HyperFrames uses the exact version in the engine lockfile.

## Workspace setup

Install the Modal CLI in the deploy environment:

```powershell
python -m pip install modal
```

Workspace discovery reads named profiles from `~/.modal.toml` and complete `.env` pairs named `MODAL_<X>_TOKEN_ID` and `MODAL_<X>_TOKEN_SECRET`. Credentials are passed only through child-process environment variables and are never logged or persisted. Deploy the app once per workspace:

```powershell
python -m modal deploy cloud/modal_render/app.py
```

`build/config/render_backends.json` stays in local mode until the live probe passes. NORMAL uses one workspace and up to forty-eight containers; FAST uses one workspace and up to one hundred; TURBO can use several workspaces. The per-workspace cycle ceiling defaults to twenty-five dollars and is capped at thirty dollars.

## Input and output lifecycle

The scheduler creates a run-scoped Volume and uploads the chapter directories plus referenced local assets once under `inputs/<renderRunId>`. Each worker copies only its shard's declared files into `/tmp`, renders, and writes its segment to the same Volume. The caller downloads each segment, checks its digest and shard provenance, then deletes the Volume. The Volume holds no files after success. The local cost ledger stores billing estimates and run metadata, not media bytes.

The ledger estimates cost at $0.0000131 per CPU-second and $0.00000222 per GiB-second when billing reports are not available. Reconcile estimates against Modal billing when available.

## Two-second probe

Run `node cloud/modal_render/probe.mjs --profile=munyad123` (director tool, not a production package route) in a checkout with a current `build/production_mode.json`. The probe creates its text, shapes, and synthetic SVG fixture under `build/fixtures/cloud_render_probe/`, invokes the local reference through the approved `render:ch` npm stage wrapper, then deploys and invokes one Modal worker. It records deploy, worker startup, render, SSIM, and estimated compute cost in `build/runtime/render_workspace_ledger.json`, downloads the segment, and deletes the run Volume. If the current production-mode artifact is missing, it stops before deployment rather than creating production state or re-pinning a gate.
