"use strict";

const net = require("node:net");
const tls = require("node:tls");
const dgram = require("node:dgram");
const http = require("node:http");
const https = require("node:https");

const stateKey = Symbol.for("wassup-doc.no-network-guard.v1");
let state = globalThis[stateKey];
if (!state) {
  state = {
    allowLoopback: /^(?:1|true|yes)$/i.test(String(process.env.WASSUP_DOC_NETWORK_GUARD_ALLOW_LOOPBACK || "")),
    errorCode: String(process.env.WASSUP_DOC_NETWORK_GUARD_ERROR_CODE || "QUALIFICATION_NETWORK_FORBIDDEN").trim() || "QUALIFICATION_NETWORK_FORBIDDEN",
  };

  const failure = operation => {
    const error = new Error(`${state.errorCode}: ${operation}`);
    error.code = state.errorCode;
    throw error;
  };
  const isLoopbackHost = value => {
    const host = String(value ?? "").trim().replace(/^\[|\]$/g, "").toLowerCase();
    return host === "" || host === "localhost" || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host);
  };
  const allowHost = (operation, host) => {
    if (!state.allowLoopback || !isLoopbackHost(host)) return failure(operation);
    return true;
  };
  const netTarget = args => {
    const first = args[0];
    if (first && typeof first === "object") {
      if (first.path && !first.port) return { ipc: true, host: null };
      return { ipc: false, host: first.host ?? first.hostname ?? "localhost" };
    }
    if (typeof first === "string" && !/^\d+$/.test(first)) return { ipc: true, host: null };
    return { ipc: false, host: typeof args[1] === "string" ? args[1] : "localhost" };
  };
  const requestHost = input => {
    if (input instanceof URL) return input.hostname;
    if (typeof input === "string") {
      try { return new URL(input).hostname; } catch { return "localhost"; }
    }
    if (input && typeof input === "object") return input.hostname ?? input.host ?? "localhost";
    return "localhost";
  };
  const urlHost = input => {
    try {
      const raw = typeof input === "string" || input instanceof URL ? input : input?.url;
      if (!raw) return "localhost";
      const parsed = raw instanceof URL ? raw : new URL(String(raw));
      if (!["http:", "https:", "ws:", "wss:"].includes(parsed.protocol)) return null;
      return parsed.hostname;
    } catch {
      return "external.invalid";
    }
  };

  const original = {
    netConnect: net.connect,
    netCreateConnection: net.createConnection,
    tlsConnect: tls.connect,
    dgramCreateSocket: dgram.createSocket,
    httpRequest: http.request,
    httpGet: http.get,
    httpsRequest: https.request,
    httpsGet: https.get,
    fetch: globalThis.fetch,
    WebSocket: globalThis.WebSocket,
  };

  const wrapNet = (operation, fn) => function guardedNetConnect(...args) {
    const target = netTarget(args);
    if (!target.ipc) allowHost(operation, target.host);
    return Reflect.apply(fn, this, args);
  };
  const wrapRequest = (operation, fn) => function guardedRequest(...args) {
    allowHost(operation, requestHost(args[0]));
    return Reflect.apply(fn, this, args);
  };

  net.connect = wrapNet("net.connect", original.netConnect);
  net.createConnection = wrapNet("net.createConnection", original.netCreateConnection);
  tls.connect = wrapNet("tls.connect", original.tlsConnect);
  dgram.createSocket = function guardedDatagramSocket() { return failure("dgram.createSocket"); };
  http.request = wrapRequest("http.request", original.httpRequest);
  http.get = wrapRequest("http.get", original.httpGet);
  https.request = wrapRequest("https.request", original.httpsRequest);
  https.get = wrapRequest("https.get", original.httpsGet);

  if (typeof original.fetch === "function") {
    Object.defineProperty(globalThis, "fetch", {
      configurable: true,
      writable: true,
      value: async (...args) => {
        const host = urlHost(args[0]);
        if (host !== null) allowHost("fetch", host);
        return Reflect.apply(original.fetch, globalThis, args);
      },
    });
  }
  if (typeof original.WebSocket === "function") {
    Object.defineProperty(globalThis, "WebSocket", {
      configurable: true,
      writable: true,
      value: class GuardedWebSocket extends original.WebSocket {
        constructor(url, ...args) {
          allowHost("WebSocket", urlHost(url));
          super(url, ...args);
        }
      },
    });
  }

  globalThis[stateKey] = state;
}

module.exports = Object.freeze({
  tighten({errorCode} = {}) {
    state.allowLoopback = false;
    if (String(errorCode || "").trim()) state.errorCode = String(errorCode).trim();
    return {allowLoopback: state.allowLoopback, errorCode: state.errorCode};
  },
  status() {
    return {allowLoopback: state.allowLoopback, errorCode: state.errorCode};
  },
});
