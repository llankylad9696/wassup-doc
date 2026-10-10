# W462 craft rubric pack — research + design (director, 2026-10-10; parallel to EP001, plan/ writes only)

Kind: architecture

User request (verbatim): "would our system benefit from building skills for the system to use grounded in real infromation,
like john lasseters principles of animation or books and resources from internet archive like the five C's of
cinemetography mascelli etc ... Even our scripting etc if we can find sources that help with storytelling and retention
methods etc, sfx, anything that will teach the system how to improve on all the steps ... i just want the best system that
will work niche to niche, channel to channel, episode to episode". Director answer: yes, as compact testable rubrics.

You are the architect (Astra). Network allowed. Deliver under plan/orders/W462/rubrics/ (no other writes, no commits):
1. One rubric per P stage family: script+retention (P01-area), storyboard/shot design, editing/pacing, motion graphics
   (Lasseter 1987 SIGGRAPH twelve principles applied to motion design), sound/SFX/music, narration delivery, packaging
   (defer to measured outlier patterns). 1-2 pages each, rules written in OUR OWN WORDS (no quotations over 15 words,
   never reproduce copyrighted text), each rule: id, rule, why, how to check it (machine-checkable or reviewer question),
   applies-to stage ids, and citation (author, title, year, URL if lawful/free; note public-domain vs in-copyright).
   Candidate sources: Mascelli Five C's, Block The Visual Story, Murch In the Blink of an Eye, McKee Story, Snyder Save
   the Cat, Harmon story circle, Sonnenschein Sound Design, Chion Audio-Vision, Lasseter 1987, Thomas & Johnston, public
   YouTube retention research. Verify each citation exists; never invent.
2. Two layers: universal craft rules + a per-channel style override contract (where it lives in channels/<slug>, schema).
3. Integration design: inspect the current prompt builders and review gates (grep build/tools/lib for P01/P07-P09/P12
   prompts and review rubrics), name exactly where each rubric is injected (cache-friendly prefix, token budget per
   stage, lean-Opus rule) and how review scores feed back; plus a later retention-data loop that retires weak rules.
4. A frozen implementation split (<=3 Luna orders) with Files: and Acceptance: lines, to run after EP001.
