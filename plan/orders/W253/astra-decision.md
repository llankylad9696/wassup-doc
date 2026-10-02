**Decision: apply partially.**

Apply the routing allowlist in `build/config/provider_capabilities.json` only as follows:

- **Retain every current candidate-yielding provider/pass/role/content-class route** listed in `w249_ctx.md`.
- **Retain the full provisional-winner envelope:** NARA passes **1–5** and Pexels, Pixabay, and Unsplash pass **5**. Archived selections are `INCOMPLETE` with zero final assignments, so they cannot justify narrower winner routing.
- **Remove all routes for Commons Agency, DPLA, NASA Images, and Poly Haven** only after validating that the remaining sources preserve each required media type and S12 coverage path. These providers produced no pool candidates and no archived provisional picks; together they represent 3,353 jobs.

Do **not** apply a more aggressive cut or alter quality, rights, or coverage rules. Although the matrix shows candidate routes, none is marked `usable` (338 machine-recognized and 68 review-required), so there is no evidence to discard any candidate-producing route under the stated constraint.

Also do not expect the projected **696 requests / 36–40 minutes** from config alone. `w249_ctx.md` states that request identity currently includes entity/pass/role/query hash; cross-entity dedupe requires engine request-key and candidate-fan-out changes. Config-only routing should reduce scheduled jobs, but not safely realize the dedupe estimate. Keep the one-hour cap and verify coverage, rights, and route preservation in the next run.
