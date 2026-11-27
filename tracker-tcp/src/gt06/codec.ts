/**
 * GT06 / Concox binary protocol codec (the protocol family the C32 speaks).
 *
 * Frame layout (all integers big-endian):
 *
 *   short: 78 78 | LEN(1) | PROTO(1) | CONTENT(n) | SERIAL(2) | CRC(2) | 0D 0A
 *   long:  79 79 | LEN(2) | PROTO(1) | CONTENT(n) | SERIAL(2) | CRC(2) | 0D 0A
 *
 *   LEN  counts PROTO through CRC inclusive  (= 1 + n + 2 + 2)
 *   CRC  is CRC-16/X-25 ("CRC-ITU" in the GT06 docs) over LEN through SERIAL.
 *
 * Only the packet types needed for ignition alerts are decoded; everything
 * else is framed, CRC-checked and surfaced as `unknown` so it can be logged.
 */

// --- Protocol numbers ------------------------------------------------------

export const PROTO = {
  LOGIN: 0x01,
  LOCATION: 0x12, // GPS + LBS (classic GT06)
  HEARTBEAT: 0x13, // status information
  ALARM: 0x16, // GPS + LBS + status + alarm
  LOCATION_2: 0x22, // GPS + LBS + ACC byte (GT06N / Concox)
  HEARTBEAT_2: 0x23, // status with 2-byte voltage (GT06N / Concox)
  ALARM_2: 0x26, // alarm variant (GT06N / Concox)
  COMMAND: 0x80, // server -> device online command (e.g. "Relay,1#")
  COMMAND_REPLY: 0x15, // device -> server text reply to a 0x80 (classic GT06)
  COMMAND_REPLY_2: 0x21, // device -> server text reply (GT06N / Concox)
} as const;

/** Alarm codes from the alarm/language word. 0xFE/0xFF are Concox ACC events. */
export const ALARM = {
  NORMAL: 0x00,
  SOS: 0x01,
  POWER_CUT: 0x02,
  VIBRATION: 0x03,
  ACC_ON: 0xfe,
  ACC_OFF: 0xff,
} as const;

const STOP_0 = 0x0d;
const STOP_1 = 0x0a;

/** A valid frame can never exceed this, so a larger "length" means garbage. */
const MAX_FRAME_BYTES = 2048;

// --- Decoded shapes --------------------------------------------------------

export interface GpsFix {
  /** Device timestamp (GT06 devices report UTC by default). Null if invalid. */
  ts: Date | null;
  lat: number;
  lng: number;
  /** km/h */
  speed: number;
  /** degrees, 0-359 */
  course: number;
  satellites: number;
  /** Whether the receiver says the fix is positioned (not a stale last-known). */
  valid: boolean;
}

export interface TerminalStatus {
  /** ACC (ignition) line high. This is the field the theft alert depends on. */
  acc: boolean;
  /** Anti-theft "defence" armed. */
  armed: boolean;
  charging: boolean;
  gpsTracking: boolean;
  /** Oil/electricity cut relay engaged. */
  cutOff: boolean;
  /** 0-6 scale on GT06 status packets, null on variants that omit it. */
  voltageLevel: number | null;
  gsmSignal: number | null;
}

export type Gt06Packet =
  | { type: "login"; protocol: number; serial: number; imei: string }
  | { type: "heartbeat"; protocol: number; serial: number; status: TerminalStatus }
  | {
      type: "location";
      protocol: number;
      serial: number;
      fix: GpsFix;
      /** ACC from the location packet's trailing byte, when the variant has one. */
      acc: boolean | null;
    }
  | {
      type: "alarm";
      protocol: number;
      serial: number;
      fix: GpsFix;
      status: TerminalStatus | null;
      alarm: number;
    }
  | {
      type: "command_reply";
      protocol: number;
      serial: number;
      /** Echo of the server flag we put in the 0x80 command (0 on some firmwares). */
      serverFlag: number;
      /** The device's answer, e.g. "Cut off the fuel supply: Success!". */
      text: string;
    }
  | { type: "unknown"; protocol: number; serial: number; contentLength: number };

export class Gt06DecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Gt06DecodeError";
  }
}

// --- CRC -------------------------------------------------------------------

