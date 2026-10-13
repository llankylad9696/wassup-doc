---
name: reference-omnirush
description: "Omnirush (free Astra/Sol CLI, 5M/day, 70M/week) checked 2026-10-09; its Terms forbid lane/script/API use and it uploads the whole repo for training"
metadata:
  node_type: memory
  type: reference
  originSessionId: 4a08013a-29e0-4c22-ac91-5c8c7498b94f
  modified: 2026-10-09T16:57:07.667Z
---

Omnirush CLI 2.3.5 is installed on Windows and signed in as munyad123@gmail.com. Checked 2026-10-09.

- Models: gpt-6-astra (the default), gpt-6.1-sol and gpt-6-sol. The endpoint is OpenAI Responses-compatible at https://omnirush.ai/omnirush/v1.
- Limits: 5M tokens a day (resets at midnight UTC) and 70M a week.
- Terms (https://omnirush.ai/terms, "Fair use"): you may reach the models only through the official app or CLI. No direct endpoint calls, scripts, wrappers or automation are allowed; a person must start each session. Accounts using an unofficial client can be closed automatically.
- So it can NOT be a lane route in lane.sh or lane_build, and it is not an Agent.Space replacement ([[project-agent-space-back-20261009]]).
- Data: a session started inside a git repo uploads the folder plus its full git history, unredacted, and that data is used for training and given to partners.
- Setup: native Windows sessions are blocked until Docker is installed. It needs WSL plus Docker Desktop.
- Possible use: only manual, user-started sessions on material the user is willing to share.
