import crypto from "node:crypto";

const MAX_TAIL_BYTES = 64 * 1024;
const MAX_FAILURE_LINES = 40;
const MAX_FAILURE_DIGEST_CHARS = 8000;
const MAX_FAILURE_LINE_CHARS = MAX_FAILURE_DIGEST_CHARS + 1;
const FAILURE_MARKERS = ["✘", "FAIL", "BLOCKED", "Error:"];

export function createStepOutputCapture({writers = [], onText = null} = {}) {
  const hash = crypto.createHash("sha256");
  const activeWriters = new Set(writers.filter(Boolean));
  const pausedByWriter = new Map();
  const failureLines = [];
  let bytes = 0;
  let tail = Buffer.alloc(0);
  let linePrefix = "";
  let markerCarry = "";
  let markerFound = false;
  let settledHash = null;
  let outputError = null;

  for (const writer of activeWriters) writer.on("error", error => {
    outputError ||= error.message;
    activeWriters.delete(writer);
    for (const [source, waiting] of pausedByWriter) {
      waiting.delete(writer);
      resumeSource(source);
    }
  });

  function scanPart(part) {
    if (part) {
      if (linePrefix.length < MAX_FAILURE_LINE_CHARS) linePrefix += part.slice(0, MAX_FAILURE_LINE_CHARS - linePrefix.length);
      const scan = markerCarry + part;
      if (FAILURE_MARKERS.some(marker => scan.includes(marker))) markerFound = true;
      markerCarry = scan.slice(-7);
    }
  }

  function finishLine() {
    if (markerFound && failureLines.length < MAX_FAILURE_LINES) failureLines.push(linePrefix);
    linePrefix = "";
    markerCarry = "";
    markerFound = false;
  }

  function scanText(text) {
    let start = 0;
    while (start <= text.length) {
      const newline = text.indexOf("\n", start);
      scanPart(newline < 0 ? text.slice(start) : text.slice(start, newline));
      if (newline < 0) break;
      finishLine();
      start = newline + 1;
    }
  }

  function resumeSource(source) {
    const waiting = pausedByWriter.get(source);
    if (!waiting || waiting.size) return;
    pausedByWriter.delete(source);
    source.resume();
  }

  function accept(source, chunk) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    hash.update(buffer);
    bytes += buffer.length;
    tail = Buffer.concat([tail, buffer]);
    if (tail.length > MAX_TAIL_BYTES) tail = tail.subarray(tail.length - MAX_TAIL_BYTES);
    const text = buffer.toString("utf8");
    scanText(text);
    onText?.(text);

    for (const writer of activeWriters) {
      if (writer.destroyed || writer.writableEnded) continue;
      if (!writer.write(buffer)) {
        let waiting = pausedByWriter.get(source);
        if (!waiting) pausedByWriter.set(source, waiting = new Set());
        if (!waiting.has(writer)) {
          waiting.add(writer);
          source.pause();
          writer.once("drain", () => {
            waiting.delete(writer);
            resumeSource(source);
          });
        }
      }
    }
  }

  function attach(source) {
    if (!source) return;
    source.on("data", chunk => accept(source, chunk));
  }

  async function finish(stepLogStream = null) {
    if (stepLogStream) {
      const finished = new Promise(resolve => {
        if (stepLogStream.writableFinished || stepLogStream.destroyed) return resolve();
        stepLogStream.once("finish", resolve);
        stepLogStream.once("error", resolve);
      });
      stepLogStream.end();
      await finished;
    }
    if (linePrefix || markerFound) finishLine();
    settledHash ||= hash.digest("hex");
    return {
      bytes,
      sha256: settledHash,
      error: outputError,
      tail: tail.toString("utf8").split("\n").slice(-40).join("\n"),
      failDigest: failureLines.join("\n").slice(0, MAX_FAILURE_DIGEST_CHARS),
    };
  }

  return {attach, finish};
}
