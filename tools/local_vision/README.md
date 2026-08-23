# Local vision qualification lane

This directory contains a qualification-only local perception experiment. It is deliberately
outside the production stage runner and provider registry: local output cannot become S15 evidence
until the same adjudicated fixtures pass the existing validator and a separate promotion decision
is recorded.

The lane prefers `D:\WassupDoc\local-vision\models`, `D:\WassupDoc\local-vision\scratch`, and `D:\WassupDoc\local-vision\cache`. The
resolver sets `HF_HOME`, `TORCH_HOME`, `TEMP`, and `TMP` only on child processes. It never changes
the Windows-wide TEMP setting. If D: is unavailable, heavyweight model work is reported as
unavailable instead of downloading multi-gigabyte files to C:.

Production stages consume the capability boundary in
`build/tools/lib/local_vision.mjs`; they do not import the Python/model adapters directly. The
adapter remains non-authoritative until an independent qualification record explicitly promotes
`local-video-review`, and it never writes the S15 ledger itself.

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
not a qualification attestation. The current canonical engineering decision is
`promotionDecision=deferred-unqualified`: local VLM remains non-authoritative until a measured,
independently adjudicated capability canary supplies the missing S15-quality evidence.