/** CRC-16/X-25: reflected poly 0x1021 (0x8408), init 0xFFFF, xorout 0xFFFF. */
export function crc16x25(buf: Uint8Array, start = 0, end = buf.length): number {
  let crc = 0xffff;
  for (let i = start; i < end; i++) {
    crc ^= buf[i]!;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0x8408 : crc >>> 1;
    }
  }
  return ~crc & 0xffff;
}

// --- Framing ---------------------------------------------------------------

export interface FrameResult {
  /** Complete, CRC-valid frames in arrival order. */
  frames: Buffer[];
  /** Unconsumed tail (a partial frame) to prepend to the next chunk. */
  rest: Buffer;
  /** Bytes thrown away while resynchronising (noise, bad CRC, bad stop bits). */
  discarded: number;
}

/**
 * Splits a TCP byte stream into GT06 frames. TCP has no message boundaries, so
 * one `data` event can hold half a frame or three frames; this handles both
 * and resyncs on the next start marker after any corruption.
 */
export function extractFrames(input: Buffer): FrameResult {
  const frames: Buffer[] = [];
  let offset = 0;
  let discarded = 0;

  while (offset < input.length) {
    const probe = probeFrame(input, offset);

    if (probe.kind === "frame") {
      // Copy so the caller's buffer can be released independently.
      frames.push(Buffer.from(input.subarray(offset, offset + probe.total)));
      offset += probe.total;
      continue;
    }

    if (probe.kind === "incomplete") {
      // A stray 0x78 0x78 in noise can claim a large length and stall the
      // stream. If a complete, valid frame starts later in the buffer, the
      // "incomplete" one was garbage: skip to the real frame.
      const next = findNextValidFrame(input, offset + 1);
      if (next === -1) break; // genuinely waiting for more bytes
      discarded += next - offset;
      offset = next;
      continue;
    }

    // invalid: skip one byte and rescan
    offset++;
    discarded++;
  }

  return { frames, rest: Buffer.from(input.subarray(offset)), discarded };
}

type Probe =
  | { kind: "frame"; total: number }
  | { kind: "incomplete" }
  | { kind: "invalid" };

/** Classifies the bytes at `offset` as a valid frame, a partial one, or noise. */
function probeFrame(input: Buffer, offset: number): Probe {
  const b0 = input[offset];
  const b1 = input[offset + 1];
  if (b1 === undefined) {
    // A lone trailing 0x78/0x79 could be the start of the next frame.
    return b0 === 0x78 || b0 === 0x79 ? { kind: "incomplete" } : { kind: "invalid" };
  }

  const isShort = b0 === 0x78 && b1 === 0x78;
  const isLong = b0 === 0x79 && b1 === 0x79;
  if (!isShort && !isLong) return { kind: "invalid" };

  const lenBytes = isShort ? 1 : 2;
  if (offset + 2 + lenBytes > input.length) return { kind: "incomplete" };

  const len = isShort ? input[offset + 2]! : input.readUInt16BE(offset + 2);
  const total = 2 + lenBytes + len + 2;

  // Smallest legal body: PROTO + SERIAL + CRC = 5.
  if (len < 5 || total > MAX_FRAME_BYTES) return { kind: "invalid" };
  if (offset + total > input.length) return { kind: "incomplete" };

  const end = offset + total;
  const stopOk = input[end - 2] === STOP_0 && input[end - 1] === STOP_1;
  if (!stopOk) return { kind: "invalid" };
  if (input.readUInt16BE(end - 4) !== crc16x25(input, offset + 2, end - 4)) {
    return { kind: "invalid" };
  }
  return { kind: "frame", total };
}

function findNextValidFrame(input: Buffer, from: number): number {
  for (let i = from; i < input.length - 1; i++) {
    if (probeFrame(input, i).kind === "frame") return i;
  }
  return -1;
}

// --- Field decoders --------------------------------------------------------

function need(content: Buffer, bytes: number, what: string): void {
  if (content.length < bytes) {
    throw new Gt06DecodeError(`${what}: need ${bytes} bytes, got ${content.length}`);
  }
}

/** 8 BCD bytes -> 16 digits with a leading 0 pad -> 15-digit IMEI. */
export function decodeImei(bcd: Buffer): string {
  const digits = bcd.toString("hex");
  const imei = digits.length === 16 && digits.startsWith("0") ? digits.slice(1) : digits;
  if (!/^\d{15}$/.test(imei)) {
    throw new Gt06DecodeError(`invalid IMEI BCD "${digits}"`);
  }
  return imei;
}

