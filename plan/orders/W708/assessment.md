# W708 - Outside-repo review: what to take, what to skip (Opus, 2026-10-23)

User asked to review seven repositories for ideas the system would benefit from (not to install them), deciding as a top
professional would. Each repository's README was read; each idea was checked against HEAD code before calling it new.

Repos: darkzOGx/youtube-automation-agent, rushindrasinha/youtube-shorts-pipeline, MShawon/YouTube-Viewer,
JeremySNR/Metachlorian, hypit-ai/hypit, ChaitanyaEswarRajeshJakki/gemini-youtube-automation, sasharun/awesome-faceless.

## Already in our system (no action)
| Idea (source) | Ours |
|---|---|
| Evidence desk: every claim linked to a verified source (darkzOGx) | P01 claims ledger; writer prompts carry only verified claims (script_authoring promptResearch) |
| Ideas mined from audience comment requests (darkzOGx) | lib/comments_learn.mjs request patterns |
| SRT export / closed captions (shorts-pipeline) | P12 writes SRT + VTT sidecars (p12_delivery_writer) |
| Word-level timing drives captions/overlays (shorts-pipeline, hypit) | P02 word alignment |
| Voice ducking under music (shorts-pipeline) | audio mix ducking |
| AI/synthetic content disclosure, originality, templating policy (awesome-faceless guide) | platform_compliance_policy.json + Studio upload sheet (W688) |
| Scene-aware retention: which scene lost viewers (darkzOGx) | retention_learn.mjs, retention aligned to beats (S6.1) |
| Clone a reference video's structure (hypit) | W692 competitor decomposition + benchmark bands |
| Resumable checkpointed stages, typed retries (all) | P00-P13 receipts, work units, reuse ledger |
| Placeholder/simulated media can never ship (darkzOGx) | fail-closed gates, real-footage-first rule |
| Shot detection + keyframes + timestamps (Metachlorian) | W510 P05 moment index |
| Per-shot rights with expiry/permitted use (Metachlorian) | rights ledger + candidate_checks expiry |
| Production readiness smoke run (darkzOGx) | planned: frozen golden fixture wired into every ship (first item after EP001) |

## Worth adopting (ranked; all after EP001 unless noted - none may change config mid-run)
1. **Shorts repurposing (darkzOGx Shorts Studio, gemini-automation dual format).** 2-3 vertical cuts per episode from the
   strongest beats (after the first analytics pull, so retention picks them), reusing the episode's rights-cleared media,
   own credits, own packaging from Shorts outliers. Gap: no Shorts stage exists. Value: Shorts are the main discovery and
   subscriber funnel for a new channel. Cost: new stage after P12, render-only (no new sourcing).
2. **On-screen text OCR on candidate media (Metachlorian OCR).** Local ONNX OCR (e.g. RapidOCR) on judge keyframes:
   deterministic defence for watermarks, broadcaster bugs, burned-in subtitles and foreign-language captions (wrong media
   must never reach the video: defence in depth behind the visual judge), and free evidence from newsreel title cards
   (names, places, dates for the W707 era gate). Gap: no OCR anywhere.
3. **Technical shot quality (Metachlorian image quality).** Sharpness (variance of Laplacian), blockiness and noise per
   moment keyframe; choose the cleanest copy when the same film exists on several hosts, and rank moments by quality inside
   a grade. Gap: no quality metric. IA re-uploads are often heavily compressed.
4. **Dissolve/fade-aware moment boundaries (Metachlorian shot detection).** Archive films cut with dissolves; ffmpeg's
   scene score misses them, so a picked moment can carry half a transition from another shot. Trim moments to clean spans.
5. **Timeline export for human finishing (Metachlorian OTIO/FCPXML/EDL).** Export P10's locked timeline as OTIO/FCPXML so a
   human editor can open the exact cut in DaVinci Resolve if a fix is ever needed. Gap: none exists. Low cost, safety valve.
