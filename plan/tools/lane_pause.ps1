param([Parameter(Mandatory)][string]$Lane, [ValidateSet("suspend","resume","show")][string]$Mode = "show")
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File plan/tools/lane_pause.ps1 -Lane W786 -Mode suspend|resume|show
# Suspend counts stack: resume as many times as you suspended (resume x3 is safe). Write plan/orders/<id>/PAUSED.md while paused
# (the pulse mutes stall/overrun for 6 h) and delete it on resume. User 2026-10-27: pause, never stop, lanes that compete.
# Suspend/resume a lane's whole process tree (lane bash wrapper + Codex + its test children) without killing it.
Add-Type -Namespace W -Name Nt -MemberDefinition @'
[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h);
[DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr h);
[DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(int access, bool inherit, int pid);
[DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
'@
$all = Get-CimInstance Win32_Process
$roots = $all | Where-Object { $_.Name -eq 'bash.exe' -and $_.CommandLine -match "lane\.\w+\.sh plan/orders/$Lane/$Lane\.md" }
# Codex runs detached from the lane wrapper: its sh.exe root carries `-C .../.worktrees/<lane>`.
$roots = @($roots) + @($all | Where-Object { $_.Name -eq 'sh.exe' -and $_.CommandLine -match "\.worktrees/$Lane(\W|$)" })
$seen = @{}
function Walk($p) { if ($seen.ContainsKey($p.ProcessId)) { return }; $seen[$p.ProcessId] = $p; $all | Where-Object { $_.ParentProcessId -eq $p.ProcessId } | ForEach-Object { Walk $_ } }
$roots | ForEach-Object { Walk $_ }
# Children whose parent already exited but run inside the lane worktree.
$all | Where-Object { $_.CommandLine -match "\.worktrees[\\/]$Lane[\\/]" -and $_.Name -ne 'conhost.exe' } | ForEach-Object { Walk $_ }
foreach ($p in $seen.Values) {
  if ($Mode -ne "show") {
    $h = [W.Nt]::OpenProcess(0x0800, $false, [int]$p.ProcessId)   # PROCESS_SUSPEND_RESUME
    if ($h -ne [IntPtr]::Zero) { if ($Mode -eq "suspend") { [void][W.Nt]::NtSuspendProcess($h) } else { [void][W.Nt]::NtResumeProcess($h) }; [void][W.Nt]::CloseHandle($h) }
  }
  '{0} {1} {2}' -f $Mode, $p.ProcessId, $p.Name
}
"$Lane $Mode : $($seen.Count) processes"
