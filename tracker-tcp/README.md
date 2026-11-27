# tracker-tcp

Standalone TCP ingestion service for GT06-family GPS trackers (the protocol the
C32 uses). It keeps a long-lived socket per device, decodes the binary packets,
and when a vehicle's ignition turns **on** it POSTs to the Next.js app:

```
C32 ──TCP/GT06──▶ tracker-tcp ──HTTPS POST /api/tracker/alert──▶ Next.js ──FCM──▶ phone
```

It also carries commands the other way, so the app can turn the ignition off/on:

```
phone ──POST /api/vehicles/:id/ignition──▶ Next.js ──POST /commands──▶ tracker-tcp ──GT06 0x80──▶ C32 relay
```

This is a separate process on purpose. Vercel and other serverless hosts can't
accept raw TCP or keep sockets open, so this service needs to run on a VPS, a
container host, or any machine with a public IP and an open TCP port.

## What it decodes

| Protocol | Packet | Used for |
|---|---|---|
| `0x01` | Login | Identifies the device by IMEI (ACKed) |
| `0x13` / `0x23` | Heartbeat / status | ACC bit, keep-alive (ACKed) |
| `0x12` / `0x22` | GPS + LBS location | Position; ACC byte when present |
| `0x16` / `0x26` | Alarm | Position, status ACC bit, Concox `0xFE` ACC-ON / `0xFF` ACC-OFF |
| `0x80` (sent) | Online command | Engine cut / restore (`Relay,1#` / `Relay,0#`) |
| `0x15` / `0x21` | Command reply | Device's text answer, matched to the command by server flag |

Other protocols are framed, CRC-checked and logged at debug level.

**When an alert fires:**

- ACC goes from a known **OFF** to **ON**, or the device sends an explicit ACC-ON alarm.
- No alert for the first ACC-ON after this service starts. It can't tell a
  fresh start from a car that was already running. ACC state is kept per IMEI
  across reconnects, so reconnects don't cause false alerts.
- At most one alert per IMEI per `TRACKER_IGNITION_DEBOUNCE_MS` (default 60 s).

**Payload sent** with header `x-api-key: $TRACKER_API_KEY`:

```json
{ "imei": "862095050123456", "event": "ignition_on", "lat": 24.8607, "lng": 67.0011, "ts": "2026-11-14T08:39:15.000Z" }
```

`lat`/`lng` hold the last valid fix and are `null` if the device hasn't reported
one yet. Failed deliveries are retried with exponential backoff for about 4
minutes on network errors, 5xx, 408 or 429. 4xx responses aren't retried.

## Remote ignition (command API)

A second, HTTP port (`TRACKER_HTTP_PORT`, default `$PORT` or 8091) serves the
API the Next.js backend calls. Everything except `/health` needs
`x-api-key: $TRACKER_API_KEY`.

| Route | Purpose |
|---|---|
| `GET /health` | Liveness |
| `GET /devices/:imei` | `online`, `acc`, `relayCut`, `lastFix`, `commandPending` |
| `POST /commands` | `{ "imei": "...", "action": "engine_off" \| "engine_on" }` |

`POST /commands` writes a 0x80 frame to the device's open socket and waits up
to `TRACKER_COMMAND_TIMEOUT_MS` for its reply:

| Status | Meaning |
|---|---|
| 200 | Device confirmed: `{ ok, action, reply: "Cut off the fuel supply: Success!" }` |
| 409 `device_offline` | Tracker isn't connected right now |
| 409 `busy` | A command for this device is still waiting on its reply |
| 409 `vehicle_moving` | Engine cut refused: last fix is above `TRACKER_MAX_CUT_SPEED_KMH` |
| 422 `device_rejected` | Device answered with a refusal (wrong password, speed limit, ...) |
| 504 `no_reply` | Sent, but no confirmation in time; it may still have run |

What "engine off" does physically depends on the wiring: the tracker energizes
its cut relay. That can stop a running engine or only prevent the next start,
depending on which circuit the relay is wired into. Trackers can't crank an
engine, so "engine on" releases the relay and the car can then be started with the key.
Many Concox firmwares also delay or refuse a cut above ~20 km/h; the speed
guard here is an extra layer on top of that, not a replacement.

Test without hardware: `npm run simulate -- --imei <imei> --stay` keeps a fake
device online that answers engine commands.

## Configuration

Copy `.env.example` to `.env`. Only two variables are required:

