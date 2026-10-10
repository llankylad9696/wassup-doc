# Operator UI

The operator UI is a local, read-only view of one channel's recorded production state. It does not start, stop, retry, approve, publish, or otherwise change production. V1 has no action endpoint.

## Start and stop

From an engine checkout, run Node directly and point it at the channel checkout:

```powershell
node build/tools/operator_ui/server.mjs --root "C:\path\to\channels\my-channel" --port 4318
```

Open the printed `http://127.0.0.1:4318/` address. The server binds only to IPv4 loopback. `--root` defaults to the current directory, which must contain a valid `build/channel_project.json`; a neutral engine checkout cannot be used as the channel root. Use `--port 0` to ask the operating system for an available port.

Press Ctrl+C in the server's terminal to close this UI server. This closes only its own listener and connections. It does not signal or stop a production watcher or producer.

If the installed channel copy also has its matching engine checkout available, the operator may explicitly supply it:

```powershell
node build/tools/operator_ui/server.mjs --root "C:\path\to\channels\my-channel" --engine-root "C:\path\to\Wassup Doc" --port 4318
```

The explicit engine root must match the path declared by the channel configuration. Without this option, engine-side ship and sync observations are unavailable. The server never discovers another checkout by following the channel configuration.

## Data and limits

The snapshot reader is the sole data adapter. It reads allow-listed channel and, when explicitly configured, engine files. It does not run production commands, invoke stage gates or providers, read media bytes, refresh cursors, repair state, acquire locks, or write a cache to disk. Source references in the UI identify the source kind and relative path; they do not create file-serving links.

The API serves one snapshot at `GET /api/snapshot?episode=EP123&logs=0`. The episode parameter is optional and can select only a discovered episode ID. `logs=1` opts into the bounded, redacted watcher log tails. Snapshots are coalesced in memory and retained for at most two seconds. Read and response limits can make some figures partial or unavailable; the UI reports source quality and diagnostics so missing, invalid, limited, and inconsistent data remain visible as such.

Spend is recorded language-model spend, not total production cost. Quota is an observed counter, not a promise of remaining capacity. A recorded stage completion means that current metadata is bound consistently; the dashboard does not rerun a gate or inspect all output bytes. Purged episode media can therefore remain represented by its retained evidence.

## Troubleshooting

- **Invalid channel root:** pass the channel checkout directory, not the shared engine directory. Check that `build/channel_project.json` is present and valid.
- **Port in use:** choose another port, for example `--port 4320`, or use `--port 0` and open the printed address.
- **An episode or measurement is unavailable:** inspect the source quality and diagnostic in the snapshot. Missing or malformed evidence stays unknown; the UI does not infer completion or cost.
- **No logs shown:** opt in with `logs=1`; log tails are bounded and sensitive fragments are redacted by the snapshot reader.
- **Static files unavailable:** confirm the UI's `public/index.html`, `public/app.js`, and `public/style.css` were installed with the engine. The server serves only those exact paths relative to its own module.

The UI provides observation only. Use the approved channel supervisor and its operator runbook for production lifecycle work; no dashboard button or URL dispatches an action.
