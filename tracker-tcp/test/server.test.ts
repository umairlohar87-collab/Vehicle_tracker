/**
 * End-to-end: real TCP server + fake Next.js endpoint + fake GT06 device.
 *
 *  - Ignition: login, ACC-off heartbeat, then ACC-on location produces exactly
 *    one POST with the right body and API key, and the server ACKs what it should.
 *  - Commands: POST /commands reaches the device as a 0x80 frame and the
 *    device's 0x15 reply comes back as the HTTP response.
 */
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { after, before, describe, it } from "node:test";
import type { AddressInfo } from "node:net";

import type { Config } from "../src/config.js";
import {
  decodeFrame,
  encodeCommandReply,
  encodeHeartbeat,
  encodeLocation,
  encodeLogin,
  extractFrames,
  PROTO,
} from "../src/gt06/codec.js";
import { setLogLevel } from "../src/logger.js";
import { startServer } from "../src/index.js";

const IMEI = "862095050123456";
const API_KEY = "test-key-0123456789abcdef";

interface Received {
  headers: http.IncomingHttpHeaders;
  body: unknown;
}

/** A scripted GT06 device that records every frame the server sends it. */
class FakeDevice {
  readonly frames: Buffer[] = [];
  private buf: Buffer = Buffer.alloc(0);
  private serial = 1;
  /** When set, the device answers 0x80 commands with this text. */
  replyWith: ((command: string) => string | null) | null = null;

  constructor(readonly socket: net.Socket) {
    socket.on("data", (chunk: Buffer) => {
      const r = extractFrames(Buffer.concat([this.buf, chunk]));
      this.buf = r.rest;
      for (const f of r.frames) {
        this.frames.push(f);
        if (f[3] === PROTO.COMMAND && this.replyWith) {
          const flag = f.readUInt32BE(5);
          const command = f.subarray(9, 9 + f[4]! - 4).toString("ascii");
          const text = this.replyWith(command);
          if (text !== null) socket.write(encodeCommandReply(text, flag, this.serial++));
        }
      }
    });
  }

  static async connect(port: number): Promise<FakeDevice> {
    const socket = net.connect(port, "127.0.0.1");
    await new Promise<void>((r) => socket.once("connect", r));
    return new FakeDevice(socket);
  }

  send(frame: Buffer): void {
    this.socket.write(frame);
  }

  nextSerial(): number {
    return this.serial++;
  }
}

async function until(cond: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!cond() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
}

