/**
 * tracker-tcp: standalone TCP ingestion for GT06-family trackers (C32).
 *
 * Accepts device connections, decodes GT06 frames, keeps a per-IMEI registry
 * and POSTs ignition-on events to the Next.js backend. It also serves a small
 * HTTP API (http-api.ts) through which the backend sends engine cut / restore
 * commands to a connected device. Runs as its own
 * process; it must never be folded into a Next.js route (serverless platforms
 * cannot hold long-lived TCP sockets).
 */
import net from "node:net";
import { pathToFileURL } from "node:url";

import { AlertClient } from "./alert-client.js";
import { CommandDispatcher, type CommandTarget } from "./commands.js";
import { loadConfig, type Config } from "./config.js";
import {
  ALARM,
  decodeFrame,
  encodeAck,
  extractFrames,
  requiresAck,
  type Gt06Packet,
} from "./gt06/codec.js";
import { createHttpApi } from "./http-api.js";
import { errFields, isDebug, log, redactImei, setLogLevel } from "./logger.js";
import { DeviceRegistry } from "./registry.js";

/** A legit device never buffers this much without completing a frame. */
const MAX_SOCKET_BUFFER = 16 * 1024;
/** Close sockets that never send a valid login. */
const LOGIN_TIMEOUT_MS = 60_000;
const SHUTDOWN_TIMEOUT_MS = 15_000;
const PRUNE_INTERVAL_MS = 60 * 60_000;
const STATS_INTERVAL_MS = 5 * 60_000;

interface Connection {
  id: number;
  socket: net.Socket;
  remote: string;
  imei: string | null;
  openedAt: number;
  buffer: Buffer;
  loginTimer: NodeJS.Timeout | null;
  /** Serial for frames we originate (commands), per GT06 convention. */
  serial: number;
}

