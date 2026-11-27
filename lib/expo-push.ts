import "server-only";

import { prisma } from "@/lib/prisma";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
// Expo rejects requests with more than 100 messages.
const CHUNK_SIZE = 100;
const REQUEST_TIMEOUT_MS = 10_000;

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: "default" | null;
  priority?: "default" | "normal" | "high";
  channelId?: string;
}

interface ExpoTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

export function isExpoPushToken(token: string): boolean {
  return /^Expo(nent)?PushToken\[.+\]$/.test(token);
}

/**
 * Sends push notifications through Expo's push service. Never throws: a
 * notification failure must not fail the request that triggered it.
 *
 * Tokens Expo reports as `DeviceNotRegistered` (app uninstalled, token
 * rotated) are cleared from `users.pushToken` so we stop sending to them.
 */
export async function sendExpoPush(
  messages: ExpoPushMessage[],
): Promise<{ sent: number; failed: number }> {
  const valid = messages.filter((m) => isExpoPushToken(m.to));
  let sent = 0;
  let failed = messages.length - valid.length;

  for (let i = 0; i < valid.length; i += CHUNK_SIZE) {
    const chunk = valid.slice(i, i + CHUNK_SIZE);
    try {
      const res = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify(chunk),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!res.ok) {
        console.error("[expo-push] request failed", res.status, await res.text().catch(() => ""));
        failed += chunk.length;
        continue;
      }

      const { data } = (await res.json()) as { data: ExpoTicket[] };
      const dead: string[] = [];
      data.forEach((ticket, idx) => {
        if (ticket.status === "ok") {
          sent++;
          return;
        }
        failed++;
        console.warn("[expo-push] ticket error", ticket.message);
        if (ticket.details?.error === "DeviceNotRegistered") dead.push(chunk[idx].to);
      });

      if (dead.length > 0) {
        await prisma.user.updateMany({
          where: { pushToken: { in: dead } },
          data: { pushToken: null },
        });
      }
    } catch (err) {
      console.error("[expo-push] send error", err);
      failed += chunk.length;
    }
  }

  return { sent, failed };
}
