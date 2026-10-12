# W489 DPLA: candidates must carry measured technical evidence (live probe TECHNICAL_REJECT)

Kind: complex

START FROM: HEAD (ab1b15c or later). The main .env is reachable via ENGINE_ENV_FILE (lane.sh sets it for net=1 lanes);
DPLA_API_KEY is configured - never print or write its value; do not edit .env.

Facts: `node build/tools/provider_probe.mjs --live --provider dpla` now passes CandidateV2 (ab1b15c upgraded partner
http:// links to https) but FAILs TECHNICAL_REJECT "provider record lacks measured technical evidence"
(build/tools/lib/provider_qualification_evidence.mjs). searchDpla (build/tools/lib/providers/archival_sources.mjs ~981)
resolves partner media via dplaPartnerResolution (mediaMaster / IIIF / partner manifest) but the qualification probe
records report fullResolutionPending. Other archival adapters (nara, internet-archive, loc) that pass attach measured
technical evidence (mime/bytes/width/height) - follow their pattern.

Do: make the DPLA adapter attach measured technical evidence (bounded HEAD/IIIF info.json/manifest reads within the
probe's request budget, maxProviderRequests 6 in probe mode) for at least the first qualifying image candidates, and
keep the rights filters unchanged. Re-run the live probe until PASS (report the receipt verdict). Do not touch other
providers' behaviour.

Files: build/tools/lib/providers/archival_sources.mjs (DPLA functions only), its unit test
(build/tools/test_w458_provider_repairs.mjs or a new test registered AUTO in build/tools/lib/gate_integrity.mjs),
plan/orders/W287/receipts/dpla.* (re-recorded by the probe tool).

Acceptance: node --check; adapter unit tests; node build/tools/test_provider_contracts.mjs;
node build/tools/test_architecture_regressions.mjs; live probe verdict for dpla.
Report: root cause, fix, live verdict, request count per probe.
