const overlap = (a, b) => a.l < b.l + b.w && a.l + a.w > b.l && a.t < b.t + b.h && a.t + a.h > b.t;
const timeOverlap = (a, b) => a.start < b.start + b.dur && a.start + a.dur > b.start;

export function validateSourceCreditPlacement(row = {}, {canvasWidth = 1920, canvasHeight = 1080, titleSafeInsetPx = 192, bottomSafeInsetPx = 164, captionQuietZoneY = 930} = {}) {
  const errors = [];
  if (row.layoutRole !== "source-credit") errors.push("source credit layout role is missing");
  if (row.creditPosition !== "bottom-left") errors.push("source credit must use the lower-left position");
  if (![row.l, row.t, row.w, row.h, row.start, row.dur].every(Number.isFinite) || row.w <= 0 || row.h <= 0 || row.dur <= 0) errors.push("source credit geometry and timing must be finite and positive");
  else {
    if (row.l < titleSafeInsetPx || row.l + row.w > canvasWidth - titleSafeInsetPx || row.t < 0 || row.t + row.h > canvasHeight) errors.push("source credit exceeds the title-safe frame");
    if (canvasHeight - (row.t + row.h) < bottomSafeInsetPx) errors.push("source credit enters the configured bottom safe margin");
    if (row.t + row.h > captionQuietZoneY) errors.push("source credit enters the caption quiet zone");
  }
  if (!/^CREDIT:\s*\S/i.test(String(row.text || ""))) errors.push("source credit label text is missing");
  return errors;
}

export function sourceCreditCollisionErrors(rows = []) {
  const errors = [];
  const credits = rows.filter(row => row.sourceCredit === true);
  for (const credit of credits) for (const other of rows) {
    if (other === credit || other.sourceCredit === true || !timeOverlap(credit, other) || !overlap(credit, other)) continue;
    errors.push(`${credit.id} collides with ${other.id} during its visible interval`);
  }
  return errors;
}

export function renderedSourceCreditCoverageErrors(requiredVideos = [], creditPlacements = []) {
  const errors = [];
  for (const video of requiredVideos) {
    const label = video.id || video.creditFor || "third-party video";
    if (video.creditRequired !== true) errors.push(`${label}: third-party source-credit marker is missing`);
    if (video.muted !== true || video.sourceAudioPolicy !== "stripped") errors.push(`${label}: source audio is not stripped from the rendered video`);
    const matching = creditPlacements.find(row => row.creditFor === video.creditFor && row.sourceCredit === true
      && row.creditPosition === "bottom-left" && /^CREDIT:\s*\S/i.test(String(row.text || ""))
      && Math.abs(Number(row.start) - Number(video.start)) <= 0.001
      && Math.abs(Number(row.dur) - Number(video.dur)) <= 0.001);
    if (!matching) errors.push(`${label}: full-duration lower-left CREDIT label is missing`);
  }
  return errors;
}
