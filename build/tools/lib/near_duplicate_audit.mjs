export function* nearDuplicateThumbPairs(thumbs, {threshold = 6, sameReviewedSource = () => false} = {}) {
  for (let a = 0; a < thumbs.length; a++) for (let b = a + 1; b < thumbs.length; b++) {
    let sum = 0;
    const n = Math.min(thumbs[a].t.length, thumbs[b].t.length);
    for (let i = 0; i < n; i++) sum += Math.abs(thumbs[a].t[i] - thumbs[b].t[i]);
    const mad = sum / n;
    if (mad < threshold && !sameReviewedSource(thumbs[a].rel, thumbs[b].rel)) yield {a, b, mad};
  }
}
