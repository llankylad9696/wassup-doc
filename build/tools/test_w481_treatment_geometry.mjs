#!/usr/bin/env node
import assert from "node:assert/strict";
import { render as renderStill } from "../treatments/still-motion.mjs";
import { render as renderCallout } from "../treatments/callout.mjs";
import { computeCalloutLabelLayout, computeScaleLayout, render as renderObject3d } from "../treatments/object-3d.mjs";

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
  assert.ok(Math.abs(x1 - labelX) < .1 || Math.abs(x1 - labelX - labelW) < .1 || Math.abs(y1 - labelY) < .1 || Math.abs(y1 - labelY - labelH) < .1,
    `${variant} connector starts on a label edge`);
  assert.ok(Math.hypot(x2 - x1, y2 - y1) >= 60, `${variant} connector is long enough to read`);
  if (variant === "arrow") {
    const box = { left: target.x * canvas.width, right: (target.x + target.w) * canvas.width, top: target.y * canvas.height, bottom: (target.y + target.h) * canvas.height };
    assert.ok(x2 >= box.left && x2 <= box.right && y2 >= box.top && y2 <= box.bottom, "arrow tip enters target edge zone");
    const edgeInset = Math.min(x2 - box.left, box.right - x2, y2 - box.top, box.bottom - y2);
    assert.ok(edgeInset >= 24 && edgeInset <= Math.min(box.right - box.left, box.bottom - box.top) * .12,
      "arrow tip stays in the target edge zone and survives fourfold reduction");
    assert.match(output.html, /class="callout-arrow"[^>]*stroke-width="12"/);
    assert.match(output.html, /markerWidth="30" markerHeight="30"/);
    assert.ok(labelX + labelW <= box.left, "left-side subject uses open left gutter for its label");
  }
  const sourceDetail = { x: 1110, y: 420, w: 590, h: 120 };
  assert.ok(labelX + labelW <= sourceDetail.x || labelX >= sourceDetail.x + sourceDetail.w || labelY + labelH <= sourceDetail.y || labelY >= sourceDetail.y + sourceDetail.h,
    `${variant} label clears the other salient fixture content`);
}

const unlabelledArrow = renderCallout({ params: { variant: "arrow", target }, media: { file: "source.png", width: 1920, height: 1080 }, beat: { id: "unlabelled-arrow", durationSec: 4 }, canvas });
assert.match(unlabelledArrow.html, /class="callout-arrow"[^>]*stroke-width="12"[^>]*marker-end="url\(#callout-arrow-/, "an arrow without a label still has a visible shaft and head");

const sequenceTargets = [target, { x: .56, y: .36, w: .13, h: .2 }, { x: .74, y: .60, w: .12, h: .16 }];
const sequence = renderCallout({ params: { variant: "circle", target: sequenceTargets[0], label: "First", sequence: sequenceTargets.slice(1).map((entry, index) => ({ target: entry, label: `Next ${index}` })) }, media: { file: "source.png", width: 1920, height: 1080 }, beat: { id: "sequence", durationSec: 6 }, canvas });
const boxes = [...sequence.html.matchAll(/class="callout-label" transform="translate\(([\d.]+) ([\d.]+)\)"><rect width="([\d.]+)" height="([\d.]+)"/g)].map(match => ({ x: +match[1], y: +match[2], w: +match[3], h: +match[4] }));
assert.equal(boxes.length, sequenceTargets.length);
for (let index = 0; index < boxes.length; index += 1) {
  const box = boxes[index];
  for (const other of [...sequenceTargets.map(entry => ({ x: entry.x * canvas.width, y: entry.y * canvas.height, w: entry.w * canvas.width, h: entry.h * canvas.height })), ...boxes.filter((_, item) => item !== index)]) {
    assert.ok(box.x + box.w <= other.x || box.x >= other.x + other.w || box.y + box.h <= other.y || box.y >= other.y + other.h,
      `label ${index} does not intersect a target or another label`);
  }
}

const objectCallouts = renderObject3d({ params: { variant: "callouts", callouts: [{ label: "Vertex", point: [0, .5, 0] }], proceduralFallback: true, reconstruction: true, reconstructionLabel: "Illustrative reconstruction" }, beat: { id: "object-label", durationSec: 4 }, canvas });
const objectScale = renderObject3d({ params: { variant: "scale", modelDimensions: { heightMeters: 2 }, referenceHeightMeters: 1.75, proceduralFallback: true, reconstruction: true, reconstructionLabel: "Illustrative reconstruction" }, beat: { id: "object-scale", durationSec: 4 }, canvas });
for (const [name, css, selector] of [["Vertex", objectCallouts.css, "object3d-callout"], ["scale indicator", objectScale.css, "object3d-scale-labels"]]) {
  const rule = css.match(new RegExp(`\\.${selector}\\{[^}]*font-size:clamp\\((\\d+)px,([\\d.]+)vw,(\\d+)px\\)`));
  assert.ok(rule, `${name} has a bounded font rule`);
  for (const frameWidth of [1080, 1920]) assert.ok(Math.min(+rule[3], Math.max(+rule[1], frameWidth * +rule[2] / 100)) >= 28, `${name} is at least 28 px at ${frameWidth}px`);
}
for (const side of ["left", "right"]) {
  const placed = [];
  for (const anchorY of [180, 190, 900]) {
    const box = computeCalloutLabelLayout({ width: 1920, height: 1080, anchorX: 900, anchorY, labelWidth: 310, labelHeight: 72, side, occupied: placed });
    assert.ok(box, `${side} has room for a measured callout label`);
    assert.ok(box.x >= 1920 * .05 && box.x + box.w <= 1920 * .95 && box.y >= 1080 * .05 && box.y + box.h <= 1080 * .95, `${side} label is title-safe`);
    assert.equal(box.endX, side === "left" ? box.x + box.w : box.x, "connector joins the label edge");
    for (const previous of placed) assert.ok(box.y + box.h <= previous.y || box.y >= previous.y + previous.h, "measured labels do not overlap");
    placed.push(box);
  }
}
for (const projectedBounds of [{ left: 480, right: 1160, top: 210, bottom: 900 }, { left: 410, right: 1370, top: 150, bottom: 940 }, { left: 350, right: 1290, top: 110, bottom: 965 }]) {
  const layout = computeScaleLayout({ projectedBounds, width: 1920, height: 1080, widgetWidth: 350, labelHeight: 96, objectHeightMeters: 2, referenceHeightMeters: 1.75 });
  assert.ok(layout, "scale label has room beside the projected model");
  assert.ok(layout.bounds.left >= 1920 * .05 && layout.bounds.right <= 1920 * .95 && layout.bounds.top >= 1080 * .05 && layout.bounds.bottom <= 1080 * .95,
    "scale indicator including its shadow stays title-safe through zoomed positions");
}

console.log("test_w481_treatment_geometry: PASS (parallax coverage, callout arrow/labels, object labels and scale margin)");
