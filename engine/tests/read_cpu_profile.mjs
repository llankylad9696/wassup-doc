import fs from "node:fs";

const profile = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const nodes = new Map(profile.nodes.map(node => [node.id, node]));
const microsByNode = new Map();
profile.samples.forEach((id, index) => microsByNode.set(id, (microsByNode.get(id) || 0) + (profile.timeDeltas[index] || 0)));
const rows = [...microsByNode].map(([id, micros]) => {
  const frame = nodes.get(id)?.callFrame || {};
  return {micros, functionName: frame.functionName, url: frame.url, line: frame.lineNumber};
}).sort((left, right) => right.micros - left.micros).slice(0, 30);
for (const row of rows) console.log(`${(row.micros / 1000).toFixed(1)}ms\t${row.functionName}\t${row.url}:${row.line}`);
