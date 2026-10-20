#!/usr/bin/env node
// Every YouTube yt-dlp invocation selects Node as its JavaScript runtime (yt-dlp deprecated runtime-less extraction).
import assert from "node:assert/strict";
import fs from "node:fs";
import {YT_DLP_JS_RUNTIME_ARGS, withYtDlpJsRuntime} from "./lib/yt_dlp_args.mjs";
import {buildYoutubeReviewExcerptArgs, materializeYoutubeSource} from "./fetch_history_media.mjs";

const hasRuntime = args => args.join("\u0000").includes(YT_DLP_JS_RUNTIME_ARGS.join("\u0000"));
assert.deepEqual([...YT_DLP_JS_RUNTIME_ARGS], ["--js-runtimes", "node"]);
assert.deepEqual(withYtDlpJsRuntime(["--version"]), ["--js-runtimes", "node", "--version"]);
assert.deepEqual(withYtDlpJsRuntime(["--js-runtimes", "deno", "x"]), ["--js-runtimes", "deno", "x"], "an explicit runtime is kept");

const excerpt = buildYoutubeReviewExcerptArgs({url: "https://www.youtube.com/watch?v=abcdefghijk", outputTemplate: "out.%(ext)s", maxSeconds: 9});
assert.ok(hasRuntime(excerpt), "review excerpt download selects the Node runtime");

let captured = null;
await assert.rejects(materializeYoutubeSource("https://www.youtube.com/watch?v=abcdefghijk", "build/runtime/_never/x.mp4", {
  attempts: 1, resolveBin: () => ({cmd: "yt-dlp", pre: []}), sleep: async () => {},
  spawn: (cmd, args) => { captured = args; return {status: 1, stderr: "fixture failure"}; },
}));
assert.ok(captured && hasRuntime(captured), "full source download selects the Node runtime");
fs.rmSync("build/runtime/_never", {recursive: true, force: true});

for (const file of ["build/tools/competitor_benchmark.mjs", "build/tools/lib/comments_learn.mjs"]) {
  assert.match(fs.readFileSync(file, "utf8"), /withYtDlpJsRuntime\(args\)/u, `${file} routes yt-dlp arguments through withYtDlpJsRuntime`);
}
console.log("yt-dlp-js-runtime: PASS (excerpt + source downloads, competitor benchmark, comment fetch select Node)");
