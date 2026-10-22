#!/usr/bin/env node
// Register a pilot clone as a temporary rehearsal channel (and remove it afterwards). The supervisor's stale-state sweep and
// release adoption act only on registered channel roots, so an unregistered clone could never run P00-P13 (2026-10-22: claim
// refused "Git repository is not a registered engine or channel root"). Only <slug>-pilot entries whose root is inside
// <engine>/.tmp/rehearsal are ever written or removed.
// Usage: node plan/tools/pilot_registry.mjs register <source-slug> <scratch-dir> | unregister <source-slug>
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readRegistry, writeJsonAtomic} from "../../build/tools/lib/channel_projects.mjs";

const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const rehearsalRoot = path.join(engineRoot, ".tmp", "rehearsal");
const [action, sourceSlug, scratchArg] = process.argv.slice(2);
const registry = readRegistry(engineRoot), {file, ...doc} = registry, pilotSlug = `${sourceSlug}-pilot`;
if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(String(sourceSlug || ""))) throw new Error("usage: pilot_registry.mjs register <slug> <scratch> | unregister <slug>");
if (action === "register") {
  const scratch = path.resolve(scratchArg || "");
  if (!scratch.startsWith(rehearsalRoot + path.sep)) throw new Error(`pilot scratch must live under ${rehearsalRoot}`);
  const source = doc.channels?.[sourceSlug];
  if (!source) throw new Error(`channel ${sourceSlug} is not registered`);
  doc.channels[pilotSlug] = {...source, slug: pilotSlug, name: `${source.name || sourceSlug} (pilot rehearsal)`, root: scratch, rehearsalOf: sourceSlug, registeredAt: new Date().toISOString()};
  writeJsonAtomic(file, {...doc, updatedAt: new Date().toISOString()});
  console.log(`PILOT_REGISTERED ${pilotSlug} ${scratch}`);
} else if (action === "unregister") {
  const row = doc.channels?.[pilotSlug];
  if (!row) { console.log(`PILOT_UNREGISTERED ${pilotSlug} (absent)`); process.exit(0); }
  if (row.rehearsalOf !== sourceSlug || !path.resolve(row.root).startsWith(rehearsalRoot + path.sep)) throw new Error(`${pilotSlug} is not a pilot rehearsal entry; refusing to remove it`);
  delete doc.channels[pilotSlug];
  writeJsonAtomic(file, {...doc, updatedAt: new Date().toISOString()});
  console.log(`PILOT_UNREGISTERED ${pilotSlug}`);
} else throw new Error("usage: pilot_registry.mjs register <slug> <scratch> | unregister <slug>");
