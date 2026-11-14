/**
 * Environment-driven configuration. Everything is validated once at startup so
 * a typo in an env var fails loudly instead of producing a half-working server.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface Config {
  /** TCP port the trackers connect to. */
  port: number;
  /** Interface to bind; 0.0.0.0 so devices on the public internet can reach it. */
  host: string;
  /** Full URL of the Next.js alert endpoint (…/api/tracker/alert). */
  alertUrl: string;
  /** Shared secret sent as `x-api-key`. */
  apiKey: string;
  /** Drop a connection that has sent nothing for this long. */
  heartbeatTimeoutMs: number;
  /** Ignore a second ignition-on for the same IMEI within this window. */
  ignitionDebounceMs: number;
  /** Hard cap on simultaneous sockets, protects against connection floods. */
  maxConnections: number;
  /** Optional IMEI allowlist; empty means accept any IMEI. */
  allowedImeis: ReadonlySet<string>;
  logLevel: LogLevel;
}

const ALERT_PATH = "/api/tracker/alert";

function intFromEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}, got "${raw}"`);
  }
  return value;
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

/**
 * NEXTJS_ALERT_URL may be the app's base URL (https://app.example.com) or the
 * full endpoint URL. Both are accepted; the path is appended when missing.
 */
export function resolveAlertUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`NEXTJS_ALERT_URL is not a valid URL: "${raw}"`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("NEXTJS_ALERT_URL must be http(s)");
  }
  if (!url.pathname.replace(/\/+$/, "").endsWith(ALERT_PATH)) {
    url.pathname = url.pathname.replace(/\/+$/, "") + ALERT_PATH;
  }
  return url.toString();
}

export function loadConfig(): Config {
  const logLevel = (process.env.LOG_LEVEL ?? "info").toLowerCase();
  if (!["debug", "info", "warn", "error"].includes(logLevel)) {
    throw new Error(`LOG_LEVEL must be debug|info|warn|error, got "${logLevel}"`);
  }

  const apiKey = requiredEnv("TRACKER_API_KEY");
  if (apiKey.length < 16) {
    throw new Error("TRACKER_API_KEY must be at least 16 characters");
  }

  const allowed = (process.env.TRACKER_ALLOWED_IMEIS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const imei of allowed) {
    if (!/^\d{15}$/.test(imei)) {
      throw new Error(`TRACKER_ALLOWED_IMEIS contains an invalid IMEI: "${imei}"`);
    }
  }

  return {
    port: intFromEnv("TRACKER_TCP_PORT", 8090, 1, 65535),
    host: process.env.TRACKER_TCP_HOST?.trim() || "0.0.0.0",
    alertUrl: resolveAlertUrl(requiredEnv("NEXTJS_ALERT_URL")),
    apiKey,
    // GT06 devices default to a 3-minute heartbeat; 6 min tolerates one miss.
    heartbeatTimeoutMs: intFromEnv("TRACKER_HEARTBEAT_TIMEOUT_MS", 6 * 60_000, 10_000, 3_600_000),
    ignitionDebounceMs: intFromEnv("TRACKER_IGNITION_DEBOUNCE_MS", 60_000, 0, 3_600_000),
    maxConnections: intFromEnv("TRACKER_MAX_CONNECTIONS", 5000, 1, 100_000),
    allowedImeis: new Set(allowed),
    logLevel: logLevel as LogLevel,
  };
}
