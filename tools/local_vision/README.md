# Local vision qualification lane

This directory contains a qualification-only local perception experiment. It is deliberately
outside the production stage runner and provider registry: local output cannot become S15 evidence
until the same adjudicated fixtures pass the existing validator and a separate promotion decision
is recorded.

The lane prefers `D:\WassupDoc\Models`, `D:\WassupDoc\Scratch`, and `D:\WassupDoc\Cache`. The
resolver sets `HF_HOME`, `TORCH_HOME`, `TEMP`, and `TMP` only on child processes. It never changes
the Windows-wide TEMP setting. If D: is unavailable, heavyweight model work is reported as
unavailable instead of downloading multi-gigabyte files to C:.

## Setup and benchmark

From the repository root:

```powershell
node tools/local_vision/local_vision.mjs setup
node tools/local_vision/local_vision.mjs benchmark --fixture-only
```

`setup` creates a dedicated Python 3.11 environment at the resolved external storage path and
installs only the measured CPU/OpenVINO stack. It does not install CUDA packages. Add
`--download-models` to the benchmark only after the dependency and disk checks pass; model loads
remain sequential and are cached on D:.

The benchmark writes a diagnostic report under the resolved cache and prints its path. A report is
not a qualification attestation, and `promotionDecision` remains `pending-sol` until the canonical
engineering review approves a measured capability.
