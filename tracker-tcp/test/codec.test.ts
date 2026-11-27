import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ALARM,
  crc16x25,
  decodeFrame,
  encodeAck,
  encodeAlarm,
  encodeCommand,
  encodeCommandReply,
  encodeHeartbeat,
  encodeLocation,
  encodeLogin,
  extractFrames,
  PROTO,
} from "../src/gt06/codec.js";
import { DeviceRegistry } from "../src/registry.js";

const hex = (s: string) => Buffer.from(s.replace(/\s+/g, ""), "hex");

// Vectors from the GT06 protocol manual.
const DOC_LOGIN = hex("78 78 0D 01 01 23 45 67 89 01 23 45 00 01 8C DD 0D 0A");
const DOC_LOGIN_ACK = hex("78 78 05 01 00 01 D9 DC 0D 0A");
const DOC_LOCATION = hex(
  "78 78 1F 12 0B 08 1D 11 2E 10 CF 02 7A C7 EB 0C 46 58 49 00 14 8F 01 CC 00 28 7D 00 1F B8 00 03 80 81 0D 0A",
);

describe("crc16x25", () => {
  it("matches the manual's login packet CRC", () => {
    assert.equal(crc16x25(DOC_LOGIN, 2, DOC_LOGIN.length - 4), 0x8cdd);
  });
});

describe("decodeFrame (manual vectors)", () => {
  it("decodes the login IMEI", () => {
    const { frames } = extractFrames(DOC_LOGIN);
    assert.equal(frames.length, 1);
    const p = decodeFrame(frames[0]!);
    assert.equal(p.type, "login");
    assert.ok(p.type === "login");
    assert.equal(p.imei, "123456789012345");
    assert.equal(p.serial, 1);
  });

  it("builds the manual's login ACK byte-for-byte", () => {
    assert.deepEqual(encodeAck(0x01, 1), DOC_LOGIN_ACK);
  });

  it("decodes the 0x12 location packet", () => {
    const { frames } = extractFrames(DOC_LOCATION);
    assert.equal(frames.length, 1);
    const p = decodeFrame(frames[0]!);
    assert.ok(p.type === "location");
    assert.equal(p.fix.ts?.toISOString(), "2011-08-29T17:46:16.000Z");
    assert.ok(Math.abs(p.fix.lat - 23.111668) < 1e-5);
    assert.ok(Math.abs(p.fix.lng - 114.409285) < 1e-5);
    assert.equal(p.fix.speed, 0);
    assert.equal(p.fix.valid, true);
    assert.equal(p.fix.satellites, 15);
    // Classic 0x12 without a trailing ACC byte.
    assert.equal(p.acc, null);
  });
});

describe("round trips", () => {
  const ts = new Date("2026-11-14T10:20:30Z");

  it("heartbeat carries ACC", () => {
    for (const acc of [true, false]) {
      const p = decodeFrame(extractFrames(encodeHeartbeat(acc, 7)).frames[0]!);
      assert.ok(p.type === "heartbeat");
      assert.equal(p.status.acc, acc);
      assert.equal(p.serial, 7);
    }
  });

  it("0x22 location carries fix + ACC, southern/western hemisphere", () => {
    const frame = encodeLocation({ ts, lat: -33.8688, lng: -70.6693, speed: 42, course: 270 }, true, 9);
    const p = decodeFrame(extractFrames(frame).frames[0]!);
    assert.ok(p.type === "location");
    assert.equal(p.acc, true);
    assert.ok(Math.abs(p.fix.lat - -33.8688) < 1e-5);
    assert.ok(Math.abs(p.fix.lng - -70.6693) < 1e-5);
    assert.equal(p.fix.speed, 42);
    assert.equal(p.fix.course, 270);
    assert.equal(p.fix.ts?.getTime(), ts.getTime());
  });

  it("alarm carries status + alarm code", () => {
    const frame = encodeAlarm({ ts, lat: 24.86, lng: 67.0, speed: 0 }, true, ALARM.ACC_ON, 3);
    const p = decodeFrame(extractFrames(frame).frames[0]!);
    assert.ok(p.type === "alarm");
    assert.equal(p.alarm, ALARM.ACC_ON);
    assert.equal(p.status?.acc, true);
  });

  it("login encode/decode", () => {
    const p = decodeFrame(extractFrames(encodeLogin("862095050123456", 1)).frames[0]!);
    assert.ok(p.type === "login");
    assert.equal(p.imei, "862095050123456");
  });
});

