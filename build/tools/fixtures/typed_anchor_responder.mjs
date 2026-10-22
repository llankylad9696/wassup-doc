// Test responder for the script-anchors authoring task (2026-10-22): grounded labels drawn from each beat's own narration, plus
// the first year its cited claims state, so groundTypedAnchors and the episode coverage check exercise real behaviour.
export function typedAnchorReply(user) {
  const {beats} = JSON.parse(user);
  return JSON.stringify({beats: beats.map(beat => {
    const words = String(beat.narration ?? "").match(/[A-Za-z]{4,}/gu) || [];
    const year = String(beat.citedClaims ?? "").match(/\b[12]\d{3}\b/u)?.[0];
    return {beatId: beat.beatId, orgs: [], people: [], places: words.slice(0, 1), dates: year ? [`Year ${year}`] : [], objects: words.slice(1, 2), actions: words.slice(2, 3)};
  })});
}
