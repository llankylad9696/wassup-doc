# Engineering & Megaprojects: competitor profiles

Research date: 2026-09-24. Sources: NexLev MCP (`youtube_search`, `youtube_channel_about`, `youtube_channel_videos`, `youtube_channel_outliers`, `get_bulk_video_transcripts`) and vidIQ MCP (`vidiq_get_videos_by_ids`, `vidiq_get_channels_by_ids`, `vidiq_channel_videos`, `vidiq_channel_stats`, `vidiq_similar_channels`, `vidiq_channel_search`, `vidiq_video_watch`, `vidiq_video_earnings_estimate`, `vidiq_video_transcript`).

## How to read these numbers

- Subscriber, video and view counts are tool values taken on 2026-09-24.
- **Last-10 views** is the 10 newest uploads in the tool's list. Several of those uploads were only hours or days old, which pulls the figure down, so a second **"aged ≥7d"** median is given where I computed one. That median covers the 10 newest uploads that were at least 7 days old.
- **Cadence** is the number of uploads in the listed window divided by the window length. NexLev reports publish dates as relative buckets such as "2 weeks ago", so its dates are approximate. Dates marked *(exact)* come from vidIQ `publishedAt`.
- **Outlier multiple** is `viewRatio` from NexLev `youtube_channel_outliers`, measured against the channel average (`avgViews`) that the same tool reports. NexLev's free plan capped this tool at 5 calls. For Dennis Farley and Kiln Studio I computed the multiple myself (views divided by the mean of the channel's listed videos). Those values are marked *(computed)*.
- **RPM (est.)** is implied RPM: the vidIQ `vidiq_video_earnings_estimate` low/mid/high USD range, divided by views, times 1000. It is a model estimate, not the channel's real revenue. NexLev `get_video_rpm` could not be used because the free-plan weekly limit ran out (50/50 calls).
- **Voice and visual style** were checked by actually watching the video (`vidiq_video_watch`) for 4 videos, marked *(watched)*. All other style notes are inferred from transcripts and thumbnails and marked *(inferred)*.
- Thumbnail notes come from looking at the real i.ytimg.com thumbnail images in the browser.

---

## A. Seed channels (new or small faceless channels)

### 1. CONSTRUCT X
| Field | Value |
|---|---|
| Handle / URL | @CONSTRUCTXXX, https://www.youtube.com/channel/UCxVaQsR0qtXmXqvM0xqoStg |
| Created | 2018-06-18 (join date). The engineering uploads visible start around 2026-07 and the channel had 72 videos, so this looks like an older channel that was repurposed *(inferred)* |
| Subs / videos / total views | 10,900 / 72 / 5,239,735 |
| Upload cadence | 30 uploads between about 2026-08-24 and 2026-09-23, roughly 7 a week. Uploads come in batches: 6 videos share the "2 weeks ago" bucket |
| Avg / median views, last 10 | 1,196 / 1,050 (these 10 are all 1–13 days old). Aged ≥7d median: 2,450. Channel avg (outlier tool): 72,774 |
| Faceless | Yes, with no real person on screen. The channel description says "Visuals are AI-generated". The Saemangeum video also has cutaways of a British-accented female "field engineer" presenter who looks synthetic *(watched)* |
| RPM (est.) | $1.20 / $3.00 / $7.20 (low/mid/high, Saemangeum video) |
| Typical length | Mean 22.6 min, median 21.8 min (30 videos, range 15:57–29:09) |
| Title formula | "How [Country] Built a $[N] Billion [Wall/Pipeline/Bridge/Barrier] [to/Across/Under …]"; failure variant "…— and Lost It (Twice / in Minutes)". Nearly every title has a $ figure |
| Thumbnails | Hyper-real AI renders of the structure at impossible scale (a sheer wall of rock cages with tiny workers; a tree wall with a giant excavator), blue sky, saturated. **No text.** Sometimes a single red arrow (Africa wall). The weak Venice thumbnail is grey and flat with no focal subject. The weak Thames thumbnail is an AI render that does not look like the real Thames Barrier |
| Voice | Deep male documentary VO, "likely high-end AI TTS", measured pace (127–140 wpm computed) *(watched)*. The script uses first-person engineer claims ("I have worked on bridges…") and composite testimonies |
| Visual style | About 50% AI video, 35% real drone/stock/archival, 10% 3D maps and cross-sections, 5% documents. AI artifacts appear at 4:46, 5:30 and 11:15 (hands, morphing gabions). Average shot length 3.5–4.5 s, dropping to 1.5–2.5 s at climaxes *(watched)* |
| Best outliers | 1) "How South Korea Built a $20 Billion Wall Across the Sea": 1,466,774 views, **19.2×**, 21:19, 2026-08-07 *(exact)*<br>2) "How Africa is Building a $50 Billion Wall to Stop the Sahara": 787,948, **10.8×**, 21:39, 2026-07-29 *(exact)*<br>3) "How Norway Sank a $4.8 Billion Skyscraper to the Bottom of the Ocean": 184,877, **2.5×**, 23:11, 2026-08-14 *(exact)*<br>(4th: "How Nepal Built a $500 Million Power Plant Inside the Himalayas— and Lost It in Minutes": 146,277, 2.0×, 21:18, 2026-08-30) |
| Formats | How-country-built; tamed floods/deserts; the dam/plant that failed |

