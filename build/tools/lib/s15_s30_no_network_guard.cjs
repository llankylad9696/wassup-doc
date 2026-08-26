"use strict";

const net = require("node:net");
const tls = require("node:tls");
const dgram = require("node:dgram");
const http = require("node:http");
const https = require("node:https");

const failure = operation => {
  const error = new Error(`S15_S30_NETWORK_FORBIDDEN: ${operation}`);
  error.code = "S15_S30_NETWORK_FORBIDDEN";
  throw error;
};
const deny = operation => function deniedNetworkOperation() { return failure(operation); };

net.connect = deny("net.connect");
net.createConnection = deny("net.createConnection");
tls.connect = deny("tls.connect");
dgram.createSocket = deny("dgram.createSocket");
http.request = deny("http.request");
http.get = deny("http.get");
https.request = deny("https.request");
https.get = deny("https.get");

Object.defineProperty(globalThis, "fetch", {
  configurable: true,
  writable: true,
  value: async () => failure("fetch"),
});
if (typeof globalThis.WebSocket === "function") {
  Object.defineProperty(globalThis, "WebSocket", {
    configurable: true,
    writable: true,
    value: class ForbiddenWebSocket {
      constructor() { failure("WebSocket"); }
    },
  });
}
