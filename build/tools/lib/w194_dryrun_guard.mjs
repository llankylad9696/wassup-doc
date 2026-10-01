import fs from "node:fs";
import path from "node:path";

export const W194_DRYRUN_ORDER_ID = "W194-REAL-COMMAND-DRYRUN";
export const W194_DRYRUN_MARKER = ".shadow-channel.json";

export function readW194DryrunContext(root = process.cwd(), mode = process.env.W194_REAL_COMMAND_DRYRUN) {
  if (mode !== process.env.W194_REAL_COMMAND_DRYRUN) return null;
  if (!new Set(["full", "smoke"]).has(mode)) return null;
  const absoluteRoot = path.resolve(root);
  const configuredEngineRoot = process.env.W194_REAL_COMMAND_ENGINE_ROOT || "";
  if (!configuredEngineRoot || !path.isAbsolute(configuredEngineRoot)) return null;
  const engineRoot = path.resolve(configuredEngineRoot);
  if (!fs.existsSync(engineRoot)) return null;
  const shadowRoot = path.join(engineRoot, ".tmp", "shadow");
  const relative = path.relative(shadowRoot, absoluteRoot);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  try {
    const marker = JSON.parse(fs.readFileSync(path.join(absoluteRoot, W194_DRYRUN_MARKER), "utf8"));
    if (marker?.schemaVersion !== 1 || marker?.kind !== "copied-channel-state" ||
        marker?.orderId !== W194_DRYRUN_ORDER_ID || marker?.mediaBytesCopied !== false ||
        !/^EP\d{3}$/i.test(String(marker?.episode || ""))) return null;
    return {root: absoluteRoot, engineRoot, episode: String(marker.episode).toUpperCase(), mode};
  } catch {
    return null;
  }
}
