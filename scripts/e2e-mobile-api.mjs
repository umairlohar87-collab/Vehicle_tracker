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

console.log(`\nCreated test users: ${created.join(", ")}`);
console.log(`Vehicle: ${vehicleA ?? "-"}`);
const failed = results.filter((r) => r.status === "FAIL").length;
console.log(`\n${results.filter((r) => r.status === "PASS").length} pass, ${failed} fail, ${results.filter((r) => r.status === "SKIPPED").length} skipped`);
process.exit(failed ? 1 : 0);