### 2. Make Tech Future
| Field | Value |
|---|---|
| Handle / URL | @MakeTechFuture, https://www.youtube.com/channel/UCoDp1ykYk6ubzWhdXfgW4rw |
| Created | 2025-11-16 |
| Subs / videos / total views | 50,200 / 175 / 12,923,481 |
| Upload cadence | 30 uploads in about 31 days (2026-08-24 to 2026-09-24), roughly 7 a week |
| Avg / median views, last 10 | 34,206 / 26,000. Aged ≥7d median: 50,000. Channel avg (outlier tool): 73,848 |
| Faceless | Yes. No presenter in the watched video *(watched)* |
| RPM (est.) | $1.44 / $3.60 / $8.64 (tires video) |
| Typical length | Mean 18.5 min, median 17.9 min (16:12–22:25) |
| Title formula | Two-clause reversal with a long em-dash: "[Authority/Everyone] Said [X was dead/impossible] — Then [N] [cheap/humble thing] Brought the Water Back"; "[Place] Was Dying — Then One Man Used [low-tech thing]…"; "…What Happened To Water Was Unreal". Titles run 80–100 characters. Focus has shifted from megaprojects to low-tech river and desert restoration |
| Thumbnails | Real or realistic photo of the site with a red arrow at the structure, a small US or Italy flag icon top-left, and a bottom banner (red number box + white/black claim, e.g. "1,500 OLD TIRES / THIS ACTUALLY WORKED", "90 YEARS LATER / IT'S STILL MAKING WATER"). Before/after triptych: "17 YEARS LATER / DEAD CREEK / JUST ROCKS / HEALED" |
| Voice | Neutral American male, "likely high-end neural TTS", about 135–145 wpm, measured and analytical *(watched)*. Computed 152–166 wpm |
| Visual style | 0% AI imagery. About 35% real archival/historical photos, 30% stock B-roll, 15% animated bar charts and timelines, 10% "DOCUMENT REVIEW" paper overlays citing real studies (Nichols 2018, Norman 2016/2022, ASTM D6270), 5% satellite maps. Red/cream/charcoal palette with typewriter SFX. Some stock does not match the narration: Earthship tire walls at 0:05 and a Scandinavian forest at 9:06 *(watched)* |
| Best outliers | 1) "Engineers Buried Old Tires In This Desert River — What Happened To Water Was Unreal": 1,209,774, **16.2×**, 19:58, 2026-09-04 *(exact)*<br>2) "Everyone Said Rocks Can't Heal Rivers — Then Oregon Fined Him Because They Did": 918,510, **12.4×**, 16:17, 2026-08-08 *(exact)*<br>3) "How a Group of Young Men in 1933 Solved a Water Crisis in The Desert — And Nobody Knows About It": 483,405, **6.5×**, 16:12, 2026-08-28 *(exact)*<br>(Also "Montana Called Ted Turner Crazy for 30 Years — Now His 51,000 Bison Rule 2 Million Acres": 503K, 6.8×, about 2 months ago, a rewilding topic outside this niche) |
| Formats | Tamed deserts/floods (low-tech variant); underdog-engineer story |

