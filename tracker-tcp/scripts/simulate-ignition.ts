/**
 * Fake C32/GT06 device for local end-to-end testing without hardware.
 *
 * Sequence: login -> heartbeat (ACC off) -> location (ACC off)
 *           -> location (ACC on)  <- this is what triggers the theft alert
 *           -> heartbeat (ACC on)
 *
 * Usage:
 *   npm run simulate -- --imei 862095050123456
 *   npm run simulate -- --imei 862095050123456 --host 1.2.3.4 --port 8090 --lat 24.86 --lng 67.0
 *   npm run simulate -- --imei 862095050123456 --mode alarm   (send Concox 0xFE ACC-ON alarm)
 *   npm run simulate -- --imei 862095050123456 --stay         (stay online and answer
 *                                                               engine on/off commands)
 *
 * The IMEI must belong to a Device paired with a Vehicle in the database for
 * the backend to accept the alert.
 */
import net from "node:net";
import { parseArgs } from "node:util";

import {
  ALARM,
  encodeAlarm,
  encodeCommandReply,
  encodeHeartbeat,
  encodeLocation,
  encodeLogin,
  extractFrames,
  PROTO,
} from "../src/gt06/codec.js";

const { values } = parseArgs({
  options: {
    imei: { type: "string" },
    host: { type: "string", default: "127.0.0.1" },
    port: { type: "string", default: process.env.TRACKER_TCP_PORT ?? "8090" },
    lat: { type: "string", default: "24.8607" },
    lng: { type: "string", default: "67.0011" },
    mode: { type: "string", default: "location" }, // location | alarm
    stay: { type: "boolean", default: false },
  },
});

const imei = values.imei ?? "";
if (!/^\d{15}$/.test(imei)) {
  console.error("--imei <15 digits> is required");
  process.exit(2);
}
const port = Number(values.port);
const lat = Number(values.lat);
const lng = Number(values.lng);
if (!Number.isInteger(port) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
  console.error("invalid --port / --lat / --lng");
  process.exit(2);
}
if (values.mode !== "location" && values.mode !== "alarm") {
  console.error("--mode must be location or alarm");
  process.exit(2);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function run(): Promise<void> {
  const socket = net.connect(port, values.host!);
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("error", reject);
  });
  console.log(`connected to ${values.host}:${port}`);

  let buf: Buffer = Buffer.alloc(0);
  socket.on("data", (chunk: Buffer) => {
    const r = extractFrames(Buffer.concat([buf, chunk]));
    buf = r.rest;
    // An ACK is 78 78 05 PROTO SERIAL(2) CRC(2) 0D 0A.
    for (const f of r.frames) {
      if (f[3] === PROTO.COMMAND) {
        // 78 78 LEN 80 CMDLEN FLAG(4) TEXT ...
        const flag = f.readUInt32BE(5);
        const command = f.subarray(9, 9 + f[4]! - 4).toString("ascii");
        const reply = /^relay,1#$|^dyd/i.test(command)
          ? "Cut off the fuel supply: Success!"
          : /^relay,0#$|^hfyd/i.test(command)
            ? "Restore fuel supply: Success!"
            : "Unknown command";
        console.log(`  <- COMMAND "${command}" (flag ${flag}) -> replying "${reply}"`);
        socket.write(encodeCommandReply(reply, flag, serial++));
        continue;
      }
      console.log(`  <- ack protocol 0x${f[3]!.toString(16).padStart(2, "0")} serial ${f.readUInt16BE(4)}`);
    }
  });

  let serial = 1;
  const send = async (label: string, frame: Buffer) => {
    console.log(`-> ${label}: ${frame.toString("hex")}`);
    socket.write(frame);
    await wait(700);
  };

  const fix = () => ({ ts: new Date(), lat, lng, speed: 0, course: 0 });

  await send("login", encodeLogin(imei, serial++));
  await send("heartbeat ACC=off", encodeHeartbeat(false, serial++));
  await send("location ACC=off", encodeLocation(fix(), false, serial++));

  if (values.mode === "alarm") {
    await send("ALARM 0xFE ACC ON", encodeAlarm(fix(), true, ALARM.ACC_ON, serial++));
  } else {
    await send("location ACC=ON", encodeLocation({ ...fix(), speed: 3 }, true, serial++));
  }
  await send("heartbeat ACC=on", encodeHeartbeat(true, serial++));

  if (values.stay) {
    console.log("staying online; send engine on/off from the app. Ctrl+C to quit.");
    setInterval(() => socket.write(encodeHeartbeat(true, serial++)), 30_000);
    socket.on("close", () => {
      console.log("server closed the connection");
      process.exit(0);
    });
    return;
  }

  socket.end();
  console.log("done - check the tracker-tcp logs for 'IGNITION ON detected' / 'alert delivered'");
}

run().catch((err: unknown) => {
  console.error("simulation failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
