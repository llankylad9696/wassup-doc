import https from "node:https";

export function assemblyAiRequest({hostname = "api.assemblyai.com", path, method = "GET", headers = {}, body = null, timeoutMs, requestImpl = https.request} = {}) {
  if (!path || !Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error("AssemblyAI request requires a path and positive timeout");
  return new Promise((resolve, reject) => {
    let settled = false;
    let responseBody = "";
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const req = requestImpl({hostname, path, method, headers}, res => {
      res.setEncoding?.("utf8");
      res.on("data", chunk => { responseBody += chunk; });
      res.on("end", () => finish(resolve, {status: res.statusCode, body: responseBody}));
      res.on("error", error => finish(reject, error));
      res.on("aborted", () => finish(reject, Object.assign(new Error("AssemblyAI response was aborted"), {code: "ECONNRESET"})));
    });
    const timer = setTimeout(() => {
      const error = Object.assign(new Error(`AssemblyAI ${method} ${path} exceeded ${timeoutMs}ms deadline`), {code: "ETIMEDOUT"});
      req.destroy(error);
      finish(reject, error);
    }, timeoutMs);
    req.on("error", error => finish(reject, error));
    if (body) req.write(body);
    req.end();
  });
}
