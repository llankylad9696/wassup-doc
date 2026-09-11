#!/usr/bin/env node
// Deterministic, no-egress proof for chapter HTML/CSS asset-reference safety.
// This suite is intentionally synthetic: it does not require a rendered episode,
// AWS credentials, a provider call, or a generated evidence receipt.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanChapterAssetReferences, assertSafeChapterAssetReferences, stagingRelativePath } from "./lib/render_asset_references.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "render-asset-preflight-"));
try {
  // This is an asset-graph fixture, not a qualification episode. Keep its
  // directory identity episode-neutral so the blueprint sweep cannot mistake
  // a readable synthetic path for a production default.
  const fixtureEpisode = "asset-preflight-fixture";
  const chapterDir = path.join(root, "videos", fixtureEpisode, "chapters", "ch0_open");
  const episodeAssets = path.join(root, "videos", fixtureEpisode, "assets");
  const episodeFonts = path.join(root, "videos", fixtureEpisode, "fonts");
  fs.mkdirSync(path.join(episodeAssets, "nested"), { recursive: true });
  fs.mkdirSync(episodeFonts, { recursive: true });
  fs.mkdirSync(chapterDir, { recursive: true });
  for (const file of [
    path.join(episodeAssets, "theme.css"),
    path.join(episodeAssets, "photo.png"),
    path.join(episodeAssets, "bg.png"),
    path.join(episodeAssets, "nested", "hero.png"),
    path.join(episodeFonts, "brand.woff2"),
  ]) fs.writeFileSync(file, "fixture");

  // The stylesheet is the important part of this fixture: both cloud wrappers
  // used to stage HTML references only, which missed URLs nested in external CSS.
  fs.writeFileSync(path.join(episodeAssets, "theme.css"), `
    @import "./palette.css";
    .hero { background-image: url("./nested/hero.png"); }
    @font-face { font-family: Brand; src: url("../fonts/brand.woff2"); }
  `);
  fs.writeFileSync(path.join(episodeAssets, "palette.css"), `.accent { background-image: url("./bg.png"); }`);
  fs.writeFileSync(path.join(chapterDir, "index.html"), `
    <link rel="stylesheet" href="../../assets/theme.css">
    <img src="../../assets/photo.png">
    <div style="background-image:url('../../assets/bg.png')"></div>
  `);

  const clean = assertSafeChapterAssetReferences({ chapterDir, projectRoot: root });
  assert.equal(clean.errors.length, 0, "valid HTML + recursively referenced CSS must pass");
  assert.ok(clean.filesScanned.some(file => file.endsWith(path.join("assets", "theme.css"))), "external CSS must be scanned recursively");
  assert.ok(clean.references.some(row => row.reference.includes("brand.woff2")), "font URL nested in CSS must be resolved");
  assert.ok(clean.references.some(row => row.reference.includes("nested/hero.png")), "nested image URL in CSS must be resolved");
  assert.ok(clean.references.some(row => row.reference.includes("palette.css")), "@import stylesheet must be resolved recursively");
  assert.ok(clean.references.every(row => /^[a-f0-9]{64}$/.test(row.sha256)), "every staged reference must carry a valid content hash");
  const heroRow = clean.references.find(row => row.reference.includes("nested/hero.png"));
  assert.equal(stagingRelativePath({ row: heroRow, chapterDir, projectRoot: root }).replaceAll("\\", "/"), "assets/nested/hero.png", "episode-local shared asset keeps the canonical assets/** staging path");

  fs.appendFileSync(path.join(episodeAssets, "theme.css"), `\n.root { background-image: url("/assets/bg.png"); }\n.escape { background-image: url("../../../../outside-css.png"); }\n`);
  const unsafeCss = scanChapterAssetReferences({ chapterDir, projectRoot: root });
  assert.ok(unsafeCss.errors.some(error => error.code === "root-relative" && error.reference === "/assets/bg.png"), "root-relative CSS asset URL must fail closed");
  assert.ok(unsafeCss.errors.some(error => error.code === "out-of-tree" && error.reference === "../../../../outside-css.png"), "out-of-tree CSS asset URL must fail closed");
  fs.writeFileSync(path.join(episodeAssets, "theme.css"), `\n    .hero { background-image: url("./nested/hero.png"); }\n    @font-face { font-family: Brand; src: url("../fonts/brand.woff2"); }\n  `);

  fs.writeFileSync(path.join(chapterDir, "index.html"), `<img src="/assets/photo.png"><img src="../../../../../outside.png">`);
  const unsafe = scanChapterAssetReferences({ chapterDir, projectRoot: root });
  assert.ok(unsafe.errors.some(error => error.code === "root-relative" && error.reference === "/assets/photo.png"), "root-relative /assets URL must fail closed");
  assert.ok(unsafe.errors.some(error => error.code === "out-of-tree"), "dot-dot URL escaping project root must fail closed");
  assert.throws(() => assertSafeChapterAssetReferences({ chapterDir, projectRoot: root }), /asset-reference preflight failed/);

  // The staging wrappers are deliberately not invoked here (that would require
  // AWS and mutate render state).  Their current HTML-only extraction is audited
  // by the clean fixture above: any caller that stages only `index.html` refs will
  // omit `brand.woff2`/`nested/hero.png`, so it must adopt this recursive preflight.
  console.log(`asset-reference preflight PASS (${clean.references.length} local refs; ${clean.filesScanned.length} files scanned)`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