### 3. City Files
| Field | Value |
|---|---|
| Handle / URL | @CityFilesYT, https://www.youtube.com/channel/UC6gvRk4cbHvHZqLfFxSmZRw |
| Created | 2026-04-01 |
| Subs / videos / total views | 5,660 / 103 / 1,601,512 |
| Upload cadence | 30 uploads in about 31 days, roughly 7 a week, with batches of up to 5 on one day |
| Avg / median views, last 10 | 13,970 / 5,700. Aged ≥7d median: 14,500. Channel avg (outlier tool): 15,549 |
| Faceless | Yes *(watched)* |
| RPM (est.) | $1.44 / $3.60 / $8.64 (Burj video) |
| Typical length | Mean 20.9 min, median 18.6 min. The newest uploads run 31–35 min |
| Title formula | "Dubai Can't Fix the [Landmark] — And It Can't [Tear It Down / Keep It Closed] Either"; "Why [the Landmark] Is IMPOSSIBLE to Fix — And IMPOSSIBLE to Tear Down"; "Why [N] [threat] Is Breaking [Landmark]". The channel works one topic cluster (Burj Khalifa / Burj Al Arab / Palm) and reuses near-identical titles |
| Thumbnails | Burj Khalifa with a chained wrecking ball plus a cut-out of a pensive Emirati ruler figure on the right. Two-part text in a black/red box: "CAN'T REPAIR, CAN'T REMOVE". Dark stormy sky, warm highlights. The weak "concrete cancer" video uses the same template ("BORN TO COLLAPSE") |
| Voice | British/mid-Atlantic male AI TTS, about 120–130 wpm, investigative and grave *(watched)*. Computed 124 wpm |
| Visual style | About 45% stock, 20% AI stills (boardrooms, fake documents with redaction bars), 15% motion graphics with count-up giant numerals, 10% styled news-headline cards (Arabian Business 2012, Guardian 2015, Bloomberg 2022), 5% SAR/maps, 5% archival. Uses a mid-roll "The Dubai Files" lead-magnet card at 13:41 and ends on a disclaimer card *(watched)* |
| Best outliers | 1) "Dubai Can't Fix the Burj Khalifa — And It Can't Tear It Down Either": 923,832, **59.4×**, 19:58, 2026-09-12 *(exact)*. YouTube shows this as a collaboration, "City Files and The Engineering Files"<br>2) "Why Burj Khalifa Is IMPOSSIBLE to Fix — The Engineering Disaster Dubai Will Never Admit": 78K, **5.0×**, 20:05, about 3 months ago<br>3) "Dubai Can't Fix the Burj Al Arab — And It Can't Keep It Closed Either": 68K, **4.4×**, 16:07, about 2026-09-16 |
| Formats | Why-[city]-can't-fix |
| Note | The script template, "Dubai Files" plug and closing disclaimer are the same as Dubai Unfiltered's. This is very likely the same operator or network *(inferred from identical text)* |

### 4. Mega Engineering
| Field | Value |
|---|---|
| Handle / URL | @MegaEngineering79, https://www.youtube.com/channel/UCcvautS6EDxDBULbgQjjgBg |
| Created | 2024-02-13 (US) |
| Subs / videos / total views | 1,780 / 46 / 1,043,375 |
| Upload cadence | 30 uploads in about 28 days, roughly 7 a week |
| Avg / median views, last 10 | 6,058 / 2,750. Aged ≥7d median: 16,000. Channel avg (outlier tool): 22,682 |
| Faceless | Yes *(inferred)*. The script says "I'm standing where the valley narrows", which could not be checked visually |
| RPM (est.) | $2.70 / $4.50 / $7.20 (Nepal video) |
| Typical length | Mean 15.5 min, median 15.3 min (12:39–18:46) |
| Title formula | "How [Greece/Nepal/Iraq] Built a [$X] [Dam/Tunnel/Tower] [That/So … twist]"; the hit uses "Took 10 Years to Build—and 7 Months to Break". Recent uploads concentrate on Greece |
| Thumbnails | Photoreal wide shot of the dam/gorge with water bursting through the spillway. No text |
| Voice | Not watched. The script uses the repeated re-hook "Here's the crazy part" 5 times *(inferred)* |
| Visual style | Description disclaimer: "All non-licensed clips used for fair use commentary". Stock/news mix *(inferred)* |
| Best outliers | 1) "How Nepal Built a $140M Dam That Took 10 Years to Build—and 7 Months to Break": 351,987, **15.5×**, 13:44, 2026-09-05 *(exact)*<br>2) "How Greece Is Rebuilding the Parthenon With Titanium": 78K, **3.4×**, 15:20, about 2026-09-03<br>3) "How Greece Built a $6B Highway Through Mountains No One Thought Could Be Crossed": 66K, **2.9×**, 15:34, about 2026-08-27 |
| Formats | How-country-built; the dam that failed |
| Note | The Nepal video follows CONSTRUCT X's Rasuwagadhi video (2026-08-30), and Bilal Speaks re-used the exact title 3 days later (2026-09-08, 284,838 views). The closing lines are near-identical to CONSTRUCT X's ("The mountain didn't lose this fight. It never does. It just let them build for a while"). The channel description is word-for-word the same as NextGen Manufacturing's |

