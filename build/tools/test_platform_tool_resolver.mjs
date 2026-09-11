import assert from "node:assert/strict";
import path from "node:path";
import { resolveBashExecutable, resolveMediaExecutable, resolveNpmCli } from "./lib/platform_tool_resolver.mjs";

const only = (...available) => (candidate) => available.map(path.normalize).includes(path.normalize(candidate));
assert.equal(resolveBashExecutable({ platform: "linux", env: {}, existsSync: only("/bin/bash") }).executable, path.normalize("/bin/bash"));
assert.equal(resolveBashExecutable({ platform: "linux", env: { GIT_BASH_PATH: "/opt/custom/bash" }, existsSync: only("/opt/custom/bash") }).executable, path.normalize("/opt/custom/bash"));
assert.equal(resolveBashExecutable({ platform: "win32", env: {}, existsSync: only("C:\\Program Files\\Git\\bin\\bash.exe") }).executable, path.normalize("C:\\Program Files\\Git\\bin\\bash.exe"));

const envCli = "/opt/npm/npm-cli.js";
assert.equal(resolveNpmCli({ execPath: "/usr/bin/node", env: { npm_execpath: envCli }, existsSync: only(envCli) }).executable, path.normalize(envCli));
const prefixCli = path.normalize("/usr/lib/node_modules/npm/bin/npm-cli.js");
assert.equal(resolveNpmCli({ execPath: "/usr/bin/node", env: {}, existsSync: only(prefixCli) }).executable, prefixCli);

const linuxRoot = path.normalize("/work/wassup-doc");
const linuxFfmpeg = path.join(linuxRoot, "node_modules", "ffmpeg-static", "ffmpeg");
assert.equal(resolveMediaExecutable("ffmpeg", { platform: "linux", arch: "x64", root: linuxRoot, env: {}, existsSync: only(linuxFfmpeg) }).executable, path.normalize(linuxFfmpeg));
const linuxFfprobe = path.join(linuxRoot, "node_modules", "ffprobe-static", "bin", "linux", "x64", "ffprobe");
assert.equal(resolveMediaExecutable("ffprobe", { platform: "linux", arch: "x64", root: linuxRoot, env: {}, existsSync: only(linuxFfprobe) }).executable, path.normalize(linuxFfprobe));
const winRoot = path.normalize("C:\\work\\wassup-doc");
const winFfmpeg = path.join(winRoot, "node_modules", "ffmpeg-static", "ffmpeg.exe");
assert.equal(resolveMediaExecutable("ffmpeg", { platform: "win32", arch: "x64", root: winRoot, env: {}, existsSync: only(winFfmpeg) }).executable, path.normalize(winFfmpeg));
const explicit = path.normalize("/custom/bin/ffmpeg");
assert.equal(resolveMediaExecutable("ffmpeg", { platform: "linux", root: linuxRoot, env: { FFMPEG_PATH: explicit }, existsSync: only(explicit, linuxFfmpeg) }).executable, explicit, "explicit FFMPEG_PATH remains highest priority");
assert.throws(() => resolveMediaExecutable("convert", { root: linuxRoot }), /unsupported media executable/);

console.log("platform tool resolver tests PASS");
