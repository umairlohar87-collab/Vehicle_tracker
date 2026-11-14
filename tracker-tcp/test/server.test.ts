/**
 * End-to-end: real TCP server + fake Next.js endpoint. Proves that a device
 * login, ACC-off heartbeat, then ACC-on location produces exactly one POST
 * with the right body and API key, and that the server ACKs what it should.
 */
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { after, before, describe, it } from "node:test";
import type { AddressInfo } from "node:net";

import type { Config } from "../src/config.js";
import {
  encodeHeartbeat,
  encodeLocation,
  encodeLogin,
  extractFrames,
} from "../src/gt06/codec.js";
import { setLogLevel } from "../src/logger.js";
import { startServer } from "../src/index.js";

const IMEI = "862095050123456";
const API_KEY = "test-key-0123456789abcdef";

interface Received {
  headers: http.IncomingHttpHeaders;
  body: unknown;
}

describe("tracker-tcp end to end", () => {
  const received: Received[] = [];
  let backend: http.Server;
  let app: ReturnType<typeof startServer>;
  let port: number;

  before(async () => {
    setLogLevel("error");
    backend = http.createServer((req, res) => {
      let data = "";
      req.on("data", (c) => (data += c));
      req.on("end", () => {
        received.push({ headers: req.headers, body: JSON.parse(data) });
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"ok":true}');
      });
    });
    await new Promise<void>((r) => backend.listen(0, "127.0.0.1", r));
    const backendPort = (backend.address() as AddressInfo).port;

    const config: Config = {
      port: 0,
      host: "127.0.0.1",
      alertUrl: `http://127.0.0.1:${backendPort}/api/tracker/alert`,
      apiKey: API_KEY,
      heartbeatTimeoutMs: 60_000,
      ignitionDebounceMs: 0,
      maxConnections: 10,
      allowedImeis: new Set(),
      logLevel: "error",
    };
    app = startServer(config);
    await new Promise<void>((r) => app.server.once("listening", r));
    port = (app.server.address() as AddressInfo).port;
  });

  after(async () => {
    for (const c of app.connections.values()) c.socket.destroy();
    await new Promise((r) => app.server.close(r));
    await new Promise((r) => backend.close(r));
  });

  it("acks login/heartbeat and posts one ignition_on alert", async () => {
    const socket = net.connect(port, "127.0.0.1");
    await new Promise<void>((r) => socket.once("connect", r));

    const acks: number[] = [];
    let buf: Buffer = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      const r = extractFrames(Buffer.concat([buf, chunk]));
      buf = r.rest;
      for (const f of r.frames) acks.push(f[3]!); // ack = 78 78 05 PROTO ...
    });

    const ts = new Date();
    socket.write(encodeLogin(IMEI, 1));
    socket.write(encodeHeartbeat(false, 2));
    socket.write(encodeLocation({ ts, lat: 24.8607, lng: 67.0011, speed: 0 }, false, 3));
    socket.write(encodeLocation({ ts, lat: 24.8607, lng: 67.0011, speed: 5 }, true, 4));
    socket.write(encodeHeartbeat(true, 5)); // still on: must not alert twice

    const deadline = Date.now() + 3000;
    while ((received.length < 1 || acks.length < 3) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    await new Promise((r) => setTimeout(r, 200)); // catch any duplicate
    socket.destroy();

    assert.deepEqual(acks, [0x01, 0x13, 0x13], "login + 2 heartbeats acked, locations not");
    assert.equal(received.length, 1, "exactly one alert");
    const [alert] = received;
    assert.equal(alert!.headers["x-api-key"], API_KEY);
    const body = alert!.body as Record<string, unknown>;
    assert.equal(body.imei, IMEI);
    assert.equal(body.event, "ignition_on");
    assert.ok(Math.abs((body.lat as number) - 24.8607) < 1e-5);
    assert.ok(Math.abs((body.lng as number) - 67.0011) < 1e-5);
    assert.equal(typeof body.ts, "string");
  });
});
