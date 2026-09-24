# Titanic Works competitor visual/edit study — W49

## Status and evidence boundary

**Frame-level study is blocked; no measured EDIT_DNA values are available.** The sample was selected from the ten highest-viewed, non-duplicate winners in `competitors.md`, excluding the marked low-performing Venice video and the Dubai Unfiltered Burj clone. Anonymous acquisition used the repo-pinned yt-dlp executable and a gitignored temporary cache. Downloads for `UtGDFEXoyUM` and the different video `h3OG5VgcxY0` both returned HTTP 403. No cookies, login, paid services, alternate player clients, retries, or challenge bypass were used. The cache was checked and removed; no video, audio, frame, or contact sheet remains.

Therefore cuts/min, shot-length distributions, first-30-second visual rhythm, visual-class percentages, text/caption/lower-third frequency, transition mix, color grade, music/SFX rates are **not measured**. `edit_dna.json` preserves the study tool's and adaptive consumer's shape, but carries an empty studied-video set, zero confidence, and null measured values; it must not be wired into the adaptive contract as usable data. `plan/tools/viscomp/measure.py` is the standalone local wrapper for a future authorized run. It uses ffmpeg scene threshold 0.30, the four study sections, OpenCV sampling at 2s/10s, and streamed mixed-audio RMS; it does not call `study_competitor.mjs`.

## Sample selected

These ten were selected from the best reported outliers across six faceless competitors; view counts below are the 2026-09-24 values in `competitors.md`.

| Video ID | Channel | Reported views |
|---|---|---:|
| `UtGDFEXoyUM` | CONSTRUCT X | 1,466,774 |
| `h3OG5VgcxY0` | Make Tech Future | 1,209,774 |
| `5jDETzXYhpk` | City Files | 923,832 |
| `gMpJRr5vaSk` | CONSTRUCT X | 787,948 |
| `hAWq04YmHiQ` | Make Tech Future | 483,405 |
| `ZgLG6Sx8-kw` | Mega Engineering | 351,987 |
| `GcSVAyAbjPA` | Kiln Studio | 170,406 |
| `CoX8r-98kfU` | CONSTRUCT X | 146,277 |
| `PU4z-1l_Bu0` | Dennis Farley | 143,447 |
| `hfRtmYqdLjM` | Dennis Farley | 123,683 |

## What existing research says visually (not remeasured here)

The four profiles marked “watched” in `competitors.md` report strong visual variety but uneven factual fit:

- **CONSTRUCT X:** roughly half AI video, with real/drone/stock/archive footage, maps/cross-sections and a few documents. The prior note reports 3.5–4.5 second shots, tightening to 1.5–2.5 seconds at climaxes. It also records visible AI artifacts in hands and changing gabion shapes.
- **Make Tech Future:** no AI imagery in the watched example; archival photographs, stock, animated charts/timelines, cited “document review” overlays and occasional satellite maps. A red/cream/charcoal palette and typewriter SFX were noted. The same review called out stock that did not match the spoken subject, including tire-wall and forest imagery.
- **City Files:** stock and AI stills dominate the watched example, with count-up numerals, news-headline cards, sparse maps/archive, a lead-magnet mid-roll and a disclaimer ending. The prior note flags AI “documents” as a credibility weakness.
- **Dennis Farley:** prior notes estimate mostly AI reconstructions, with modern stock, little archive/diagram coverage, split screens about every 40–60 seconds and no chapter cards. One modern U.S. flag/dam clip reportedly appeared under a 1975 China story.

These observations suggest a winning visual vocabulary of fast-moving B-roll, scale, maps/diagrams, number cards and contrast. They do **not** establish exact hook cadence, subtitle frequency, lower thirds, transition rates, soundtrack behavior or style for every selected video. The 403 prevented the requested frame-level confirmation.

## Beat them — Titanic Works treatments

The treatment IDs below exist in `build/tools/lib/treatment_planner.mjs`; use the adaptive contract's section budgets and spacing rules rather than copying a competitor's look.

