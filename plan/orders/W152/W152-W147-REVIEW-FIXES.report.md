All four findings are fixed in `.worktrees/W147`; no commit was created.

- **yt-dlp and presenter-face errors:** now typed as provider/content failures, with signed URL secrets redacted. S14 regressions cover HTTP 403 and face rejection.
- **ffprobe failures:** ENOENT and crashes propagate as `tool-crash`; invalid media remains a candidate skip. Regressions cover ENOENT, SIGSEGV, and invalid media.
- **429 retries:** HTTP status and `Retry-After` survive error wrapping. Regression confirms three attempts and two-second/three-second backoffs.
- **Recovery annotations:** now match unique candidate identities and discard ambiguous matches. Reordered recovery tests confirm evidence stays with its candidate and the sealed batch hash is preserved.

Syntax checks, `test:affected -- --base HEAD` (six tests), architecture, rule registry, execution blueprint, and undefined identifier scan passed. Legacy batch hash and candidate identity code are unchanged.