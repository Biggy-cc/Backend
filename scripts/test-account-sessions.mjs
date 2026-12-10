import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { runMigrations, dbRun } from "../dist/db/client.js";
import { upsertGoogleAccount } from "../dist/db/google-accounts.js";
import { createAccountSession, verifyGoogleCredential, revokeAccountSession } from "../dist/api/google-auth.js";

await runMigrations();
const user = { sub: "session-test", email: "example@example.test", name: "Test User", picture: null };
await upsertGoogleAccount(user);
const session = await createAccountSession(user);
assert.deepEqual(await verifyGoogleCredential(session.token), user);
await assert.rejects(verifyGoogleCredential(`${session.token.slice(0, -1)}${session.token.endsWith("A") ? "B" : "A"}`));
await revokeAccountSession(session.token);
await assert.rejects(verifyGoogleCredential(session.token));
const expired = await createAccountSession(user);
await dbRun("UPDATE google_sessions SET expires_at = ? WHERE token_hash = ?", "2020-01-01T00:00:00.000Z", createHash("sha256").update(expired.token).digest("hex"));
await assert.rejects(verifyGoogleCredential(expired.token));
console.log("Account session checks passed");