1. **Make every specific claim visibly specific.** Use rights-cleared `video` or `still-motion` from the named place/time, plus `evidence-card` and `tracked-annotation` for source/date and the relevant detail. Generic stock can establish atmosphere, but cannot stand in for Hoover, a historic worker, a reservoir level or an engineering failure.
2. **Keep real history real.** Use archival `video`/stills for actual events. Use `diagram` or `object-3d` only to explain a mechanism, with an “illustrative” label when appropriate. Never use a generated real-event scene or fabricated source document as evidence; generated imagery remains conditional on the existing S17 policy.
3. **Orient before explaining.** Use `map-locator` for place, `map-route` for water/transport flow, and `map-choropleth` only for sourced regional comparison. Then move into `diagram`, `object-3d` or `comparison` for the mechanism; avoid repeating the same map treatment as a substitute for new information.
4. **Let numbers answer a question.** Use source-bound `chart`, `stat-callout` and `comparison` treatments with units, dates and definitions. Follow dense data with a real asset or a simple explanatory diagram so the viewer gets a visual reset.
5. **Turn the re-hook plan into visible events.** Rotate treatment families under `adaptiveContract` caps/spacing and schedule a causal reveal, comparison, route change or chart update every 45–75 seconds. Do not rely on repeated “what happens next?” copy or a whoosh on every cut.
6. **Make on-screen proof readable and honest.** Put agency/archive, item/date and source context in an `evidence-card`; keep captions and labels inside the existing storyboard text/read-time contract. Do not imitate a source's brand, typeface, card layout or recurring graphic device.
7. **Give sound a job.** Let S19 music support tension/release and S20 SFX mark a meaningful change (gate, flow, reveal); measure the envelope before setting rates. A typewriter click or industrial pulse can be considered as a function, not copied as a competitor signature.

## Video 1 — Hoover Dam plan versus the competitor editorial baseline

The script direction is competitive and more evidence-led than the weakest examples. `summary.json` gives a 12-transcript baseline of 142.65 WPM, 19.97 minutes, eight major sections, and first mechanism/cause payoff at 204 seconds median (p25 142, p75 265). The `final_v4.md` prose is about 2,781 words by a local token count, or about 19:53 at its 139.9 WPM calibration; its 44 spoken paragraphs each have a visual-intent line. The brief's 20:15 target, 135–150 WPM range and eight-part structure fit those editorial benchmarks.

The opening is about 67 words/29 seconds at 139.9 WPM. It leads with a functioning concrete dam beside a receding lake, then asks how the machine depends on a changeable river. The first conceptual answer—send water around the worksite—lands around 0:58; the more explicit tunnel mechanism appears around 2:17. That is earlier than the competitor payoff median and close to the fast end of the transcript sample, while retaining the planned source checks.

The plan already calls for 44 visual moments: keyword mentions overlap, but include roughly 12 map intents, 7 archival/photo/worker intents, 8 diagram/cross-section intents, 10 chart/ruler/timeline intents and 10 source-card/document intents. That is strong variety on paper. It remains an intent list, not a timed shot plan, so it does not yet prove that the render will deliver the variety or cadence.

**Retention gap to fix in the storyboard:** the brief asks for a 45–75 second re-hook rhythm. In `final_v4.md`, the first spoken questions land around 0:29 and 0:58, then the next around 4:57; later gaps also exceed 75 seconds. Paragraph-level visual intents can carry the audience through that span, but their screen timing is unspecified. Keep the wording; assign a visible causal event every 45–75 seconds.

**Suggested first 30 seconds:** 0–5s present-day Hoover hero (`video`); 5–11s dated NASA shoreline comparison (`comparison` + `evidence-card`); 11–17s hold the stable dam while animating the changing waterline (`diagram`/`tracked-annotation`); 17–23s reveal the basin location (`map-locator`); 23–30s return to the opening contradiction and open the diversion question. The reference download failure means competitor hook rhythms cannot be numerically compared yet.

## Next permitted action

The director must provide permitted local reference copies or authorize a new compliant retrieval route. Do not retry the failed URLs, change yt-dlp client/auth behavior, or treat this null EDIT_DNA as a measurement. When frame access is available, run `measure.py` on the same sample, review the generated contact sheets locally, add manual visual classifications, and then replace only the null measurement fields with evidence-bound values.
