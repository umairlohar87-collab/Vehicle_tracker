/**
 * Delivers ignition alerts to the Next.js backend.
 *
 * Alerts are queued and retried with exponential backoff, so a backend deploy
 * or a short network outage delays an alert instead of losing it. 4xx answers
 * (bad key, unknown IMEI, invalid payload) are not retried: repeating the same
 * request cannot fix them.
 */
import { errFields, log, redactImei } from "./logger.js";

export interface IgnitionAlert {
  imei: string;
  event: "ignition_on" | "location";
  lat: number | null;
  lng: number | null;
  speed?: number;
  ignition?: boolean;
  /** ISO-8601 */
  ts: string;
}

interface QueueItem {
  payload: IgnitionAlert;
  attempt: number;
}

const MAX_QUEUE = 1000;
const MAX_ATTEMPTS = 8; // ~4 min total with the backoff below
const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;

export class AlertClient {
  private readonly queue: QueueItem[] = [];
  private inFlight = 0;
  /** Items waiting on a backoff timer, so shutdown can flush them. */
  private readonly timers = new Map<NodeJS.Timeout, QueueItem>();
  private stopped = false;

  constructor(
    private readonly url: string,
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** Queues an alert for delivery. Never throws. */
  send(payload: IgnitionAlert): void {
    if (this.stopped) {
      log.warn("alert dropped: client is shutting down", { imei: redactImei(payload.imei) });
      return;
    }
    if (this.queue.length >= MAX_QUEUE) {
      const dropped = this.queue.shift();
      log.error("alert queue full, dropping oldest", {
        imei: redactImei(dropped?.payload.imei),
      });
    }
    this.queue.push({ payload, attempt: 0 });
    this.pump();
  }

  get pending(): number {
    return this.queue.length + this.inFlight + this.timers.size;
  }

  private pump(): void {
    while (this.queue.length > 0) {
      const item = this.queue.shift()!;
      this.inFlight++;
      void this.deliver(item).finally(() => {
        this.inFlight--;
      });
    }
  }

  private async deliver(item: QueueItem): Promise<void> {
    item.attempt++;
    const imei = redactImei(item.payload.imei);

    try {
      const res = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": this.apiKey },
        body: JSON.stringify(item.payload),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (res.ok) {
        const body = await res.text().catch(() => "");
        log.info("alert delivered", { imei, status: res.status, attempt: item.attempt, body: body.slice(0, 200) });
        return;
      }

      const body = await res.text().catch(() => "");
      const retryable = res.status >= 500 || res.status === 429 || res.status === 408;
      if (!retryable) {
        log.error("alert rejected by backend (not retrying)", {
          imei,
          status: res.status,
          body: body.slice(0, 200),
        });
        return;
      }
      log.warn("alert delivery failed, will retry", { imei, status: res.status, attempt: item.attempt });
    } catch (err) {
      log.warn("alert delivery error, will retry", { imei, attempt: item.attempt, ...errFields(err) });
    }

    this.scheduleRetry(item);
  }

  private scheduleRetry(item: QueueItem): void {
    if (item.attempt >= MAX_ATTEMPTS) {
      log.error("alert permanently failed after retries", {
        imei: redactImei(item.payload.imei),
        attempts: item.attempt,
      });
      return;
    }
    if (this.stopped) {
      log.error("alert not retried: shutting down", { imei: redactImei(item.payload.imei) });
      return;
    }
    // Exponential backoff with +/-20% jitter so many alerts don't retry in lockstep.
    const base = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (item.attempt - 1));
    const delay = Math.round(base * (0.8 + Math.random() * 0.4));
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.queue.push(item);
      this.pump();
    }, delay);
    this.timers.set(timer, item);
  }

  /**
   * Shutdown: flushes alerts waiting on a retry timer immediately (one final
   * attempt each) and waits up to `timeoutMs` for in-flight requests.
   */
  async drain(timeoutMs: number): Promise<void> {
    this.stopped = true;
    // Pull every backoff-waiting alert forward for one last attempt; a failure
    // now is logged by scheduleRetry instead of being rescheduled.
    for (const [timer, item] of this.timers) {
      clearTimeout(timer);
      this.queue.push(item);
    }
    this.timers.clear();
    this.pump();

    const deadline = Date.now() + timeoutMs;
    while (this.inFlight > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    if (this.inFlight > 0) {
      log.warn("shutdown with alerts still in flight", { inFlight: this.inFlight });
    }
  }
}
