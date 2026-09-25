# Video One SOT rights decisions

Reviewed 2026-09-25 for work order W57-V1SOT. Decision rule: use only when primary-source evidence supports a public-domain or federal-work basis for the exact audio master and selected excerpt. A repository label or a federal event page does not, by itself, establish rights in a different recording or third-party material.

## SOT-NARA-11722-01 — Boulder Dam, 1937

**Decision: DROP. Used duration: zero seconds.** The planned excerpt is not cleared. No attribution line is approved for use.

The [NARA transcript for ARC 11722](https://www.archives.gov/files/social-media/transcripts/transcript-boulder-dam-11722.pdf) identifies the item as “Boulder Dam – 1937” and identifies NARA as the transcript publisher. It establishes the title and words, but not the film producer or the soundtrack rights.

The requested [NARA catalog record](https://catalog.archives.gov/id/11722) could not be retrieved in this environment: the catalog page was inaccessible to the web reader and the direct API request failed during TLS setup before returning a response. Its producer/credit, Access Restriction Status, Use Restriction Status, and any restriction notes therefore remain **unverified**. No values are inferred here.

The related [Internet Archive item, “Boulder Dam (Part I)”](https://archive.org/details/BoulderD1931) lists “Usage Public Domain,” but identifies its publication date as 1931 and credits “U.S. Bureau of Reclamation in collaboration with Six Companies, Inc. and The Babcock & Wilcox Company.” That is not evidence that this different item is the exact 1937 ARC 11722 soundtrack. Its public-domain label is not transferred to the 1937 master.

The U.S. Code says, “Copyright protection under this title is not available for any work of the United States Government” ([17 U.S.C. § 105](https://uscode.house.gov/view.xhtml?edition=prelim&f=treesort&jumpTo=true&num=0&req=%28title%3A17+section%3A105+edition%3Aprelim%29+OR+%28granuleid%3AUSC-prelim-title17-section105)). That rule supports use only after the exact film/audio is shown to be a U.S. Government work; the item-level NARA fields and exact-master evidence were unavailable. The planned YouTube source is under the earlier recorded 429 stop, so it was not requested again.

**Planned caption attribution:** none; clip dropped. The example “Archival film: ‘Boulder Dam’ (1937), U.S. National Archives, ARC 11722” is not used because clearance is incomplete.

## SOT-USBR-WEBINAR-20260821-01 — Reclamation/DOI webinar

**Decision: DROP. Used duration: zero seconds.** The planned excerpt is not cleared. No attribution line is approved for use.

The [official Reclamation event page](https://www.usbr.gov/ColoradoRiverBasin/post2026/) says Reclamation “held an informational public webinar” on Friday, August 21, 2026, and that “The webinar was recorded and is available for playback.” It links to a YouTube recording, but does not identify the recording producer, state the recording’s reuse rights, or identify third-party contributions in the selected window.

The candidate window (00:03:28.490–00:03:33.060) and caption text came from earlier research, not an audio review in this work order. The prior YouTube captions request received HTTP 429; no subsequent YouTube request was made. No official Reclamation download of the recording or transcript for this window was available in the supplied inputs. The audio, speaker identity in the recording, background music/noise, and third-party content in this exact window therefore remain unverified. The federal-work rule in 17 U.S.C. § 105 cannot be applied to this recording without evidence that this exact recording/excerpt is a federal work and contains no separately protected contribution.

**Planned caption attribution:** none; clip dropped.

## Result

Neither candidate is included in v6. Both candidate durations remain unverified caption-window estimates from the prior availability research (10.50 seconds for NARA; 4.57 seconds for Reclamation). No media was fetched, no voice isolation was run, and no SOT or lead-in was generated. The v6 narration therefore retains the existing v5 audio and spoken text unchanged. This is an evidence-based clearance decision, not a legal opinion.


## W59-V1CLIPS re-decision and sourcing results (2026-09-25)

W59 re-evaluated the W57 NARA and DOI clips under the user's fair-use direction. Their status is no longer held solely because public-domain status is unproven: both were recorded as fair-use-assessed candidates in the W58 helper, then rejected because the exact audio window and third-party soundtrack could not be checked. No SOT was inserted, and the v7 voice remains identical to v6.

### Re-decided W57 candidates

- **NARA ARC 11722, 1937:** **Decision: reject.** Zero seconds used. The official NARA transcript confirms the title and candidate words. YouTube metadata reports a 2,099-second source and the 10:04.360-10:14.860 candidate window. A bounded 10:00-10:17 extraction could not resolve an available format without a JavaScript runtime; no runtime or challenge workaround was used. Exact audio and third-party content remain unverified. Draft credit only: "Source: U.S. National Archives, Boulder Dam (1937), ARC 11722". [NARA transcript](https://www.archives.gov/files/social-media/transcripts/transcript-boulder-dam-11722.pdf).
- **Reclamation / DOI webinar, August 21, 2026:** **Decision: reject.** Zero seconds used. The official event page confirms the public webinar was recorded and links to the 4,258-second YouTube source. Only metadata was retrieved; no source window was downloaded. The 03:28.490-03:33.060 quote, speaker identity in the recording, exact audio, and third-party sound remain unverified. The earlier YouTube 429 was honored. Draft credit only: "Source: U.S. Bureau of Reclamation / Department of the Interior, August 21, 2026 webinar". [Reclamation event page](https://www.usbr.gov/ColoradoRiverBasin/post2026/).

### Additional SOT search

- **Vegas PBS / Nevada Week, negotiation difficulty:** **Decision: reject.** Zero seconds used. Candidate: 02:26.479-02:29.949, 3.470 seconds from a 1,174-second program. The 4.705-second media window was downloaded to temporary storage and visually reviewed; the official captions identify the answer and the frames show the interview with the Vegas PBS mark. The source audio could not be audibly reviewed, so exact speech and third-party sound remain unverified. Draft credit only: "Source: Vegas PBS / Nevada Week; Colby Pellegrino, Southern Nevada Water Authority". [PBS program and transcript](https://www.pbs.org/video/exploring-nevadas-water-issues-in-2025-qn3zvz/).
- **Vegas PBS / Nevada Week, cost-of-cuts alternate:** **Decision: reject.** Zero seconds used. Candidate window: 02:49.600-02:55.900, 6.300 seconds. The captioned thought continues beyond the fetched window, so the clip was not a clean complete sentence. Exact audio and third-party sound were not verified. Draft credit only; no on-screen credit is approved.

All four candidates have full four-factor and rejection records in .tmp/voice/v7_job/sot.json. Credits identify sources but do not grant permission. No source SOT media is retained.

### Approved b-roll

- **NASA SVS, Lake Mead Recedes (item 15010):** **Decision: use.** 4.334 seconds used from source seconds 2.320-6.654 of a 6.667-second silent video. The NASA page describes a Landsat time series from 1985-2025 and credits NASA's Goddard Space Flight Center and visualizer Ross K. Walter (SSAI). The clip is limited to P33's lake-level setup and is labelled as shoreline context; it does not depict the drinking-water intake. The final excerpt contains a small visible source label, and the complete source credit is in clips.json. [NASA SVS item](https://svs.gsfc.nasa.gov/15010), [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/).

The final NASA excerpt and its SHA-256 are retained in .tmp/voice/v7_job/. Source videos, the caption file, and preview images remain in `%TEMP%\w59-media` because the environment's automatic review rejected explicit `Remove-Item -LiteralPath` cleanup commands. No alternate deletion route was attempted. Cleanup remains outstanding; see the W59 report.
