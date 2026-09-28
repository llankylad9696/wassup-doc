Implemented W105: pool-first S13 builds a metadata-only index, typed overflow, descriptive tags with `mayAccept=false`, and a bounded shortlist. S14 validates current hashes and requests only changed or missing artifacts. The frozen selector still blocks pool-first execution.

Files: [pool index helper](C:\Users\munya\Desktop\TQP hyper\Wassup Doc\.worktrees\W105\build\tools\lib\pool_index.mjs), [index schema](C:\Users\munya\Desktop\TQP hyper\Wassup Doc\.worktrees\W105\build\contracts\pool_index.schema.json), [overflow schema](C:\Users\munya\Desktop\TQP hyper\Wassup Doc\.worktrees\W105\build\contracts\pool_overflow.schema.json), S13/S14 stages, authoring tools, and test/config registrations.

The fixture pins legacy S13/S14 identities, journal binding, fingerprint, and artifact bytes; before/after assertions pass. S13/S14 JSON SHA-256: `9ba8d020…d3f951` / `fb2113ca…e69cd7`.

W105: **5/5**; affected tests: **19/19**; architecture, rule registry, blueprint, and syntax checks: **PASS**. No commit. The pre-existing control-packet modification was left untouched.