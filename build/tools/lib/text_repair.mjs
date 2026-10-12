// Reverse UTF-8 bytes that were mistakenly decoded as Windows-1252. Never
// decode a partial sequence, apart from the common dropped 0x9D of a closing
// curly quote (Windows-1252 leaves that byte undefined).
const cp1252High = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
const highBytes = new Map([...cp1252High].map((character, offset) => [character, 0x80 + offset]));
const decoder = new TextDecoder("utf-8", {fatal: true});

function cp1252Byte(character) {
  const code = character.codePointAt(0);
  if (code >= 0xa0 && code <= 0xff) return code;
  return highBytes.get(character) ?? null;
}

function decodedSequence(characters, start) {
  const lead = cp1252Byte(characters[start]);
  const width = lead >= 0xc2 && lead <= 0xdf ? 2 : lead >= 0xe0 && lead <= 0xef ? 3 : lead >= 0xf0 && lead <= 0xf4 ? 4 : 0;
  if (!width || start + width > characters.length) return null;
  const bytes = [lead];
  for (let offset = 1; offset < width; offset++) {
    const byte = cp1252Byte(characters[start + offset]);
    if (byte === null || byte < 0x80 || byte > 0xbf) return null;
    bytes.push(byte);
  }
  try {
    const result = decoder.decode(Uint8Array.from(bytes));
    return {result, width};
  } catch { return null; }
}

function repairOnce(text) {
  const characters = [...text];
  let changed = false;
  let output = "";
  for (let index = 0; index < characters.length;) {
    const lead = characters[index];
    const match = (lead === "Ã" || lead === "Â" || lead === "â") ? decodedSequence(characters, index) : null;
    if (match) {
      output += match.result;
      index += match.width;
      changed = true;
    } else if (lead === "â" && characters[index + 1] === "€" && index + 2 === characters.length) {
      // E2 80 9D is UTF-8 for ”; 0x9D can disappear during CP1252 decoding.
      output += decoder.decode(Uint8Array.from([0xe2, 0x80, 0x9d]));
      index += 2;
      changed = true;
    } else {
      output += lead;
      index++;
    }
  }
  const markers = value => (value.match(/[ÃÂâ]/gu) || []).length;
  return changed && markers(output) < markers(text) ? output : text;
}

export function repairMojibake(text) {
  if (typeof text !== "string") return text;
  let current = text;
  // A short fixed point handles repeated encoding such as ÃƒÂ© without
  // allowing malformed or unrelated text to be changed.
  for (let pass = 0; pass < 4; pass++) {
    const repaired = repairOnce(current);
    if (repaired === current) break;
    current = repaired;
  }
  return current;
}

export function repairJsonStrings(value) {
  if (typeof value === "string") return repairMojibake(value);
  if (Array.isArray(value)) return value.map(repairJsonStrings);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, repairJsonStrings(item)]));
  return value;
}
