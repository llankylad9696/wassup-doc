# Codex main integration

The authoritative integration and production-resume procedure is now:

- [`HANDOVER_README.md`](HANDOVER_README.md)

Use branch `codex/s15-s30-production-readiness` as one coherent release. Do not use the superseded
`openai/full-project-hardening-20260819` branch name, the superseded PR number, or any hardcoded SHA
from an earlier handoff.

The exact merge candidate is always the current release-branch head whose own GitHub Actions workflow
`Full project hardening` is green. The handover document covers:

- hosted and workstation verification;
- coherent merge and rollback;
- protected-baseline re-pin under delegated build authority;
- preservation of the live EP002 runtime;
- atomic hydration of the already-paid S15 verdict;
- provider-free restored planning/solving;
- canonical S15 completion and S16-S30 execution;
- anti-loop, authority and provider rules;
- the distinction between repository integration readiness and real S30 production proof.

Do not infer the live episode from checked-in fixture state. The checked-in cursor is synthetic; the
production workstation's preserved job store, runtime evidence, review ledger, media and stage journal
remain authoritative.