6. **Explicit fake-engagement prohibition (YouTube-Viewer is the counter-example).** Add YouTube's fake engagement policy
   (support.google.com/youtube/answer/3399767) to platform_compliance_policy.json with a guard test that no module automates
   views, likes, subscriptions or comments. Our policy covers originality/templating/synthetic/audience/sensitive/packaging/
   copyright but not this.
7. **Search-trend timing in topic selection (shorts-pipeline pytrends).** Seasonality and rising-interest timing for E0
   topic choice and publish date (anniversaries, news hooks). vidIQ/NexLev give volume, not timing. Low-medium.

## Follow-up review (user, same day): AutoBroll and internet-archive-mcp; should sources become MCP servers?
- **shanawazvibecode/AutoBroll:** splits a transcript into <=8 s segments, extracts keywords with NLTK POS tags, takes the
  "best HD" Pexels hit per segment, trims/strips audio with ffmpeg and places clips on a DaVinci Resolve timeline. Its
  matching (keywords -> one stock provider -> first HD clip, no visual check, no rights ledger) is what our P03-P07 replaced.
  The only useful part is the Resolve timeline hand-off, already item 5 (timeline export).
- **Dthen/internet-archive-mcp:** a stdio MCP wrapper over IA search, metadata, file lists, thumbnails, collection browse,
  cursor deep search, Wayback CDX/fetch and Save Page Now, with 0.5 s spacing, 429 Retry-After backoff, a 1 h in-memory
  cache and a descriptive User-Agent. No item-rights handling. Every one of those calls is a plain HTTP request we already
  make (archival_sources.mjs uses advancedsearch + /metadata/, provider_rate_limits.json paces IA, research_retrieval.mjs
  already falls back to Wayback for dead source pages).
- **Verdict: do NOT move providers to MCP.** MCP is an interface for an LLM agent to call tools in a conversation. Our
  sourcing is deterministic engine code: typed provider contracts, per-provider query profiles, rights reprojection,
  checkpointed and hash-bound pages (reuse identity), shared rate buckets, frontier reuse and fail-closed errors. Routing it
  through MCP adds a process boundary and, if an LLM chooses the calls, makes searches non-reproducible and unauditable,
  for no capability we lack. MCP stays where it already helps: director-side interactive research (vidIQ, NexLev).
- Two small ideas worth keeping from the IA MCP: (a) collection-targeted browsing (rank inside curated collections such as
  newsreel or government-film collections by downloads) as an extra P04 query shape for IA; (b) Save Page Now for cited web
  sources at research time, so every claim's citation survives link rot (we read Wayback but never archive our own sources).

## Skip (with reason)
- **MShawon/YouTube-Viewer:** a view bot (proxy rotation, fingerprint spoofing, fake traffic sources). Violates YouTube's fake
  engagement policy and Terms; gets videos removed and channels terminated. Must never be used or integrated (item 6).
- **AI video generation as primary visuals (darkzOGx Seedance/Kling/Veo; hypit):** conflicts with real-footage-first for a
  factual documentary channel; generated visuals stay the last-resort tier we already have.
- **Template hook libraries per niche (shorts-pipeline YAML):** our hooks come from measured competitor outliers (W692),
  which is stronger than fixed templates.
- **API auto-upload and cron publishing (darkzOGx, gemini-automation):** user decided manual upload with the Studio sheet.
- **Metachlorian community index:** uploads footage metadata to a public service by default; never enable. A persistent
  cross-episode shot library also conflicts with the no-local-media rule (vectors-only is possible later; W707 showed
  embeddings separate our rejects poorly).
- **Variant batching (hypit), Outcome/ROI studio, multi-provider text routing (darkzOGx):** no benefit over what we have.
- **awesome-faceless:** a tool list; nothing new for our stack (Fish Audio, vidIQ, Studio analytics already used).

## Second follow-up (user, same day): Web Media Getter, FootageFlow, Omnirush, Destockd, Laohan Skills
- **Web Media Getter** (connerkward/web-media-getter-skill, MIT; zero-dependency webmedia.py): one query across openverse,
  wikimedia, internetarchive, loc, nasa (+ pexels/pixabay with keys), minimal normalized fields (source, title, url, dl,
  license, type). Every source is already one of our 19 providers, with deeper contracts, rights evidence and paging. Its
  schema has no record dates, so it could not feed the W707 era gate either. Skip.