### 5. Streets and Scars of City Past *(format contrast; not a faceless AI operation)*
| Field | Value |
|---|---|
| Handle / URL | @StreetsScarsofCityPast, https://www.youtube.com/channel/UCITR_LKeErQzARd3CfxcfQA |
| Created | 2023-06-14 (country: Switzerland) |
| Subs / videos / total views | 28,300 / 29 / 2,446,956 |
| Upload cadence | About 1–2 a month (29 videos in total, most since 2025-09) |
| Avg / median views, last 10 | 108,300 / 61,000. Channel avg (outlier tool): 84,378 |
| Faceless | Not verified. A human creator ("Just a silly Aussie…"), with on-location riding footage in titles such as "Riding through the tunnel" |
| RPM (est.) | $2.10 / $3.50 / $5.60 (Zürich video) |
| Typical length | Mean 18.7 min, median 17.8 min. The hit is 46:56 |
| Title formula | Casual lowercase opinion: "How Zürich fixed the commuter train problem", "Australia's stupidest tram", "This Swiss train was so bad…….it broke the country" |
| Thumbnails | Clean render of a Swiss double-decker train on white, a red circle on a detail, red-box text "RIDICULOUSLY CLEVER" |
| Voice | Human, Australian *(inferred from the channel description)* |
| Best outliers | 1) "How Zürich fixed the commuter train problem": 476,049, **5.6×**, 46:56, 2026-07-31 *(exact)*<br>2) "Australia's stupidest tram": 213K, **2.5×**, 17:50, about 4 months ago<br>3) "Brisbane's stupid bridge": 182K, **2.2×**, 16:16, about 1 year ago |
| Formats | Why-[city]-(can't) fix (urbanism) |

### 6. Kiln Studio
| Field | Value |
|---|---|
| Handle / URL | @kilnstudioo, https://www.youtube.com/channel/UCKVJNt43vcgSiz-0AVDsYgA |
| Created | 2026-08-22 (US) |
| Subs / videos / total views | 3,230 / 6 / 203,692 |
| Upload cadence | 6 uploads in about 28 days (about 1.5 a week; the description promises weekly) |
| Avg / median views, all 6 | 34,058 / 4,032. Aged ≥7d median (4 videos): 16,750 |
| Faceless | Yes *(inferred)* |
| RPM (est.) | $2.70 / $4.50 / $7.20 (Libya video) |
| Typical length | Mean 21.3 min, median 21.6 min |
| Title formula | "How [Country] Built the [N km] [River/Railway] [Under the Sahara / on Ground That Melts]" + "\| 4K Documentary" |
| Thumbnails | Render of a giant pipe gushing turquoise water into a desert trench, with big white text "40,000 YEAR OLD WATER" |
| Voice | Calm explanatory narration with no persona *(inferred)*; 134 wpm computed |
| Best outliers | 1) "How Libya Built the 2,800 km River Under the Sahara Desert": 170,406, **5.0×** *(computed)*, 20:47, 2026-08-25 *(exact)*<br>2) "The Valley That Drowned Without The Dam Ever Break": 26K, 0.8× *(computed)*, 23:20, about 2026-09-03<br>3) "Mexico City Is Sinking Into The Lake It Was Built \| 4K Documentary": 7.5K, 0.2× *(computed)*, 15:06, about 2026-08-24 |
| Formats | How-country-built; tamed deserts |

