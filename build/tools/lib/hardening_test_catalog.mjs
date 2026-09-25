import fs from "node:fs";
import path from "node:path";

const ENGINE_TEST_ROOTS = ["engine/tests", "engine-tests"];

export function discoverHardeningTests(root) {
  const toolsRoot = path.join(root, "build/tools");
  const toolTests = fs.existsSync(toolsRoot)
    ? fs.readdirSync(toolsRoot).filter(name => /^test_.*\.mjs$/i.test(name))
    : [];
  const engineTests = [];
  for (const relativeRoot of ENGINE_TEST_ROOTS) {
    const visit = relative => {
      const absolute = path.join(root, relative);
      if (!fs.existsSync(absolute)) return;
      for (const entry of fs.readdirSync(absolute, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
        const child = path.posix.join(relative.replaceAll("\\", "/"), entry.name);
        if (entry.isDirectory()) visit(child);
        else if (/^test_.*\.mjs$/i.test(entry.name)) engineTests.push(child);
      }
    };
    visit(relativeRoot);
  }
  return [...toolTests, ...engineTests].sort((a, b) => a.localeCompare(b));
}
