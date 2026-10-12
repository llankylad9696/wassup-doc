import test from "node:test";
import assert from "node:assert/strict";
import {repairMojibake,repairJsonStrings} from "./lib/text_repair.mjs";

test("repairs Windows-1252 decoded UTF-8 punctuation and accents", () => {
  assert.equal(repairMojibake("â€œbathtub ringâ€"), "“bathtub ring”");
  assert.equal(repairMojibake("Ã©"), "é");
  assert.equal(repairMojibake("ÃƒÂ©"), "é");
});

test("leaves plain and valid Unicode text intact", () => {
  for (const text of ["plain ASCII", "“bathtub ring”", "un âge avancé", "il a âgé", "Ã¢", "â€x"])
    assert.equal(repairMojibake(text), text);
});

test("repairs strings throughout JSON without changing other values", () => {
  const input = {title: "Ã©", beats: [{narration: "â€œbathtub ringâ€", count: 3, sources: ["plain", "cafÃ©"]}], valid: true};
  const expected = {title: "é", beats: [{narration: "“bathtub ring”", count: 3, sources: ["plain", "café"]}], valid: true};
  assert.deepEqual(repairJsonStrings(input), expected);
  assert.equal(input.title, "Ã©");
});
