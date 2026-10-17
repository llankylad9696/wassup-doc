// Shared camera-dolly-zoom qualification scene (2026-10-17). A dolly zoom needs a source whose subject is naturally small in frame:
// padding a real photo to shrink its subject only adds fake content the camera must not show (catalog_adopted.mjs contentBounds),
// so both treatment fixtures use this synthetic scene instead: a textured landscape with a tower subject at ~40% of the frame, its
// alpha cutout and a depth map, all 1920x1080. A 12 px green sentinel stroke on the image edge makes any edge reveal visible.
import sharp from "sharp";

const W = 1920, H = 1080;
const SUBJECT = Object.freeze({x: 820, y: 330, w: 280, h: 430}); // tower body + roof, px

function towerShape() {
  const {x, y, w, h} = SUBJECT;
  const roofH = 110;
  return `<path d="M${x - 20} ${y + roofH} L${x + w / 2} ${y} L${x + w + 20} ${y + roofH} Z" fill="#7A2E1F"/>` +
    `<rect x="${x}" y="${y + roofH}" width="${w}" height="${h - roofH}" fill="#C9B79C"/>` +
    Array.from({length: 4}, (_, row) => Array.from({length: 3}, (_, col) =>
      `<rect x="${x + 36 + col * 78}" y="${y + roofH + 34 + row * 70}" width="46" height="44" fill="#2E3B4A"/>`).join("")).join("") +
    `<rect x="${x + 112}" y="${y + h - 86}" width="56" height="86" fill="#3B2A1E"/>`;
}

export function dollySceneSvg() {
  const hills = Array.from({length: 7}, (_, i) => `<ellipse cx="${i * 330}" cy="${790 + (i % 2) * 30}" rx="420" ry="${150 + (i % 3) * 30}" fill="${["#4E6B3A", "#587A41", "#476334"][i % 3]}"/>`).join("");
  const trees = Array.from({length: 26}, (_, i) => { const tx = 40 + i * 74, ty = 860 + ((i * 37) % 90); return `<path d="M${tx} ${ty} l26 -70 l26 70 Z" fill="#2F4A2A"/>`; }).join("");
  return `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#6FA3D6"/><stop offset="1" stop-color="#DCE9F2"/></linearGradient>` +
    `<pattern id="grass" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="24" height="24" fill="#5E8446"/><path d="M0 24 L6 10 L12 24 M12 24 L18 8 L24 24" stroke="#4A6B36" stroke-width="2" fill="none"/></pattern></defs>` +
    `<rect width="${W}" height="${H}" fill="url(#sky)"/><circle cx="1560" cy="190" r="70" fill="#FFF3C4"/>${hills}<rect y="760" width="${W}" height="${H - 760}" fill="url(#grass)"/>${trees}${towerShape()}` +
    `<rect x="6" y="6" width="${W - 12}" height="${H - 12}" fill="none" stroke="#00FF00" stroke-width="12"/></svg>`;
}

export function dollyForegroundSvg() {
  return `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${towerShape()}</svg>`;
}

export function dollyDepthSvg() {
  const {x, y, w, h} = SUBJECT;
  return `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="d" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#151515"/><stop offset="1" stop-color="#9A9A9A"/></linearGradient></defs>` +
    `<rect width="${W}" height="${H}" fill="url(#d)"/><rect x="${x - 20}" y="${y}" width="${w + 40}" height="${h}" fill="#EDEDED"/></svg>`;
}

/** Writes source/foreground/depth PNGs to the given paths; returns the normalized subject target (alpha bounds of the cutout). */
export async function writeDollyScene({sourceFile, foregroundFile, depthMapFile}) {
  await sharp(Buffer.from(dollySceneSvg())).png().toFile(sourceFile);
  await sharp(Buffer.from(dollyForegroundSvg())).png().toFile(foregroundFile);
  await sharp(Buffer.from(dollyDepthSvg())).png().toFile(depthMapFile);
  const {data, info} = await sharp(foregroundFile).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  let left = info.width, top = info.height, right = -1, bottom = -1;
  for (let py = 0; py < info.height; py += 1) for (let px = 0; px < info.width; px += 1) {
    if (data[(py * info.width + px) * info.channels + 3] > 0) { left = Math.min(left, px); top = Math.min(top, py); right = Math.max(right, px); bottom = Math.max(bottom, py); }
  }
  if (right < left) throw new Error("dolly scene foreground has no opaque pixels");
  // The sentinel stroke is not content: the camera window stays inside it.
  return {target: {x: left / info.width, y: top / info.height, w: (right - left + 1) / info.width, h: (bottom - top + 1) / info.height},
    contentBounds: {x: 12 / W, y: 12 / H, w: (W - 24) / W, h: (H - 24) / H}};
}
