# W769 collection review: Remotion official contract (director checklist, 2026-10-26)

User 2026-10-26: "the same goes for remotion" (follow the official docs as a top professional). Sources: remotion.dev/docs/ssr-node,
remotion.dev/docs/flickering, installed remotion-* skills. Each item must hold in the W769 code before collection; a gap becomes
a W769 follow-up order, never an accepted defect.

- [ ] bundle() once per intake ref, serveUrl reused for every render (cached by identity)
- [ ] selectComposition({serveUrl,id,inputProps}) then renderMedia({composition,serveUrl,codec,outputLocation,inputProps})
      with the SAME inputProps in both calls
- [ ] duration/size from the composition's calculated metadata (calculateMetadata), not hardcoded
- [ ] props validated against the composition's zod schema before render; defaults from defaultProps
- [ ] explicit browserExecutable to both calls (no auto-download); GL/encoder chosen by probe
- [ ] determinism: qualification flags Math.random (random() is the allowed form), CSS animations/transitions, Date/now,
      requestAnimationFrame, background-image/mask-image animation; frames compared across two renders
- [ ] assets via Img/OffthreadVideo/Audio/staticFile; async data behind delayRender; fonts loaded before render
- [ ] no network during render (isolation equal to HyperFrames qualification)
- [ ] provenance per layer: package/repo, ref, licence (Remotion Free License grant or MIT/MIT-0), props hash
