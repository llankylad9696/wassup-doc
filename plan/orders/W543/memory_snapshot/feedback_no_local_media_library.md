---
name: feedback-no-local-media-library
description: "HARD RULE — never keep large media or a media library on the device; fetch per episode, delete when the episode is done; only small files (SFX etc.) may persist"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-27T17:01:29.831Z
---

Large media must never persist on the device. Fetch it when an episode needs it and delete it as soon as that episode is done. Only small assets such as SFX may stay in a library.

User (verbatim, 2026-09-27): "I never want to keep media or a library of large media on my device we should fetch when it is needed and delete as soon as the episode is done to preserve space always as a hard rule only things that are allowed to stay in a library are small files like sfx etc".

**Why:** The user wants to preserve disk space. This restates the zero-local-media decision of 2026-09-23. When the rule was restated, `build/tools/media_library.mjs` still copied every applied media file into a permanent `build/media_library/media` folder.

**How to apply:**
- Persist only metadata, hashes, rights evidence and re-fetch recipes. Never persist media bytes.
- Episode media (candidates, previews, selections, renders other than the delivered final video) is transient and deleted at episode close (S30).
- A small-asset allow-list (SFX and similar, under a size cap) may persist.
- Engine enforcement is lane W124 (disk_budget classes, media_library writer, S30 purge, guard test).
- The pool-first design (W103) must follow this rule: a metadata-only channel library.

Related: [[project-provider-routing-storage]], [[feedback-parallel-and-clean]].
