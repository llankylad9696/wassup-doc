// yt-dlp needs a JavaScript runtime for YouTube extraction; without one it warns that extraction is deprecated and some
// formats may be missing (yt-dlp 2026.08.19, measured 2026-10-20). Only deno is enabled by default, so every YouTube
// yt-dlp invocation passes Node, which the engine always has.
export const YT_DLP_JS_RUNTIME_ARGS = Object.freeze(["--js-runtimes", "node"]);

/** Prefix yt-dlp arguments with the JavaScript runtime selection (idempotent). */
export function withYtDlpJsRuntime(args = []) {
  return args.includes("--js-runtimes") ? [...args] : [...YT_DLP_JS_RUNTIME_ARGS, ...args];
}
