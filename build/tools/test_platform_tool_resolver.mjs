import assert from "node:assert/strict";
import path from "node:path";
import { resolveBashExecutable, resolveNpmCli } from "./lib/platform_tool_resolver.mjs";

const only = (...available) => (candidate) => available.map(path.normalize).includes(path.normalize(candidate));
assert.equal(resolveBashExecutable({ platform: "linux", env: {}, existsSync: only("/bin/bash") }).executable, path.normalize("/bin/bash"));
assert.equal(resolveBashExecutable({ platform: "linux", env: { GIT_BASH_PATH: "/opt/custom/bash" }, existsSync: only("/opt/custom/bash") }).executable, path.normalize("/opt/custom/bash"));
assert.equal(resolveBashExecutable({ platform: "win32", env: {}, existsSync: only("C:\\Program Files\\Git\\bin\\bash.exe") }).executable, path.normalize("C:\\Program Files\\Git\\bin\\bash.exe"));

const envCli = "/opt/npm/npm-cli.js";
assert.equal(resolveNpmCli({ execPath: "/usr/bin/node", env: { npm_execpath: envCli }, existsSync: only(envCli) }).executable, path.normalize(envCli));
const prefixCli = path.normalize("/usr/lib/node_modules/npm/bin/npm-cli.js");
assert.equal(resolveNpmCli({ execPath: "/usr/bin/node", env: {}, existsSync: only(prefixCli) }).executable, prefixCli);
console.log("platform tool resolver tests PASS");
