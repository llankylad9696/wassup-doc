Kind: diagnosis
Worker: gpt-6-astra
Title: Fix the treatment renderers that failed qualification (essential: map-route, object-3d) — exact Luna schematic

Write only plan/orders/W270/SCHEMATICS/W366.astra.md (lane_build format: "Files:" block one path per line ending at a
blank line; "Acceptance:" only `node --test <file>` lines) and your report.
Evidence: the full GPU qualification run on main 2026-10-04 (run dir .tmp/w364-qualification-1f74a54419304941bf7fd8074337719b, summary
wassupdoc-treatment-fixture-render/summary.json, contact sheets alongside). Failures:
- ESSENTIAL map-route, S27 review FAIL: "the 'City Bowl' label in the 90% frame" fails check 8 (label binding/position).
- ESSENTIAL object-3d, S27 FAIL: in 'object-3d / scale' at 90% the scale indicator (vertical orange bars and labels)
  is clipped by the bottom edge of the frame.
- callout (highlight, underline, circle, arrow, dim-surround): pixel check overlayAligned=false; S27: underline and
  arrow are not attached to the subject.
- diagram timeline: motionPresent=false. map-choropleth: mapExtractNoSeam=false, choroplethFill=false; S27 check 3
  fails (no clear choropleth fill).
Read the renderers (build/treatments/*, build/gen.mjs, build/tools/render_treatment_fixture.mjs and the related
treatment modules) and the contact sheets. Write EXACT code fixes (file, function, change) so each check passes for
real; never relax a pixel or review check, never edit summaries or verdicts. Acceptance: offline unit tests per fix
(geometry or binding assertions), no renders in lane acceptance. Every HyperFrames render keeps --gpu.
Also note: .tmp/w364_qualify.ps1 died when the catalog suite wrote to stderr under $ErrorActionPreference='Stop'
(PowerShell 5.1 NativeCommandError). Give the corrected operator command sequence (e.g. run the node steps from bash),
so the director reruns qualification once after the fix.
End with `W366-SCHEMATIC-COMPLETE: yes`.