| Var | Default | Notes |
|---|---|---|
| `NEXTJS_ALERT_URL` | (required) | App base URL or full `/api/tracker/alert` URL |
| `TRACKER_API_KEY` | (required) | Same value as in the Next.js env, ≥16 chars |
| `TRACKER_TCP_PORT` | `8090` | |
| `TRACKER_TCP_HOST` | `0.0.0.0` | |
| `TRACKER_HEARTBEAT_TIMEOUT_MS` | `360000` | Silent sockets are closed and logged as disconnected |
| `TRACKER_IGNITION_DEBOUNCE_MS` | `60000` | |
| `TRACKER_MAX_CONNECTIONS` | `5000` | |
| `TRACKER_ALLOWED_IMEIS` | (empty) | Comma-separated allowlist; empty = any |
| `LOG_LEVEL` | `info` | `debug` adds full packet hex (contains IMEI) |
| `TRACKER_HTTP_PORT` | `$PORT` or `8091` | Command API port; must differ from the TCP port |
| `TRACKER_CMD_ENGINE_OFF` | `Relay,1#` | Older GT06: `DYD,000000#` |
| `TRACKER_CMD_ENGINE_ON` | `Relay,0#` | Older GT06: `HFYD,000000#` |
| `TRACKER_CMD_LANGUAGE` | `false` | Append the 2-byte language field to commands |
| `TRACKER_COMMAND_TIMEOUT_MS` | `20000` | Wait for the device's reply |
| `TRACKER_MAX_CUT_SPEED_KMH` | `20` | `0` disables the moving-vehicle guard |

## Development

Requires Node ≥ 20.6.

```bash
cd tracker-tcp
npm install
cp .env.example .env        # fill NEXTJS_ALERT_URL=http://localhost:3000 and TRACKER_API_KEY
npm run dev                 # watch mode
npm test                    # codec, registry and end-to-end tests
npm run typecheck
```

Simulate a device (no hardware needed), in a second terminal:

```bash
npm run simulate -- --imei 862095050123456                 # location-packet ignition
npm run simulate -- --imei 862095050123456 --mode alarm    # Concox 0xFE ACC-ON alarm
npm run simulate -- --imei 862095050123456 --host <server-ip> --port 8090
```

The service should log `IGNITION ON detected`, then `alert delivered`.

## Production

Build once:

```bash
npm ci && npm run build      # outputs dist/
```

Open the port in the firewall (for example `sudo ufw allow 8090/tcp`).

### systemd

`/etc/systemd/system/tracker-tcp.service`:

```ini
[Unit]
Description=tracker-tcp GT06 ingestion
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=tracker
WorkingDirectory=/opt/tracker-tcp
EnvironmentFile=/opt/tracker-tcp/.env
ExecStart=/usr/bin/node dist/src/index.js
Restart=always
RestartSec=3
KillSignal=SIGTERM
TimeoutStopSec=20
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now tracker-tcp
journalctl -u tracker-tcp -f
```

### pm2

```bash
pm2 start dist/src/index.js --name tracker-tcp --node-args="--env-file=.env" --kill-timeout 20000
pm2 save && pm2 startup
```

### Docker

```bash
docker build -t tracker-tcp .
docker run -d --name tracker-tcp --restart unless-stopped \
  -p 8090:8090 -p 8091:8091 --env-file .env tracker-tcp
```

## Operational notes

- **Shutdown:** on `SIGTERM`/`SIGINT` the service stops accepting connections,
  closes device sockets (devices reconnect to the next instance on their own),
  makes one final delivery attempt for queued alerts, and exits within 15 s.
- **Reconnects:** if a device logs in on a new socket, the old socket is
  closed. A late `close` from the old socket doesn't mark the device offline.
- **Robustness:** frames are CRC-checked, the stream resyncs after garbage,
  per-socket buffers are capped at 16 KB, and sockets that don't log in within
  60 s are dropped. A packet that fails to decode is logged and skipped.
- **Security:** GT06 has no device authentication, so anyone who knows an IMEI
  can impersonate it. Mitigations: the backend only accepts IMEIs that are
  paired with a vehicle, and you can set `TRACKER_ALLOWED_IMEIS`. Keep
  `TRACKER_API_KEY` secret and use HTTPS for `NEXTJS_ALERT_URL` in production.
- **State is in memory.** After a restart the first ACC reading per device
  only sets a baseline (see the alert rules above).
