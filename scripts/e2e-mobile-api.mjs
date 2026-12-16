// End-to-end checks of the mobile API, exercised the way the Flutter app calls it.
// Usage: node scripts/e2e-mobile-api.mjs <baseUrl>
//   ADMIN_PHONE / ADMIN_PASSWORD  admin credentials (defaults match prisma/seed-admin.ts)
//   DATABASE_URL (optional)       enables the users.fcmToken column check
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const BASE = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const results = [];
const record = (id, name, status, detail = "") => {
  results.push({ id, name, status, detail });
  console.log(`${status.padEnd(7)} [${id}] ${name}${detail ? ` - ${detail}` : ""}`);
};

async function api(method, p, { token, body } = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty body */ }
  return { status: res.status, json };
}

const rnd = () => String(Math.floor(1e6 + Math.random() * 8.99e6)).padStart(7, "0");
const newPhone = () => `+92300${rnd()}`;
const PASSWORD = `E2e-${rnd()}`;

async function signup(name) {
  const phone = newPhone();
  const r = await api("POST", "/api/auth/register", { body: { phone, password: PASSWORD, name } });
  return { phone, r };
}
const login = (phone, password = PASSWORD) => api("POST", "/api/auth/login", { body: { phone, password } });

async function check(id, name, fn) {
  try {
    const out = await fn();
    if (out === "SKIPPED" || out?.skipped) record(id, name, "SKIPPED", out?.detail ?? "");
    else record(id, name, "PASS", typeof out === "string" ? out : "");
  } catch (err) {
    record(id, name, "FAIL", err.message);
  }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

// --- run -------------------------------------------------------------------
const created = [];
let admin, A, B, viewer, editor, vehicleA, vehicleB;

// --- auth and approval -----------------------------------------------------

await check("2a", "health endpoint answers when backend is up", async () => {
  const r = await api("GET", "/api/health");
  expect(r.status === 200 && r.json?.ok === true, `got ${r.status}`);
});

await check("4a", "admin can log in", async () => {
  const r = await login(process.env.ADMIN_PHONE ?? "+923001234567", process.env.ADMIN_PASSWORD ?? "Admin@12345");
  expect(r.status === 200 && r.json?.user?.role === "ADMIN", `admin login ${r.status} ${r.json?.error ?? ""}`);
  admin = r.json.token;
});

await check("3", "signup with new +92 phone lands in PENDING", async () => {
  const s = await signup("E2E User A");
  expect(s.r.status === 201 && s.r.json?.user?.approvalStatus === "PENDING", `register ${s.r.status}`);
  created.push(s.r.json.user.id);
  const l = await login(s.phone);
  expect(l.status === 403 && l.json?.error === "PENDING_APPROVAL", `login before approval ${l.status} ${l.json?.error}`);
  A = { phone: s.phone, id: s.r.json.user.id };
});

await check("4b", "non-admin gets 403 from /api/admin/users", async () => {
  expect(admin && A, "needs admin + user A");
  await api("POST", `/api/admin/users/${A.id}/approve`, { token: admin });
  const l = await login(A.phone);
  A.token = l.json?.token;
  const r = await api("GET", "/api/admin/users?status=ALL", { token: A.token });
  expect(r.status === 403, `got ${r.status}`);
});

await check("4c", "admin approval lets the user in (list, approve, login)", async () => {
  expect(admin, "no admin token");
  const s = await signup("E2E User B");
  created.push(s.r.json.user.id);
  const pending = await api("GET", "/api/admin/users?status=PENDING", { token: admin });
  expect(pending.json?.users?.some((u) => u.id === s.r.json.user.id), "new user missing from PENDING list");
  const ap = await api("POST", `/api/admin/users/${s.r.json.user.id}/approve`, { token: admin });
  expect(ap.status === 200 && ap.json?.user?.approvalStatus === "APPROVED", `approve ${ap.status}`);
  const me = await login(s.phone);
  expect(me.status === 200 && me.json?.token, `login after approval ${me.status}`);
  B = { phone: s.phone, id: s.r.json.user.id, token: me.json.token };
});

await check("5a", "rejected user cannot log in (ACCOUNT_REJECTED)", async () => {
  expect(admin, "no admin token");
  const s = await signup("E2E Rejected");
  created.push(s.r.json.user.id);
  const rj = await api("POST", `/api/admin/users/${s.r.json.user.id}/reject`, { token: admin });
  expect(rj.status === 200, `reject ${rj.status}`);
  const l = await login(s.phone);
  expect(l.status === 403 && l.json?.error === "ACCOUNT_REJECTED", `login ${l.status} ${l.json?.error}`);
});

await check("5b", "rejecting a logged-in user makes the next call 401", async () => {
  expect(admin, "no admin token");
  const s = await signup("E2E Kicked");
  created.push(s.r.json.user.id);
  await api("POST", `/api/admin/users/${s.r.json.user.id}/approve`, { token: admin });
  const { json } = await login(s.phone);
  const before = await api("GET", "/api/vehicles", { token: json.token });
  expect(before.status === 200, `before reject ${before.status}`);
  await api("POST", `/api/admin/users/${s.r.json.user.id}/reject`, { token: admin });
  const after = await api("GET", "/api/vehicles", { token: json.token });
  expect(after.status === 401 || after.status === 403, `after reject ${after.status}`);
  return `after reject -> ${after.status}`;
});

await check("6", "second login with same phone works and both tokens stay valid", async () => {
  expect(A?.token, "needs user A");
  const second = await login(A.phone);
  expect(second.status === 200 && second.json.token, `second login ${second.status}`);
  const r1 = await api("GET", "/api/vehicles", { token: A.token });
  const r2 = await api("GET", "/api/vehicles", { token: second.json.token });
  expect(r1.status === 200 && r2.status === 200, `device1 ${r1.status} device2 ${r2.status}`);
});

// --- vehicles, logs, theft alert, ignition ---------------------------------

await check("7", "add vehicle, visible after reload, theft-alert toggles and persists", async () => {
  expect(A?.token, "needs user A");
  const plate = `E2E-${rnd().slice(0, 4)}`;
  const c = await api("POST", "/api/vehicles", {
    token: A.token,
    body: { make: "Toyota", model: "Corolla", year: 2020, plate, fuelType: "Petrol", odometer: 12000 },
  });
  expect(c.status === 201 || c.status === 200, `create ${c.status} ${JSON.stringify(c.json)}`);
  vehicleA = c.json.vehicle?.id ?? c.json.id;
  const list = await api("GET", "/api/vehicles", { token: A.token });
  const arr = list.json?.vehicles ?? list.json;
  expect(Array.isArray(arr) && arr.some((v) => v.id === vehicleA), "vehicle missing after reload");
  for (const enabled of [true, false, true]) {
    const t = await api("PATCH", `/api/vehicles/${vehicleA}/theft-alert`, { token: A.token, body: { enabled } });
    expect(t.status === 200, `toggle ${t.status}`);
    const g = await api("GET", `/api/vehicles/${vehicleA}/theft-alert`, { token: A.token });
    expect(g.json?.theftAlertEnabled === enabled, `persisted ${g.json?.theftAlertEnabled} != ${enabled}`);
  }
});

await check("8", "refueling, expense and reminder persist and list back", async () => {
  expect(vehicleA, "needs vehicle");
  const today = new Date().toISOString();
  const rf = await api("POST", "/api/refuelings", { token: A.token, body: { vehicleId: vehicleA, date: today, liters: 30, pricePerLiter: 280, totalCost: 8400, odometer: 12350, station: "E2E" } });
  const ex = await api("POST", "/api/expenses", { token: A.token, body: { vehicleId: vehicleA, date: today, category: "Service", amount: 4500, note: "E2E" } });
  const rm = await api("POST", "/api/reminders", { token: A.token, body: { vehicleId: vehicleA, title: "E2E oil change", type: "Oil", dueOdometer: 15000 } });
  expect([rf, ex, rm].every((r) => r.status === 201 || r.status === 200), `create ${rf.status}/${ex.status}/${rm.status} ${JSON.stringify(rf.json ?? ex.json ?? rm.json)}`);
  for (const [p, key] of [["/api/refuelings", "refuelings"], ["/api/expenses", "expenses"], ["/api/reminders", "reminders"]]) {
    const r = await api("GET", p, { token: A.token });
    const arr = r.json?.[key] ?? r.json;
    expect(Array.isArray(arr) && arr.some((x) => x.vehicleId === vehicleA), `${p} missing entry`);
  }
});

async function alertKinds(token) {
  const r = await api("GET", "/api/notifications", { token });
  const arr = r.json?.notifications ?? r.json ?? [];
  return arr.map((n) => n.type ?? n.kind ?? n.title ?? "").join(" | ");
}

await check("10", "simulate ignition creates an IGNITION alert", async () => {
  expect(vehicleA, "needs vehicle");
  const r = await api("POST", `/api/vehicles/${vehicleA}/simulate-ignition`, { token: A.token });
  expect(r.status === 201, `simulate ${r.status} ${JSON.stringify(r.json)}`);
  const kinds = await alertKinds(A.token);
  expect(/IGNITION/i.test(kinds), `no ignition alert in feed: ${kinds}`);
  return `fcm=${JSON.stringify(r.json.fcm)}`;
});

await check("11", "live location endpoint returns the latest fix", async () => {
  expect(vehicleA, "needs vehicle");
  const r = await api("GET", `/api/vehicles/${vehicleA}/location`, { token: A.token });
  expect(r.status === 200, `location ${r.status}`);
  return JSON.stringify(r.json).slice(0, 120);
});

await check("12", "fcm token is stored in users.fcmToken", async () => {
  expect(A?.token, "needs user A");
  const token = `e2e-fake-fcm-${rnd()}-${rnd()}`;
  const r = await api("POST", "/api/users/fcm-token", { token: A.token, body: { token } });
  expect(r.status === 200 || r.status === 201 || r.status === 204, `store ${r.status}`);
  if (!process.env.DATABASE_URL) return { skipped: true, detail: "endpoint accepted token; DB column not read (no DATABASE_URL)" };
  const require = createRequire(path.join(REPO_DIR, "package.json"));
  const { Client } = require("pg");
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const { rows } = await db.query('SELECT "fcmToken" FROM users WHERE id = $1', [A.id]);
  await db.end();
  expect(rows[0]?.fcmToken === token, "fcmToken column does not match");
});

// --- geofence --------------------------------------------------------------

await check("9", "geofence EXIT then ENTER alerts land in notifications", async () => {
  expect(vehicleA, "needs vehicle");
  const center = { lat: 24.8607, lng: 67.0011 };
  const gf = await api("POST", `/api/vehicles/${vehicleA}/geofences`, { token: A.token, body: { name: "E2E home", ...center, radiusMeters: 200 } });
  expect(gf.status === 201 || gf.status === 200, `create geofence ${gf.status} ${JSON.stringify(gf.json)}`);
  const inside = await api("POST", `/api/vehicles/${vehicleA}/simulate-location`, { token: A.token, body: center });
  expect(inside.status === 200, `simulate inside ${inside.status} ${JSON.stringify(inside.json)}`);
  const out = await api("POST", `/api/vehicles/${vehicleA}/simulate-location`, { token: A.token, body: { lat: center.lat + 0.0045, lng: center.lng } });
  const back = await api("POST", `/api/vehicles/${vehicleA}/simulate-location`, { token: A.token, body: center });
  const kinds = await alertKinds(A.token);
  expect(/EXIT/i.test(kinds), `no EXIT alert (feed: ${kinds || "empty"}; out=${JSON.stringify(out.json?.geofence)})`);
  expect(/ENTER/i.test(kinds), `no ENTER alert (feed: ${kinds}; back=${JSON.stringify(back.json?.geofence)})`);
  return `out=${JSON.stringify(out.json?.geofence)} back=${JSON.stringify(back.json?.geofence)}`;
});

// --- privacy and sharing ---------------------------------------------------

await check("13a", "user B cannot read or toggle user A's vehicle", async () => {
  expect(B?.token && vehicleA, "needs B + vehicle");
  const read = await api("GET", `/api/vehicles/${vehicleA}`, { token: B.token });
  const tog = await api("PATCH", `/api/vehicles/${vehicleA}/theft-alert`, { token: B.token, body: { enabled: false } });
  const list = await api("GET", "/api/vehicles", { token: B.token });
  const arr = list.json?.vehicles ?? list.json ?? [];
  expect(read.status === 404, `read ${read.status}`);
  expect(tog.status === 404 || tog.status === 403, `toggle ${tog.status}`);
  expect(!arr.some((v) => v.id === vehicleA), "A's vehicle shows in B's list");
});

async function shareWith(role) {
  const s = await signup(`E2E ${role}`);
  created.push(s.r.json.user.id);
  await api("POST", `/api/admin/users/${s.r.json.user.id}/approve`, { token: admin });
  const token = (await login(s.phone)).json.token;
  const sh = await api("POST", "/api/shares", { token: A.token, body: { vehicleId: vehicleA, phone: s.phone, role } });
  expect(sh.status === 201 || sh.status === 200, `share ${sh.status} ${JSON.stringify(sh.json)}`);
  const shareId = sh.json?.share?.id ?? sh.json?.id;
  const acc = await api("POST", `/api/shares/${shareId}/respond`, { token, body: { accept: true } });
  expect(acc.status === 200, `accept ${acc.status}`);
  return { token };
}

await check("13b", "shared viewer can read but cannot make changes", async () => {
  expect(admin && vehicleA, "needs admin + vehicle");
  viewer = await shareWith("viewer");
  const read = await api("GET", `/api/vehicles/${vehicleA}`, { token: viewer.token });
  expect(read.status === 200, `viewer read ${read.status}`);
  const writes = {
    theftAlert: await api("PATCH", `/api/vehicles/${vehicleA}/theft-alert`, { token: viewer.token, body: { enabled: false } }),
    refuel: await api("POST", "/api/refuelings", { token: viewer.token, body: { vehicleId: vehicleA, date: new Date().toISOString(), liters: 1, pricePerLiter: 1, totalCost: 1, odometer: 12400 } }),
    patch: await api("PATCH", `/api/vehicles/${vehicleA}`, { token: viewer.token, body: { model: "Hacked" } }),
    geofence: await api("POST", `/api/vehicles/${vehicleA}/geofences`, { token: viewer.token, body: { name: "x", lat: 1, lng: 1, radiusMeters: 100 } }),
    simulateLocation: await api("POST", `/api/vehicles/${vehicleA}/simulate-location`, { token: viewer.token, body: { lat: 1, lng: 1 } }),
    simulateIgnition: await api("POST", `/api/vehicles/${vehicleA}/simulate-ignition`, { token: viewer.token }),
  };
  const allowed = Object.entries(writes).filter(([, r]) => r.status < 300).map(([k, r]) => `${k}=${r.status}`);
  expect(allowed.length === 0, `viewer was allowed: ${allowed.join(", ")}`);
});

await check("13c", "shared editor can make changes", async () => {
  expect(admin && vehicleA, "needs admin + vehicle");
  editor = await shareWith("editor");
  const t = await api("PATCH", `/api/vehicles/${vehicleA}/theft-alert`, { token: editor.token, body: { enabled: true } });
  const rf = await api("POST", "/api/refuelings", { token: editor.token, body: { vehicleId: vehicleA, date: new Date().toISOString(), liters: 2, pricePerLiter: 280, totalCost: 560, odometer: 12450 } });
  expect(t.status === 200 && (rf.status === 201 || rf.status === 200), `theft ${t.status} refuel ${rf.status}`);
});

console.log(`\nCreated test users: ${created.join(", ")}`);
console.log(`Vehicle: ${vehicleA ?? "-"}`);
const failed = results.filter((r) => r.status === "FAIL").length;
console.log(`\n${results.filter((r) => r.status === "PASS").length} pass, ${failed} fail, ${results.filter((r) => r.status === "SKIPPED").length} skipped`);
process.exit(failed ? 1 : 0);
