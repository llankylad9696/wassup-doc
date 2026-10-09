# W452 delete all S-era code (director, 2026-10-09) - DISPATCH ONLY AFTER EP001 SHIPS

User 2026-10-09 asked why S stages appear in the P architecture. Remaining S-only paths (S01-S30 map routes, S08/S04
dead clocks and preconditions, legacy migration planning once every channel job is on p00-p13-v1, S-era preflight)
are deleted wholesale (memory "replace, don't edit"). Keep only the explicit retained-artifact adapters P00-P02 use.
Add a guard test that fails on any remaining S-stage reference outside those adapters. Architect first (inventory with
file:line from W451D's S-era inventory), then Luna lanes.
