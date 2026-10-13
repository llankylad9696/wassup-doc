---
name: never-recycle-links
description: "2026-09-23 20:14-20:34 unexplained selective wipe (Steam, pinokio, most of AppData\\Local, home dot-dirs, Codex/Claude history); cause unproven; never run cleanup outside the repo, scan for links before any delete"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-25T08:13:25.556Z
---

2026-09-23 between ~20:14 and 20:34 a selective sweep deleted: Program Files (x86)\Steam (other x86 folders untouched), C:\pinokio, most of AppData\Local (1Browser, CapCut, Local\Programs\Python310/311, OpenAI\Codex, WinGet packages, pnpm, rtk, PC Health Check, browser Bookmarks, 68 Store-app data folders), home dot-dirs (.claude contents, .codex contents incl. session history, .ssh/.vscode if present). No snapshot/restore point predates it (only 20:38:55); Recycle Bin empty; Codex/Claude transcripts from before 20:24 were wiped, so the actor is unproven. Earlier I had moved ~280 stale worktree folders into the Recycle Bin — I first blamed that, but the selective pattern fits a "free disk space" sweep better. Repo code has no deletes outside the repo (checked); Codex lanes run workspace-write sandboxed.

Recovery done: 69 Store apps re-registered (winget restored), 22 skills reinstalled from ~/skills-lock.json, CLAUDE.md/RTK.md/memory rebuilt, apps reinstalled via winget (see scratchpad reinstall.log).

**Why:** a cleanup outside the repo destroyed irreplaceable local data (1Browser profile etc.).
**How to apply:** never delete/recycle/"clean" anything outside the repo without the user's explicit per-action OK; before deleting any tree, scan for reparse points (`Get-ChildItem -Recurse -Force -Attributes ReparsePoint`) and unlink them non-recursively; prefer `git worktree remove`; never tell the user to empty the Recycle Bin. See [[opus-fast-track-build1]].

2026-09-25 lesson: recycling assets/history/_review (11.8 GB, EP002 review-media cache, user-approved delete) via VB FileSystem.DeleteDirectory(SendToRecycleBin, OnlyErrorDialogs) silently PERMANENTLY deleted it (not in $Recycle.Bin; bin reported cap 26 GB). Large trees can bypass the bin. **How to apply:** before recycling anything big, recycle one small item first, then check $Recycle.Bin after EACH item; for multi-GB trees, recycle subfolders in chunks (<~2 GB each) or ask the user; report any permanent loss plainly.
