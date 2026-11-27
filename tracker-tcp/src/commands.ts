/**
 * Server -> device commands (engine cut / restore over the GT06 0x80 packet).
 *
 * A command is written to the device's live socket and the caller waits for
 * the device's text reply (0x15 / 0x21). The reply carries the server flag we
 * sent, which is how it is matched back to the command. Some firmwares echo 0
 * instead; since only one command per device may be in flight, that reply can
 * still be matched unambiguously.
 */
import { randomInt } from "node:crypto";

import { encodeCommand } from "./gt06/codec.js";
import { log, redactImei } from "./logger.js";

export type EngineAction = "engine_off" | "engine_on";

export type CommandResult =
  | { status: "ok"; reply: string }
  /** The device answered but said no (wrong password, speed limit, ...). */
  | { status: "rejected"; reply: string }
  | { status: "timeout" };

export class CommandError extends Error {
  constructor(
    readonly code: "device_offline" | "busy" | "vehicle_moving",
    message: string,
  ) {
    super(message);
    this.name = "CommandError";
  }
}

/** What the dispatcher needs from a live connection. */
export interface CommandTarget {
  imei: string;
  write(frame: Buffer): boolean;
  nextSerial(): number;
}

interface Pending {
  serverFlag: number;
  command: string;
  resolve: (result: CommandResult) => void;
  timer: NodeJS.Timeout;
}

/**
 * Replies that mean the device refused. Concox answers success with text like
 * "Cut off the fuel supply: Success!" / "Restore fuel supply: Success!" and
 * refusals with "Fail", "Speed Limit, Speed 35km/h", "Unvalid Fix", ...
 */
const REJECTION = /fail|error|invalid|unvalid|speed\s*limit|not\s*support|password/i;

export class CommandDispatcher {
  private readonly pending = new Map<string, Pending>();

  constructor(
    private readonly timeoutMs: number,
    private readonly withLanguage: boolean,
  ) {}

  isBusy(imei: string): boolean {
    return this.pending.has(imei);
  }

  /** Sends `command` and resolves with the device's answer or a timeout. */
  send(target: CommandTarget, command: string): Promise<CommandResult> {
    if (this.pending.has(target.imei)) {
      throw new CommandError("busy", "another command is waiting for this device's reply");
    }

    // Non-zero so a firmware that echoes 0 is distinguishable from a real echo.
    const serverFlag = randomInt(1, 0x7fffffff);
    const frame = encodeCommand(command, serverFlag, target.nextSerial(), this.withLanguage);

    return new Promise<CommandResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(target.imei);
        log.warn("command timed out", { imei: redactImei(target.imei), command });
        resolve({ status: "timeout" });
      }, this.timeoutMs);

      this.pending.set(target.imei, { serverFlag, command, resolve, timer });
      target.write(frame);
      log.info("command sent", { imei: redactImei(target.imei), command, serverFlag });
    });
  }

  /** Routes a device reply to the command waiting on it. Returns false if none was. */
  handleReply(imei: string, serverFlag: number, text: string): boolean {
    const p = this.pending.get(imei);
    if (!p) {
      log.info("unsolicited command reply", { imei: redactImei(imei), text });
      return false;
    }
    if (serverFlag !== 0 && serverFlag !== p.serverFlag) {
      log.warn("command reply for a different server flag, ignoring", {
        imei: redactImei(imei),
        expected: p.serverFlag,
        got: serverFlag,
        text,
      });
      return false;
    }
    clearTimeout(p.timer);
    this.pending.delete(imei);
    const status = REJECTION.test(text) ? "rejected" : "ok";
    log.info("command reply", { imei: redactImei(imei), command: p.command, status, text });
    p.resolve({ status, reply: text });
    return true;
  }

  /**
   * The device's socket closed. A command already written may still have run,
   * so this resolves as a timeout (unconfirmed), not as a failure.
   */
  abandon(imei: string): void {
    const p = this.pending.get(imei);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(imei);
    p.resolve({ status: "timeout" });
  }

  /** Shutdown: resolve every waiter so HTTP requests don't hang. */
  abandonAll(): void {
    for (const imei of [...this.pending.keys()]) this.abandon(imei);
  }
}
