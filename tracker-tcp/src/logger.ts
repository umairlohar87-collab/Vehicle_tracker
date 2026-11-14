/**
 * Minimal structured logger: one JSON object per line on stdout/stderr, which
 * journald, pm2 and Docker all capture without extra configuration.
 */
import type { LogLevel } from "./config.js";

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

let threshold = LEVELS.info;

export function setLogLevel(level: LogLevel): void {
  threshold = LEVELS[level];
}

export function isDebug(): boolean {
  return threshold <= LEVELS.debug;
}

function write(level: LogLevel, msg: string, fields?: Record<string, unknown>): void {
  if (LEVELS[level] < threshold) return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields });
  if (level === "error" || level === "warn") process.stderr.write(line + "\n");
  else process.stdout.write(line + "\n");
}

export const log = {
  debug: (msg: string, fields?: Record<string, unknown>) => write("debug", msg, fields),
  info: (msg: string, fields?: Record<string, unknown>) => write("info", msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => write("warn", msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => write("error", msg, fields),
};

/**
 * IMEIs identify a vehicle (and through it, a person), so general logs show
 * only the last 4 digits. Full IMEIs appear only in debug-level packet dumps.
 */
export function redactImei(imei: string | null | undefined): string {
  if (!imei) return "unknown";
  return imei.length <= 4 ? "****" : "*".repeat(imei.length - 4) + imei.slice(-4);
}

/** Error → loggable object, without dumping huge stacks for common socket errors. */
export function errFields(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    const code = (err as NodeJS.ErrnoException).code;
    return { error: err.message, ...(code ? { code } : {}) };
  }
  return { error: String(err) };
}