describe("commands", () => {
  it("encodes a 0x80 command with LEN, server flag and ASCII text", () => {
    const frame = encodeCommand("Relay,1#", 0x01020304, 7);
    const { frames } = extractFrames(frame);
    assert.equal(frames.length, 1, "valid frame with correct CRC");
    assert.equal(frame[3], PROTO.COMMAND);
    assert.equal(frame[4], 4 + "Relay,1#".length);
    assert.equal(frame.readUInt32BE(5), 0x01020304);
    assert.equal(frame.subarray(9, 17).toString("ascii"), "Relay,1#");
    assert.equal(frame.readUInt16BE(17), 7, "serial follows the text");
  });

  it("appends the language word when asked", () => {
    const frame = encodeCommand("Relay,0#", 1, 1, true);
    assert.equal(frame.readUInt16BE(17), 0x0002);
  });

  it("rejects non-printable commands", () => {
    assert.throws(() => encodeCommand("Relay\n", 1, 1), RangeError);
  });

  it("decodes a 0x15 reply (server flag + text, language stripped)", () => {
    const p = decodeFrame(encodeCommandReply("Cut off the fuel supply: Success!", 0xabcdef, 9));
    assert.ok(p.type === "command_reply");
    assert.equal(p.serverFlag, 0xabcdef);
    assert.equal(p.text, "Cut off the fuel supply: Success!");
  });

  it("decodes a 0x21 reply in a long 0x7979 frame", () => {
    const text = Buffer.from("Restore fuel supply: Success!", "ascii");
    const content = Buffer.concat([Buffer.from([0, 0, 0, 5, 0x01]), text]);
    const len = 1 + content.length + 2 + 2;
    const frame = Buffer.alloc(4 + len + 2);
    frame.writeUInt16BE(0x7979, 0);
    frame.writeUInt16BE(len, 2);
    frame[4] = PROTO.COMMAND_REPLY_2;
    content.copy(frame, 5);
    frame.writeUInt16BE(3, 5 + content.length);
    frame.writeUInt16BE(crc16x25(frame, 2, frame.length - 4), frame.length - 4);
    frame[frame.length - 2] = 0x0d;
    frame[frame.length - 1] = 0x0a;

    const { frames } = extractFrames(frame);
    assert.equal(frames.length, 1);
    const p = decodeFrame(frames[0]!);
    assert.ok(p.type === "command_reply");
    assert.equal(p.serverFlag, 5);
    assert.equal(p.text, "Restore fuel supply: Success!");
  });
});

describe("extractFrames", () => {
  it("splits concatenated frames and keeps a partial tail", () => {
    const a = encodeHeartbeat(false, 1);
    const b = encodeHeartbeat(true, 2);
    const stream = Buffer.concat([a, b, b.subarray(0, 5)]);
    const { frames, rest } = extractFrames(stream);
    assert.equal(frames.length, 2);
    assert.deepEqual(rest, b.subarray(0, 5));
  });

  it("resyncs past garbage and a corrupted frame", () => {
    const good = encodeHeartbeat(true, 4);
    const bad = Buffer.from(good);
    bad[5] = bad[5]! ^ 0xff; // break the CRC
    const { frames, discarded } = extractFrames(Buffer.concat([hex("00 ff 78"), bad, good]));
    assert.equal(frames.length, 1);
    assert.ok(discarded > 0);
    assert.deepEqual(frames[0], good);
  });

  it("handles a frame split across chunks", () => {
    const frame = encodeLogin("123456789012345", 1);
    let buf: Buffer = Buffer.alloc(0);
    let got = 0;
    for (const byte of frame) {
      buf = Buffer.concat([buf, Buffer.from([byte])]);
      const r = extractFrames(buf);
      got += r.frames.length;
      buf = r.rest;
    }
    assert.equal(got, 1);
    assert.equal(buf.length, 0);
  });
});

describe("DeviceRegistry.updateAcc", () => {
  const IMEI = "123456789012345";

  it("alerts only on OFF -> ON, not on unknown -> ON", () => {
    const r = new DeviceRegistry(0);
    r.login(IMEI, 1);
    assert.equal(r.updateAcc(IMEI, { acc: true }, 1000), false, "unknown -> on");
    assert.equal(r.updateAcc(IMEI, { acc: true }, 2000), false, "on -> on");
    assert.equal(r.updateAcc(IMEI, { acc: false }, 3000), false, "on -> off");
    assert.equal(r.updateAcc(IMEI, { acc: true }, 4000), true, "off -> on");
  });

  it("alerts on an explicit ACC-ON event even from unknown", () => {
    const r = new DeviceRegistry(0);
    r.login(IMEI, 1);
    assert.equal(r.updateAcc(IMEI, { acc: true, explicitEvent: true }, 1000), true);
  });

  it("debounces repeated starts", () => {
    const r = new DeviceRegistry(60_000);
    r.login(IMEI, 1);
    r.updateAcc(IMEI, { acc: false }, 0);
    assert.equal(r.updateAcc(IMEI, { acc: true }, 100_000), true);
    r.updateAcc(IMEI, { acc: false }, 110_000);
    assert.equal(r.updateAcc(IMEI, { acc: true }, 120_000), false, "within debounce");
    r.updateAcc(IMEI, { acc: false }, 170_000);
    assert.equal(r.updateAcc(IMEI, { acc: true }, 200_000), true, "after debounce");
  });

  it("keeps ACC state across reconnects and ignores stale socket close", () => {
    const r = new DeviceRegistry(0);
    r.login(IMEI, 1);
    r.updateAcc(IMEI, { acc: false }, 0);
    assert.equal(r.login(IMEI, 2), 1, "returns previous connection id");
    assert.equal(r.disconnect(IMEI, 1), false, "stale close is ignored");
    assert.equal(r.get(IMEI)?.connectionId, 2);
    assert.equal(r.updateAcc(IMEI, { acc: true }, 1000), true, "OFF survived reconnect");
  });
});
