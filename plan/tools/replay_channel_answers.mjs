// Answer each pending CHANNEL bridge request from the rehearsal's stored answer to the IDENTICAL request (same requestId =
// same model + system + user text). Requests with no stored answer are printed (they need a real answer).
import fs from "node:fs"; import path from "node:path";
const scratch = ".tmp/rehearsal/titanic-works-a04/build/runtime/claude_bridge", channel = "../channels/titanic-works/build/runtime/claude_bridge";
const stored = id => {
  const r = path.join(scratch, "responses", `${id}.json`);
  if (fs.existsSync(r)) return JSON.parse(fs.readFileSync(r, "utf8")).text;
  const a = path.join(scratch, "answers", `${id}.txt`);
  return fs.existsSync(a) ? fs.readFileSync(a, "utf8") : null;
};
for (const name of fs.readdirSync(path.join(channel, "requests"))) {
  const id = name.replace(/\.json$/, "");
  if (fs.existsSync(path.join(channel, "responses", `${id}.json`)) || fs.existsSync(path.join(channel, "answers", `${id}.txt`))) continue;
  const text = stored(id);
  if (!text) { console.log(`NEEDS_ANSWER ${id}`); continue; }
  fs.mkdirSync(path.join(channel, "answers"), {recursive: true}); fs.writeFileSync(path.join(channel, "answers", `${id}.txt`), text); console.log(`REPLAYED ${id}`);
}