function decodeDate(c: Buffer, o: number): Date | null {
  const [yy, mo, dd, hh, mi, ss] = [c[o]!, c[o + 1]!, c[o + 2]!, c[o + 3]!, c[o + 4]!, c[o + 5]!];
  if (mo < 1 || mo > 12 || dd < 1 || dd > 31 || hh > 23 || mi > 59 || ss > 59) return null;
  return new Date(Date.UTC(2000 + yy, mo - 1, dd, hh, mi, ss));
}

/** GPS block: date(6) gpsInfo(1) lat(4) lng(4) speed(1) courseStatus(2) = 18 bytes. */
const GPS_BLOCK = 18;

function decodeGps(c: Buffer, o: number): GpsFix {
  need(c, o + GPS_BLOCK, "GPS block");
  const ts = decodeDate(c, o);
  const satellites = c[o + 6]! & 0x0f;
  // Coordinates are minutes * 30000, i.e. degrees * 1_800_000.
  let lat = c.readUInt32BE(o + 7) / 1_800_000;
  let lng = c.readUInt32BE(o + 11) / 1_800_000;
  const speed = c[o + 15]!;
  const flags = c.readUInt16BE(o + 16);

  const course = flags & 0x03ff;
  const north = (flags & 0x0400) !== 0;
  const west = (flags & 0x0800) !== 0;
  const valid = (flags & 0x1000) !== 0;

  if (!north) lat = -lat;
  if (west) lng = -lng;

  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new Gt06DecodeError(`coordinates out of range (${lat}, ${lng})`);
  }

  return { ts, lat, lng, speed, course, satellites, valid };
}

/**
 * LBS block size. MCC(2) MNC(1|2) LAC(2) CellID(3). Concox sets the MCC high
 * bit to signal a 2-byte MNC.
 */
function lbsSize(c: Buffer, o: number): number {
  if (c.length < o + 2) return 8;
  return c.readUInt16BE(o) & 0x8000 ? 9 : 8;
}

/** Terminal-info byte plus the optional voltage/GSM bytes that follow it. */
function decodeStatus(c: Buffer, o: number, voltageBytes: 1 | 2): TerminalStatus {
  need(c, o + 1, "terminal info");
  const info = c[o]!;
  const voltageEnd = o + 1 + voltageBytes;
  return {
    armed: (info & 0x01) !== 0,
    acc: (info & 0x02) !== 0,
    charging: (info & 0x04) !== 0,
    gpsTracking: (info & 0x40) !== 0,
    cutOff: (info & 0x80) !== 0,
    voltageLevel:
      c.length >= voltageEnd
        ? voltageBytes === 1
          ? c[o + 1]!
          : c.readUInt16BE(o + 1)
        : null,
    gsmSignal: c.length > voltageEnd ? c[voltageEnd]! : null,
  };
}

// --- Packet decoder --------------------------------------------------------

