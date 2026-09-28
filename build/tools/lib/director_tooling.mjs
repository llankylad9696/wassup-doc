import {isChannelProject} from "./engine_tree.mjs";

export function runEngineOnly(root, label, callback) {
  if (isChannelProject(root)) {
    console.log(`SKIP (director tooling not present in channel projects): ${label}`);
    return false;
  }
  callback();
  return true;
}