### 7. Dennis Farley
| Field | Value |
|---|---|
| Handle / URL | @DennisFarleyYT, https://www.youtube.com/channel/UC64udrbzzn9mUld8e-Vt2Ag |
| Created | 2026-08-20 |
| Subs / videos / total views | 1,840 / 18 / 381,631 |
| Upload cadence | 18 uploads in about 28 days, roughly 4.5 a week (the description claims "New video every day") |
| Avg / median views, last 10 | 31,207 / 5,500. Aged ≥7d median: 12,400 |
| Faceless | **Synthetic host.** An AI-generated older bearded man ("Dennis Farley, retired engineer") appears in talking-head shots and split screens. Watching the video showed "lip-sync and movement smoothing artifacts" *(watched)*. The persona claims ("I spent my whole working life around concrete and water") could not be verified |
| RPM (est.) | $1.08 / $2.70 / $6.48 (Banqiao video) |
| Typical length | Mean 16.9 min, median 17.2 min |
| Title formula | "China Built a [Dam/Wall/Schools] That Killed [N] People, Then [Hid It / Sold Tickets…]"; "Everyone's Watching the Wrong [X] Disaster..."; "[Country] Built a $5BN Dam That Could Starve [Neighbour] (and They Can't Stop It)" |
| Thumbnails | AI storm/flood render of water smashing over a dam, with heavy white+red stacked text ("WORST DAM DISASTER IN HISTORY", "THE REAL THREAT"). A Chinese flag appears on the Three Gorges thumbnail |
| Voice | Senior American male AI TTS, about 130–140 wpm, solemn *(watched)*. Computed 165–178 wpm |
| Visual style | About 70% AI imagery (Mao-era reconstructions), 20% modern stock, including a US flag by a modern dam at 5:20 used as B-roll in a story set in 1975 China. About 5% archival and 5% diagrams. No chapter cards. Split screens every 40–60 s *(watched)* |
| Best outliers | 1) "China Built a Dam That Killed 170,000 People, Then Hid It for 30 Years": 143,447, **6.8×** *(computed)*, 19:37, 2026-09-06 *(exact)*<br>2) "Everyone's Watching the Wrong Three Gorges Dam Disaster...": 123,683, **5.8×** *(computed)*, 13:28, 2026-09-11 *(exact)*<br>3) "The Bridge of Death: How China's Mega Bridge Was Built on Lies" / "China Built the Tallest Bridges on Earth. Now It's Drowning in Debt": 16K each, 0.8× *(computed)*, about 2026-09-10/13 |
| Formats | The dam that failed (disaster and cover-up) |

---

## B. Similar faceless channels found (vidIQ `vidiq_similar_channels` / `vidiq_channel_search` / title-clone search)

### 8. Dubai Unfiltered (sister format to City Files)
| Field | Value |
|---|---|
| Handle / URL | https://www.youtube.com/channel/UCvNEbC5C3GlWkJaRQ90XHew |
| Created | 2026-03-28 |
| Subs / videos / total views | 9,430 / 150 / 2,385,100 |
| Cadence | 50 long-form uploads from 2026-08-05 to 2026-09-24 *(exact)*, about 1 a day ("New video every day") |
| Avg / median views, last 10 | 5,458 / 5,946. Median of the 50 listed: 5,636 |
| Faceless | Yes *(inferred; same template as City Files)* |
| Typical length | Last 10 mean 26.2 min. Earlier uploads about 15–19 min |
| Title formula | Same as City Files: "Dubai Can't Fix the Burj Khalifa — And It Can't Tear It Down Either", "Something Is DEEPLY Broken Under X — And Dubai Can't Reach It", "Why [N] [threat] Is Causing a Structural Catastrophe…" |
| Thumbnails | Same template as City Files: Burj with wrecking-ball cranes, ruler cut-out, "CAN'T MEND CAN'T END" |
| Best outliers (vidIQ breakoutScore, a different metric from NexLev's multiple) | 1) "Dubai Can't Fix the Burj Khalifa — And It Can't Tear It Down Either": 396,616, breakout 102.6, 17:40, 2026-08-14<br>2) "Why 1,040 Snapping Steel Cables Are Causing a Structural Catastrophe Inside Dubai's Skyscrapers": 69,090, 10.4, 18:20, 2026-09-12<br>3) "Why the Burj Khalifa Is IMPOSSIBLE to Fix — And IMPOSSIBLE to Tear Down": 59,011, 12.6, 16:58, 2026-08-22 |
| Monetisation hook | "The Dubai Files" paid/lead-magnet site linked in the description |

### 9. Fault Line
| Field | Value |
|---|---|
| Handle / URL | https://www.youtube.com/channel/UCZnw_-SyPANBz9GZSBIG7gg |
| Created | 2026-05-23 |
| Subs / videos / total views | 1,670 / 39 / 781,491 |
| Cadence | 39 uploads from 2026-05-24 to 2026-09-24, about 2.2 a week *(exact dates)* |
| Avg / median views, last 10 | 36,447 / 5,221. Median of the 39 listed: 4,903 |
| Typical length | Mean 10.9 min, median 11.0 min (shorter than the niche) |
| Title formula | "[Tower] Is IMPOSSIBLE to Fix. And IMPOSSIBLE to Demolish"; "[Fact]. Nobody Said [Why/By How Much]" (the "Nobody said" suffix appears on most titles) |
| Thumbnails | Real photo of the Burj on blue sky, red arrow, yellow/white text "DUBAI CAN'T FIX IT / OR TEAR IT DOWN" and a red "BREAKING NEWS" tag |
| Best outliers | 1) "Dubai Can't Fix the Burj Khalifa And It Can't Tear It Down Either. Here's What That Actually Means": 192,462, 10:46, 2026-08-25<br>2) "The World's Tallest Tower Just Passed 100 Floors. Nobody Has Said What's Underneath": 110,291, 10:48, 2026-07-09<br>3) "125°F Heat Is Breaking Dubai's Concrete. The Burj Khalifa Is Next.": 58,470, 10:15, 2026-09-18 |
| Monetisation hook | Sells a "Gulf Warning" insider guide (description link) |

