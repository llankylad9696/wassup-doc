#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {resolveMediaTool} from "./lib/media_tool_resolver.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const generator=fs.readFileSync(path.join(root,"build","gen.mjs"),"utf8");
const renderer=fs.readFileSync(path.join(root,"build","tools","render_chapter.mjs"),"utf8");

assert.match(generator,/resolveMediaTool\("ffprobe"\)\.path/);
assert.doesNotMatch(generator,/ffprobe-static["'],\s*["']bin["'],\s*["']win32/);
assert.match(renderer,/resolveMediaTool\("ffmpeg"\)/);
assert.match(renderer,/resolveMediaTool\("ffprobe"\)/);
assert.match(renderer,/FFMPEG_PATH:FFMPEG\.path/);
assert.match(renderer,/FFPROBE_PATH:FFPROBE\.path/);
assert.doesNotMatch(renderer,/sh\("ffprobe"/);

const override=resolveMediaTool("ffprobe",{FFPROBE_PATH:process.execPath});
assert.equal(override.path,process.execPath);
assert.equal(override.source,"FFPROBE_PATH");
assert.throws(()=>resolveMediaTool("ffmpeg",{FFMPEG_PATH:path.join(root,"definitely-missing-ffmpeg")}),/existing file/);
console.log("generator/render media-tool resolution tests passed");