describe("tracker-tcp end to end", () => {
  const received: Received[] = [];
  let backend: http.Server;
  let app: ReturnType<typeof startServer>;
  let port: number;
  let httpPort: number;

  async function api(
    path: string,
    init: { method?: string; body?: unknown; key?: string | null } = {},
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (init.key !== null) headers["x-api-key"] = init.key ?? API_KEY;
    const res = await fetch(`http://127.0.0.1:${httpPort}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  async function loggedInDevice(): Promise<FakeDevice> {
    const device = await FakeDevice.connect(port);
    device.send(encodeLogin(IMEI, device.nextSerial()));
    await until(() => app.registry.get(IMEI)?.connectionId != null && device.frames.length > 0);
    return device;
  }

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
      httpPort: 0,
      commandTimeoutMs: 1500,
      maxCutSpeedKmh: 20,
      engineOffCommand: "Relay,1#",
      engineOnCommand: "Relay,0#",
      commandLanguage: false,
    };
    app = startServer(config);
    await Promise.all([
      new Promise<void>((r) => app.server.once("listening", r)),
      new Promise<void>((r) => app.httpServer.once("listening", r)),
    ]);
    port = (app.server.address() as AddressInfo).port;
    httpPort = (app.httpServer.address() as AddressInfo).port;
  });

  after(async () => {
    for (const c of app.connections.values()) c.socket.destroy();
    await new Promise((r) => app.server.close(r));
    await new Promise((r) => app.httpServer.close(r));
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

    await until(() => received.length >= 1 && acks.length >= 3);
    await new Promise((r) => setTimeout(r, 200)); // catch any duplicate
    socket.destroy();
    await until(() => app.registry.get(IMEI)?.connectionId === null);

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

  it("rejects command API calls without the API key", async () => {
    const res = await api("/commands", {
      method: "POST",
      body: { imei: IMEI, action: "engine_off" },
      key: "wrong-key-0123456789abcdef",
    });
    assert.equal(res.status, 401);
    assert.equal((await api("/health", { key: null })).status, 200);
  });

  it("answers device_offline when the tracker isn't connected", async () => {
    const res = await api("/commands", { method: "POST", body: { imei: IMEI, action: "engine_off" } });
    assert.equal(res.status, 409);
    assert.equal(res.body.error, "device_offline");
  });

  it("sends engine_off / engine_on to the device and returns its reply", async () => {
    const device = await loggedInDevice();
    device.replyWith = (cmd) =>
      cmd === "Relay,1#" ? "Cut off the fuel supply: Success!" : "Restore fuel supply: Success!";

    const off = await api("/commands", { method: "POST", body: { imei: IMEI, action: "engine_off" } });
    assert.equal(off.status, 200);
    assert.deepEqual(off.body, { ok: true, action: "engine_off", reply: "Cut off the fuel supply: Success!" });

    const sent = device.frames.filter((f) => f[3] === PROTO.COMMAND).map((f) => decodeFrame(f));
    assert.equal(sent.length, 1, "exactly one 0x80 frame reached the device");

    const on = await api("/commands", { method: "POST", body: { imei: IMEI, action: "engine_on" } });
    assert.equal(on.status, 200);
    assert.equal(on.body.reply, "Restore fuel supply: Success!");

    const status = await api(`/devices/${IMEI}`);
    assert.equal(status.body.online, true);
    assert.equal(status.body.commandPending, false);

    device.socket.destroy();
    await until(() => app.registry.get(IMEI)?.connectionId === null);
  });

  it("reports a refusal from the device as 422", async () => {
    const device = await loggedInDevice();
    device.replyWith = () => "Speed Limit, Speed 35km/h";
    const res = await api("/commands", { method: "POST", body: { imei: IMEI, action: "engine_off" } });
    assert.equal(res.status, 422);
    assert.equal(res.body.reply, "Speed Limit, Speed 35km/h");
    device.socket.destroy();
    await until(() => app.registry.get(IMEI)?.connectionId === null);
  });

  it("refuses an engine cut while the last fix shows the car moving", async () => {
    const device = await loggedInDevice();
    device.send(
      encodeLocation({ ts: new Date(), lat: 24.86, lng: 67.0, speed: 60 }, true, device.nextSerial()),
    );
    await until(() => app.registry.get(IMEI)?.lastFix?.speed === 60);

    const off = await api("/commands", { method: "POST", body: { imei: IMEI, action: "engine_off" } });
    assert.equal(off.status, 409);
    assert.equal(off.body.error, "vehicle_moving");
    assert.equal(device.frames.filter((f) => f[3] === PROTO.COMMAND).length, 0, "nothing sent");

    // Restoring the engine is always allowed.
    device.replyWith = () => "Restore fuel supply: Success!";
    const on = await api("/commands", { method: "POST", body: { imei: IMEI, action: "engine_on" } });
    assert.equal(on.status, 200);

    device.send(
      encodeLocation({ ts: new Date(), lat: 24.86, lng: 67.0, speed: 0 }, true, device.nextSerial()),
    );
    await until(() => app.registry.get(IMEI)?.lastFix?.speed === 0);
    device.socket.destroy();
    await until(() => app.registry.get(IMEI)?.connectionId === null);
  });

  it("times out with 504 when the device never answers", async () => {
    const device = await loggedInDevice();
    device.replyWith = null;
    const res = await api("/commands", { method: "POST", body: { imei: IMEI, action: "engine_on" } });
    assert.equal(res.status, 504);
    assert.equal(res.body.error, "no_reply");
    device.socket.destroy();
  });
});