export function startServer(config: Config) {
  const registry = new DeviceRegistry(config.ignitionDebounceMs);
  const alerts = new AlertClient(config.alertUrl, config.apiKey);
  const connections = new Map<number, Connection>();
  const commands = new CommandDispatcher(config.commandTimeoutMs, config.commandLanguage);
  let nextId = 1;

  /** The live socket serving an IMEI, wrapped for the command dispatcher. */
  function commandTarget(imei: string): CommandTarget | null {
    const id = registry.get(imei)?.connectionId;
    const conn = id == null ? undefined : connections.get(id);
    if (!conn || conn.imei !== imei || conn.socket.destroyed) return null;
    return {
      imei,
      write: (frame) => {
        if (isDebug()) log.debug("tx", { conn: conn.id, hex: frame.toString("hex") });
        return conn.socket.write(frame);
      },
      nextSerial: () => (conn.serial = (conn.serial + 1) & 0xffff),
    };
  }

  // --- Packet handling -------------------------------------------------------

  function emitIgnition(conn: Connection, imei: string, packetTs: Date | null): void {
    const state = registry.get(imei);
    const fix = state?.lastFix ?? null;
    const ts = packetTs ?? new Date();
    log.info("IGNITION ON detected", {
      conn: conn.id,
      imei: redactImei(imei),
      hasFix: fix !== null,
    });
    alerts.send({
      imei,
      event: "ignition_on",
      lat: fix?.lat ?? null,
      lng: fix?.lng ?? null,
      ts: ts.toISOString(),
    });
  }

  function handlePacket(conn: Connection, packet: Gt06Packet): void {
    if (packet.type === "login") {
      if (config.allowedImeis.size > 0 && !config.allowedImeis.has(packet.imei)) {
        log.warn("login rejected: IMEI not in allowlist", {
          conn: conn.id,
          remote: conn.remote,
          imei: redactImei(packet.imei),
        });
        conn.socket.destroy();
        return;
      }

      // A device that logs in on a second socket has reconnected; the old
      // one is dead weight that would otherwise linger until its timeout.
      const previous = registry.login(packet.imei, conn.id);
      if (previous !== null) {
        const old = connections.get(previous);
        if (old) {
          log.info("device reconnected, closing previous socket", {
            imei: redactImei(packet.imei),
            oldConn: previous,
            newConn: conn.id,
          });
          old.imei = null; // its close handler must not mark the IMEI offline
          old.socket.destroy();
        }
      }

      conn.imei = packet.imei;
      if (conn.loginTimer) {
        clearTimeout(conn.loginTimer);
        conn.loginTimer = null;
      }
      log.info("device login", {
        conn: conn.id,
        remote: conn.remote,
        imei: redactImei(packet.imei),
        online: registry.onlineCount(),
      });
      return;
    }

    // GT06 requires login first; data from an anonymous socket can't be
    // attributed to a vehicle, so it is dropped (not acked, which prompts the
    // device to log in again).
    if (!conn.imei) {
      log.warn("packet before login, ignoring", {
        conn: conn.id,
        remote: conn.remote,
        type: packet.type,
        protocol: hex(packet.protocol),
      });
      return;
    }

    const imei = conn.imei;
    registry.touch(imei);

    switch (packet.type) {
      case "heartbeat": {
        log.debug("heartbeat", { conn: conn.id, imei: redactImei(imei), acc: packet.status.acc });
        registry.recordRelay(imei, packet.status.cutOff);
        if (registry.updateAcc(imei, { acc: packet.status.acc })) {
          emitIgnition(conn, imei, null);
        }
        break;
      }

      case "location": {
        const { fix } = packet;
        if (fix.valid) {
          const fixTs = fix.ts ?? new Date();
          registry.recordFix(imei, { lat: fix.lat, lng: fix.lng, ts: fixTs, speed: fix.speed });
          alerts.send({
            imei,
            event: "location",
            lat: fix.lat,
            lng: fix.lng,
            speed: fix.speed,
            ...(packet.acc !== null ? { ignition: packet.acc } : {}),
            ts: fixTs.toISOString(),
          });
        }
        log.debug("location", {
          conn: conn.id,
          imei: redactImei(imei),
          valid: fix.valid,
          speed: fix.speed,
          acc: packet.acc,
        });
        if (packet.acc !== null && registry.updateAcc(imei, { acc: packet.acc })) {
          emitIgnition(conn, imei, fix.ts);
        }
        break;
      }

      case "alarm": {
        const { fix, alarm } = packet;
        if (fix.valid) {
          registry.recordFix(imei, { lat: fix.lat, lng: fix.lng, ts: fix.ts ?? new Date(), speed: fix.speed });
        }
        if (packet.status) registry.recordRelay(imei, packet.status.cutOff);
        log.info("alarm", { conn: conn.id, imei: redactImei(imei), alarm: hex(alarm) });

        // Concox explicit ACC events win over the status bit.
        let acc: boolean | null = packet.status?.acc ?? null;
        let explicitEvent = false;
        if (alarm === ALARM.ACC_ON) {
          acc = true;
          explicitEvent = true;
        } else if (alarm === ALARM.ACC_OFF) {
          acc = false;
        }
        if (acc !== null && registry.updateAcc(imei, { acc, explicitEvent })) {
          emitIgnition(conn, imei, fix.ts);
        }
        break;
      }

      case "command_reply":
        commands.handleReply(imei, packet.serverFlag, packet.text);
        break;

      case "unknown":
        log.debug("unhandled protocol", {
          conn: conn.id,
          imei: redactImei(imei),
          protocol: hex(packet.protocol),
          length: packet.contentLength,
        });
        break;
    }
  }

  function onData(conn: Connection, chunk: Buffer): void {
    conn.buffer = conn.buffer.length === 0 ? chunk : Buffer.concat([conn.buffer, chunk]);

    if (conn.buffer.length > MAX_SOCKET_BUFFER) {
      log.warn("socket buffer overflow, closing", { conn: conn.id, remote: conn.remote });
      conn.socket.destroy();
      return;
    }

    const { frames, rest, discarded } = extractFrames(conn.buffer);
    conn.buffer = rest;

    if (discarded > 0) {
      log.warn("discarded bytes while resyncing", { conn: conn.id, discarded });
    }

    for (const frame of frames) {
      // Full hex (including IMEI) only at debug level.
      if (isDebug()) log.debug("rx", { conn: conn.id, hex: frame.toString("hex") });

      let packet: Gt06Packet;
      try {
        packet = decodeFrame(frame);
      } catch (err) {
        log.warn("decode failed", { conn: conn.id, ...errFields(err) });
        continue;
      }

      try {
        handlePacket(conn, packet);
      } catch (err) {
        // One bad packet must never take the process (and every device) down.
        log.error("packet handler threw", { conn: conn.id, type: packet.type, ...errFields(err) });
      }

      // ACK after handling so a rejected login (socket destroyed) isn't acked.
      if (requiresAck(packet.protocol) && !conn.socket.destroyed && (packet.type === "login" || conn.imei)) {
        const ack = encodeAck(packet.protocol, packet.serial);
        conn.socket.write(ack);
        if (isDebug()) log.debug("tx", { conn: conn.id, hex: ack.toString("hex") });
      }
    }
  }

  // --- Server ---------------------------------------------------------------

  const server = net.createServer((socket) => {
    const id = nextId++;
    const remote = `${socket.remoteAddress ?? "?"}:${socket.remotePort ?? "?"}`;
    const conn: Connection = {
      id,
      socket,
      remote,
      imei: null,
      openedAt: Date.now(),
      buffer: Buffer.alloc(0),
      loginTimer: null,
      serial: 0,
    };
    connections.set(id, conn);
    log.info("connection opened", { conn: id, remote, connections: connections.size });

    socket.setNoDelay(true);
    socket.setKeepAlive(true, 60_000);
    // Heartbeat timeout: no bytes at all for this long means the device (or
    // the cellular path to it) is gone even if TCP hasn't noticed.
    socket.setTimeout(config.heartbeatTimeoutMs);

    conn.loginTimer = setTimeout(() => {
      if (!conn.imei) {
        log.warn("no login received, closing", { conn: id, remote });
        socket.destroy();
      }
    }, LOGIN_TIMEOUT_MS);

    socket.on("data", (chunk: Buffer) => onData(conn, chunk));

    socket.on("timeout", () => {
      log.warn("heartbeat timeout, disconnecting", {
        conn: id,
        imei: redactImei(conn.imei),
        idleMs: config.heartbeatTimeoutMs,
      });
      socket.destroy();
    });

    socket.on("error", (err) => {
      // ECONNRESET etc. are routine on cellular links; the close handler logs.
      log.debug("socket error", { conn: id, ...errFields(err) });
    });

    socket.on("close", (hadError) => {
      if (conn.loginTimer) clearTimeout(conn.loginTimer);
      connections.delete(id);
      const wentOffline = conn.imei ? registry.disconnect(conn.imei, id) : false;
      // A command waiting on this socket can't get its reply here any more.
      if (wentOffline && conn.imei) commands.abandon(conn.imei);
      log.info("connection closed", {
        conn: id,
        remote,
        imei: redactImei(conn.imei),
        hadError,
        durationS: Math.round((Date.now() - conn.openedAt) / 1000),
        deviceOffline: wentOffline,
        connections: connections.size,
      });
    });
  });

  server.maxConnections = config.maxConnections;

  server.on("error", (err: NodeJS.ErrnoException) => {
    log.error("server error", errFields(err));
    if (err.code === "EADDRINUSE" || err.code === "EACCES") {
      // Can't recover from a bind failure; let the supervisor restart us.
      process.exit(1);
    }
  });

  server.listen(config.port, config.host, () => {
    log.info("tracker-tcp listening", {
      host: config.host,
      port: config.port,
      alertUrl: config.alertUrl,
      heartbeatTimeoutMs: config.heartbeatTimeoutMs,
      allowlist: config.allowedImeis.size || "off",
    });
  });

  const httpServer = createHttpApi({ config, registry, commands, target: commandTarget });
  httpServer.on("error", (err: NodeJS.ErrnoException) => {
    log.error("http server error", errFields(err));
    if (err.code === "EADDRINUSE" || err.code === "EACCES") process.exit(1);
  });
  httpServer.listen(config.httpPort, config.host, () => {
    log.info("command API listening", { host: config.host, port: config.httpPort });
  });

  const pruneTimer = setInterval(() => {
    const removed = registry.prune();
    if (removed > 0) log.info("pruned stale devices", { removed });
  }, PRUNE_INTERVAL_MS);
  pruneTimer.unref();

  const statsTimer = setInterval(() => {
    log.info("stats", {
      connections: connections.size,
      devicesOnline: registry.onlineCount(),
      devicesKnown: registry.size,
      alertsPending: alerts.pending,
    });
  }, STATS_INTERVAL_MS);
  statsTimer.unref();

  // --- Shutdown ---------------------------------------------------------------

  let shuttingDown = false;
  async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info("shutting down", { signal, connections: connections.size });

    const force = setTimeout(() => {
      log.error("forced exit after shutdown timeout");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    force.unref();

    clearInterval(pruneTimer);
    clearInterval(statsTimer);

    // Stop accepting, then close device sockets. Devices reconnect on their
    // own once a new instance is listening.
    server.close();
    httpServer.close();
    commands.abandonAll();
    for (const conn of connections.values()) conn.socket.end();
    setTimeout(() => {
      for (const conn of connections.values()) conn.socket.destroy();
    }, 2000).unref();

    await alerts.drain(SHUTDOWN_TIMEOUT_MS - 3000);
    log.info("shutdown complete");
    process.exit(0);
  }

  return { server, httpServer, registry, alerts, commands, connections, shutdown };
}

function hex(n: number): string {
  return "0x" + n.toString(16).padStart(2, "0");
}

// --- Entrypoint ---------------------------------------------------------------

function main(): void {
  let config: Config;
  try {
    config = loadConfig();
  } catch (err) {
    log.error("invalid configuration", errFields(err));
    process.exit(1);
  }
  setLogLevel(config.logLevel);

  const { shutdown } = startServer(config);

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  process.on("unhandledRejection", (reason) => {
    log.error("unhandled rejection", errFields(reason));
  });
  process.on("uncaughtException", (err) => {
    // State may be corrupt; exit and let systemd/pm2/Docker restart cleanly.
    log.error("uncaught exception", { ...errFields(err), stack: err.stack });
    process.exit(1);
  });
}

// Only start when executed directly, so tests can import startServer().
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