### 10. OverBuilt
| Field | Value |
|---|---|
| Handle / URL | https://www.youtube.com/channel/UChjzEGGZgiH25VBFRk6w5Ww |
| Created | 2026-06-19 |
| Subs / videos / total views | 4,330 / 7 / 1,045,817 |
| Cadence | 7 uploads from 2026-06-23 to 2026-09-02, about 1 every 11 days |
| Avg / median views (all 7) | 150,212 / 100,584 |
| Faceless | Yes. The description says "No talking heads… archival footage, clean motion graphics" |
| Typical length | Mean 25.6 min |
| Title formula | "It's Confirmed! [Dam/Lake] Is [N] Feet From Going Dark"; "Forgotten Disaster! …Here's Why!" |
| Thumbnails | Real aerial of Glen Canyon Dam, "IT'S GOING DARK" white/yellow text, red "BREAKING" tag, small "ENGINEERING FAILURE" label |
| Best outliers | 1) "It's Confirmed! Lake Powell Is 36 Feet From Going Dark \| Glen Canyon Dam": 505,587, 28:53, 2026-07-05<br>2) "It's Confirmed! Lake Mead Just Hit a Record Low — Hoover Dam Is 5 Feet From Going Dark": 222,603, 27:10, 2026-08-09<br>3) "It's Confirmed! The Billion Dollar Skyscrapers Won't Stop Sinking. Here's Why!": 121,675, 28:38, 2026-06-23 |

### 11. Simon Uncovered
| Field | Value |
|---|---|
| Handle / URL | https://www.youtube.com/channel/UCc9t87ak6MBJgZluWOoeRDQ |
| Created | 2026-07-13 |
| Subs / videos / total views | 5,950 / 79 / 1,380,409 |
| Cadence | 40 long-form uploads from 2026-08-21 to 2026-09-22, about 1.3 a day |
| Avg / median views, last 10 | 6,965 / 3,252. Median of the 40 listed: 5,655 |
| Faceless | The description has a "Hi, I'm Simon" persona. On-camera presence not verified |
| Typical length | Mean 24.2 min (last 10) |
| Title formula | Started on dam disasters ("Glen Canyon Dam Was Cursed From the Start", "Mosul Dam in DANGER…"), then pivoted to "[Place]'s $[N] Million Mansions Are [Sinking/Sliding] — And Nobody Can Stop It" |
| Best outliers | 1) "Mar-a-Lago's $1 Billion Mansion Bankrupted Its Original Owner — And Almost Nobody Wanted It": 420,032, 2026-09-09<br>2) "Biltmore's $200 Million Mansion Ruined the Family Who Built It — And Nobody Could Stop It": 131,018, 2026-09-04<br>3) "Hamptons' $30 Million Mansions Are Crumbling Into the Atlantic — And the Owners Can't Do Anything": 76,722, 2026-08-27 |
| Relevance | Shows the "can't fix / nobody can stop it" wrapper carrying over to real estate. The dam titles performed weakly (687–17,920 views) |

