export const TREATMENT_LADDER_STATUS = Object.freeze({
  RESOLVED: "resolved",
  PROVISIONAL: "provisional",
  HELD_AT_ROLE_FLOOR: "held-at-role-floor",
  QUEUED_FOR_REVIEW: "queued-for-review",
  QUEUED_FOR_TERMINAL_REVIEW: "queued-for-terminal-review",
  BLOCKED_BY_ROLE_FLOOR: "blocked-by-role-floor",
});

export const TREATMENT_LADDER_VISUAL_CLASS = Object.freeze({
  FOOTAGE: "footage",
  STILL_MOTION: "still-motion",
  PHOTO_BACKED_DESIGN: "photo-backed-design",
  DESIGNED: "designed",
  GENERATED: "generated",
  HELD: "held",
  QUEUED_FOR_REVIEW: "queued-for-review",
  QUEUED_FOR_TERMINAL_REVIEW: "queued-for-terminal-review",
  BLOCKED: "blocked",
});
