import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DATABASE_BACKEND = "sqlite";
process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "biggy-link-api-")), "test.db");
process.env.GOOGLE_CLIENT_ID = "test-client";
process.env.TELEGRAM_BOT_TOKEN = "123:test-secret";
const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "RS256" };
globalThis.fetch = async () => new Response(JSON.stringify({ keys: [jwk] }));
const token = (sub: string) => {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test-key" })).toString("base64url");
  const claims = Buffer.from(JSON.stringify({ iss: "https://accounts.google.com", aud: "test-client", sub, email: `${sub}@example.com`, email_verified: true, iat: now, exp: now + 3600 })).toString("base64url");
  const body = `${header}.${claims}`;
  return `${body}.${crypto.sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url")}`;
};
const telegram = { id: 123, first_name: "Tester", auth_date: Math.floor(Date.now() / 1000) };
const check = Object.entries(telegram).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join("\n");
const hash = crypto.createHmac("sha256", crypto.createHash("sha256").update(process.env.TELEGRAM_BOT_TOKEN).digest()).update(check).digest("hex");
const { runMigrations } = await import("../src/db/client.js");
await runMigrations();
const { startApiServer } = await import("../src/api/server.js");
const server = startApiServer(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const port = (server.address() as { port: number }).port;
const request = (body: object) => new Promise<{ status: number; body: any }>((resolve, reject) => {
  const req = http.request({ host: "127.0.0.1", port, path: "/api/google/telegram", method: "POST", headers: { "Content-Type": "application/json" } }, (res) => {
    let data = ""; res.on("data", (part) => { data += part; }); res.on("end", () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(data) }));
  });
  req.on("error", reject); req.end(JSON.stringify(body));
});
try {
  const a = token("user-a"), b = token("user-b");
  assert.equal((await request({ action: "connect", credential: "invalid", telegramAuth: { ...telegram, hash } })).status, 401);
  assert.equal((await request({ action: "connect", credential: a, telegramAuth: { ...telegram, id: 456, hash } })).status, 401);
  assert.equal((await request({ action: "connect", credential: a, telegramAuth: { ...telegram, hash } })).status, 200);
  assert.equal((await request({ action: "connect", credential: b, telegramAuth: { ...telegram, hash } })).status, 409);
  assert.equal((await request({ action: "read", credential: a })).body.telegram.id, 123);
  assert.equal((await request({ action: "read", credential: b })).body.telegram, null);
  assert.equal((await request({ action: "disconnect", credential: b })).status, 200);
  assert.equal((await request({ action: "read", credential: a })).body.telegram.id, 123);
  assert.equal((await request({ action: "disconnect", credential: a })).status, 200);
  assert.equal((await request({ action: "read", credential: a })).body.telegram, null);
  console.log("Link API verifies both identities and isolates account connections");
} finally { server.close(); }
