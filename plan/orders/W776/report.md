# W776 report

- Completed the ten-concept motion gate map in `plan/orders/W776/facts.md` with stage placement, timeline-vs-MP4 measurement boundary, current checks/config thresholds, documentary false-positive examples, and treatment-exemption limits.
- Confirmed existing assembled-render coverage: black runs (profile limit 0.05 s) and freeze runs (one-second detector/minimum, one-second maximum) are measured on chapter and final MP4s. Static-span metadata can exempt fully covered declared holds within their caps in the P11 chapter oracle; P12 final-file QA does not receive that resolver and still enforces its one-second limit.
- Reviewed pinned HyperFrames CLI 0.8.200 help and the local CLI skill docs. Snapshot emits PNGs and timestamps; check reports sampled issue boxes, not full per-element trajectories. No complete checked-in P11 composition fixture was available, so no sample box series was claimed or produced.
- Files changed: `plan/orders/W776/facts.md`, `plan/orders/W776/report.md` only. No engine/channel file changed. No tests run (not requested).
- Validation: a whitespace scan found no trailing-whitespace lines. `git status --short` showed only the two new files under `plan/orders/W776/`; ordinary `git diff --stat` omits untracked files, so the status path check is the evidence for the allowed write set. No files were staged.
