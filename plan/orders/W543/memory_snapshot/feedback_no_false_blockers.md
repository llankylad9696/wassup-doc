---
name: feedback-no-false-blockers
description: "HARD RULE (2026-10-01) - no check may fail correct output; gates/tests derive expectations from the blueprint's single resolver, never duplicated literals or over-wide hashes (W199)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-10-01T09:15:52.071Z
---

User 2026-10-01: "we also need a way to permenantly stop these false positives where the system thinks something is wrong but it is actually correct like the expected 0.5 etc system wide ... the system should just be following a strict blueprint."

**Why:** false blockers (test expecting 0.2 when the resolver correctly gave 0.5, whole-file lock hashes, S15 verifier/producer mismatches, 30% vs 35-50% band, S08 arg parser) each cost hours of wall clock.

**How to apply:** when a check blocks, first ask "where does its expectation come from?" If it is a duplicated literal, threshold, arg list or an over-wide hash, fix the check to read the producer's resolver/contract and never loosen the quality floor. When writing or reviewing tests, take expected values from the resolver/provenance, not literals. W199 adds the rule registry entry, static test, producer-to-consumer boundary tests and supervisor `false-blocker-suspect` triage. Related: [[feedback-fix-the-class]], [[feedback-rules-must-be-enforced]], [[feedback-reuse-identity]].