### 12. Military Factory (Saemangeum title clone)
| Field | Value |
|---|---|
| Handle / URL | https://www.youtube.com/channel/UCJGvyTepPgicoTAW5sJZ_oA |
| Created | 2015-03-30 (repurposed; description is about AI military-factory videos) |
| Subs / videos / total views | 59,900 / 108 / 21,403,558 |
| Faceless | Yes. The description says "All videos… created using advanced AI technology" |
| Niche outlier | "How South Korea Built a $20B Wall Across the Sea – The Impossible Megaproject (Full Process)": 190,741, 23:19, 2026-08-15 (8 days after CONSTRUCT X's original) |

### 13. NextGen 2050 (Saemangeum title clone)
| Field | Value |
|---|---|
| Handle / URL | https://www.youtube.com/channel/UC1sD0qi1KiGkClI11V7yKig |
| Created | 2026-01-03 |
| Subs / videos / total views | 1,360 / 30 / 166,160 |
| Faceless | Yes. The description says "All visuals and animations are 100% synthetic, AI-generated" |
| Niche outlier | "How South Korea Built a $20 Billion Wall Across the Sea – The Great Wall on the Water": 101,422, 16:23, 2026-08-08 (1 day after CONSTRUCT X) |

### 14. NextGen Manufacturing (large AI-host megaproject channel)
| Field | Value |
|---|---|
| Handle / URL | @nextgenmanufacturings, https://www.youtube.com/channel/UCVBICP0SNaKk8iuWIyNSpWw |
| Created | 2025-11-08 |
| Subs / videos / total views | 166,000 / 62 / 37,792,968 (vidIQ avg views 608,991) |
| Cadence | 6 long-form in the last 30 days, 73 in the last year (vidIQ) |
| Typical length | Long-form average 1,008.7 s (16.8 min) in the last 30 days (vidIQ) |
| Faceless | "HOSTED BY AMELIA", described as a "digital host" (an AI avatar that is also sold for brand placements) |
| Note | Its "About" text ("deconstructs the greatest megaprojects ever built — step by step, bolt by bolt… Every project. Every problem. Every solution.") appears word-for-word on Mega Engineering. Recent video list not pulled, to save credits |

### 15. Bilal Speaks (title clone)
| Field | Value |
|---|---|
| Handle / URL | https://www.youtube.com/channel/UC9fALT9R4s2I5U3_ptvSCgw |
| Created | 2025-06-28 (PK) |
| Subs / videos / total views | 91,600 / 136 / 14,879,565 |
| Niche outlier | "How Nepal Built a $140M Dam That Took 10 Years to Build—and 7 Months to Break": 284,838, 11:48, 2026-09-08. Exact title copied from Mega Engineering (2026-09-05). The description is only the title |

Other channels found but not profiled (vidIQ data): Structures Unchained (18.6K subs, created 2025-03, avg 45,017), Breaking Ground (18.3K, 2025-05, avg 71,138, US megaprojects), Grand Structures (34K, 2025-10, 249 long-form a year), Mandarin Tech (72.4K, China megaprojects), HighTech Process (27.6K, AI-generated disclaimer), Built Backwards (2.37K, AI visuals, 90-second shorts), States 2050 (54K, created 2026-06-01, generic "America's new invention" content, last-10 median about 154K; an adjacent niche, not engineering failures).

---

## C. Established leaders, for format contrast only (not faceless-new)

| Channel | Subs | Videos | Total views | Created | 30-day uploads | Notes |
|---|---|---|---|---|---|---|
| The B1M (UC6n8I1UDTKP1IWjQMg6_TwA) | 4,070,000 | 929 | 943,181,164 | 2012-02-05 | 15 | Presenter-led (Fred Mills) construction journalism with real footage and industry access. 18.7M views gained in 30 days |
| Practical Engineering (UCMOqf8ab-42UUQIdVoKwjlQ) | 4,830,000 | 250 | 566,423,436 | 2007-02-18 | 2 | Presenter-led (Grady Hillhouse) with physical models and demos. 11.7M views in 30 days on only 2 uploads |
| Real Engineering (UCR1IuLEqb6UEA_zQ81kwXfg) | 5,110,000 | 295 | 725,168,001 | 2013-09-12 | 1 | Human narrator, 3D animation-heavy explainers. 8.2M views in 30 days on 1 upload |

Contrast: the leaders publish 1–15 videos a month and earn 8–19M monthly views on back-catalogue depth, credibility, real footage and physical demonstrations. The new faceless entrants publish about 30 a month and depend on 1–2 breakout titles per channel. Their median video gets a few thousand views.
