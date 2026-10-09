# W445 render speed: chapter root opts out of timeline polling (director fix, 2026-10-09)

Problem: emitPChapter (lib/p_render_adapters.mjs) roots carry data-composition-id but no GSAP timeline is ever
registered (no treatment uses GSAP), so HyperFrames pollSubCompositionTimelines waited the full 45 s
sub_timeline_readiness_timeout in every capture session (7 x ~46 s logged in the W437 A1 proof render: 2 m 54 s for 6 s).
Fix: root gets `data-no-timeline` and `data-duration` (presentationEndMs - presentationStartMs, seconds). data-duration
is required: with data-no-timeline alone HyperFrames compiles duration 0 ("would produce a black video").
Evidence (GPU, same 6 s fair-use fixture chapter): poll ready in ~1.3 s per session; render 50.2 s (38.4 s second run)
vs 2 m 54 s; frames show source second 7 at t=0.1 and 9 at t=2.1 (in-point intact), credit visible.
Guard: test_p11_render_route.mjs asserts the root attributes in the emitter source.
