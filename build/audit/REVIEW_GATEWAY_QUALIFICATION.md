# External review gateway qualification — workstation handoff

This document covers the live-only maintenance step for BluesMinds, AgentRouter and OrcaRouter.
It is **not** a production-stage substitute and it is not proof that any gateway is authoritative.
The source policy is `build/config/review_gateway_policy.json`; machine-local results are written to
`build/runtime/maintenance/review_gateway_capabilities.json` and are intentionally ignored by Git.

## Current release boundary

The release contains a tested OpenAI-compatible adapter plus a canonical qualification harness.
Production authority remains fail-closed:

- BluesMinds is configured with a confirmed opening credit of USD 100, but starts `UNQUALIFIED`.
- AgentRouter is configured with a confirmed opening credit of USD 175, but starts `UNQUALIFIED`.
- OrcaRouter has a configured credential route but funding remains `UNKNOWN`; it starts `UNQUALIFIED`.
- Credential presence, a successful `/models` response, or a successful image request is never
  sufficient to activate an authoritative review route.
- An explicit non-`auto` requested model and a stable actual served-model identity are mandatory.
- The current harness qualifies image/multi-image review only. It does not certify temporal-video
  review; do not label a gateway `TEMPORAL_VIDEO` from this evidence.
- The production readiness registry intentionally keeps all three provider routes `UNQUALIFIED`
  until real workstation evidence exists. Qualification evidence alone also does not wire an
  otherwise unwired gateway into S15/S27.

## Benchmark source contract

The benchmark manifest must use `schemaVersion: 1`, source
`already-adjudicated-current-project-evidence`, and at least the policy minimum of 20 real,
already-adjudicated current-project image cases. It names an adjudication JSON file and each case
binds an exact adjudication reference plus a project-local image.

Each case provides bounded classification choices instead of asking the model to reproduce a human
answer string. The expected panel contains:

- `subjectOptions` plus the adjudicated `subjectId`;
- optional `chronologyOptions` plus the adjudicated `chronologyId`;
- adjudicated `usable`;
- `claimOptions`, the set of truthfully `supportedClaimIds`, and any `requiredClaimIds`.

The harness verifies that each `adjudicationRef` exists as an exact string value in the named
adjudication file before spending model calls. It hashes the manifest, adjudication file, media
bytes, policy, production review contract and qualification harness. It stores request/model/cost
metadata but never stores API keys or inline media bytes in qualification state.

Minimal shape:

```json
{
  "schemaVersion": 1,
  "source": "already-adjudicated-current-project-evidence",
  "episodeId": "EPxxx",
  "adjudicationFile": "path/to/existing-adjudication.json",
  "cases": [
    {
      "caseId": "stable-case-id",
      "adjudicationRef": "exact-id-present-in-adjudication-file",
      "mediaFile": "project/local/image.png",
      "intent": {
        "mustShow": ["literal requirement"],
        "mustAvoid": ["literal exclusion"]
      },
      "expected": {
        "subjectOptions": [
          {"id": "subject-a", "label": "first bounded visual class"},
          {"id": "subject-b", "label": "second bounded visual class"}
        ],
        "subjectId": "subject-a",
        "chronologyOptions": [
          {"id": "earlier", "label": "earlier state"},
          {"id": "later", "label": "later state"}
        ],
        "chronologyId": "earlier",
        "usable": true,
        "claimOptions": [
          {"id": "claim-visible", "label": "bounded claim directly testable from the image"}
        ],
        "supportedClaimIds": ["claim-visible"],
        "requiredClaimIds": ["claim-visible"]
      }
    }
  ]
}
```

A case with no meaningful chronology classification omits both `chronologyOptions` and
`chronologyId`.

## Live sequence

Run only on the credentialed workstation. First discover the key-bound model catalog without
pretending discovery is qualification:

```powershell
node build/tools/qualify_review_gateways.mjs --live --gateway bluesminds
node build/tools/qualify_review_gateways.mjs --live --gateway agentrouter
node build/tools/qualify_review_gateways.mjs --live --gateway orcarouter
```

Choose an exact model ID returned by that gateway. Then run transport/vision probes plus the real
adjudicated benchmark. Supply at least two representative project images so single- and multi-image
checks are real:

```powershell
node build/tools/qualify_review_gateways.mjs --live --gateway bluesminds --model <exact-model-id> --image <image-one> --image <image-two> --benchmark-manifest <manifest.json>
```

Repeat separately for AgentRouter and OrcaRouter only when useful. Do not fan out the same benchmark
across every paid route merely because keys exist; qualification itself spends credits.

## Pass boundary

The route stays `UNQUALIFIED` unless all required checks pass in the same current model/contract
lineage: credential present, model catalog discovered, strict text JSON, single-image, multi-image,
strict production-like review schema, configured benchmark thresholds, and stable actual served
model identity.

Current thresholds are read from policy rather than duplicated here. The policy presently requires
at least 20 cases and enforces weighted accuracy, panel coverage, subject accuracy, chronology
accuracy, and a maximum unsupported-claim/hallucination rate. If policy or the production review
contract or the qualification harness changes, older benchmark evidence is stale and cannot promote
the route.

If a provider returns 401/403, 402, 429, 5xx or transport errors, preserve the typed route state
(`AUTH_FAILED`, `CREDIT_EXHAUSTED`, `COOLDOWN`, `PROVIDER_UNAVAILABLE`/transport degradation) instead
of converting it into semantic failure. OrcaRouter must not be treated as funded until live billing
or balance evidence establishes that separately.

## Production wiring boundary

This release intentionally separates qualification from production routing. Passing a benchmark
proves that a specific key-bound gateway/model can satisfy the benchmark contract; it does not by
itself make S15/S27 consume that adapter. A later wiring change must be explicit, protected,
regression-tested, cost/routing-aware and provenance-preserving. Until then, keep the readiness
registry truthful and leave the three gateway routes `UNQUALIFIED` for production.