/** Decodes one frame previously returned by `extractFrames`. */
export function decodeFrame(frame: Buffer): Gt06Packet {
  const headerLen = frame[0] === 0x78 ? 3 : 4;
  const protocol = frame[headerLen]!;
  const serial = frame.readUInt16BE(frame.length - 6);
  const content = frame.subarray(headerLen + 1, frame.length - 6);

  switch (protocol) {
    case PROTO.LOGIN: {
      need(content, 8, "login");
      return { type: "login", protocol, serial, imei: decodeImei(content.subarray(0, 8)) };
    }

    case PROTO.HEARTBEAT:
    case PROTO.HEARTBEAT_2: {
      const status = decodeStatus(content, 0, protocol === PROTO.HEARTBEAT_2 ? 2 : 1);
      return { type: "heartbeat", protocol, serial, status };
    }

    case PROTO.LOCATION:
    case PROTO.LOCATION_2: {
      const fix = decodeGps(content, 0);
      // The ACC byte sits right after the LBS block. Always present on 0x22;
      // on classic 0x12 only some firmwares append it.
      const accOffset = GPS_BLOCK + lbsSize(content, GPS_BLOCK);
      const acc = content.length > accOffset ? content[accOffset] !== 0 : null;
      return { type: "location", protocol, serial, fix, acc };
    }

    case PROTO.ALARM:
    case PROTO.ALARM_2: {
      const fix = decodeGps(content, 0);
      // Alarm packets prefix the LBS block with its own length byte.
      need(content, GPS_BLOCK + 1, "alarm LBS length");
      const lbsLen = content[GPS_BLOCK]!;
      const statusOffset = GPS_BLOCK + (lbsLen === 0 ? 1 : lbsLen);
      // terminalInfo(1) voltage(1) gsm(1) alarm(1) language(1)
      const status =
        content.length > statusOffset ? decodeStatus(content, statusOffset, 1) : null;
      const alarmOffset = statusOffset + 3;
      const alarm = content.length > alarmOffset ? content[alarmOffset]! : ALARM.NORMAL;
      return { type: "alarm", protocol, serial, fix, status, alarm };
    }

    case PROTO.COMMAND_REPLY: {
      // LEN(1) = server flag (4) + text; some firmwares append a 2-byte language.
      need(content, 5, "command reply");
      const len = content[0]!;
      const serverFlag = content.readUInt32BE(1);
      const textEnd = Math.min(content.length, 1 + Math.max(len, 4));
      const text = content.subarray(5, textEnd).toString("ascii");
      return { type: "command_reply", protocol, serial, serverFlag, text: cleanText(text) };
    }

    case PROTO.COMMAND_REPLY_2: {
      // server flag (4) + encoding (1: 0x01 ASCII, 0x02 UTF-16BE) + text.
      need(content, 5, "command reply");
      const serverFlag = content.readUInt32BE(0);
      const body = content.subarray(5);
      const text = content[4] === 0x02 ? decodeUtf16be(body) : body.toString("ascii");
      return { type: "command_reply", protocol, serial, serverFlag, text: cleanText(text) };
    }

    default:
      return { type: "unknown", protocol, serial, contentLength: content.length };
  }
}

function decodeUtf16be(buf: Buffer): string {
  const swapped = Buffer.from(buf.subarray(0, buf.length - (buf.length % 2)));
  swapped.swap16();
  return swapped.toString("utf16le");
}

/** Replaces NUL padding and control characters some firmwares leave in replies. */
function cleanText(text: string): string {
  return text.replace(/[\x00-\x1f\x7f]+/g, " ").trim();
}

/** Protocols the server must acknowledge, or the device keeps resending / reconnects. */
export function requiresAck(protocol: number): boolean {
  return (
    protocol === PROTO.LOGIN ||
    protocol === PROTO.HEARTBEAT ||
    protocol === PROTO.HEARTBEAT_2 ||
    protocol === PROTO.ALARM ||
    protocol === PROTO.ALARM_2
  );
}

// --- Encoders (server acks + simulator/test packets) ------------------------

/** Wraps PROTO + CONTENT into a complete short frame with serial and CRC. */
export function encodeFrame(protocol: number, content: Uint8Array, serial: number): Buffer {
  const len = 1 + content.length + 2 + 2;
  if (len > 0xff) throw new RangeError("content too long for a short frame");
  const frame = Buffer.alloc(2 + 1 + len + 2);
  frame[0] = 0x78;
  frame[1] = 0x78;
  frame[2] = len;
  frame[3] = protocol;
  frame.set(content, 4);
  frame.writeUInt16BE(serial & 0xffff, 4 + content.length);
  frame.writeUInt16BE(crc16x25(frame, 2, frame.length - 4), frame.length - 4);
  frame[frame.length - 2] = STOP_0;
  frame[frame.length - 1] = STOP_1;
  return frame;
}

/**
 * 0x80 online command: LEN(1) SERVER_FLAG(4) COMMAND(ascii) [LANGUAGE(2)].
 * LEN counts the server flag plus the command text. The device answers with a
 * 0x15 / 0x21 frame carrying the same server flag, which is how a reply is
 * matched to the command that caused it.
 */
export function encodeCommand(
  command: string,
  serverFlag: number,
  serial: number,
  withLanguage = false,
): Buffer {
  if (!/^[\x20-\x7e]+$/.test(command)) throw new RangeError("command must be printable ASCII");
  const text = Buffer.from(command, "ascii");
  const content = Buffer.alloc(1 + 4 + text.length + (withLanguage ? 2 : 0));
  content[0] = 4 + text.length;
  content.writeUInt32BE(serverFlag >>> 0, 1);
  text.copy(content, 5);
  if (withLanguage) content.writeUInt16BE(0x0002, 5 + text.length); // English
  return encodeFrame(PROTO.COMMAND, content, serial);
}

