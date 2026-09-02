# Persistent autopilot startup

The canonical production supervisor is `npm.cmd run autopilot -- --watch`. Its durable leases and work orders make a restarted process safe to reconcile, but they do not themselves cause a process to start after an operating-system reboot. Startup registration is a separate host concern.

## Windows workstation

The repository owns a user-scoped Windows Task Scheduler registration tool. It does **not** install itself automatically.

From the canonical `Build-1` checkout, inspect the intended task first:

```powershell
npm.cmd run autopilot:startup:status
```

Install only when explicitly authorized:

```powershell
npm.cmd run autopilot:startup:install
```

Remove the repo-owned task safely with:

```powershell
npm.cmd run autopilot:startup:uninstall
```

`--workspace <absolute-path>` may be passed after `--` when the canonical checkout is not the current directory. Installation is refused unless that target is the Git top-level on branch `Build-1`, contains the canonical Wassup Doc autopilot contract, resolves to a local non-reparse Windows path, and has explicit `node.exe`, sibling `npm.cmd`, and Windows PowerShell executables. A worker branch, UNC/network path, symlink/junction alias, foreign checkout, or PATH-only npm resolution fails closed.

The task name is derived from a SHA-256 identity of the canonical workspace path. Registration uses the current Windows user's SID, an `AtLogOn` trigger, `Limited` run level, `Interactive` logon token, `IgnoreNew` multiple-instance policy, and an unbounded task execution limit appropriate for the persistent watcher. The scheduled action is a hidden, non-interactive PowerShell process that invokes the repo-owned launcher with the exact workspace, Node, and npm paths. The launcher revalidates the workspace identity and package autopilot command before executing `npm.cmd run autopilot -- --watch`.

Re-running install against an exact healthy task is a no-op. The installer never force-overwrites a same-name foreign or drifted task. Uninstall is idempotent for an absent task and refuses deletion unless the task still carries this workspace's ownership marker and current-user principal. `status` reports scheduler state/last result without changing registration.

The trigger is **after that Windows user logs on**, not a pre-logon machine service. No administrator credential or stored password is part of this contract. Boot-generation supervisor lease fencing remains authoritative once the watcher starts: this startup mechanism only creates the missing process-launch edge after reboot/logon.

## Linux and Codespaces boundary

This repository does not currently own a Linux systemd user unit, login service, container init service, or GitHub Codespaces boot daemon. Therefore `autopilot --watch` on Linux/Codespaces is persistent only for the lifetime of the process/container/session that launched it. Durable state can be reclaimed after a new process starts, but the repository does not truthfully guarantee automatic restart after a host/container stop.

If Linux/Codespaces boot persistence is adopted later, it must be a separately reviewed user/container-scoped service definition that pins the checkout and runtime paths and preserves the same lease-fencing contract. Until then, external platform orchestration must start the canonical watcher explicitly; do not describe lease recovery alone as reboot autonomy.
