# Operational plan

Normal production uses the persistent supervisor. It claims eligible jobs, allocates an episode, prepares inputs, establishes the configured mode, runs preflight, and advances the recorded lifecycle through delivery close.

~~~powershell
npm.cmd run autopilot -- --watch
~~~

Diagnostic and maintenance routes are not the normal per-episode workflow. The supervisor and production/EXECUTION_MAP.json own stage order, recovery, assembly, QA, and non-destructive delivery close.