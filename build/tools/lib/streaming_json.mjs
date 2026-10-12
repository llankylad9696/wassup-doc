import fs from "node:fs";

const CHUNK_BYTES = 64 * 1024;

/** Parse JSON from disk without ever making a string as large as the file. */
export function readJsonStreamSync(file) {
  const fd = fs.openSync(file, "r");
  const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
  let length = 0, offset = 0, eof = false, firstChunk = true;
  const nextByte = () => {
    if (offset >= length) {
      if (eof) return -1;
      length = fs.readSync(fd, buffer, 0, buffer.length, null);
      offset = 0;
      if (!length) { eof = true; return -1; }
      if (firstChunk) {
        firstChunk = false;
        if (length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) offset = 3;
      }
    }
    return buffer[offset++];
  };
  const whitespace = byte => byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;
  const readToken = () => {
    let byte;
    do { byte = nextByte(); } while (whitespace(byte));
    if (byte < 0) return null;
    if (byte === 0x22) {
      const parts = [];
      // An opening quote that is the last byte of a chunk: the string's first byte arrives at offset 0 of the next refill.
      // Starting at the old chunk end silently emptied the string (provider_contracts.json "colorSpace" -> "", 2026-10-12).
      let start = offset >= length ? 0 : offset, escaped = false;
      for (;;) {
        byte = nextByte();
        if (byte < 0) throw new SyntaxError("unterminated JSON string");
        if (byte === 0x22 && !escaped) {
          if (offset - 1 > start) parts.push(Buffer.from(buffer.subarray(start, offset - 1)));
          break;
        }
        if (byte === 0x5c && !escaped) escaped = true;
        else escaped = false;
        if (offset >= length) {
          if (offset > start) parts.push(Buffer.from(buffer.subarray(start, offset)));
          start = 0;
        }
      }
      const raw = Buffer.concat(parts).toString("utf8");
      return {type: "string", value: JSON.parse(`"${raw}"`)};
    }
    if (byte === 0x7b) return {type: "{"};
    if (byte === 0x5b) return {type: "["};
    if (byte === 0x7d) return {type: "}"};
    if (byte === 0x5d) return {type: "]"};
    if (byte === 0x3a) return {type: ":"};
    if (byte === 0x2c) return {type: ","};
    const parts = [Buffer.from([byte])];
    for (;;) {
      byte = nextByte();
      if (byte < 0 || whitespace(byte) || byte === 0x2c || byte === 0x5d || byte === 0x7d || byte === 0x3a) {
        if (byte >= 0) offset -= 1;
        break;
      }
      parts.push(Buffer.from([byte]));
    }
    const raw = Buffer.concat(parts).toString("ascii");
    if (raw === "true") return {type: "primitive", value: true};
    if (raw === "false") return {type: "primitive", value: false};
    if (raw === "null") return {type: "primitive", value: null};
    if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw)) return {type: "primitive", value: Number(raw)};
    throw new SyntaxError(`invalid JSON token ${raw.slice(0, 32)}`);
  };
  let lookahead;
  const take = () => { const token = lookahead ?? readToken(); lookahead = undefined; return token; };
  const peek = () => (lookahead ??= readToken());
  const parseValue = () => {
    const token = take();
    if (!token) throw new SyntaxError("unexpected end of JSON input");
    if (token.type === "string" || token.type === "primitive") return token.value;
    if (token.type === "[") {
      const values = [];
      if (peek()?.type === "]") { take(); return values; }
      for (;;) {
        values.push(parseValue());
        const separator = take()?.type;
        if (separator === "]") return values;
        if (separator !== ",") throw new SyntaxError("expected comma or closing bracket");
      }
    }
    if (token.type === "{") {
      const value = {};
      if (peek()?.type === "}") { take(); return value; }
      for (;;) {
        const key = take();
        if (key?.type !== "string" || take()?.type !== ":") throw new SyntaxError("expected JSON object key and colon");
        Object.defineProperty(value, key.value, {value: parseValue(), enumerable: true, configurable: true, writable: true});
        const separator = take()?.type;
        if (separator === "}") return value;
        if (separator !== ",") throw new SyntaxError("expected comma or closing brace");
      }
    }
    throw new SyntaxError("unexpected JSON token");
  };
  try {
    const value = parseValue();
    if (readToken() !== null) throw new SyntaxError("trailing data after JSON value");
    return value;
  } finally { fs.closeSync(fd); }
}

/** Yield JSON bytes in bounded strings while preserving JSON.stringify's compact encoding. */
export function* jsonChunks(value, pretty = false) {
  const indent = pretty ? "  " : "";
  function* encode(current, depth, inArray = false, ancestors = new Set()) {
    if (current && typeof current === "object" && typeof current.toJSON === "function") current = current.toJSON();
    if (current === undefined || typeof current === "function" || typeof current === "symbol") {
      if (inArray) { yield "null"; return; }
      throw new TypeError("JSON value is not serializable");
    }
    if (current === null || typeof current !== "object") {
      const encoded = JSON.stringify(current);
      if (encoded === undefined) throw new TypeError("JSON value is not serializable");
      yield encoded;
      return;
    }
    if (Array.isArray(current)) {
      if (!current.length) { yield "[]"; return; }
      if (ancestors.has(current)) throw new TypeError("Converting circular structure to JSON");
      ancestors.add(current);
      yield "[";
      for (let index = 0; index < current.length; index += 1) {
        if (index) yield ",";
        if (pretty) yield `\n${indent.repeat(depth + 1)}`;
        yield* encode(current[index], depth + 1, true, ancestors);
      }
      if (pretty) yield `\n${indent.repeat(depth)}`;
      yield "]";
      ancestors.delete(current);
      return;
    }
    if (ancestors.has(current)) throw new TypeError("Converting circular structure to JSON");
    ancestors.add(current);
    yield "{";
    let first = true;
    for (const key of Object.keys(current)) {
      const child = current[key];
      if (child === undefined || typeof child === "function" || typeof child === "symbol") continue;
      if (!first) yield ",";
      if (pretty) yield `\n${indent.repeat(depth + 1)}`;
      yield JSON.stringify(key);
      yield pretty ? ": " : ":";
      yield* encode(child, depth + 1, false, ancestors);
      first = false;
    }
    if (!first && pretty) yield `\n${indent.repeat(depth)}`;
    yield "}";
    ancestors.delete(current);
  }
  yield* encode(value, 0);
}

export function writeJsonStreamSync(fdOrFile, value, {pretty = false, suffix = "\n"} = {}) {
  const fd = typeof fdOrFile === "number" ? fdOrFile : fs.openSync(fdOrFile, "w");
  const ownsFd = typeof fdOrFile !== "number";
  const pending = [];
  let pendingLength = 0;
  const flush = () => {
    if (!pending.length) return;
    const bytes = Buffer.from(pending.join(""), "utf8");
    let offset = 0;
    while (offset < bytes.length) offset += fs.writeSync(fd, bytes, offset, bytes.length - offset, null);
    pending.length = 0;
    pendingLength = 0;
  };
  try {
    for (const chunk of jsonChunks(value, pretty)) {
      pending.push(chunk);
      pendingLength += chunk.length;
      if (pendingLength >= CHUNK_BYTES) flush();
    }
    if (suffix) pending.push(suffix);
    flush();
  } finally { if (ownsFd) fs.closeSync(fd); }
}