- **FootageFlow** (xcslys99/FootageFlow, MIT, Swift desktop app for macOS/Windows; first search missed it, user supplied
  the link): 22 media sources + a research mode (Wikipedia, Wikidata, Met, Art Institute of Chicago, Crossref, GDELT);
  editable compound queries, concept-aware reranking (Balanced: every query concept must be supported by metadata),
  "rights unknown" never inferred, duplicate grouping by canonical id + thumbnail fingerprint, per-download .source.json
  sidecars, credits and rights-audit export. Those methods we already have (metadata bands/coverage, fail-closed rights,
  W517 perceptual fingerprints, rights ledger + credits). Not installable into an unattended pipeline (desktop GUI).
  Its source list adds candidates we do not query:
  - DVIDS (US military media, official JSON API, ~1.8M assets, free key by signup; api.dvidshub.net/docs): mostly federal
    works, rights checked per item. HIGH for an engineering-megaprojects channel (Army Corps of Engineers dams, bases,
    bridges, military logistics); pairs with the us-federal-work rights basis below.
  - ESA Multimedia (space imagery; rights vary, many CC BY-SA 3.0 IGO): MEDIUM for space-infrastructure episodes.
  - British Pathe (1896-1976 newsreels, paid licensing): discovery + a licensed route only if the channel buys clips.
  - Free stock (Dareful CC BY 4.0, Mixkit, Coverr, Videvo, Videezy, Mazwai): LOW, redundant with Pexels/Pixabay/Unsplash;
    each has its own licence terms to verify before use.
  - Dailymotion, Vimeo, PeerTube: user uploads with unclear rights: discovery only, skip.
  - Research mode: Crossref already used; GDELT (news-event timelines) and Met/AIC public-domain art: LOW-MEDIUM for the
    research stage.
  Any new provider follows the standing rule: inventory + proposal to the user first; keys added by the user.
- **Omnirush:** already assessed 2026-10-09: its Terms forbid script/API use and it uploads the whole repository and history
  for training. Skip.
- **Destockd:** only a secondary description exists (FedFlix films split into shots by cut detection, visual search, links
  back to archive.org). Our P05 moment index already splits each film by cut and judges scenes. Its real value was pointing
  at FedFlix, which exposed a rights gap (below).
- **Laohan Skills** (hanzhcn/laohan-skills): 16 skills for Chinese Douyin creators (scripts, compliance, keywords, storyboard
  prompts); no b-roll sourcing, visual_need or must_not_imply found, so that claim is unverified. The idea it described
  (factual proof kept apart from generic B-roll) is what our beat claim levels (literal/representative/abstract, W619) and the
  IDEAL/SUBSTITUTE/GENERIC grades already do.

### Finding: US federal works excluded by our Internet Archive rights filter (live probe 2026-10-23)
- IA_ALLOWED_RIGHTS_QUERY admits only items with an allowed licenseurl or possible-copyright-status NOT_IN_COPYRIGHT.
- FedFlix: 13,556 items; 4,698 pass (35%). Hoover/Colorado-related: 72 -> 29. Correctly excluded: CBS / Fox Movietone
  newsreel excerpts (copyrighted). Wrongly excluded: federal works with no licence tag, e.g. Army Signal Corps (RG 111),
  Navy (RG 428), presidential libraries, NTIS Bureau of Reclamation films (gov.ntis.*: 5 dam-related, 1987-1991).
- US federal works are public domain (17 U.S.C. 105). Fix (backlog, high): an item-level "us-federal-work" rights basis that
  requires authoritative evidence, never an identifier guess: for NARA-held items resolve the NARA catalog record (our NARA
  adapter already reads useRestriction) and admit only Unrestricted federal-agency records; for NTIS/gov.* items require a
  federal-agency creator in the IA metadata; donated collections (newsreels, Ford, CBS) stay excluded unless NARA marks them
  unrestricted. Rights ledger records the basis and the evidence URL.
