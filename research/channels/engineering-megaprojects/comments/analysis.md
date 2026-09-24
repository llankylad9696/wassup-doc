# Competitor comment analysis

## Coverage and limits

Collected top-sorted public comments from 25 selected videos: ten best-outlier videos and fifteen recent representative videos across the fifteen competitor profiles. The repository-pinned yt-dlp 2026.06.09 ran without cookies or login, with a 100-comment cap per video and no retry on provider errors. Twenty-four videos returned comments; one returned none. The corpus has 1,345 comments, 266,777 bytes, and 24 distinct video IDs. Each JSONL row contains only `text`, `likes`, and `video_id`; no author fields are retained. UTF-8 and row shape were checked, with no suspicious replacement/mojibake patterns.

This is a bounded top-comment sample, not a census of all comments. Counts below are phrase/keyword matches and can overlap. A match does not prove that a factual allegation is true. Comment text alone does not identify a channel owner, reply, or commenter, so correction attribution is sometimes uncertain.

## 1. Topic requests and named project signals

Only one explicit “more videos” request was detected, and it did not name a project: “Anyone else feel like they could watch 10 more videos about this project? It’s so captivating!” (5 likes, on the Nepal dam sample). No direct, named “cover this next” requests appeared in the strict request scan, so there is not a defensible top ten list of requests.

Useful discussion signals, reported separately from requests:

| Signal | Comments | Videos | Likes | Read |
|---|---:|---:|---:|---|
| Beavers and nature-based watershed repair | 59 | 4 | 1,306 | Strongest follow-up angle. Viewers repeatedly compare engineered check dams/tires with beaver reintroduction and watershed restoration. |
| Three Gorges Dam | 23 | 3 | 80 | Mostly discussion under a video about the dam. One viewer asks, “I wonder about 3 gorges dam?” (5 likes); this is a topic query, not a direct request. |
| Wastewater and maintenance in supertalls | 12 | 5 | 559 | Viewers focus on operations, lifecycle costs, sewage, and whether the building remains usable. |
| Environmental and local community costs | 9 | 6 | 445 | Comments discuss ecological disruption, fishing communities, and small businesses. |
| The Line / NEOM | 5 | 2 | 61 | Named as a comparison to other megaprojects; not a direct request. |
| Great Man-Made River | 2 | 1 | 17 | One comment asks whether it still functions. |
| Roman concrete / Pantheon | 2 | 1 | 10 | A small tangent in the supertall discussion. |

The three-gorges count is driven by comments on a Three Gorges video, so it should not be read as 23 independent requests. `topic_candidates.json` keeps the original topic scores intact and labels comment mentions separately.

## 2. Complaints and praise

| Type | Pattern matches | Videos | Likes on matched comments | Examples / interpretation |
|---|---:|---:|---:|---|
| AI/robotic narration or request for a human narrator | 7 | 3 | 469 | “I wish a real human narrated these stories… I get sucked in because it’s an interesting story, then I’m out after a few minutes” (462 likes). |
| Disputed or allegedly incorrect facts | 8 | 5 | 13 | “YouTube Information is wrong!” (4 likes); treat as a fact-check lead, not a verdict. |
| Wrong or mismatched visuals/maps | 2 | 2 | 3 | A viewer says Mosul and Baghdad were shown in the wrong country; another says unrelated footage was shown. |
| Repetition | 2 | 2 | 77 | One viewer says the narrator repeats points; another says the story did not need to be told three times (73 likes). |
| Fascinating subject and scale (praise) | 24 | 9 | 458 | “This is one of the most ambitious environmental projects I’ve ever heard about. The scale is incredible.” (81 likes). |
| Overall appreciation (praise) | 7 | 5 | 22 | General thanks and “great video” comments. |
| Story and payoff (praise) | 1 | 1 | 9 | One “great story” comment. |
| Depth/useful detail (praise) | 1 | 1 | 31 | A viewer praises the video while adding a detailed CCC/USACE correction. |

No phrase matches appeared for complaints about loud music, a slow intro, clickbait, missing sources, or poor audio. That means “not mentioned in this sample,” not “cleared.”

## 3. Questions viewers ask

The deterministic pass found 168 comments with question marks or interrogative openers across 20 videos. This includes rhetorical jokes and quoted questions. Manually useful examples ask:

- How can a dam handle a storm when it is already full? (11 likes)
- Does the Great Man-Made River still function? (18 likes)
- Why not build another dam upstream on solid ground? (4 likes)
- How many lives were lost building the Three Gorges Dam? (2 likes)
- Will Tuas Mega Port actually run at its stated 65-million-TEU capacity? (2 likes)
- What maintenance and wastewater systems keep a supertall usable over time? (recurring concern; see the 12-comment signal above)

These are useful script questions: explain the operating mechanism, failure conditions, capacity assumptions, maintenance, human cost, and present-day status.

## 4. Factual correction leads

Five comments matched a correction-oriented phrase pattern across three videos (33 likes combined). Manual review found three substantive viewer correction claims and two correction-acknowledgment phrases that may be replies; the sample retains no author or thread metadata to distinguish them. Examples include a 31-like claim about CCC/USACE roles, a 1-like correction of the Sonoran Desert rainfall ranking and “saguaro” pronunciation, and a comment disputing whether a check dam generates power or retains runoff. Verify every claim against primary sources before use; none is treated as established fact here.
