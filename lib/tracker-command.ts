import "server-only";

// Client for tracker-tcp's command API (tracker-tcp/src/http-api.ts).
//
// GT06 trackers keep a TCP socket open to tracker-tcp, not to this app, so a
// command for a device has to go through it:
//
//   app -> /api/vehicles/:id/ignition -> tracker-tcp POST /commands -> tracker
//
// Env:
//   TRACKER_TCP_URL  base URL of tracker-tcp's HTTP port, e.g. https://tracker-tcp.up.railway.app
//   TRACKER_API_KEY  same shared secret tracker-tcp is configured with

export type EngineAction = "engine_off" | "engine_on";

export type EngineCommandResult =
  | { ok: true; reply: string }
  | {
      ok: false;
      /** HTTP status to hand back to our caller. */
      status: number;
      error:
        | "not_configured"
        | "tracker_unreachable"
        | "device_offline"
        | "busy"
        | "vehicle_moving"
        | "device_rejected"
        | "no_reply"
        | "tracker_error";
      message: string;
      reply?: string;
    };

export type DeviceLiveStatus = {
  online: boolean;
  /** Ignition (ACC) line as last reported; null if unknown. */
  acc: boolean | null;
  /** Cut relay engaged (engine disabled) as last reported; null if unknown. */
  relayCut: boolean | null;
  lastSeenAt: string | null;
  commandPending: boolean;
};

// tracker-tcp waits TRACKER_COMMAND_TIMEOUT_MS (default 20 s) for the device;
// leave headroom so its own 504 arrives before we give up.
const COMMAND_TIMEOUT_MS = 35_000;
const STATUS_TIMEOUT_MS = 4_000;

function trackerConfig(): { baseUrl: string; apiKey: string } | null {
  const baseUrl = process.env.TRACKER_TCP_URL?.trim().replace(/\/+$/, "");
  const apiKey = process.env.TRACKER_API_KEY?.trim();
  if (!baseUrl || !apiKey) return null;
  return { baseUrl, apiKey };
}

export async function sendEngineCommand(
  imei: string,
  action: EngineAction,
): Promise<EngineCommandResult> {
  const cfg = trackerConfig();
  if (!cfg) {
    return {
      ok: false,
      status: 503,
      error: "not_configured",
      message: "TRACKER_TCP_URL / TRACKER_API_KEY are not set",
    };
  }

  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": cfg.apiKey },
      body: JSON.stringify({ imei, action }),
      signal: AbortSignal.timeout(COMMAND_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    console.error("[tracker-command] request failed", err);
    return timedOut
      ? {
          ok: false,
          status: 504,
          error: "no_reply",
          message: "command was sent but the tracker did not confirm it in time",
        }
      : {
          ok: false,
          status: 502,
          error: "tracker_unreachable",
          message: "could not reach the tracker server",
        };
  }

  const body = (await res.json().catch(() => ({}))) as {
    reply?: string;
    error?: string;
    message?: string;
  };

  if (res.ok) return { ok: true, reply: body.reply ?? "" };

  const known = ["device_offline", "busy", "vehicle_moving", "device_rejected", "no_reply"] as const;
  const error = known.find((k) => k === body.error) ?? "tracker_error";
  if (error === "tracker_error") {
    console.error("[tracker-command] unexpected response", res.status, body);
  }
  return {
    ok: false,
    // 401 from tracker-tcp means our key is wrong: our misconfiguration, not the caller's.
    status: error === "tracker_error" ? 502 : res.status,
    error,
    message: body.message ?? `tracker server answered ${res.status}`,
    ...(body.reply ? { reply: body.reply } : {}),
  };
}

/** Live device state from tracker-tcp. Null when it can't be reached. Never throws. */
export async function getDeviceLiveStatus(imei: string): Promise<DeviceLiveStatus | null> {
  const cfg = trackerConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.baseUrl}/devices/${imei}`, {
      headers: { "x-api-key": cfg.apiKey },
      signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const b = (await res.json()) as DeviceLiveStatus;
    return {
      online: b.online,
      acc: b.acc,
      relayCut: b.relayCut,
      lastSeenAt: b.lastSeenAt,
      commandPending: b.commandPending,
    };
  } catch {
    return null;
  }
}
