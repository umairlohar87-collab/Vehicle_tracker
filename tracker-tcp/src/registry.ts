/**
 * In-memory registry of devices keyed by IMEI.
 *
 * State is keyed by IMEI rather than by socket on purpose: GT06 devices drop
 * and re-open TCP connections often (cell handover, GPRS resets), and the last
 * known ACC state must survive that, or every reconnect would look like a
 * fresh ignition and trigger a false theft alert.
 */

export interface LastFix {
  lat: number;
  lng: number;
  ts: Date;
  /** km/h; used to refuse an engine cut while the vehicle is moving. */
  speed: number;
}

export interface DeviceState {
  imei: string;
  /** Id of the socket currently serving this IMEI, null while disconnected. */
  connectionId: number | null;
  connectedAt: Date | null;
  disconnectedAt: Date | null;
  lastSeenAt: Date;
  /** Last ACC value reported; null until the device tells us. */
  acc: boolean | null;
  lastFix: LastFix | null;
  /**
   * Oil/electricity cut relay state from the device's terminal-info byte
   * (true = engine cut). Null until a status packet arrives.
   */
  relayCut: boolean | null;
  /** epoch ms of the last ignition alert sent, for debouncing. */
  lastIgnitionAlertAt: number;
}

export interface AccUpdate {
  acc: boolean;
  /**
   * True when the device explicitly reported an ACC-ON event (Concox alarm
   * 0xFE) rather than us inferring it from a status bit.
   */
  explicitEvent?: boolean;
}

/** Entries disconnected for longer than this are forgotten. */
const PRUNE_AFTER_MS = 7 * 24 * 60 * 60_000;

export class DeviceRegistry {
  private readonly devices = new Map<string, DeviceState>();

  constructor(private readonly ignitionDebounceMs: number) {}

  get(imei: string): DeviceState | undefined {
    return this.devices.get(imei);
  }

  get size(): number {
    return this.devices.size;
  }

  onlineCount(): number {
    let n = 0;
    for (const d of this.devices.values()) if (d.connectionId !== null) n++;
    return n;
  }

  /**
   * Records a login. Returns the id of a previous, still-open connection for
   * the same IMEI so the caller can close it (the device reconnected and the
   * old socket is a half-open zombie).
   */
  login(imei: string, connectionId: number, now = new Date()): number | null {
    const existing = this.devices.get(imei);
    const previous =
      existing && existing.connectionId !== null && existing.connectionId !== connectionId
        ? existing.connectionId
        : null;

    if (existing) {
      existing.connectionId = connectionId;
      existing.connectedAt = now;
      existing.disconnectedAt = null;
      existing.lastSeenAt = now;
    } else {
      this.devices.set(imei, {
        imei,
        connectionId,
        connectedAt: now,
        disconnectedAt: null,
        lastSeenAt: now,
        acc: null,
        lastFix: null,
        relayCut: null,
        lastIgnitionAlertAt: 0,
      });
    }
    return previous;
  }

  touch(imei: string, now = new Date()): void {
    const d = this.devices.get(imei);
    if (d) d.lastSeenAt = now;
  }

  /**
   * Marks a device disconnected, but only if `connectionId` is still the one
   * serving it. A stale socket closing after a reconnect must not knock the
   * new connection offline.
   */
  disconnect(imei: string, connectionId: number, now = new Date()): boolean {
    const d = this.devices.get(imei);
    if (!d || d.connectionId !== connectionId) return false;
    d.connectionId = null;
    d.disconnectedAt = now;
    return true;
  }

  recordFix(imei: string, fix: LastFix): void {
    const d = this.devices.get(imei);
    if (!d) return;
    // Ignore fixes older than what we have (devices replay buffered history).
    if (d.lastFix && fix.ts.getTime() < d.lastFix.ts.getTime()) return;
    d.lastFix = fix;
  }

  recordRelay(imei: string, cut: boolean): void {
    const d = this.devices.get(imei);
    if (d) d.relayCut = cut;
  }

  /**
   * Applies a new ACC reading and decides whether it is an ignition-on event
   * worth alerting on.
   *
   * Rules:
   *  - OFF -> ON transition: alert.
   *  - Explicit ACC-ON event from the device: alert even without a known OFF.
   *  - Unknown -> ON (first reading after this process started): no alert;
   *    we cannot tell a fresh start from a car that was already running.
   *  - Never alert twice within `ignitionDebounceMs` (flapping ACC wire,
   *    duplicate alarm + status packets for the same start).
   */
  updateAcc(imei: string, update: AccUpdate, nowMs = Date.now()): boolean {
    const d = this.devices.get(imei);
    if (!d) return false;

    const previous = d.acc;
    d.acc = update.acc;

    if (!update.acc) return false;

    const isTransition = previous === false || update.explicitEvent === true;
    if (!isTransition) return false;

    if (nowMs - d.lastIgnitionAlertAt < this.ignitionDebounceMs) return false;

    d.lastIgnitionAlertAt = nowMs;
    return true;
  }

  /** Drops long-disconnected devices so memory stays bounded. */
  prune(now = new Date()): number {
    let removed = 0;
    for (const [imei, d] of this.devices) {
      if (
        d.connectionId === null &&
        d.disconnectedAt &&
        now.getTime() - d.disconnectedAt.getTime() > PRUNE_AFTER_MS
      ) {
        this.devices.delete(imei);
        removed++;
      }
    }
    return removed;
  }
}
