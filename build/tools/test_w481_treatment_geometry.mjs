#!/usr/bin/env node
import assert from "node:assert/strict";
import { render as renderStill } from "../treatments/still-motion.mjs";
import { render as renderCallout } from "../treatments/callout.mjs";

function stillTween(timeline, role) {
  const pattern = role === "bg"
    ? /tl\.fromTo\(bg,\{scale:([\d.]+),x:([-\d.]+),y:([-\d.]+)\},\{scale:([\d.]+),x:([-\d.]+),y:([-\d.]+)/
    : /tl\.fromTo\(fg,\{opacity:0,scale:([\d.]+),x:([-\d.]+),y:([-\d.]+)\},\{opacity:1,scale:([\d.]+),x:([-\d.]+),y:([-\d.]+)/;
  const match = timeline.match(pattern);
  assert.ok(match, `${role} has an authored transform tween`);
  return match.slice(1).map(Number);
}

for (const canvas of [{ width: 1920, height: 1080 }, { width: 1080, height: 1920 }, { width: 640, height: 360 }]) {
  for (const focus of [{ x: .29, y: .28, w: .25, h: .34 }, { x: 0, y: 0, w: .04, h: .04 }, { x: .96, y: .96, w: .04, h: .04 }]) {
    const output = renderStill({
      params: { variant: "parallax", focus, foregroundFile: "foreground.png", maskConfidence: .9, imageWidth: canvas.width, imageHeight: canvas.height },
      media: { file: "background.png" }, beat: { id: "geometry", durationSec: 4 }, canvas,
    });
    const origin = output.css.match(/transform-origin:([\d.]+)% ([\d.]+)%/);
    assert.ok(origin, "the layer transform origin is explicit");
    const pivots = [Number(origin[1]) / 100, Number(origin[2]) / 100];
    const bg = stillTween(output.timeline, "bg"), fg = stillTween(output.timeline, "fg");
    for (const [role, values] of [["background", bg], ["foreground", fg]]) {
      for (let sample = 0; sample <= 1000; sample += 1) {
        const t = sample / 1000;
        const scale = values[0] + (values[3] - values[0]) * t;
        for (const [axis, extent, start, end, pivot] of [["x", canvas.width, values[1], values[4], pivots[0]], ["y", canvas.height, values[2], values[5], pivots[1]]]) {
          const translation = start + (end - start) * t;
          const boxLeft = -.02 * extent, boxWidth = 1.04 * extent, originPx = boxWidth * pivot;
          const usableLeft = boxLeft + translation + originPx * (1 - scale) + boxWidth * .06 * scale;
          const usableRight = boxLeft + translation + originPx * (1 - scale) + boxWidth * .94 * scale;
          assert.ok(usableLeft <= -10 && usableRight >= extent + 10,
            `${role} ${axis} source interior must cover frame at ${t}: ${usableLeft}, ${usableRight}, ${extent}`);
        }
      }
    }
    assert.ok(fg[0] - bg[0] >= .035, "parallax layers retain visible scale separation");
  }
}

const canvas = { width: 1920, height: 1080 };
const target = { x: 498 / 1920, y: 318 / 1080, w: 364 / 1920, h: 364 / 1080 };
for (const variant of ["highlight", "underline", "circle", "arrow", "dim-surround"]) {
  const output = renderCallout({ params: { variant, target, label: "Named detail" }, media: { file: "source.png", width: 1920, height: 1080 }, beat: { id: variant, durationSec: 4 }, canvas });
  const pose = output.timeline.match(/tl\.fromTo\(trCamera,\{[^}]+\},\{scale:([\d.]+),x:([-\d.]+),y:([-\d.]+)/);
  const leader = output.html.match(/class="callout-(?:leader|arrow)" x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/);
  const label = output.html.match(/class="callout-label" transform="translate\(([\d.]+) ([\d.]+)\)"><rect width="([\d.]+)" height="([\d.]+)"/);
  assert.ok(pose && leader && label, `${variant} emits a camera pose, visible leader, and label`);
  const [scale, tx, ty] = pose.slice(1).map(Number);
  const [x1, y1, x2, y2] = leader.slice(1).map(Number);
  const [labelX, labelY, labelW, labelH] = label.slice(1).map(Number);
  const projectX = x => tx + x * scale, projectY = y => ty + y * scale;
  assert.ok(projectX(labelX) >= canvas.width * .06 - .1 && projectX(labelX + labelW) <= canvas.width * .94 + .1, `${variant} label fits horizontal safe area`);
  assert.ok(projectY(labelY) >= canvas.height * .06 - .1 && projectY(labelY + labelH) <= canvas.height * .94 + .1, `${variant} label fits vertical safe area`);
  for (const [x, y] of [[x1, y1], [x2, y2]]) {
    assert.ok(projectX(x) >= canvas.width * .06 - .1 && projectX(x) <= canvas.width * .94 + .1, `${variant} connector x fits safe area`);
    assert.ok(projectY(y) >= canvas.height * .06 - .1 && projectY(y) <= canvas.height * .94 + .1, `${variant} connector y fits safe area`);
  }
  assert.ok(labelX + labelW <= target.x * canvas.width || labelX >= (target.x + target.w) * canvas.width || labelY + labelH <= target.y * canvas.height || labelY >= (target.y + target.h) * canvas.height,
    `${variant} label does not cover subject`);
  assert.ok(Math.hypot(x2 - x1, y2 - y1) >= 60, `${variant} connector is long enough to read`);
}

console.log("test_w481_treatment_geometry: PASS (full parallax tween coverage and five camera-safe callout connectors)");
