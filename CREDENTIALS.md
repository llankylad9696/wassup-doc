# Credential location and provider status

All runtime credentials for this movable project live in exactly one place: `Wassup Doc\.env`. Moving the folder therefore moves its credential store with it; do not replace this with a parent-project or machine-global `.env` dependency.

Claude and Codex both load that same file. Project-local values are authoritative and are not silently replaced by same-named machine-global environment variables. It is intentionally plain enough for either local agent to use, but it is excluded from Git and must never be copied into Markdown, manifests, prompts, logs, screenshots, or commits.

Use:

- `npm run credentials:status` to see names and READY/MISSING/INVALID status without values.
- `npm run credentials` for the complete hidden-input setup.
- `npm run credentials:wikimedia` to replace the Wikimedia OAuth credentials.
- `npm run credentials:archives` when DPLA, NARA, or Trove credentials arrive.

The Wikimedia client secret and access/refresh tokens remain secrets even though the client application key itself is only an identifier. A descriptive `DOCUMENTARY_USER_AGENT` with contact information remains mandatory in addition to OAuth.

The status and production preflight decode the access-token JWT locally and fail if its audience does not match `WIKIMEDIA_CLIENT_ID`, if it is not active yet, or if it is expired. A non-empty stale token is not treated as ready.

The api.data.gov key is used for Smithsonian Open Access. It is not a NARA Catalog key. NARA and Trove already have dormant adapters and probes, but remain disabled until their separately issued keys are entered and an authenticated live fixture passes. Preflight prints both pending reminders without treating either as a completed search or current audit failure.

Unsplash public photo search uses `UNSPLASH_ACCESS_KEY` as `Authorization: Client-ID`. `UNSPLASH_APPLICATION_ID` and `UNSPLASH_SECRET_KEY` are retained for application administration/OAuth capability but are never sent during public search. Search results join the Pexels and Pixabay still-image candidate pool; no provider gets an automatic preference and no first API result can be selected without comparative contextual review. Applying a reviewed Unsplash image must also call that photo's `links.download_location` and retain photographer plus Unsplash attribution.
