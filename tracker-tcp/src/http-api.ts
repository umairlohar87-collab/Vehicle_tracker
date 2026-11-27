/**
 * Small HTTP API so the Next.js backend can reach devices. GT06 trackers only
 * talk to this process (it holds their sockets), so a command from the app has
 * to come through here:
 *
 *   app -> Next.js /api/vehicles/:id/ignition -> POST /commands (this) -> 0x80 -> tracker
 *
 * Routes:
 *   GET  /health                -> liveness, no auth
 *   GET  /devices/:imei         -> online state, ACC, relay, last fix
 *   POST /commands              -> { imei, action: "engine_off" | "engine_on" }
 *
 * Everything except /health requires `x-api-key: $TRACKER_API_KEY`.
 */
import http from "node:http";
import { timingSafeEqual } from "node:crypto";

import { CommandError, type CommandDispatcher, type CommandTarget, type EngineAction } from "./commands.js";
import type { Config } from "./config.js";
import { errFields, log, redactImei } from "./logger.js";
import type { DeviceRegistry } from "./registry.js";

const MAX_BODY_BYTES = 4 * 1024;
/** A fix older than this says nothing about whether the car is moving now. */
const MOVING_FIX_MAX_AGE_MS = 2 * 60_000;

export interface HttpApiDeps {
  config: Config;
  registry: DeviceRegistry;
  commands: CommandDispatcher;
  /** Live socket for an IMEI, or null when the device isn't connected. */
  target: (imei: string) => CommandTarget | null;
}

export function createHttpApi({ config, registry, commands, target }: HttpApiDeps): http.Server {
  const expectedKey = Buffer.from(config.apiKey);

  function authorized(req: http.IncomingMessage): boolean {
    const header = req.headers["x-api-key"];
    if (typeof header !== "string") return false;
    const given = Buffer.from(header);
    return given.length === expectedKey.length && timingSafeEqual(given, expectedKey);
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");

    if (req.method === "GET" && url.pathname === "/health") {
      return send(res, 200, { ok: true, devicesOnline: registry.onlineCount() });
    }

    if (!authorized(req)) return send(res, 401, { error: "unauthorized" });

    const deviceMatch = /^\/devices\/(\d{15})$/.exec(url.pathname);
    if (req.method === "GET" && deviceMatch) {
      const imei = deviceMatch[1]!;
      const d = registry.get(imei);
      return send(res, 200, {
        imei,
        online: target(imei) !== null,
        acc: d?.acc ?? null,
        relayCut: d?.relayCut ?? null,
        lastSeenAt: d?.lastSeenAt.toISOString() ?? null,
        lastFix: d?.lastFix
          ? { lat: d.lastFix.lat, lng: d.lastFix.lng, speed: d.lastFix.speed, ts: d.lastFix.ts.toISOString() }
          : null,
        commandPending: commands.isBusy(imei),
      });
    }

    if (req.method === "POST" && url.pathname === "/commands") {
      const body = await readJson(req);
      const imei = typeof body?.imei === "string" ? body.imei : "";
      const action = body?.action;
      if (!/^\d{15}$/.test(imei) || (action !== "engine_off" && action !== "engine_on")) {
        return send(res, 400, {
          error: "invalid_payload",
          message: 'body must be { imei: "<15 digits>", action: "engine_off" | "engine_on" }',
        });
      }
      return runCommand(res, imei, action);
    }

    return send(res, 404, { error: "not_found" });
  }

  async function runCommand(
    res: http.ServerResponse,
    imei: string,
    action: EngineAction,
  ): Promise<void> {
    const t = target(imei);
    if (!t) {
      return send(res, 409, { error: "device_offline", message: "tracker is not connected" });
    }

    if (action === "engine_off" && config.maxCutSpeedKmh > 0) {
      const fix = registry.get(imei)?.lastFix;
      const fresh = fix && Date.now() - fix.ts.getTime() < MOVING_FIX_MAX_AGE_MS;
      if (fresh && fix.speed > config.maxCutSpeedKmh) {
        return send(res, 409, {
          error: "vehicle_moving",
          message: `vehicle is moving at ${fix.speed} km/h; engine cut refused above ${config.maxCutSpeedKmh} km/h`,
          speed: fix.speed,
        });
      }
    }

    const command = action === "engine_off" ? config.engineOffCommand : config.engineOnCommand;
    log.info("engine command requested", { imei: redactImei(imei), action });

    let result;
    try {
      result = await commands.send(t, command);
    } catch (err) {
      if (err instanceof CommandError) return send(res, 409, { error: err.code, message: err.message });
      throw err;
    }

    switch (result.status) {
      case "ok":
        return send(res, 200, { ok: true, action, reply: result.reply });
      case "rejected":
        return send(res, 422, {
          error: "device_rejected",
          message: "tracker refused the command",
          action,
          reply: result.reply,
        });
      case "timeout":
        return send(res, 504, {
          error: "no_reply",
          message: "command was sent but the tracker did not confirm it in time",
          action,
        });
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      log.error("http handler error", errFields(err));
      if (!res.headersSent) send(res, 500, { error: "internal" });
      else res.destroy();
    });
  });
  // Commands wait for the device; keep the socket open a bit past that.
  server.requestTimeout = config.commandTimeoutMs + 10_000;
  return server;
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(json),
  });
  res.end(json);
}

function readJson(req: http.IncomingMessage): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        resolve(parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null);
      } catch {
        resolve(null);
      }
    });
    req.on("error", () => resolve(null));
  });
}
