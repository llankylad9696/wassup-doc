# W448 treatment requalification round 3 (director decisions 2026-10-09)

Input: branch worktree-agent-a3a3c8e9fc39a23c9 (e26249f map seam check judges the whole extract boundary + test;
1b9f704 callout arrow fix). Do NOT merge these alone: any change to render_treatment_fixture.mjs re-hashes
qualification inputs and stales every committed qualification. Land them in the same series as a full fixture
run + publish_treatment_qualification.mjs, and only publish if no currently-qualified treatment drops
(today 55 PASS / 7 BLOCKED).

Decisions (architect):
1. still-motion S27 false fail (photo's own dark curtain read as a black source border; pixel border check found 0
   border pixels) -> swap the parallax fixture photo for one without dark edges (W24 follow-up); no S27 override.
2. match-cut, light-sweep-pass: fixture frames are genuinely static at the sampled times -> repair the catalog
   fixture so the transition/stripe is mid-motion at the sampled frames (fixture defect, not a reason to drop).
3. callout: real design weakness -> label must be visibly connected to the subject (leader line from label edge
   to subject bbox) and the arrow variant must point from the label's side.
4. scroll-camera-story: ghosted duplicate heading text at 90% + label layout shift -> real bug, fix.
5. us-map, us-map-flow: fixture draws one dark polygon -> fixture needs real US state geography + values + legend
   (ties to the map tile/style/font bundle, W434 F1).
6. map-choropleth: PASS after the seam fix -> publish with the round.
7. video, evidence-card: no fixture rows. `video` is handled by W444 (transparent subcomposition video treatment
   module + fixture + qualification; inventory filters treatment options by candidate media kind so video
   candidates never get image-only treatments; P11 audit checks excerpt visibility). evidence-card needs a fixture row.