/** Device-side 0x15 reply, for the simulator and tests. */
export function encodeCommandReply(text: string, serverFlag: number, serial: number): Buffer {
  const body = Buffer.from(text, "ascii");
  const content = Buffer.alloc(1 + 4 + body.length + 2);
  content[0] = 4 + body.length;
  content.writeUInt32BE(serverFlag >>> 0, 1);
  body.copy(content, 5);
  content.writeUInt16BE(0x0002, 5 + body.length);
  return encodeFrame(PROTO.COMMAND_REPLY, content, serial);
}

/** Standard server reply: empty content echoing the protocol and serial. */
export function encodeAck(protocol: number, serial: number): Buffer {
  return encodeFrame(protocol, new Uint8Array(0), serial);
}

export function encodeLogin(imei: string, serial: number): Buffer {
  if (!/^\d{15}$/.test(imei)) throw new RangeError("IMEI must be 15 digits");
  return encodeFrame(PROTO.LOGIN, Buffer.from("0" + imei, "hex"), serial);
}

function terminalInfoByte(acc: boolean): number {
  // GPS tracking on + ACC bit.
  return 0x40 | (acc ? 0x02 : 0x00);
}

export function encodeHeartbeat(acc: boolean, serial: number): Buffer {
  // terminalInfo, voltage level 4 (medium), GSM 4 (strong), alarm 0, lang 0x02 (EN)
  return encodeFrame(
    PROTO.HEARTBEAT,
    Buffer.from([terminalInfoByte(acc), 0x04, 0x04, 0x00, 0x02]),
    serial,
  );
}

export interface EncodeFixInput {
  ts: Date;
  lat: number;
  lng: number;
  speed: number;
  course?: number;
}

function encodeGpsBlock(fix: EncodeFixInput): Buffer {
  const b = Buffer.alloc(GPS_BLOCK);
  const d = fix.ts;
  b[0] = d.getUTCFullYear() - 2000;
  b[1] = d.getUTCMonth() + 1;
  b[2] = d.getUTCDate();
  b[3] = d.getUTCHours();
  b[4] = d.getUTCMinutes();
  b[5] = d.getUTCSeconds();
  b[6] = 0xc0 | 9; // info length 12, 9 satellites
  b.writeUInt32BE(Math.round(Math.abs(fix.lat) * 1_800_000), 7);
  b.writeUInt32BE(Math.round(Math.abs(fix.lng) * 1_800_000), 11);
  b[15] = Math.max(0, Math.min(255, Math.round(fix.speed)));
  let flags = (fix.course ?? 0) & 0x03ff;
  flags |= 0x1000; // positioned
  if (fix.lat >= 0) flags |= 0x0400; // north
  if (fix.lng < 0) flags |= 0x0800; // west
  b.writeUInt16BE(flags, 16);
  return b;
}

/** Dummy LBS: MCC 410 (Pakistan), MNC 1, LAC 0x0001, cell 0x000001. */
const DUMMY_LBS = Buffer.from([0x01, 0x9a, 0x01, 0x00, 0x01, 0x00, 0x00, 0x01]);

/** 0x22 location packet including the ACC byte. */
export function encodeLocation(fix: EncodeFixInput, acc: boolean, serial: number): Buffer {
  return encodeFrame(
    PROTO.LOCATION_2,
    Buffer.concat([encodeGpsBlock(fix), DUMMY_LBS, Buffer.from([acc ? 1 : 0, 0x00, 0x00])]),
    serial,
  );
}

/** 0x16 alarm packet; use ALARM.ACC_ON for an explicit ignition event. */
export function encodeAlarm(
  fix: EncodeFixInput,
  acc: boolean,
  alarm: number,
  serial: number,
): Buffer {
  return encodeFrame(
    PROTO.ALARM,
    Buffer.concat([
      encodeGpsBlock(fix),
      Buffer.from([0x09]), // LBS length incl. itself
      DUMMY_LBS,
      Buffer.from([terminalInfoByte(acc), 0x04, 0x04, alarm & 0xff, 0x02]),
    ]),
    serial,
  );
}
