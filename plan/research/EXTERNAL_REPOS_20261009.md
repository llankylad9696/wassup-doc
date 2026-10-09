# External repo review (2026-10-09)

Repos: OpenMontage, video-use, public-apis, video-shotcraft, awesome-opus5-5-videos, anything2explainer,
vox-director, onetake, lemo-opuscar. Three read-only research agents; README/docs/key files, scripts not all read.

## Licences (governs what we may copy)
| Repo | Licence | Use |
|---|---|---|
| video-use, vox-director, lemo-opuscar, awesome list | MIT | code/prompts reusable |
| video-shotcraft | Apache-2.0 | reusable with attribution (check bundled SFX licences) |
| OpenMontage | AGPLv3 | ideas only - write our own |
| onetake, anything2explainer | PolyForm Noncommercial | ideas only (monetised channel = commercial) |

None of them does unattended footage discovery + rights + documentary structure; that part of our system is unique.

## Already ours (confirmed parity)
Word-snapped shot splitting by measured competitor pacing (W442) ~ vox-director/onetake pacing; reference-film
measurement ~ onetake; deterministic HTML render ~ HyperFrames; stage checkpoints/resume ~ OpenMontage.

## Ranked adoption list

### A. Helps finish EP001 now (cheap, deterministic, testable)
1. **P12 render oracle** (onetake verify_promo, anything2explainer frame_metrics, video-use, lemo TECHNIQUE):
   blackdetect / empty frames, longest static stretch, safe-zone intrusion, ffprobe duration vs plan, ebur128
   loudness + true peak, near-silence, uniform-shot-length check, text/credit hold time
   (letters/15 + 1.5 s; source notes >= 2.5 s). Also a check that the excerpt video is actually visible (W444).
2. **Audio mix targets in P09/P10**: two-pass loudnorm to -14 LUFS (YouTube), true-peak limit ~-1 dBTP, voice
   ~10 dB over music (RMS), duck under narration, 20-120 Hz ~3 dB down, 30 ms fades at every cut.
3. **Round-trip narration QA in P02**: transcribe the AI33 audio back (we already align words) and diff against
   the script; regenerate mismatched lines (catches mispronounced engineering terms and numbers).
4. **Storyboard variety rules in P07/P10 (code-checked)**: no adjacent shots with same subject + scale; one hero
   element per shot; a given treatment is the "star" at most once per chapter; >= 3 distinct camera moves per
   chapter; hold >= 1 s after key info lands; every allocation carries a stated reason; cap transition types.
5. **Draft-first rendering**: per-shot stills (entry/peak/settle) and a 30 s pilot slice at 720p before full
   GPU chapter renders - catches problems before paying the full render cost.
6. **Font-loaded assertion** in P11 (silent font fallback in HTML renders).

### B. Operator UI (user request: OpenMontage "Backlot")
7. **Read-only live production board** modelled on Backlot (write our own; AGPL): a small local server watches
   the run's receipts/artifacts and pushes updates over SSE. Screens: episode library; stage rail P00-P13 lighting
   up; script as screenplay; shot filmstrip (chosen asset + treatment per shot, rejected candidates on hover);
   provider decisions, spend and wall-clock per stage; renders player; replay-a-finished-run scrubber. Zero pipeline
   coupling - derived only from files we already write, so it can never drift. Approvals stay where they are
   (later: approve/deny buttons writing the same records the CLI writes).

### C. Sources (public-apis), each needs a licence/terms check + live probe (W435 procedure)
8. Pexels (stock video; apiKey) - also blocked earlier by Cloudflare on docs, re-check; USGS Water Services +
   Open Topo Data (Lake Mead levels, terrain/bathymetry for 3D); Art Institute of Chicago, Met Museum, Rijksmuseum
   (period imagery); OpenAlex / Unpaywall / Crossref (P01 claim research); Iconify (callout icons);
   QuickChart (chart fallback); World Bank / Data USA / BLS / Census (chart data); Nominatim already registered.

### D. Longer term
9. Treatment recipe cards (shotcraft): purpose, energy, duration, parameters, pitfalls per treatment - reduces
   qualification friction. Seed from shotcraft Apache-2.0 demos.
10. Semantic pre-ranking of candidates (CLIP-style embedding, score floor, diversification) before model review.
11. Independent clean-context critic on the finished render, findings cited by frame, per-rule pass/fail report.
12. Beat/cue map: lock big cuts to the Suno bed's bar grid (<= 3 frames), <= 3 "slams" per film.
13. Provider job stall detection + resubmit (AI33/Suno), per-sentence TTS cache.
14. Style bake-off for thumbnails/maps (same beat in 3-4 looks, pick by eye).
15. "Sentence relation -> layout" table (comparison, process, threshold, scale, callback) for P07.
